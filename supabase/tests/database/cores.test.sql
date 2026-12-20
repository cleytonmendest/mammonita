-- Testes da cor fixa de categorias, contas e cartões (issue #33). Rodam com
-- `pnpm test:db`. As cores esperadas dos nomes são as mesmas de
-- lib/cores.test.ts: o banco e a tela fazem a mesma conta.
begin;
create extension if not exists pgtap with schema extensions;
select plan(20);

create function pg_temp.entrar(sub text) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub', sub, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  perform set_config('app.motivo', '', true);
end;
$$;

-- O histórico agrupa pela hora da transação: cada passo dá às linhas da
-- operação uma hora só delas.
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
  ('aaaaaaaa-0000-0000-0000-000000000001', 'dono@teste', '{"nome":"Dono"}'),
  ('bbbbbbbb-0000-0000-0000-000000000002', 'outro@teste', '{"nome":"Outro"}');


-- A conta da cor ---------------------------------------------------------------
select is(
  array[public.cor_do_nome('Mercado'), public.cor_do_nome('Alimentação fora'), public.cor_do_nome('Água'),
        public.cor_do_nome('Viagens'), public.cor_do_nome('Pets 🐶')],
  array['amber', 'orange', 'sky', 'emerald', 'violet'],
  'a cor do nome é a mesma da tela, com acento e com emoji');

select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001');
set local role authenticated;

select throws_ok($$select public.cor_sugerida('Mercado', '{}')$$, '42501', null,
  'quem está logado não chama a sugestão direto');


-- Categorias -------------------------------------------------------------------
-- Uma por vez, em ordem alfabética: cada uma recebe a cor do nome ou, ocupada,
-- a primeira livre. É a mesma lista de lib/cores.test.ts.
insert into public.categoria (nome, tipo) values ('Academia', 'gasto');
insert into public.categoria (nome, tipo) values ('Água', 'gasto');
insert into public.categoria (nome, tipo) values ('Escola', 'gasto');
insert into public.categoria (nome, tipo) values ('Farmácia', 'gasto');
insert into public.categoria (nome, tipo) values ('Lazer', 'gasto');
insert into public.categoria (nome, tipo) values ('Livros', 'gasto');
insert into public.categoria (nome, tipo) values ('Mercado', 'gasto');
insert into public.categoria (nome, tipo) values ('Presentes', 'gasto');
insert into public.categoria (nome, tipo) values ('Roupas', 'gasto');
insert into public.categoria (nome, tipo) values ('Viagens', 'gasto');
select pg_temp.passo();

select is(
  array(select nome || ':' || cor from public.categoria where tipo = 'gasto' order by nome collate "pt-BR-x-icu"),
  array['Academia:emerald', 'Água:sky', 'Escola:amber', 'Farmácia:violet', 'Lazer:orange', 'Livros:pink',
        'Mercado:teal', 'Presentes:indigo', 'Roupas:lime', 'Viagens:cyan'],
  'sem cor escolhida, cada categoria recebe a sugerida, sem repetir');

insert into public.categoria (nome, tipo, cor) values ('Pets', 'gasto', 'rose');
select pg_temp.passo();
select is((select cor::text from public.categoria where nome = 'Pets'), 'rose', 'a cor escolhida fica');

select throws_ok($$insert into public.categoria (nome, tipo, cor) values ('Bar', 'gasto', 'purple')$$,
  '23514', null, 'cor fora das 14 é recusada');
select throws_ok($$update public.categoria set cor = null where nome = 'Pets'$$,
  '23502', null, 'a categoria não fica sem cor');

insert into public.categoria (nome, tipo) values ('Mercado', 'entrada');
select pg_temp.passo();
select is((select cor::text from public.categoria where nome = 'Mercado' and tipo = 'entrada'), 'amber',
  'gastos e entradas são listas separadas: a entrada fica com a cor do nome');

update public.categoria set nome = 'Supermercado' where nome = 'Mercado' and tipo = 'gasto';
select pg_temp.passo();
select is((select cor::text from public.categoria where nome = 'Supermercado'), 'teal',
  'mudar o nome não muda a cor');

update public.categoria set cor = 'blue' where nome = 'Supermercado';
select pg_temp.passo();
select public.desfazer_operacao(pg_temp.ultima());
select pg_temp.passo();
select is((select cor::text from public.categoria where nome = 'Supermercado'), 'teal',
  'a troca de cor entra no histórico e se desfaz');


-- Contas -----------------------------------------------------------------------
select public.criar_conta('Banco A', 'corrente');
select pg_temp.passo();
select is((select cor::text from public.conta where nome = 'Banco A'), 'orange',
  'conta nova sem cor recebe a sugerida');

select public.criar_conta('Banco B', 'corrente', cor => 'blue');
select pg_temp.passo();
select is((select cor::text from public.conta where nome = 'Banco B'), 'blue', 'conta nova com a cor escolhida');

select public.editar_conta((select id from public.conta where nome = 'Banco A'), 'Banco A', 'corrente');
select pg_temp.passo();
select is((select cor::text from public.conta where nome = 'Banco A'), 'orange', 'editar sem cor mantém a cor');

select public.editar_conta((select id from public.conta where nome = 'Banco A'), 'Banco A', 'corrente', cor => 'lime');
select pg_temp.passo();
select is((select cor::text from public.conta where nome = 'Banco A'), 'lime', 'editar com cor troca a cor');

select public.desfazer_operacao(pg_temp.ultima());
select pg_temp.passo();
select is((select cor::text from public.conta where nome = 'Banco A'), 'orange', 'a troca de cor da conta se desfaz');


-- Cartões ----------------------------------------------------------------------
select public.salvar_cartao(null, 'Cartão A', 5, 12);
select pg_temp.passo();
select is((select cor::text from public.cartao where nome = 'Cartão A'), 'violet', 'cartão novo sem cor recebe a cor do nome');

select public.salvar_cartao(null, 'Carteira', 5, 12);
select pg_temp.passo();
select is((select cor::text from public.cartao where nome = 'Carteira'), 'sky',
  'com a cor do nome em uso por outro cartão, recebe a primeira livre');

select public.salvar_cartao((select id from public.cartao where nome = 'Carteira'), 'Carteira', 5, 12, cor => 'fuchsia');
select pg_temp.passo();
select is((select cor::text from public.cartao where nome = 'Carteira'), 'fuchsia', 'editar o cartão com cor troca a cor');

select public.salvar_cartao((select id from public.cartao where nome = 'Carteira'), 'Carteira', 6, 13);
select pg_temp.passo();
select is((select cor::text from public.cartao where nome = 'Carteira'), 'fuchsia', 'editar o cartão sem cor mantém a cor');

select public.salvar_cartao(null, 'Cartão B', 5, 12);
select pg_temp.passo();
select is((select cor::text from public.cartao where nome = 'Cartão B'), 'orange',
  'contas e cartões são listas separadas: a cor da conta Banco A não conta para o cartão');


-- Outro dono -------------------------------------------------------------------
select pg_temp.entrar('bbbbbbbb-0000-0000-0000-000000000002');
insert into public.categoria (nome, tipo) values ('Mercado', 'gasto');
select is((select cor::text from public.categoria where nome = 'Mercado' and tipo = 'gasto'), 'amber',
  'as cores de outra pessoa não contam: a categoria fica com a cor do nome');

select * from finish();
rollback;
