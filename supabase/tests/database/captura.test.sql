-- Testes da captura do celular: pareamento, sinal de vida e recebimento das
-- notificações pelo webhook. Rodam com `pnpm test:db`.
begin;
create extension if not exists pgtap with schema extensions;
select plan(31);

create function pg_temp.entrar(sub text, cliente text default null, aal text default 'aal2') returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    (jsonb_build_object('sub', sub, 'role', 'authenticated', 'aal', aal)
     || case when cliente is null then '{}'::jsonb
             else jsonb_build_object('client_id', cliente) end)::text,
    true);
  perform set_config('app.motivo', '', true);
end;
$$;

-- O celular: só a chave pública do projeto, sem usuário.
create function pg_temp.como_celular() returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
end;
$$;

-- Guarda o token devolvido pelo pareamento para os passos seguintes.
create temp table tokens (nome text primary key, token text);
grant all on tokens to authenticated, anon;

-- Dono (A, com acesso à IA) e familiar (B). Apps de origem criados como administrador.
insert into auth.users (id, email, raw_user_meta_data) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'dono@teste', '{"nome":"Dono"}'),
  ('bbbbbbbb-0000-0000-0000-000000000002', 'familia@teste', '{"nome":"Familiar"}');
update public.usuario set acesso_ia = true where id = 'aaaaaaaa-0000-0000-0000-000000000001';
insert into public.app_origem (dono_id, pacote_android, nome, ativo) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'com.nu.production', 'Nubank', true),
  ('aaaaaaaa-0000-0000-0000-000000000001', 'com.itau', 'Itaú', true),
  ('aaaaaaaa-0000-0000-0000-000000000001', 'br.com.intermedium', 'Inter', false),
  ('bbbbbbbb-0000-0000-0000-000000000002', 'com.santander.app', 'Santander', true);


-- Pareamento ------------------------------------------------------------------
select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001', null, 'aal1');
set local role authenticated;
select throws_ok($$select public.parear_celular('S25+')$$, '42501', null,
  'sem MFA verificado, não pareia');

select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001', 'cliente-claude');
select throws_ok($$select public.parear_celular('S25+')$$, '42501', 'Só o app pareia um celular',
  'a IA não pareia celular');

select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001');
select throws_ok($$select public.parear_celular('  ')$$, '22023', 'Informe o nome do celular',
  'nome vazio é recusado');
insert into tokens values ('a', public.parear_celular('S25+'));
select is(length((select token from tokens where nome = 'a')), 43, 'o token tem 43 caracteres');
select is((select count(*) from public.dispositivo where nome = 'S25+'), 1::bigint,
  'o dono vê o celular pareado');
select is((select token_hash from public.dispositivo where nome = 'S25+'),
  encode(extensions.digest((select token from tokens where nome = 'a'), 'sha256'), 'hex'),
  'o banco guarda o hash do token');
select ok(not exists (select 1 from public.dispositivo d, tokens t
                       where t.nome = 'a' and d.token_hash = t.token),
  'o token em si não fica no banco');
reset role;
create temp table ids as select 'a'::text as nome, id from public.dispositivo where nome = 'S25+';
grant all on ids to authenticated, anon;
set local role authenticated;

select pg_temp.entrar('bbbbbbbb-0000-0000-0000-000000000002');
insert into tokens values ('b', public.parear_celular('Celular da família'));
select is((select count(*) from public.dispositivo), 1::bigint, 'o familiar vê só o próprio celular');
select throws_ok(
  format($$select public.revogar_celular(%L)$$, (select id from ids where nome = 'a')),
  'P0002', null, 'o familiar não revoga o celular do dono');


-- Celular: o que a chave pública alcança --------------------------------------
reset role;
select pg_temp.como_celular();
set local role anon;
select throws_ok($$select count(*) from public.dispositivo$$, '42501', null,
  'sem login, não lê os celulares');
select throws_ok($$select count(*) from public.notificacao$$, '42501', null,
  'sem login, não lê as notificações');
select throws_ok($$select public.parear_celular('Invasor')$$, '42501', null,
  'sem login, não pareia');
select throws_ok($$select public.celular_do_token('x')$$, '42501', null,
  'a função interna que acha o celular não fica exposta');
select throws_ok($$select public.sinal_de_vida('token-errado')$$, '42501',
  'Celular não pareado ou revogado', 'token errado é recusado');

select is(public.sinal_de_vida((select token from tokens where nome = 'a')),
  array['com.itau', 'com.nu.production'],
  'o sinal de vida devolve só os apps ativos do dono do celular');

