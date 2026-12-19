-- Testes do lançamento de despesas (passo 2 do web). Rodam com `pnpm test:db`.
begin;
create extension if not exists pgtap with schema extensions;

-- Cartão de crédito para os testes: tabela própria, sem saldo.
create function pg_temp.cartao(nome text, fecha int, vence int, pagadora uuid default null,
                                instituicao uuid default null) returns uuid
language sql as $$
  insert into public.cartao (nome, dia_fechamento, dia_vencimento, conta_pagadora_id, instituicao_id)
  values (nome, fecha, vence, pagadora, instituicao) returning id
$$;
select plan(40);

create function pg_temp.entrar(sub text, aal text default 'aal2') returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub', sub, 'role', 'authenticated', 'aal', aal)::text, true);
  perform set_config('app.motivo', '', true);
end;
$$;

insert into auth.users (id, email, raw_user_meta_data) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'dono@teste', '{"nome":"Dono"}'),
  ('bbbbbbbb-0000-0000-0000-000000000002', 'familia@teste', '{"nome":"Familiar"}');

create temp table ids (nome text primary key, id uuid);
grant all on ids to authenticated;
create function pg_temp.id(n text) returns uuid language sql as $$ select id from ids where nome = n $$;


-- Sem MFA verificado ----------------------------------------------------------
select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001', 'aal1');
set local role authenticated;
select throws_ok(
  $$select public.salvar_despesa(null, 10, '2026-12-10', 'pix', gen_random_uuid())$$,
  '42501', null, 'sem MFA verificado, não lança despesa');


-- Cadastros -------------------------------------------------------------------
select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001');
insert into ids values
  ('nubank', public.criar_conta('Nubank conta', 'corrente')),   -- vira a principal
  ('itau', public.criar_conta('Itaú conta', 'corrente')),
  ('latam', pg_temp.cartao('Latam', 25, 5)),
  ('fecha31', pg_temp.cartao('Fecha 31', 31, 10)),
  ('carteira', public.criar_conta('Carteira', 'dinheiro'));
insert into public.categoria (nome, tipo) values ('Mercado', 'gasto');
insert into ids select 'mercado', id from public.categoria where nome = 'Mercado';


-- Formas que nascem pagas (regras 3 e 5) --------------------------------------
insert into ids values ('livre', public.salvar_despesa(null, 50, '2026-12-10', 'nenhuma', null, null, pg_temp.id('mercado'),
                                                       null, '  Padaria  '));
select is((select (conta_id, status, estabelecimento)::text from public.movimento where id = pg_temp.id('livre')),
          (pg_temp.id('nubank'), 'realizada', 'Padaria')::text,
          'sem forma: sai da conta principal, nasce paga e o texto vem sem espaços sobrando');
select is((select (tipo, valor, data, conta_id, coalesce(estabelecimento, descricao))::text
             from public.movimento where id = pg_temp.id('livre')),
          ('saida', 50.00, '2026-12-10', pg_temp.id('nubank'), 'Padaria')::text,
          'sem forma: o movimento de saída sai da principal na data da compra');

insert into ids values ('pix', public.salvar_despesa(null, 30, '2026-12-11', 'pix', pg_temp.id('itau')));
select is((select (conta_id, status)::text from public.movimento where id = pg_temp.id('pix')),
          (pg_temp.id('itau'), 'realizada')::text, 'Pix nasce paga na conta escolhida');
select is((select (m.tipo, s.saldo)::text from public.movimento m, public.saldos() s
            where m.id = pg_temp.id('pix') and s.conta_id = pg_temp.id('itau')),
          ('saida', -30.00)::text, 'Pix é um movimento de saída e tira o valor da conta');

insert into ids values ('dinheiro', public.salvar_despesa(null, 12, '2026-12-11', 'dinheiro', pg_temp.id('carteira')));
select is((select conta_id from public.movimento where id = pg_temp.id('dinheiro')), pg_temp.id('carteira'),
          'dinheiro sai da conta do tipo dinheiro');

select throws_ok($$select public.salvar_despesa(null, 30, '2026-12-11', 'debito')$$, '22023', 'Escolha a conta',
                 'débito sem conta é recusado');
select throws_ok(format($$select public.salvar_despesa(null, 30, '2026-12-11', 'debito', %L)$$, pg_temp.id('latam')),
                 '23503', null, 'débito num cartão de crédito é recusado');
select throws_ok($$select public.salvar_despesa(null, 0, '2026-12-11', 'pix', null)$$, '22023',
                 'O valor precisa ser maior que zero', 'valor zero é recusado');


-- Boleto (regra 5) ------------------------------------------------------------
insert into ids values ('boleto', public.salvar_despesa(null, 200, '2026-12-05', 'boleto'));
select is((select (status, conta_id)::text from public.movimento where id = pg_temp.id('boleto')),
          ('a_pagar', null::uuid)::text, 'boleto sem pagamento fica a pagar, sem conta');
