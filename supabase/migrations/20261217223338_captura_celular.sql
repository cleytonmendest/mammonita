-- Captura do celular: pareamento e as funções que recebem as notificações.
--
-- O celular não tem login. Ele chama sinal_de_vida e receber_notificacoes pela
-- API do Supabase com a chave pública do projeto (papel anon) e o token do
-- aparelho. Cada função confere o hash do token antes de qualquer coisa; fora
-- delas, anon continua sem alcançar nada.
--
-- Enquanto não há parser, toda notificação entra como dúvida (classificação
-- 'duvida', status 'nova') e fica fora das somas.

create function public.hash_do_token(token text)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(extensions.digest(token, 'sha256'), 'hex')
$$;

-- Pareamento, pela tela Celular do app. O token sai só aqui, uma vez; o banco
-- guarda o hash. Roda com as permissões de quem chama, então a RLS exige o
-- dono logado com MFA. A IA não pareia celular.
create function public.parear_celular(nome text)
returns text
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_token text;
begin
  if (auth.jwt() ->> 'client_id') is not null then
    raise exception 'Só o app pareia um celular' using errcode = '42501';
  end if;
  if coalesce(btrim(nome), '') = '' then
    raise exception 'Informe o nome do celular' using errcode = '22023';
  end if;

  -- 32 bytes aleatórios em base64url: 43 caracteres.
  v_token := rtrim(translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/', '-_'), '=');
  insert into public.dispositivo (nome, token_hash)
  values (btrim(nome), public.hash_do_token(v_token));
  return v_token;
end;
$$;

create function public.revogar_celular(id uuid)
returns void
language plpgsql
volatile
set search_path = ''
as $$
begin
  if (auth.jwt() ->> 'client_id') is not null then
    raise exception 'Só o app revoga um celular' using errcode = '42501';
  end if;
  update public.dispositivo d set revogado_em = now()
   where d.id = revogar_celular.id and d.revogado_em is null;
  if not found then
    raise exception 'Celular não encontrado ou já revogado' using errcode = 'P0002';
  end if;
end;
$$;

-- Aparelho dono do token. Só as funções do webhook usam; não fica exposta.
create function public.celular_do_token(token text)
returns public.dispositivo
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_disp public.dispositivo;
begin
  select * into v_disp from public.dispositivo d
   where d.token_hash = public.hash_do_token(celular_do_token.token)
     and d.revogado_em is null;
  if not found then
    raise exception 'Celular não pareado ou revogado' using errcode = '42501';
  end if;
  return v_disp;
end;
$$;

-- Sinal de vida do celular. Registra o contato e devolve os pacotes dos apps
-- de origem ativos, que são os únicos que o celular captura.
create function public.sinal_de_vida(token text)
returns text[]
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_disp public.dispositivo := public.celular_do_token(sinal_de_vida.token);
begin
  update public.dispositivo set ultimo_contato_em = now() where id = v_disp.id;
  return array(
    select a.pacote_android from public.app_origem a
     where a.dono_id = v_disp.dono_id and a.ativo
     order by a.pacote_android);
end;
$$;

-- Recebe um lote de notificações capturadas. A chave de idempotência vem do
-- celular: reenvio da mesma notificação não cria linha nova. Devolve quantas
-- linhas novas entraram.
create function public.receber_notificacoes(token text, notificacoes jsonb)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_disp public.dispositivo := public.celular_do_token(receber_notificacoes.token);
  v_novas integer;
begin
  if jsonb_typeof(notificacoes) is distinct from 'array'
     or jsonb_array_length(notificacoes) not between 1 and 100
     or octet_length(notificacoes::text) > 1000000 then
    raise exception 'Envie uma lista com 1 a 100 notificações, com até 1 MB' using errcode = '22023';
  end if;

  if exists (
    select 1 from jsonb_to_recordset(notificacoes)
      as n(pacote_android text, texto_original text, recebida_em timestamptz, chave_idempotencia text)
     where coalesce(n.pacote_android, '') = '' or n.texto_original is null
        or n.recebida_em is null or coalesce(n.chave_idempotencia, '') = ''
        or length(n.texto_original) > 20000 or length(n.chave_idempotencia) > 100
  ) then
    raise exception 'Notificação sem pacote, texto, hora ou chave, ou grande demais' using errcode = '22023';
  end if;

  insert into public.notificacao
    (dono_id, dispositivo_id, app_origem_id, pacote_android, texto_original,
     dados_brutos, recebida_em, chave_idempotencia, classificacao)
  select v_disp.dono_id, v_disp.id, a.id, n.pacote_android, n.texto_original,
         n.dados_brutos, n.recebida_em, n.chave_idempotencia, 'duvida'
    from jsonb_to_recordset(notificacoes)
      as n(pacote_android text, texto_original text, dados_brutos jsonb,
           recebida_em timestamptz, chave_idempotencia text)
    left join public.app_origem a
      on a.dono_id = v_disp.dono_id and a.pacote_android = n.pacote_android
  on conflict (dono_id, chave_idempotencia) do nothing;
  get diagnostics v_novas = row_count;

  update public.dispositivo set ultimo_contato_em = now() where id = v_disp.id;
  return v_novas;
end;
$$;

-- Toda função nova nasce executável por public (e, por ele, por anon), então
-- cada uma recebe aqui só a permissão de que precisa. O teste de captura
-- confere que a chave pública executa só as duas funções do webhook.
revoke execute on function
  public.hash_do_token(text), public.parear_celular(text), public.revogar_celular(uuid),
  public.celular_do_token(text), public.sinal_de_vida(text), public.receber_notificacoes(text, jsonb)
  from public, anon, authenticated;
grant execute on function public.sinal_de_vida(text), public.receber_notificacoes(text, jsonb) to anon;
grant execute on function public.parear_celular(text), public.revogar_celular(uuid), public.hash_do_token(text)
  to authenticated;
