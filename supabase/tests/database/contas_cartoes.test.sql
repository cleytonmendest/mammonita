-- Testes das telas de Contas e Cartões: tipos de conta, cheque especial, saldo
-- inicial editável, troca de tipo, arquivar, limite do cartão e final do
-- cartão físico. Rodam com `pnpm test:db`.
begin;
create extension if not exists pgtap with schema extensions;
select plan(51);

create or replace function public.hoje() returns date language sql stable set search_path = ''
as $$ select '2027-01-10'::date $$;

create function pg_temp.entrar(sub text) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub', sub, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  perform set_config('app.motivo', '', true);
end;
$$;

-- O teste é uma transação só e o histórico agrupa pela hora da transação: cada
-- passo dá às linhas da operação uma hora só delas.
create temp sequence passos;
create function pg_temp.passo() returns void
language plpgsql security definer set search_path = '' as $$
declare
  k bigint := nextval('pg_temp.passos');
begin
  update public.historico set feito_em = now() - interval '1 day' + k * interval '1 second'
   where feito_em = now();
end;
$$;
create function pg_temp.ultima() returns bigint language sql as $$
  select historico_id from public.operacoes_do_historico(null, 1)
$$;

insert into auth.users (id, email, raw_user_meta_data) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'dono@teste', '{"nome":"Dono"}');

create temp table ids (nome text primary key, id uuid);
grant all on ids to authenticated;
create function pg_temp.id(n text) returns uuid language sql as $$ select id from ids where nome = n $$;
create function pg_temp.saldo_inicial(conta uuid) returns public.movimento language sql as $$
  select * from public.movimento m where m.conta_id = conta and m.saldo_inicial
$$;
create function pg_temp.finais(cartao uuid) returns text language sql as $$
  select array_to_string(k.finais, ' ') from public.cartao k where k.id = cartao
$$;

select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001');
set local role authenticated;
insert into public.instituicao (nome) values ('Nubank'), ('Itaú'), ('Inter');
insert into ids select 'inst_' || lower(replace(nome, 'ú', 'u')), id from public.instituicao;
insert into public.categoria (nome, tipo) values ('Rendimento', 'entrada');
insert into ids select 'rendimento', id from public.categoria where nome = 'Rendimento';


-- Tipos e cheque especial -----------------------------------------------------------
insert into ids values ('nubank',
  public.criar_conta('Nubank conta', 'corrente', pg_temp.id('inst_nubank'), saldo_inicial => 1000, cheque_especial => 500));
select results_eq(
  format($$select saldo, cheque_especial, disponivel from public.saldos() where conta_id = %L$$, pg_temp.id('nubank')),
  $$values (1000.00, 500.00, 1500.00)$$,
  'o disponível da corrente é o saldo mais o cheque especial');
select throws_ok($$select public.criar_conta('X', 'corrente', cheque_especial => -1)$$,
  '22023', 'O cheque especial não pode ser negativo', 'cheque especial negativo é recusado');

insert into ids values ('reserva',
  public.criar_conta('Reserva', 'poupanca', pg_temp.id('inst_nubank'), saldo_inicial => 200, cheque_especial => 300));
select is((select cheque_especial from public.conta where id = pg_temp.id('reserva')), 0.00,
  'só a corrente tem cheque especial: na poupança fica zero');
select throws_ok(format($$update public.conta set cheque_especial = 10 where id = %L$$, pg_temp.id('reserva')),
  '23514', null, 'o banco não aceita cheque especial fora da corrente');
select throws_ok($$select public.criar_conta('Y', 'poupanca', padrao => true)$$,
  '22023', 'Só a conta corrente pode ser a padrão', 'a poupança não pode ser a conta padrão');

insert into ids values ('carteira', public.criar_conta('Carteira', 'dinheiro', pg_temp.id('inst_nubank')));
select is((select instituicao_id from public.conta where id = pg_temp.id('carteira')), null::uuid,
  'dinheiro em espécie não tem banco');

select is((select conta_principal_id from public.usuario), pg_temp.id('nubank'), 'a primeira corrente vira a padrão');
insert into ids values ('itau', public.criar_conta('Itaú conta', 'corrente', pg_temp.id('inst_itau'), padrao => true));
select is((select conta_principal_id from public.usuario), pg_temp.id('itau'), 'marcar como padrão no cadastro troca a padrão');


-- Saldo inicial editável ------------------------------------------------------------
select is((select count(*) from public.movimento where saldo_inicial), 2::bigint,
  'o saldo inicial do cadastro é o ajuste marcado da conta');