select is(
  public.receber_notificacoes((select token from tokens where nome = 'a'), $$[
    {"pacote_android": "com.nu.production", "texto_original": "Compra aprovada\nR$ 30,00 em PADARIA",
     "dados_brutos": {"android.title": "Compra aprovada"}, "recebida_em": "2026-12-17T10:00:00-03:00",
     "chave_idempotencia": "c1"},
    {"pacote_android": "com.app.desconhecido", "texto_original": "Oferta",
     "recebida_em": "2026-12-17T10:01:00-03:00", "chave_idempotencia": "c2"}
  ]$$::jsonb),
  2, 'o lote entra inteiro');
select is(
  public.receber_notificacoes((select token from tokens where nome = 'a'), $$[
    {"pacote_android": "com.nu.production", "texto_original": "Compra aprovada\nR$ 30,00 em PADARIA",
     "recebida_em": "2026-12-17T10:00:00-03:00", "chave_idempotencia": "c1"}
  ]$$::jsonb),
  0, 'reenvio com a mesma chave não cria linha nova');
select throws_ok(
  format($$select public.receber_notificacoes(%L, '[{"pacote_android": "com.itau", "texto_original": "x"}]')$$,
    (select token from tokens where nome = 'a')),
  '22023', null, 'notificação sem hora ou chave é recusada');
select throws_ok(
  format($$select public.receber_notificacoes(%L, '[]')$$, (select token from tokens where nome = 'a')),
  '22023', null, 'lote vazio é recusado');
select throws_ok(
  format($$select public.receber_notificacoes(%L, %L)$$, (select token from tokens where nome = 'a'),
    jsonb_build_array(jsonb_build_object('pacote_android', 'com.itau', 'texto_original', 'x',
      'recebida_em', '2026-12-17T10:00:00-03:00', 'chave_idempotencia', 'grande',
      'dados_brutos', jsonb_build_object('lixo', repeat('x', 1000001))))),
  '22023', null, 'lote acima de 1 MB é recusado');


-- Conferência, como administrador ---------------------------------------------
-- Só os usuários do teste: o banco local pode ter dados de uso.
reset role;
select is((select count(*) from public.notificacao where dono_id in (select id from auth.users where email like '%@teste')), 2::bigint, 'há duas notificações no banco');
select is(
  (select array_agg(distinct dono_id::text) from public.notificacao where chave_idempotencia in ('c1', 'c2')),
  array['aaaaaaaa-0000-0000-0000-000000000001'],
  'as notificações ficam com o dono do celular');
select ok((select bool_and(classificacao = 'duvida' and status = 'nova' and dispositivo_id is not null)
             from public.notificacao where dono_id in (select id from auth.users where email like '%@teste')),
  'sem parser, tudo entra como dúvida, ligado ao celular');
select is((select a.nome from public.notificacao n join public.app_origem a on a.id = n.app_origem_id
            where n.chave_idempotencia = 'c1'),
  'Nubank', 'app cadastrado fica ligado à notificação');
select ok((select app_origem_id is null and pacote_android = 'com.app.desconhecido'
             from public.notificacao where chave_idempotencia = 'c2'),
  'app não cadastrado guarda só o pacote');
select is((select dados_brutos ->> 'android.title' from public.notificacao where chave_idempotencia = 'c1'),
  'Compra aprovada', 'os dados brutos do Android ficam guardados');
select ok((select ultimo_contato_em is not null from public.dispositivo where nome = 'S25+'),
  'o contato do celular fica registrado');
select is((select array_agg(distinct autor::text) from public.historico where tabela = 'notificacao' and dono_id in (select id from auth.users where email like '%@teste')),
  array['regra'], 'o histórico registra o webhook como regra');

-- Revogado, o celular para de entrar.
select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001');
set local role authenticated;
select lives_ok(
  format($$select public.revogar_celular(%L)$$, (select id from ids where nome = 'a')),
  'o dono revoga o celular');
reset role;
select pg_temp.como_celular();
set local role anon;
select throws_ok(
  format($$select public.sinal_de_vida(%L)$$, (select token from tokens where nome = 'a')),
  '42501', null, 'celular revogado é recusado');
reset role;

-- Trava para migrações futuras: toda função nova nasce executável por public,
-- e por ele pela chave pública. Fora as duas do webhook, nenhuma pode estar.
select is(
  array(select p.proname::text from pg_proc p
         where p.pronamespace = 'public'::regnamespace
           and has_function_privilege('anon', p.oid, 'execute')
         order by 1),
  array['receber_notificacoes', 'sinal_de_vida'],
  'a chave pública executa só as duas funções do webhook');

select * from finish();
rollback;
