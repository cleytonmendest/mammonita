-- Testes das contas do painel: saldos, orçamento do mês, fluxo de caixa e
-- faturas a pagar (regras 13, 14 e 29, passo 7 do web). Rodam com `pnpm test:db`.
begin;
create extension if not exists pgtap with schema extensions;

-- Cartão de crédito para os testes: tabela própria, sem saldo.
create function pg_temp.cartao(nome text, fecha int, vence int, pagadora uuid default null,
                                instituicao uuid default null) returns uuid
language sql as $$
  insert into public.cartao (nome, dia_fechamento, dia_vencimento, conta_pagadora_id, instituicao_id)
  values (nome, fecha, vence, pagadora, instituicao) returning id
$$;
select plan(16);

-- O dia de hoje fica fixo em 10/01/2027 (só nesta transação).
create or replace function public.hoje() returns date language sql stable set search_path = ''
as $$ select '2027-01-10'::date $$;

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

select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001');
set local role authenticated;
insert into ids values
  -- O saldo inicial entra como ajuste na data real de hoje, antes de 10/01/2027.
  ('nubank', public.criar_conta('Nubank conta', 'corrente', saldo_inicial => 1000)),   -- vira a principal
  ('itau', public.criar_conta('Itaú conta', 'corrente', cheque_especial => 500)),
  ('vr', public.criar_conta('VR', 'corrente')),
  ('carteira', public.criar_conta('Carteira', 'dinheiro')),
  ('latam', pg_temp.cartao('Latam', 25, 5)),
  ('antiga', public.criar_conta('Antiga', 'corrente')),
  ('reserva', public.criar_conta('Reserva', 'corrente', saldo_inicial => 300));
update public.conta set arquivada = true where id in (pg_temp.id('antiga'), pg_temp.id('reserva'));
insert into public.categoria (nome, tipo, orcamento_mensal) values
  ('Mercado', 'gasto', 1000), ('Casa', 'gasto', 2000), ('Lazer', 'gasto', null), ('Salário', 'entrada', null);
insert into ids select lower(nome), id from public.categoria where nome in ('Mercado', 'Casa', 'Lazer');
insert into ids select 'salario', id from public.categoria where nome = 'Salário';

-- Despesas -----------------------------------------------------------------------------
insert into ids values
  ('feira', public.salvar_despesa(null, 100, '2027-01-05', 'debito', pg_temp.id('nubank'), null, pg_temp.id('mercado'))),
  -- Fecha dia 25 e vence dia 5: a compra de 20/12 é da fatura de janeiro.
  ('presente', public.salvar_despesa(null, 300, '2026-12-20', 'credito', null, pg_temp.id('latam'), pg_temp.id('mercado'))),
  -- E a de 08/01, da fatura de fevereiro.
  ('compra', public.salvar_despesa(null, 200, '2027-01-08', 'credito', null, pg_temp.id('latam'), pg_temp.id('mercado'))),
  ('almoco', public.salvar_despesa(null, 40, '2027-01-04', 'debito', pg_temp.id('vr'), null, pg_temp.id('mercado'))),
  ('conserto', public.salvar_despesa(null, 500, '2027-01-03', 'boleto', null, null, pg_temp.id('casa'))),        -- a pagar
  ('padaria', public.salvar_despesa(null, 50, '2027-01-02', 'debito', pg_temp.id('nubank'))),             -- sem categoria
  ('cinema', public.salvar_despesa(null, 80, '2026-12-28', 'debito', pg_temp.id('nubank'), null, pg_temp.id('lazer')));
-- Estorno no débito, em janeiro, e no crédito, que entra na fatura aberta em 09/01: a de fevereiro.
select public.salvar_estorno(null, pg_temp.id('feira'), 30, '2027-01-09');
select public.salvar_estorno(null, pg_temp.id('presente'), 20, '2027-01-09');
-- Contas fixas: as previstas de janeiro a dezembro, de saída e de entrada.
insert into ids values
  ('aluguel', public.salvar_conta_fixa(null, 'Aluguel', 'saida', 2000, 15, pg_temp.id('casa'), 'boleto')),
  ('emprego', public.salvar_conta_fixa(null, 'Salário', 'entrada', 5000, 20, pg_temp.id('salario')));

-- Movimentos -----------------------------------------------------------------------------
select public.salvar_movimento(null, 'entrada', 5000, '2027-01-05', pg_temp.id('nubank'), null, pg_temp.id('salario'));
select public.salvar_movimento(null, 'entrada', 600, '2027-01-02', pg_temp.id('vr'));
select public.salvar_movimento(null, 'transferencia', 200, '2027-01-06', pg_temp.id('nubank'), pg_temp.id('itau'));
select public.salvar_movimento(null, 'transferencia', 100, '2027-01-07', pg_temp.id('nubank'), pg_temp.id('carteira'));
select public.salvar_movimento(null, 'ajuste', 50, '2027-01-06', pg_temp.id('itau'), motivo => 'Conferi o extrato');
select public.salvar_movimento(null, 'entrada', 10, '2027-01-20', pg_temp.id('itau'));   -- data futura


-- Faturas a pagar ------------------------------------------------------------------------
select results_eq(
  $$select cartao, mes_referencia, vencimento, status::text, total from public.faturas_a_pagar()$$,
  $$values ('Latam', '2027-01-01'::date, '2027-01-05'::date, 'aberta', 300.00),
           ('Latam', '2027-02-01'::date, '2027-02-05'::date, 'aberta', 180.00)$$,
  'as faturas não pagas vêm pelo vencimento, com o total já descontado o estorno');