select public.definir_saldo_inicial(pg_temp.id('itau'), 300);
select is((select (tipo, valor, data)::text from pg_temp.saldo_inicial(pg_temp.id('itau'))),
  ('ajuste', 300.00, (now() at time zone 'America/Sao_Paulo')::date)::text,
  'o saldo inicial novo é um ajuste na data em que a conta foi criada');

update public.movimento set data = '2026-12-01' where id = (pg_temp.saldo_inicial(pg_temp.id('nubank'))).id;
select pg_temp.passo();
select public.definir_saldo_inicial(pg_temp.id('nubank'), 1500);
select pg_temp.passo();
select is((select (valor, data)::text from pg_temp.saldo_inicial(pg_temp.id('nubank'))),
  (1500.00, '2026-12-01'::date)::text, 'mudar o saldo inicial mantém a data do ajuste');
select public.desfazer_operacao(pg_temp.ultima());
select pg_temp.passo();
select is((pg_temp.saldo_inicial(pg_temp.id('nubank'))).valor, 1000.00, 'a mudança do saldo inicial se desfaz');

select public.definir_saldo_inicial(pg_temp.id('nubank'), 0);
select pg_temp.passo();
select is((pg_temp.saldo_inicial(pg_temp.id('nubank'))).id, null::uuid, 'saldo inicial zero apaga o ajuste');
select public.desfazer_operacao(pg_temp.ultima());
select pg_temp.passo();
select is((select (valor, saldo_inicial)::text from pg_temp.saldo_inicial(pg_temp.id('nubank'))),
  (1000.00, true)::text, 'e apagar também se desfaz, com a marca de saldo inicial');

select throws_ok(
  format($$select public.salvar_movimento(%L, 'ajuste', 50, '2027-01-01', %L, motivo => 'x')$$,
         (pg_temp.saldo_inicial(pg_temp.id('nubank'))).id, pg_temp.id('nubank')),
  '22023', 'O saldo inicial se muda na tela da conta', 'o saldo inicial não se edita em Movimentos');
select throws_ok(
  format($$insert into public.movimento (tipo, valor, data, conta_id, descricao, motivo, saldo_inicial)
           values ('ajuste', 1, '2027-01-01', %L, 'x', 'x', true)$$, pg_temp.id('nubank')),
  '23505', null, 'cada conta tem um saldo inicial só');
select throws_ok(
  format($$insert into public.movimento (tipo, valor, data, conta_id, saldo_inicial)
           values ('entrada', 1, '2027-01-01', %L, true)$$, pg_temp.id('carteira')),
  '23514', null, 'só o ajuste é saldo inicial');
select throws_ok($$select public.definir_saldo_inicial('00000000-0000-0000-0000-000000000000', 10)$$,
  'P0002', 'Conta não encontrada', 'saldo inicial de conta que não existe');


-- Editar a conta --------------------------------------------------------------------
select public.editar_conta(pg_temp.id('nubank'), ' Nubank ', 'corrente', pg_temp.id('inst_nubank'), 800, null, padrao => true);
select is((select (nome, cheque_especial)::text from public.conta where id = pg_temp.id('nubank')),
  ('Nubank', 800.00)::text, 'a edição grava nome e cheque especial');
select is((select conta_principal_id from public.usuario), pg_temp.id('nubank'), 'e marca outra conta como padrão');
select is((pg_temp.saldo_inicial(pg_temp.id('nubank'))).valor, 1000.00, 'saldo inicial vazio na edição fica como está');
select throws_ok(
  format($$select public.editar_conta(%L, 'Reserva', 'poupanca', padrao => true)$$, pg_temp.id('reserva')),
  '22023', 'Só a conta corrente pode ser a padrão', 'a poupança não vira padrão na edição');

insert into ids values ('extra', public.criar_conta('Extra', 'corrente', pg_temp.id('inst_itau'), cheque_especial => 200));
select public.editar_conta(pg_temp.id('extra'), 'Extra', 'poupanca', pg_temp.id('inst_itau'), 200);
select is((select (tipo, cheque_especial)::text from public.conta where id = pg_temp.id('extra')),
  ('poupanca', 0.00)::text, 'o tipo muda, e sair da corrente zera o cheque especial');
update public.conta set tipo = 'dinheiro' where id = pg_temp.id('extra');
select is((select (tipo, instituicao_id)::text from public.conta where id = pg_temp.id('extra')),
  ('dinheiro', null::uuid)::text, 'virar dinheiro tira o banco');