-- O dinheiro só se move no movimento realizado e com conta.
select is((select count(*) from public.movimento
            where id = pg_temp.id('boleto') and status = 'realizada' and conta_id is not null), 0::bigint,
          'boleto a pagar não move dinheiro');
select throws_ok(format($$select public.salvar_despesa(%L, 200, '2026-12-05', 'boleto', null, null, null, null, null, '2026-12-15')$$,
                        pg_temp.id('boleto')),
                 '22023', 'Escolha a conta que pagou o boleto', 'boleto pago precisa da conta');
select public.salvar_despesa(pg_temp.id('boleto'), 200, '2026-12-05', 'boleto', pg_temp.id('itau'), null, null, null, null, '2026-12-15');
select is((select status::text from public.movimento where id = pg_temp.id('boleto')), 'realizada', 'boleto pago vira paga');
select is((select (data_pagamento, conta_id)::text from public.movimento where id = pg_temp.id('boleto')),
          ('2026-12-15'::date, pg_temp.id('itau'))::text, 'o dinheiro do boleto sai na data do pagamento');


-- Crédito e fatura (regras 6 e 13) --------------------------------------------
-- Latam fecha dia 25 e vence dia 5.
insert into ids values ('c20', public.salvar_despesa(null, 100, '2026-12-20', 'credito', null, pg_temp.id('latam')));
select is((select (f.mes_referencia, f.data_fechamento, f.vencimento, f.status)::text
             from public.movimento d join public.fatura f on f.id = d.fatura_id where d.id = pg_temp.id('c20')),
          ('2027-01-01'::date, '2026-12-25'::date, '2027-01-05'::date, 'aberta')::text,
          'compra antes do fechamento cria a fatura que fecha no dia 25 e conta em janeiro');
select is((select status::text from public.movimento where id = pg_temp.id('c20')), 'na_fatura', 'crédito fica na fatura');
select is((select count(*) from public.movimento
            where id = pg_temp.id('c20') and status = 'realizada' and conta_id is not null), 0::bigint,
          'crédito não tira dinheiro de conta na compra: só o pagamento da fatura tira (regra 1)');

insert into ids values ('c24', public.salvar_despesa(null, 10, '2026-12-24', 'credito', null, pg_temp.id('latam')));
select is((select fatura_id from public.movimento where id = pg_temp.id('c24')),
          (select fatura_id from public.movimento where id = pg_temp.id('c20')), 'outra compra do período usa a mesma fatura');

insert into ids values ('c25', public.salvar_despesa(null, 10, '2026-12-25', 'credito', null, pg_temp.id('latam')));
select is((select f.mes_referencia from public.movimento d join public.fatura f on f.id = d.fatura_id where d.id = pg_temp.id('c25')),
          '2027-02-01'::date, 'compra no próprio dia do fechamento vai para a fatura seguinte');

-- O banco adiou o fechamento de janeiro para o dia 28 (feriado).
update public.fatura set data_fechamento = '2026-12-28' where cartao_id = pg_temp.id('latam') and mes_referencia = '2027-01-01';
insert into ids values ('c26', public.salvar_despesa(null, 10, '2026-12-26', 'credito', null, pg_temp.id('latam')));
select is((select f.mes_referencia from public.movimento d join public.fatura f on f.id = d.fatura_id where d.id = pg_temp.id('c26')),
          '2027-01-01'::date, 'vale a data real: compra antes do fechamento adiado fica na fatura de janeiro');
insert into ids values ('c28', public.salvar_despesa(null, 10, '2026-12-28', 'credito', null, pg_temp.id('latam')));
select is((select f.mes_referencia from public.movimento d join public.fatura f on f.id = d.fatura_id where d.id = pg_temp.id('c28')),
          '2027-02-01'::date, 'compra no fechamento adiado vai para a fatura seguinte');
select is((select count(*) from public.fatura where cartao_id = pg_temp.id('latam')), 2::bigint,
          'nenhuma fatura repetida');

insert into ids values ('fev', public.salvar_despesa(null, 10, '2027-02-15', 'credito', null, pg_temp.id('fecha31')));
select is((select (f.data_fechamento, f.vencimento, f.mes_referencia)::text
             from public.movimento d join public.fatura f on f.id = d.fatura_id where d.id = pg_temp.id('fev')),
          ('2027-02-28'::date, '2027-03-10'::date, '2027-03-01'::date)::text,
          'dia 31 em fevereiro vira o último dia do mês');

select throws_ok(format($$select public.salvar_despesa(null, 10, '2026-12-20', 'credito', null, %L)$$, pg_temp.id('itau')),
                 'P0002', 'Cartão não encontrado', 'crédito numa conta corrente é recusado');


