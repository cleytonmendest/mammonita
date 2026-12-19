-- Testes da fase 2: sem MFA verificado (aal2), o login do app não lê nem grava
-- dado. O token OAuth do Claude não depende do aal: só entra com a sessão
-- liberada pelo app (claude.test.sql). Rodam com `pnpm test:db`.
begin;
create extension if not exists pgtap with schema extensions;
select plan(16);

create function pg_temp.entrar(sub text, cliente text default null, aal text default 'aal2') returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    (jsonb_build_object('sub', sub, 'role', 'authenticated')
     || case when aal is null then '{}'::jsonb else jsonb_build_object('aal', aal) end
     || case when cliente is null then '{}'::jsonb
             else jsonb_build_object('client_id', cliente) end)::text,
    true);
  perform set_config('app.motivo', '', true);
end;
$$;

-- Dono com acesso à IA e uma instituição cadastrada, criados como administrador.
insert into auth.users (id, email, raw_user_meta_data) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'dono@teste', '{"nome":"Dono"}');
update public.usuario set acesso_ia = true where id = 'aaaaaaaa-0000-0000-0000-000000000001';
insert into public.instituicao (dono_id, nome) values ('aaaaaaaa-0000-0000-0000-000000000001', 'Nubank');


-- Login do app só com senha (aal1) -------------------------------------------
select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001', null, 'aal1');
set local role authenticated;

select is(public.pode_acessar(), false, 'aal1: pode_acessar() nega');
select is((select count(*) from public.instituicao), 0::bigint, 'aal1: não vê os próprios dados');
select is((select count(*) from public.usuario), 0::bigint, 'aal1: não vê o próprio perfil');
select is((select count(*) from public.historico), 0::bigint, 'aal1: não vê o histórico');
select throws_ok($$insert into public.instituicao (nome) values ('Itaú')$$,
  '42501', null, 'aal1: não grava');
select lives_ok($$update public.instituicao set nome = 'Trocado'$$,
  'aal1: update não acha linha nenhuma (conferido no fim)');


-- Token sem o claim aal (conta como aal1) ------------------------------------
select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001', null, null);

select is(public.pode_acessar(), false, 'sem aal: pode_acessar() nega');
select is((select count(*) from public.instituicao), 0::bigint, 'sem aal: não vê os próprios dados');


-- Token OAuth do Claude sem sessão liberada, mesmo com acesso_ia -------------
select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001', 'cliente-claude', 'aal1');

select is(public.pode_acessar(), false, 'OAuth sem sessão liberada: pode_acessar() nega mesmo com acesso_ia');
select is((select count(*) from public.instituicao), 0::bigint, 'OAuth sem sessão liberada: não vê nada');
select throws_ok($$insert into public.instituicao (nome) values ('Itaú')$$,
  '42501', null, 'OAuth sem sessão liberada: não grava');


-- Com MFA verificado (aal2) ---------------------------------------------------
select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001', null, 'aal2');

select is(public.pode_acessar(), true, 'aal2: pode_acessar() libera');
select is((select count(*) from public.instituicao), 1::bigint, 'aal2: vê os próprios dados');
select lives_ok($$insert into public.instituicao (nome) values ('Itaú')$$, 'aal2: grava');

select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001', 'cliente-claude', 'aal2');
select is((select count(*) from public.instituicao), 0::bigint,
  'OAuth aal2 com acesso_ia, sem sessão liberada: também não vê (o aal não libera o token)');


-- Conferência final, como administrador --------------------------------------
reset role;
select is((select count(*) from public.instituicao where nome = 'Trocado'), 0::bigint,
  'o update sem MFA não mudou nada');

select * from finish();
rollback;