select throws_ok(
  format($$select public.editar_conta(%L, 'Nubank', 'poupanca', %L)$$, pg_temp.id('nubank'), pg_temp.id('inst_nubank')),
  '22023', 'A conta padrão é sempre corrente: marque outra como padrão antes de mudar o tipo',
  'a padrão não muda de tipo');

insert into ids values ('inter', public.criar_conta('Inter conta', 'corrente', pg_temp.id('inst_inter')));
insert into ids values ('inter_cartao',
  public.salvar_cartao(null, 'Inter cartão', 5, 15, pg_temp.id('inst_inter'), conta_pagadora_id => pg_temp.id('inter')));
select throws_ok(
  format($$select public.editar_conta(%L, 'Inter conta', 'poupanca', %L)$$, pg_temp.id('inter'), pg_temp.id('inst_inter')),
  '22023', 'Esta conta paga a fatura do cartão Inter cartão: troque a conta do cartão antes de mudar o tipo',
  'a conta que paga um cartão não muda de tipo');

select public.salvar_despesa(null, 50, '2027-01-05', 'debito', pg_temp.id('nubank'));
select throws_ok(
  format($$select public.editar_conta(%L, 'Nubank', 'dinheiro')$$, pg_temp.id('nubank')),
  '22023', 'Esta conta tem compras lançadas: o tipo não pode mudar', 'conta com compras não muda de tipo');

select public.salvar_conta_fixa(null, 'Rendimento', 'entrada', 50, 1, pg_temp.id('rendimento'), null, pg_temp.id('reserva'));
select throws_ok(
  format($$select public.editar_conta(%L, 'Reserva', 'corrente', %L)$$, pg_temp.id('reserva'), pg_temp.id('inst_nubank')),
  '22023', 'Esta conta tem contas fixas: o tipo não pode mudar', 'conta com contas fixas não muda de tipo');


-- A poupança não paga nada ----------------------------------------------------------
select throws_ok(
  format($$select public.salvar_despesa(null, 10, '2027-01-05', 'debito', %L)$$, pg_temp.id('reserva')),
  '23503', null, 'compra no débito não sai da poupança');
select throws_ok(
  format($$select public.salvar_cartao(null, 'X', 1, 10, conta_pagadora_id => %L)$$, pg_temp.id('reserva')),
  '23503', null, 'a poupança não paga fatura');
select lives_ok(
  format($$select public.salvar_movimento(null, 'transferencia', 50, '2027-01-06', %L, %L)$$,
         pg_temp.id('reserva'), pg_temp.id('nubank')),
  'o dinheiro sai da poupança por transferência');


-- Arquivar --------------------------------------------------------------------------
select throws_ok(format($$update public.conta set arquivada = true where id = %L$$, pg_temp.id('nubank')),
  '22023', 'A conta padrão não pode ser arquivada: marque outra como padrão antes', 'a padrão não se arquiva');
select throws_ok(format($$update public.conta set arquivada = true where id = %L$$, pg_temp.id('inter')),
  '22023', 'Esta conta paga a fatura do cartão Inter cartão: troque a conta do cartão antes de arquivar',
  'a conta que paga um cartão não se arquiva');
update public.cartao set arquivado = true where id = pg_temp.id('inter_cartao');
select lives_ok(format($$update public.conta set arquivada = true where id = %L$$, pg_temp.id('inter')),
  'com o cartão arquivado, a conta que pagava se arquiva');
select throws_ok(
  format($$select public.editar_conta(%L, 'Inter conta', 'corrente', padrao => true)$$, pg_temp.id('inter')),
  '22023', 'Conta arquivada não pode ser a padrão', 'conta arquivada não vira padrão');


-- Cartão ----------------------------------------------------------------------------
select pg_temp.passo();
insert into ids values ('nu_cartao',
  public.salvar_cartao(null, ' Nubank cartão ', 25, 5, pg_temp.id('inst_nubank'), 'mastercard', 5000, pg_temp.id('nubank'), '{1234}'));
select pg_temp.passo();
select is((select (nome, dia_fechamento, dia_vencimento, bandeira, limite, conta_pagadora_id)::text
             from public.cartao where id = pg_temp.id('nu_cartao')),
  ('Nubank cartão', 25, 5, 'mastercard', 5000.00, pg_temp.id('nubank'))::text,
  'o cartão grava dias, bandeira, limite e a conta que paga');
select is(pg_temp.finais(pg_temp.id('nu_cartao')), '1234', 'com os finais do cartão');
select is((select count(*) from public.historico
            where feito_em = (select feito_em from public.historico where id = pg_temp.ultima())),
  1::bigint, 'os finais ficam no próprio cartão: um registro só no histórico');