-- Edição ----------------------------------------------------------------------
select public.salvar_despesa(pg_temp.id('pix'), 30, '2026-12-11', 'credito', null, pg_temp.id('latam'));
select is((select (status, conta_id, cartao_id)::text from public.movimento where id = pg_temp.id('pix')),
          ('na_fatura', null::uuid, pg_temp.id('latam'))::text, 'Pix trocado para crédito vai para a fatura do cartão');
select is((select count(*) from public.movimento
            where id = pg_temp.id('pix') and status = 'realizada' and conta_id is not null), 0::bigint,
          'e a saída da conta some');

select public.salvar_despesa(pg_temp.id('pix'), 45, '2026-12-12', 'debito', pg_temp.id('nubank'));
select is((select (status, fatura_id)::text from public.movimento where id = pg_temp.id('pix')),
          ('realizada', null::uuid)::text, 'crédito trocado para débito sai da fatura e fica paga');
select is((select (valor, data, conta_id)::text from public.movimento where id = pg_temp.id('pix')),
          (45.00, '2026-12-12'::date, pg_temp.id('nubank'))::text, 'e ganha o movimento com o valor e a data novos');

-- Fatura trocada à mão (regra 6) fica quando o cartão e a data não mudam.
update public.movimento
   set fatura_id = (select id from public.fatura where cartao_id = pg_temp.id('latam') and mes_referencia = '2027-02-01')
 where id = pg_temp.id('c20');
select public.salvar_despesa(pg_temp.id('c20'), 120, '2026-12-20', 'credito', null, pg_temp.id('latam'));
select is((select f.mes_referencia from public.movimento d join public.fatura f on f.id = d.fatura_id where d.id = pg_temp.id('c20')),
          '2027-02-01'::date, 'editar o valor mantém a fatura escolhida à mão');
select public.salvar_despesa(pg_temp.id('c20'), 120, '2026-12-21', 'credito', null, pg_temp.id('latam'));
select is((select f.mes_referencia from public.movimento d join public.fatura f on f.id = d.fatura_id where d.id = pg_temp.id('c20')),
          '2027-01-01'::date, 'mudar a data recalcula a fatura');

-- Estorno é do passo 3 e não se edita nem se exclui por aqui.
insert into public.movimento (tipo, valor, data, forma, conta_id, status, estorno_de)
values ('estorno', 5, '2026-12-13', 'pix', pg_temp.id('itau'), 'realizada', pg_temp.id('livre'));
insert into ids select 'estorno', id from public.movimento where estorno_de = pg_temp.id('livre');
select throws_ok(format($$select public.salvar_despesa(%L, 5, '2026-12-13', 'pix', %L)$$, pg_temp.id('estorno'), pg_temp.id('itau')),
                 '22023', 'Estorno não se edita por aqui', 'estorno não se edita como despesa');


-- Exclusão --------------------------------------------------------------------
select throws_ok(format($$select public.excluir_despesa(%L)$$, pg_temp.id('livre')), '23503', null,
                 'despesa com estorno ligado não é excluída');
select public.excluir_despesa(pg_temp.id('dinheiro'));
select is((select count(*) from public.movimento where id = pg_temp.id('dinheiro')), 0::bigint, 'exclui a despesa');
select is((select saldo from public.saldos() where conta_id = pg_temp.id('carteira')), 0.00,
          'e a saída dela deixa a conta');
select is((select autor::text from public.historico
            where tabela = 'movimento' and registro_id = pg_temp.id('dinheiro') and operacao = 'DELETE'), 'voce',
          'a exclusão fica no histórico como sua');


-- Outro usuário ---------------------------------------------------------------
select pg_temp.entrar('bbbbbbbb-0000-0000-0000-000000000002');
select is((select count(*) from public.movimento), 0::bigint, 'o familiar não vê as despesas do dono');
select throws_ok(format($$select public.salvar_despesa(%L, 1, '2026-12-11', 'pix', %L)$$, pg_temp.id('c24'), pg_temp.id('itau')),
                 'P0002', 'Despesa não encontrada', 'o familiar não edita despesa do dono');
select throws_ok(format($$select public.excluir_despesa(%L)$$, pg_temp.id('c24')),
                 'P0002', 'Despesa não encontrada', 'o familiar não exclui despesa do dono');
select throws_ok(format($$select public.salvar_despesa(null, 1, '2026-12-11', 'pix', %L)$$, pg_temp.id('itau')),
                 '23503', null, 'o familiar não lança na conta do dono');
reset role;

select is(
  has_function_privilege('anon', 'public.salvar_despesa(uuid, numeric, date, public.forma_pagamento, uuid, uuid, uuid, text, text, date)', 'execute'),
  false, 'a chave pública não lança despesa');

select * from finish();
rollback;