select public.pagar_fatura(f.fatura_id, pg_temp.id('nubank'), '2027-01-05')
  from public.faturas_a_pagar() f where f.mes_referencia = '2027-01-01';
select results_eq(
  $$select mes_referencia, total from public.faturas_a_pagar()$$,
  $$values ('2027-02-01'::date, 180.00)$$,
  'a fatura paga sai da lista');


-- Saldos ---------------------------------------------------------------------------------
-- Nubank: 1000 - 100 + 30 - 50 - 80 + 5000 - 200 - 100 - 300 (fatura).
select results_eq(
  $$select nome, tipo::text, arquivada, saldo, cheque_especial, disponivel from public.saldos()$$,
  $$values ('Carteira', 'dinheiro', false, 100.00, 0.00, 100.00),
           ('Itaú conta', 'corrente', false, 250.00, 500.00, 750.00),
           ('Nubank conta', 'corrente', false, 5200.00, 0.00, 5200.00),
           ('Reserva', 'corrente', true, 300.00, 0.00, 300.00),
           ('VR', 'corrente', false, 560.00, 0.00, 560.00)$$,
  'o saldo soma os movimentos realizados até hoje, e o disponível soma o cheque especial; cartão e arquivada zerada ficam de fora');


-- Orçamento ------------------------------------------------------------------------------
-- Mercado: 100 - 30 (estorno) + 300 (fatura de janeiro) + 40 (débito no VR).
select results_eq(
  $$select nome, orcamento, gasto, previsto from public.orcamento_do_mes('2027-01-01')$$,
  $$values ('Casa', 2000.00, 500.00, 2000.00),
           ('Lazer', null, 0, 0),
           ('Mercado', 1000.00, 410.00, 0),
           (null, null, 50.00, 0)$$,
  'janeiro: crédito pelo mês da fatura, boleto a pagar no gasto, prevista à parte e uma linha sem categoria');
select results_eq(
  $$select nome, gasto from public.orcamento_do_mes('2027-01-17')$$,
  $$select nome, gasto from public.orcamento_do_mes('2027-01-01')$$,
  'qualquer dia do mês vale pelo mês');
select results_eq(
  $$select nome, gasto, previsto from public.orcamento_do_mes('2027-02-01')$$,
  $$values ('Casa', 0::numeric, 2000.00), ('Lazer', 0, 0), ('Mercado', 180.00, 0)$$,
  'fevereiro: a compra de 08/01 no crédito, já descontado o estorno que caiu nessa fatura, e a prevista do aluguel à parte; sem linha sem categoria');
select results_eq(
  $$select nome, gasto from public.orcamento_do_mes('2026-12-01')$$,
  $$values ('Casa', 0::numeric), ('Lazer', 80.00), ('Mercado', 0)$$,
  'dezembro: o débito pela data da compra; o crédito de 20/12 não conta aqui');

-- Confirmar a prevista leva o valor do previsto para o gasto.
select public.salvar_despesa((select id from public.movimento
                               where tipo = 'saida' and conta_fixa_id = pg_temp.id('aluguel') and mes_conta_fixa = '2027-01-01'),
                             1950, '2027-01-10', 'boleto', null, null, pg_temp.id('casa'), 'Aluguel');
select results_eq(
  $$select gasto, previsto from public.orcamento_do_mes('2027-01-01') where nome = 'Casa'$$,
  $$values (2450.00, 0::numeric)$$,
  'confirmada, a prevista sai do previsto e entra no gasto com o valor real');


-- Fluxo de caixa -------------------------------------------------------------------------
-- Entradas: 5000 + 600 + 10 (data futura). Saídas: 100 + 50 + 40 + 300 (fatura).
select results_eq(
  $$select * from public.fluxo_do_mes('2027-01-01')$$,
  $$values (5610.00, 490.00, 30.00, 5150.00)$$,
  'janeiro: transferência, ajuste e entrada prevista ficam de fora; o estorno soma no resultado');
select results_eq(
  $$select * from public.fluxo_do_mes('2026-12-15')$$,
  $$values (0::numeric, 80.00, 0::numeric, -80.00)$$,
  'dezembro: o saldo inicial é ajuste e não entra no fluxo');


-- Outro usuário e login sem MFA ---------------------------------------------------------
select pg_temp.entrar('bbbbbbbb-0000-0000-0000-000000000002');
select is((select count(*) from public.saldos()), 0::bigint, 'outro usuário não vê os saldos do dono');
select is((select count(*) from public.orcamento_do_mes('2027-01-01')), 0::bigint, 'nem o orçamento');
select results_eq($$select * from public.fluxo_do_mes('2027-01-01')$$, $$values (0::numeric, 0::numeric, 0::numeric, 0::numeric)$$,
                  'nem o fluxo');
select is((select count(*) from public.faturas_a_pagar()), 0::bigint, 'nem as faturas');

select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001', 'aal1');
select is((select count(*) from public.saldos()), 0::bigint, 'sem MFA verificado, o banco não entrega nada');
reset role;

select is(
  array(select p.proname::text from pg_proc p
         where p.pronamespace = 'public'::regnamespace
           and p.proname in ('saldos', 'orcamento_do_mes', 'fluxo_do_mes', 'faturas_a_pagar')
           and has_function_privilege('anon', p.oid, 'execute')),
  '{}'::text[],
  'quem não está logado não executa nenhuma das funções do painel');

select * from finish();
rollback;
