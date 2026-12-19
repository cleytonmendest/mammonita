-- Testes do cadastro de contas e cartões (fase 3a; cartão em tabela própria). Rodam com `pnpm test:db`.
begin;
create extension if not exists pgtap with schema extensions;
select plan(29);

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

-- Ids criados nos passos, para os seguintes.
create temp table ids (nome text primary key, id uuid);
grant all on ids to authenticated;


-- Sem MFA verificado ----------------------------------------------------------
select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001', 'aal1');
set local role authenticated;
select throws_ok($$select public.criar_conta('Nubank conta', 'corrente')$$, '42501', null,
  'sem MFA verificado, não cria conta');


-- Conta corrente com saldo inicial --------------------------------------------
select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001');
insert into public.instituicao (nome) values ('Nubank'), ('Itaú'), ('iFood Benefícios');
insert into ids select 'nubank', id from public.instituicao where nome = 'Nubank';
insert into ids select 'itau', id from public.instituicao where nome = 'Itaú';
insert into ids select 'ifood', id from public.instituicao where nome = 'iFood Benefícios';

select throws_ok($$select public.criar_conta('  ', 'corrente')$$, '22023', 'Dê um nome à conta',
  'nome vazio é recusado');

insert into ids values ('nubank_conta',
  public.criar_conta('  Nubank conta ', 'corrente', (select id from ids where nome = 'nubank'),
                     saldo_inicial => 1234.56));
select is((select nome from public.conta where id = (select id from ids where nome = 'nubank_conta')),
  'Nubank conta', 'o nome é gravado sem espaços nas pontas');
select results_eq(
  $$select tipo::text, valor, descricao, motivo is not null
      from public.movimento where conta_id = (select id from ids where nome = 'nubank_conta')$$,
  $$values ('ajuste', 1234.56::numeric, 'Saldo inicial', true)$$,
  'o saldo inicial vira um movimento de ajuste, com motivo (regra 30)');
select is((select data from public.movimento where conta_id = (select id from ids where nome = 'nubank_conta')),
  (now() at time zone 'America/Sao_Paulo')::date, 'o ajuste tem a data de hoje em São Paulo');
select is((select conta_principal_id from public.usuario),
  (select id from ids where nome = 'nubank_conta'), 'a primeira corrente vira a conta principal');

insert into ids values ('itau_conta',
  public.criar_conta('Itaú conta', 'corrente', (select id from ids where nome = 'itau')));
select is((select count(*) from public.movimento where conta_id = (select id from ids where nome = 'itau_conta')),
  0::bigint, 'sem saldo inicial, não cria movimento');
select is((select conta_principal_id from public.usuario),
  (select id from ids where nome = 'nubank_conta'), 'a segunda corrente não troca a principal');

select throws_ok($$select public.criar_conta('Nubank conta', 'corrente')$$, '23505', null,
  'dois cadastros com o mesmo nome são recusados');


-- Cartão de crédito: tabela própria, sem saldo ---------------------------------
select throws_ok($$select public.criar_conta('Latam Pass', 'cartao')$$, '22P02', null,
  'cartão de crédito não é tipo de conta');
select throws_ok($$insert into public.cartao (nome) values ('Latam Pass')$$, '23502', null,
  'cartão sem dia de fechamento e vencimento é recusado');
select throws_ok($$insert into public.cartao (nome, dia_fechamento, dia_vencimento) values ('Latam Pass', 32, 5)$$,
  '23514', null, 'o dia de fechamento vai de 1 a 31');
insert into public.cartao (nome, instituicao_id, dia_fechamento, dia_vencimento, conta_pagadora_id)
values ('Latam Pass', (select id from ids where nome = 'itau'), 25, 5, (select id from ids where nome = 'itau_conta'));
insert into ids select 'latam', id from public.cartao where nome = 'Latam Pass';
select results_eq(
  $$select dia_fechamento, dia_vencimento, conta_pagadora_id
      from public.cartao where id = (select id from ids where nome = 'latam')$$,
  $$select 25::smallint, 5::smallint, (select id from ids where nome = 'itau_conta')$$,
  'o cartão guarda os dias e a conta que paga a fatura (regra 11)');
