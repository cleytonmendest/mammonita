-- =============================================================================
-- Acesso da IA pelo MCP (aprovado em 2026-12-19). Cada usuário conecta a
-- ferramenta de IA que quiser, só aos próprios dados; as ferramentas são
-- cadastradas uma a uma como clientes OAuth, sem registro automático.
--
-- O token OAuth que o Supabase entrega à IA é sempre aal1: a troca do
-- código cria a sessão sem fator. Por isso o banco deixa de exigir aal2 desse
-- token e passa a exigir que a sessão dele tenha nascido de uma autorização
-- dada no app, na tela de consentimento, com o login completo (senha +
-- código). Só a tela não bastaria: a API do Supabase aprova o pedido para
-- qualquer sessão, inclusive a de quem só sabe a senha, e aprova sozinha
-- quando já existe consentimento.
--
-- Esta migração:
--   * cria conexao_ia: cada autorização dada no app e a sessão da IA que
--     nasceu dela;
--   * autorizar_ia(): a tela de consentimento registra a autorização, só com
--     o login completo e o acesso da IA ligado;
--   * liberar_conexao_ia(): o MCP liga a sessão do token à autorização, se ela
--     for a primeira sessão do cliente nos 5 minutos depois dela;
--   * pode_acessar(): o token da IA entra com o acesso da IA ligado e a
--     sessão liberada; o login do app continua exigindo aal2;
--   * definir_acesso_ia() e desconectar_ia(): a tela IA do app;
--   * o histórico lê o motivo do cabeçalho x-motivo quando a função não o
--     recebeu, para a escrita da IA não travar por falta dele.
-- =============================================================================

create table public.conexao_ia (
  id              uuid primary key default gen_random_uuid(),
  dono_id         uuid not null default auth.uid() references public.usuario (id) on delete cascade,
  cliente_id      uuid not null,          -- o cliente OAuth (auth.oauth_clients)
  autorizacao     text not null,          -- o authorization_id do pedido aprovado no app
  autorizada_em   timestamptz not null default now(),
  sessao_id       uuid unique,            -- a sessão do token (auth.sessions), depois de liberada
  liberada_em     timestamptz,
  desconectada_em timestamptz
);

create index conexao_ia_dono_cliente on public.conexao_ia (dono_id, cliente_id);

-- Só o app lê, com o login completo. Quem grava são as funções abaixo.
alter table public.conexao_ia enable row level security;
create policy dono_no_app on public.conexao_ia for select to authenticated
  using (dono_id = (select auth.uid())
         and (select public.pode_acessar())
         and (select auth.jwt() ->> 'client_id') is null);
revoke all on public.conexao_ia from anon, authenticated;
grant select on public.conexao_ia to authenticated;


-- -----------------------------------------------------------------------------
-- Quem pode ver e gravar os dados
-- -----------------------------------------------------------------------------
create or replace function public.pode_acessar()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null
     and case
       -- Login do app: só com o código do autenticador.
       when (auth.jwt() ->> 'client_id') is null then
         coalesce((auth.jwt() ->> 'aal') = 'aal2', false)  -- sem o claim, false e não nulo
       -- Token da IA: acesso da IA ligado e sessão liberada pelo app.
       else exists (
         select 1
           from public.usuario u
           join public.conexao_ia c on c.dono_id = u.id
          where u.id = auth.uid()
            and u.acesso_ia
            and c.desconectada_em is null
            and c.sessao_id::text = auth.jwt() ->> 'session_id'
            and c.cliente_id::text = auth.jwt() ->> 'client_id')
     end
$$;


-- Login do app com o código do autenticador: o que as funções da tela IA exigem.
create or replace function public.exigir_login_do_app()
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  if auth.uid() is null
     or (auth.jwt() ->> 'client_id') is not null
     or coalesce(auth.jwt() ->> 'aal', '') <> 'aal2' then
    raise exception 'Só pelo app, com o login completo' using errcode = '42501';
  end if;
end;
$$;


