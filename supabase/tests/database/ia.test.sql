-- Acesso da IA pelo MCP: o token OAuth (sempre aal1) só entra com o acesso
-- da IA ligado e com a sessão liberada por uma autorização dada no app com o
-- login completo. Toda escrita dele leva o motivo, pelo cabeçalho x-motivo.
-- Rodam com `pnpm test:db`.
begin;
create extension if not exists pgtap with schema extensions;
select plan(38);

-- Login do app (sem cliente) ou token da IA (com cliente e sessão).
create function pg_temp.entrar(sub text, cliente text default null, aal text default 'aal2', sessao text default null)
returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    (jsonb_build_object('sub', sub, 'role', 'authenticated', 'aal', aal)
     || case when cliente is null then '{}'::jsonb else jsonb_build_object('client_id', cliente) end
     || case when sessao is null then '{}'::jsonb else jsonb_build_object('session_id', sessao) end)::text,
    true);
  perform set_config('app.motivo', '', true);
  perform set_config('request.headers', '{}', true);
end;
$$;

-- O motivo que o MCP manda: texto em UTF-8, em base64.
create function pg_temp.com_motivo(motivo text) returns void
language sql as $$
  select set_config('request.headers',
    json_build_object('x-motivo', encode(convert_to(motivo, 'UTF8'), 'base64'))::text, true);
$$;

-- Dono com o acesso da IA ligado, outra pessoa, e o cliente OAuth de uma ferramenta (o Claude).
insert into auth.users (id, email, raw_user_meta_data) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'dono@teste', '{"nome":"Dono"}'),
  ('bbbbbbbb-0000-0000-0000-000000000002', 'outra@teste', '{"nome":"Outra"}');
update public.usuario set acesso_ia = true where id = 'aaaaaaaa-0000-0000-0000-000000000001';
insert into public.instituicao (dono_id, nome) values ('aaaaaaaa-0000-0000-0000-000000000001', 'Nubank');

insert into auth.oauth_clients (id, registration_type, redirect_uris, grant_types, client_type,
                                token_endpoint_auth_method, client_name) values
  ('cccccccc-0000-0000-0000-000000000001', 'manual', 'https://claude.ai/api/mcp/auth_callback',
   'authorization_code,refresh_token', 'public', 'none', 'Claude'),
  ('cccccccc-0000-0000-0000-000000000002', 'manual', 'https://outro.exemplo/callback',
   'authorization_code,refresh_token', 'public', 'none', 'Outro');

-- Pedidos de autorização como o Supabase guarda: do dono, do Claude, pendentes.
insert into auth.oauth_authorizations (id, authorization_id, client_id, user_id, redirect_uri, scope) values
  (gen_random_uuid(), 'pedido-1', 'cccccccc-0000-0000-0000-000000000001',
   'aaaaaaaa-0000-0000-0000-000000000001', 'https://claude.ai/api/mcp/auth_callback', 'email'),
  (gen_random_uuid(), 'pedido-da-outra', 'cccccccc-0000-0000-0000-000000000001',
   'bbbbbbbb-0000-0000-0000-000000000002', 'https://claude.ai/api/mcp/auth_callback', 'email');
insert into auth.oauth_authorizations (id, authorization_id, client_id, user_id, redirect_uri, scope,
                                       created_at, expires_at) values
  (gen_random_uuid(), 'pedido-vencido', 'cccccccc-0000-0000-0000-000000000001',
   'aaaaaaaa-0000-0000-0000-000000000001', 'https://claude.ai/api/mcp/auth_callback', 'email',
   now() - interval '5 minutes', now() - interval '1 minute');


-- Quem pode registrar a autorização ------------------------------------------
select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001', null, 'aal1');
set local role authenticated;
select throws_ok($$select public.autorizar_ia('pedido-1')$$, '42501', null,
  'login só com senha não autoriza a IA');

select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001', 'cccccccc-0000-0000-0000-000000000001', 'aal2');
select throws_ok($$select public.autorizar_ia('pedido-1')$$, '42501', null,
  'o token da IA não autoriza a si mesmo');

select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001');
select throws_ok($$select public.autorizar_ia('pedido-vencido')$$, 'P0002', null,
  'pedido vencido não vale');
select throws_ok($$select public.autorizar_ia('pedido-da-outra')$$, 'P0002', null,
  'pedido de outra pessoa não vale');

reset role;
update public.usuario set acesso_ia = false where id = 'aaaaaaaa-0000-0000-0000-000000000001';
set local role authenticated;
select throws_ok($$select public.autorizar_ia('pedido-1')$$, '22023', null,
  'com o acesso da IA desligado não autoriza');