select throws_ok(
  format($$insert into public.cartao (nome, dia_fechamento, dia_vencimento, conta_pagadora_id) values ('Nubank cartão', 3, 10, %L)$$,
         (select id from ids where nome = 'latam')),
  '23503', null, 'a fatura não pode ser paga por outro cartão');


-- Poupança e dinheiro ----------------------------------------------------------
insert into ids values ('alimentacao',
  public.criar_conta('Reserva', 'poupanca', (select id from ids where nome = 'nubank'),
                     saldo_inicial => 500));
insert into ids values ('carteira', public.criar_conta('Carteira', 'dinheiro', saldo_inicial => 50));
select is((select count(*) from public.movimento where tipo = 'ajuste'), 3::bigint,
  'poupança e dinheiro também recebem saldo inicial');
select is((select conta_principal_id from public.usuario),
  (select id from ids where nome = 'nubank_conta'), 'só corrente vira principal');
select throws_ok(
  format($$insert into public.cartao (nome, dia_fechamento, dia_vencimento, conta_pagadora_id) values ('Nubank cartão', 3, 10, %L)$$,
         (select id from ids where nome = 'alimentacao')),
  '23503', null, 'a fatura só é paga por conta corrente');


-- Finais de cartão: do cartão de crédito ou do cartão de débito da conta --------
insert into public.cartao_final (cartao_id, final, descricao)
values ((select id from ids where nome = 'latam'), '1234', 'virtual');
select throws_ok(
  format($$insert into public.cartao_final (cartao_id, final) values (%L, '12345')$$,
         (select id from ids where nome = 'latam')),
  '22001', null, 'final com mais de 4 dígitos é recusado');
select throws_ok(
  format($$insert into public.cartao_final (cartao_id, final) values (%L, '12a4')$$,
         (select id from ids where nome = 'latam')),
  '23514', null, 'final só com dígitos');
select throws_ok(
  format($$insert into public.cartao_final (cartao_id, final) values (%L, '1234')$$,
         (select id from ids where nome = 'latam')),
  '23505', null, 'o mesmo final não se repete no cartão');
select lives_ok(
  format($$insert into public.cartao_final (conta_id, final, descricao) values (%L, '1234', 'débito')$$,
         (select id from ids where nome = 'nubank_conta')),
  'a conta guarda o final do cartão de débito dela');
select throws_ok(
  format($$insert into public.cartao_final (conta_id, cartao_id, final) values (%L, %L, '5678')$$,
         (select id from ids where nome = 'nubank_conta'), (select id from ids where nome = 'latam')),
  '23514', null, 'o final é de um cartão ou de uma conta, não dos dois');
select throws_ok($$insert into public.cartao_final (final) values ('5678')$$,
  '23514', null, 'o final é de um cartão ou de uma conta');


-- Histórico e o familiar -------------------------------------------------------
select is(
  (select array_agg(distinct autor::text) from public.historico where tabela in ('conta', 'cartao', 'movimento')),
  array['voce'], 'o histórico registra você como autor');

select pg_temp.entrar('bbbbbbbb-0000-0000-0000-000000000002');
select is((select count(*) from public.conta), 0::bigint, 'o familiar não vê as contas do dono');
select is((select count(*) from public.cartao), 0::bigint, 'o familiar não vê os cartões do dono');
select throws_ok(
  format($$insert into public.cartao (nome, dia_fechamento, dia_vencimento, conta_pagadora_id) values ('Cartão alheio', 3, 10, %L)$$,
         (select id from ids where nome = 'itau_conta')),
  '23503', null, 'o familiar não usa a conta do dono como pagadora');
reset role;

select is(
  has_function_privilege('anon', 'public.criar_conta(text, public.tipo_conta, uuid, numeric, numeric, boolean)', 'execute'),
  false, 'a chave pública não cria conta');
select is(has_table_privilege('anon', 'public.cartao', 'select'), false, 'a chave pública não lê cartão');

select * from finish();
rollback;