select throws_ok($$select public.salvar_cartao(null, 'X', 0, 5)$$,
  '22023', 'Informe os dias de fechamento e de vencimento, de 1 a 31', 'dia de fechamento fora do mês');
select throws_ok($$select public.salvar_cartao(null, 'X', 1, 5, limite => 0)$$,
  '22023', 'O limite precisa ser maior que zero', 'limite zero é recusado');
select throws_ok($$select public.salvar_cartao(null, 'X', 1, 5, finais => '{1234,12a4}')$$,
  '22023', 'Cada final tem 4 dígitos, como aparece na notificação', 'final com letra é recusado');
select throws_ok($$select public.salvar_cartao(null, '  ', 1, 5)$$,
  '22023', 'Dê um nome ao cartão', 'cartão sem nome');

select public.salvar_cartao(pg_temp.id('nu_cartao'), 'Nubank cartão', 25, 5, pg_temp.id('inst_nubank'), 'mastercard',
                            5000, pg_temp.id('nubank'), '{5678}');
select is(pg_temp.finais(pg_temp.id('nu_cartao')), '5678', 'trocar os finais troca a lista');

select pg_temp.passo();
select public.salvar_cartao(pg_temp.id('nu_cartao'), 'Nubank cartão', 25, 5, pg_temp.id('inst_nubank'), 'mastercard',
                            5000, pg_temp.id('nubank'), '{" 5678 ", 9999, "", 5678}');
select is(pg_temp.finais(pg_temp.id('nu_cartao')), '5678 9999', 'sem espaços, vazios ou repetidos, na ordem em que vieram');
select public.desfazer_operacao(pg_temp.ultima());
select is(pg_temp.finais(pg_temp.id('nu_cartao')), '5678', 'desfazer a mudança volta os finais de antes');
select pg_temp.passo();

select throws_ok(
  format($$update public.cartao set finais = '{2222,2222}' where id = %L$$, pg_temp.id('nu_cartao')),
  '23514', null, 'o mesmo final não se repete no cartão');

select public.salvar_cartao(pg_temp.id('nu_cartao'), 'Nubank cartão', 20, 30, pg_temp.id('inst_nubank'), 'mastercard',
                            5000, pg_temp.id('nubank'), null);
select is(pg_temp.finais(pg_temp.id('nu_cartao')), '', 'sem finais, a lista fica vazia');

-- Uma operação de antes da mudança que gravou um final na tabela que saiu.
select pg_temp.passo();
reset role;
insert into public.historico (id, dono_id, tabela, registro_id, operacao, depois, autor, feito_em) overriding system value
values (-1, 'aaaaaaaa-0000-0000-0000-000000000001', 'cartao_final', gen_random_uuid(), 'INSERT',
        '{"final": "1111"}', 'voce', now() - interval '2 days');
set local role authenticated;
select is(public.bloqueio_do_desfazer(-1),
  'Os finais agora ficam no cadastro do cartão: esta operação, de antes da mudança, não se desfaz por aqui.',
  'a operação antiga que gravou um final avisa que não se desfaz mais');


-- Limite do cartão ------------------------------------------------------------------
insert into ids values ('latam', public.salvar_cartao(null, 'Latam', 25, 5));
-- Fecha dia 20: a compra de 05/01 é de uma fatura, a de 25/01 da seguinte.
select public.salvar_despesa(null, 300, '2027-01-05', 'credito', null, pg_temp.id('nu_cartao'));
select public.salvar_despesa(null, 200, '2027-01-25', 'credito', null, pg_temp.id('nu_cartao'));
select results_eq(
  $$select nome, limite, em_aberto, disponivel from public.limites_dos_cartoes() where nome in ('Latam', 'Nubank cartão')$$,
  $$values ('Latam', null::numeric, 0::numeric, null::numeric), ('Nubank cartão', 5000.00, 500.00, 4500.00)$$,
  'o disponível desconta tudo o que está em fatura sem pagar; sem limite, sem disponível');
select is((select sum(total) from public.faturas_a_pagar() where cartao_id = pg_temp.id('nu_cartao')),
  (select em_aberto from public.limites_dos_cartoes() where cartao_id = pg_temp.id('nu_cartao')),
  'o que está em aberto é o mesmo total das faturas a pagar');
select is((select count(distinct fatura_id) from public.movimento where tipo = 'saida' and cartao_id = pg_temp.id('nu_cartao')), 2::bigint,
  'as duas compras caíram em faturas diferentes');

select * from finish();
rollback;
