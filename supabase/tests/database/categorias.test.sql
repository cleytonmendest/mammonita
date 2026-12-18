-- Testes do cadastro de categorias (passo 1 do web). Rodam com `pnpm test:db`.
-- A tela grava direto na tabela; estes testes travam o que ela espera do banco.
begin;
create extension if not exists pgtap with schema extensions;
select plan(13);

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


-- Sem MFA verificado ----------------------------------------------------------
select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001', 'aal1');
set local role authenticated;
select throws_ok($$insert into public.categoria (nome, tipo) values ('Mercado', 'gasto')$$, '42501', null,
  'sem MFA verificado, não cria categoria');


-- Cadastro --------------------------------------------------------------------
select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001');
select lives_ok(
  $$insert into public.categoria (nome, tipo, orcamento_mensal) values ('Mercado', 'gasto', 1200),
                                                                     ('Lazer', 'gasto', null),
                                                                     ('Salário', 'entrada', null)$$,
  'cria categorias de gasto, com e sem orçamento, e de entrada');
select throws_ok($$insert into public.categoria (nome, tipo, orcamento_mensal) values ('Freela', 'entrada', 500)$$,
  '23514', null, 'categoria de entrada não tem orçamento');
select throws_ok($$insert into public.categoria (nome, tipo, orcamento_mensal) values ('Farmácia', 'gasto', -1)$$,
  '23514', null, 'orçamento negativo é recusado');
select throws_ok($$insert into public.categoria (nome, tipo) values ('Mercado', 'gasto')$$,
  '23505', null, 'nome repetido no mesmo tipo é recusado');
select lives_ok($$insert into public.categoria (nome, tipo) values ('Mercado', 'entrada')$$,
  'o mesmo nome pode existir em gasto e em entrada');
select is(
  (select autor::text from public.historico where tabela = 'categoria' and operacao = 'INSERT' limit 1),
  'voce', 'o cadastro entra no histórico como seu');


-- Edição e exclusão -----------------------------------------------------------
update public.categoria set nome = 'Supermercado', orcamento_mensal = null where nome = 'Mercado' and tipo = 'gasto';
select is((select orcamento_mensal from public.categoria where nome = 'Supermercado'), null::numeric,
  'renomeia e tira o orçamento');

insert into public.conta (nome, tipo) values ('Nubank conta', 'corrente');
insert into public.movimento (tipo, valor, data, conta_id, categoria_id)
  select 'entrada', 5000, current_date, c.id, k.id
  from public.conta c, public.categoria k where c.nome = 'Nubank conta' and k.nome = 'Salário';

select throws_ok($$delete from public.categoria where nome = 'Salário'$$, '23503', null,
  'categoria usada numa entrada não é excluída');
select throws_ok($$update public.categoria set tipo = 'gasto' where nome = 'Salário'$$, '23503', null,
  'categoria em uso não troca de tipo');
delete from public.categoria where nome = 'Lazer';
select is((select count(*) from public.categoria where nome = 'Lazer'), 0::bigint, 'categoria sem uso é excluída');


-- Outro usuário ---------------------------------------------------------------
select pg_temp.entrar('bbbbbbbb-0000-0000-0000-000000000002');
select is((select count(*) from public.categoria), 0::bigint, 'o familiar não vê as categorias do dono');
delete from public.categoria;
reset role;
select is((select count(*) from public.categoria where dono_id = 'aaaaaaaa-0000-0000-0000-000000000001'), 3::bigint,
  'o familiar não apaga as categorias do dono');

select * from finish();
rollback;