-- -----------------------------------------------------------------------------
-- A tela de consentimento registra a autorização antes de aprovar o pedido.
-- O cliente sai do próprio pedido, que precisa ser desta pessoa e estar valendo.
-- -----------------------------------------------------------------------------
create or replace function public.autorizar_ia(autorizacao text)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_dono uuid := auth.uid();
  v_cliente uuid;
  v_id uuid;
begin
  perform public.exigir_login_do_app();
  if not exists (select 1 from public.usuario u where u.id = v_dono and u.acesso_ia) then
    raise exception 'Ligue o acesso da IA na tela IA antes de conectar' using errcode = '22023';
  end if;

  select a.client_id into v_cliente
    from auth.oauth_authorizations a
    join auth.oauth_clients c on c.id = a.client_id and c.deleted_at is null
   where a.authorization_id = autorizar_ia.autorizacao
     and a.user_id = v_dono
     and a.status in ('pending', 'approved')
     and a.expires_at > now();
  if v_cliente is null then
    raise exception 'Esse pedido de conexão venceu. Conecte de novo pela sua IA' using errcode = 'P0002';
  end if;

  insert into public.conexao_ia (dono_id, cliente_id, autorizacao)
  values (v_dono, v_cliente, autorizar_ia.autorizacao)
  returning id into v_id;
  return v_id;
end;
$$;


-- -----------------------------------------------------------------------------
-- O MCP chama a cada pedido: liga a sessão do token à autorização dada no app.
-- Vale só para a primeira sessão do cliente nascida até 5 minutos depois da
-- autorização. Outra sessão no meio seria um token que o app não viu nascer, e
-- aí nenhuma é liberada.
-- -----------------------------------------------------------------------------
create or replace function public.liberar_conexao_ia()
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_dono uuid := auth.uid();
  v_cliente uuid;
  v_sessao uuid;
  v_criada timestamptz;
  v_conexao public.conexao_ia;
begin
  begin
    v_cliente := (auth.jwt() ->> 'client_id')::uuid;
    v_sessao := (auth.jwt() ->> 'session_id')::uuid;
  exception when invalid_text_representation then
    return false;
  end;
  if v_dono is null or v_cliente is null or v_sessao is null then
    return false;
  end if;
  if not exists (select 1 from public.usuario u where u.id = v_dono and u.acesso_ia) then
    return false;
  end if;

  if exists (select 1 from public.conexao_ia c
              where c.sessao_id = v_sessao and c.dono_id = v_dono
                and c.cliente_id = v_cliente and c.desconectada_em is null) then
    return true;
  end if;

  select s.created_at into v_criada
    from auth.sessions s
   where s.id = v_sessao and s.user_id = v_dono and s.oauth_client_id = v_cliente;
  if v_criada is null then
    return false;
  end if;

  select * into v_conexao
    from public.conexao_ia c
   where c.dono_id = v_dono and c.cliente_id = v_cliente
     and c.sessao_id is null and c.desconectada_em is null
     and c.autorizada_em <= v_criada
     and c.autorizada_em > v_criada - interval '5 minutes'
   order by c.autorizada_em desc
   limit 1
   for update;
  if v_conexao.id is null then
    -- Dois pedidos ao mesmo tempo: o outro pode ter acabado de liberar esta sessão.
    return exists (select 1 from public.conexao_ia c
                    where c.sessao_id = v_sessao and c.dono_id = v_dono
                      and c.cliente_id = v_cliente and c.desconectada_em is null);
  end if;

  if exists (select 1 from auth.sessions s
              where s.user_id = v_dono and s.oauth_client_id = v_cliente
                and s.id <> v_sessao
                and s.created_at >= v_conexao.autorizada_em
                and s.created_at <= v_criada) then
    return false;
  end if;

  update public.conexao_ia
     set sessao_id = v_sessao, liberada_em = now()
   where id = v_conexao.id;
  return true;
end;
$$;


-- -----------------------------------------------------------------------------
-- A tela IA: ligar ou desligar o acesso da IA e desconectar as IAs.
-- A IA não mexe na própria permissão: as duas exigem o login do app.
-- -----------------------------------------------------------------------------
create or replace function public.definir_acesso_ia(ligado boolean)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  perform public.exigir_login_do_app();
  update public.usuario
     set acesso_ia = coalesce(definir_acesso_ia.ligado, false)
   where id = auth.uid();