reset role;
update public.usuario set acesso_ia = true where id = 'aaaaaaaa-0000-0000-0000-000000000001';
set local role authenticated;

select isnt(public.autorizar_ia('pedido-1'), null, 'login completo registra a autorização');
select is((select cliente_id from public.conexao_ia),
  'cccccccc-0000-0000-0000-000000000001'::uuid, 'o cliente sai do próprio pedido');


-- A sessão da IA que nasceu da autorização --------------------------------
reset role;
insert into auth.sessions (id, user_id, oauth_client_id, created_at) values
  ('dddddddd-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001',
   'cccccccc-0000-0000-0000-000000000001', now() + interval '10 seconds');
set local role authenticated;

select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001', 'cccccccc-0000-0000-0000-000000000001',
  'aal1', 'dddddddd-0000-0000-0000-000000000001');
select is(public.pode_acessar(), false, 'antes de liberar, o token não entra');
select is((select count(*) from public.instituicao), 0::bigint, 'antes de liberar, não vê nada');
select is(public.liberar_conexao_ia(), true, 'a primeira sessão depois da autorização é liberada');
select is(public.liberar_conexao_ia(), true, 'liberar de novo continua valendo');
select is(public.pode_acessar(), true, 'liberada, entra mesmo sendo aal1');
select is((select count(*) from public.instituicao), 1::bigint, 'liberada, vê os dados do dono');
select is((select count(*) from public.conexao_ia), 0::bigint, 'o token da IA não lê as conexões');


-- Escrita da IA: o motivo vem do cabeçalho -----------------------------------
select throws_like($$insert into public.instituicao (nome) values ('Itaú')$$,
  'Escrita da IA sem motivo%', 'sem motivo, a escrita da IA é recusada');
select pg_temp.com_motivo('Você pediu: cadastrar o Itaú');
select lives_ok($$insert into public.instituicao (nome) values ('Itaú')$$,
  'com o motivo no cabeçalho, grava');
select set_config('request.headers', '{"x-motivo":"%%% não é base64"}', true);
select throws_like($$insert into public.instituicao (nome) values ('Inter')$$,
  'Escrita da IA sem motivo%', 'cabeçalho estragado conta como sem motivo');

reset role;
select is((select motivo from public.historico where dono_id = 'aaaaaaaa-0000-0000-0000-000000000001' and tabela = 'instituicao' and depois ->> 'nome' = 'Itaú'),
  'Você pediu: cadastrar o Itaú', 'o histórico guarda o motivo com os acentos');
select is((select autor::text from public.historico where dono_id = 'aaaaaaaa-0000-0000-0000-000000000001' and tabela = 'instituicao' and depois ->> 'nome' = 'Itaú'),
  'ia', 'o histórico marca a IA como autora');
select is((select cliente_oauth from public.historico where dono_id = 'aaaaaaaa-0000-0000-0000-000000000001' and tabela = 'instituicao' and depois ->> 'nome' = 'Itaú'),
  'cccccccc-0000-0000-0000-000000000001', 'e guarda o cliente do token');

-- A função passou o motivo dela: o dela vale, o cabeçalho fica de lado.
select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001', 'cccccccc-0000-0000-0000-000000000001',
  'aal1', 'dddddddd-0000-0000-0000-000000000001');
select pg_temp.com_motivo('do cabeçalho');
select set_config('app.motivo', 'da função', true);
set local role authenticated;
insert into public.instituicao (nome) values ('C6');
reset role;
select is((select motivo from public.historico where dono_id = 'aaaaaaaa-0000-0000-0000-000000000001' and tabela = 'instituicao' and depois ->> 'nome' = 'C6'),
  'da função', 'o motivo passado pela função vem antes do cabeçalho');


-- Sessões que não nasceram da autorização ------------------------------------
-- Outra sessão do mesmo cliente, um minuto depois, sem nova autorização.
insert into auth.sessions (id, user_id, oauth_client_id, created_at) values
  ('dddddddd-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000001',
   'cccccccc-0000-0000-0000-000000000001', now() + interval '1 minute'),
-- Sessão de outro cliente.
  ('dddddddd-0000-0000-0000-000000000003', 'aaaaaaaa-0000-0000-0000-000000000001',
   'cccccccc-0000-0000-0000-000000000002', now() + interval '20 seconds');

select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001', 'cccccccc-0000-0000-0000-000000000001',
  'aal1', 'dddddddd-0000-0000-0000-000000000002');
set local role authenticated;
select is(public.liberar_conexao_ia(), false, 'sessão sem autorização nova não é liberada');
select is(public.pode_acessar(), false, 'e não entra');

select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001', 'cccccccc-0000-0000-0000-000000000002',
  'aal1', 'dddddddd-0000-0000-0000-000000000003');
select is(public.liberar_conexao_ia(), false, 'sessão de outro cliente não é liberada');

-- Token com a sessão de outra pessoa no claim.
select pg_temp.entrar('bbbbbbbb-0000-0000-0000-000000000002', 'cccccccc-0000-0000-0000-000000000001',
  'aal1', 'dddddddd-0000-0000-0000-000000000001');
select is(public.liberar_conexao_ia(), false, 'a sessão de outra pessoa não serve');
select is(public.pode_acessar(), false, 'nem dá acesso');

-- Duas sessões depois da mesma autorização: a do meio não foi a do app.
reset role;
insert into public.conexao_ia (dono_id, cliente_id, autorizacao, autorizada_em) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'cccccccc-0000-0000-0000-000000000001', 'pedido-2',
   now() + interval '10 minutes');
insert into auth.sessions (id, user_id, oauth_client_id, created_at) values
  ('dddddddd-0000-0000-0000-000000000004', 'aaaaaaaa-0000-0000-0000-000000000001',
   'cccccccc-0000-0000-0000-000000000001', now() + interval '10 minutes 2 seconds'),
  ('dddddddd-0000-0000-0000-000000000005', 'aaaaaaaa-0000-0000-0000-000000000001',
   'cccccccc-0000-0000-0000-000000000001', now() + interval '10 minutes 4 seconds');
select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001', 'cccccccc-0000-0000-0000-000000000001',
  'aal1', 'dddddddd-0000-0000-0000-000000000005');
set local role authenticated;
select is(public.liberar_conexao_ia(), false, 'com outra sessão no meio, a segunda não é liberada');

-- Autorização velha: a sessão nasceu mais de 5 minutos depois.
reset role;
insert into public.conexao_ia (dono_id, cliente_id, autorizacao, autorizada_em) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'cccccccc-0000-0000-0000-000000000001', 'pedido-3',
   now() + interval '1 hour');
insert into auth.sessions (id, user_id, oauth_client_id, created_at) values
  ('dddddddd-0000-0000-0000-000000000006', 'aaaaaaaa-0000-0000-0000-000000000001',
   'cccccccc-0000-0000-0000-000000000001', now() + interval '1 hour 6 minutes');
select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001', 'cccccccc-0000-0000-0000-000000000001',
  'aal1', 'dddddddd-0000-0000-0000-000000000006');
set local role authenticated;
select is(public.liberar_conexao_ia(), false, 'sessão mais de 5 minutos depois da autorização não vale');


-- A tela IA --------------------------------------------------------------------
select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001', 'cccccccc-0000-0000-0000-000000000001',
  'aal1', 'dddddddd-0000-0000-0000-000000000001');
select throws_ok($$select public.definir_acesso_ia(true)$$, '42501', null,
  'a IA não mexe no próprio acesso');
select throws_ok($$select public.desconectar_ia()$$, '42501', null,
  'a IA não se desconecta nem mexe nas conexões');
select throws_ok($$update public.usuario set acesso_ia = true$$, '42501', null,
  'nem pela tabela');

select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001', null, 'aal1');
select throws_ok($$select public.definir_acesso_ia(false)$$, '42501', null,
  'login só com senha não mexe no acesso da IA');

select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001');
select is((select count(*) from public.conexao_ia where sessao_id is not null), 1::bigint,
  'o app vê a conexão liberada');
select lives_ok($$select public.definir_acesso_ia(false)$$, 'o app desliga o acesso da IA');

select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001', 'cccccccc-0000-0000-0000-000000000001',
  'aal1', 'dddddddd-0000-0000-0000-000000000001');
select is(public.pode_acessar(), false, 'com o acesso desligado, a sessão liberada não entra');

select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001');
select public.definir_acesso_ia(true);
select lives_ok($$select public.desconectar_ia()$$, 'o app desconecta as IAs');

select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001', 'cccccccc-0000-0000-0000-000000000001',
  'aal1', 'dddddddd-0000-0000-0000-000000000001');
select is(public.pode_acessar(), false, 'desconectado, o token não entra mais');
select is(public.liberar_conexao_ia(), false, 'e não se libera de novo');

select * from finish();
rollback;