end;
$$;

create or replace function public.desconectar_ia()
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  perform public.exigir_login_do_app();
  update public.conexao_ia
     set desconectada_em = now()
   where dono_id = auth.uid() and desconectada_em is null;
end;
$$;


-- -----------------------------------------------------------------------------
-- Motivo da escrita pelo cabeçalho x-motivo (texto em base64, por causa dos
-- acentos). O MCP manda em toda escrita da IA; vale quando a função chamada
-- não recebeu o motivo como parâmetro.
-- -----------------------------------------------------------------------------
create or replace function public.motivo_do_pedido()
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  v_cabecalho text;
begin
  v_cabecalho := nullif(current_setting('request.headers', true), '')::json ->> 'x-motivo';
  if v_cabecalho is null then
    return null;
  end if;
  return nullif(left(trim(convert_from(decode(v_cabecalho, 'base64'), 'UTF8')), 500), '');
exception when others then
  return null;  -- cabeçalho estragado conta como sem motivo
end;
$$;

create or replace function public.registrar_historico()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_claims jsonb := auth.jwt();
  v_motivo text := coalesce(nullif(current_setting('app.motivo', true), ''), public.motivo_do_pedido());
  v_linha  jsonb;
  v_autor  public.autor;
  v_envio  text[] := array['leitura_pedido_id', 'leitura_pedida_em', 'tentativas_leitura'];
begin
  if tg_op = 'UPDATE' and to_jsonb(old) = to_jsonb(new) then
    return null;  -- nada mudou
  end if;

  -- Sinal de vida do celular: só a hora do último contato mudou.
  if tg_table_name = 'dispositivo' and tg_op = 'UPDATE'
     and (to_jsonb(old) - 'ultimo_contato_em') = (to_jsonb(new) - 'ultimo_contato_em') then
    return null;
  end if;

  -- Pedido de leitura ao parser: só o controle do envio mudou.
  if tg_table_name = 'notificacao' and tg_op = 'UPDATE'
     and (to_jsonb(old) - v_envio) = (to_jsonb(new) - v_envio) then
    return null;
  end if;

  if tg_op = 'DELETE' then
    v_linha := to_jsonb(old);
  else
    v_linha := to_jsonb(new);
  end if;

  if coalesce(v_claims ? 'sub', false) then
    v_autor := case when v_claims ? 'client_id' then 'ia' else 'voce' end;
  else
    v_autor := 'regra';
  end if;

  if v_autor = 'ia' and v_motivo is null then
    raise exception 'Escrita da IA sem motivo (tabela %)', tg_table_name;
  end if;

  insert into public.historico
    (dono_id, tabela, registro_id, operacao, antes, depois, autor, motivo, cliente_oauth, desfaz)
  values (
    coalesce(v_linha ->> 'dono_id', v_linha ->> 'id')::uuid,
    tg_table_name,
    (v_linha ->> 'id')::uuid,
    tg_op,
    case when tg_op <> 'INSERT' then to_jsonb(old) end,
    case when tg_op <> 'DELETE' then to_jsonb(new) end,
    v_autor,
    v_motivo,
    v_claims ->> 'client_id',
    nullif(current_setting('app.desfaz', true), '')::bigint
  );
  return null;
end;
$$;


-- -----------------------------------------------------------------------------
-- Permissões
-- -----------------------------------------------------------------------------
revoke execute on function
  public.autorizar_ia(text), public.liberar_conexao_ia(),
  public.definir_acesso_ia(boolean), public.desconectar_ia()
  from public, anon;
grant execute on function
  public.autorizar_ia(text), public.liberar_conexao_ia(),
  public.definir_acesso_ia(boolean), public.desconectar_ia()
  to authenticated;
-- Só rodam por dentro das funções acima e do gatilho do histórico, que são do
-- dono do banco: ninguém de fora precisa chamá-las pela API.
revoke execute on function public.exigir_login_do_app(), public.motivo_do_pedido()
  from public, anon, authenticated;
revoke execute on function public.registrar_historico() from authenticated;
