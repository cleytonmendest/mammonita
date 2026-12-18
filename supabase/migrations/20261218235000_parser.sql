-- =============================================================================
-- Fase 3b: o parser e a caixa de entrada (pipeline de notificações, itens 1 a 6).
--
-- Decisões aprovadas pelo dono em 2026-12-18:
-- - Quem lê o texto é a rota /api/parser na Vercel, sem acesso ao banco. A cada
--   10 s, o pg_cron manda as notificações não lidas pelo pg_net, com o segredo
--   do Vault no cabeçalho, e aplica aqui o que voltou, com autor `regra`.
--   Nenhuma função nova fica aberta à chave pública.
-- - Só vira compra o texto que bate com um modelo conhecido do app. O filtro 1
--   descarta o que é claramente descarte, inclusive o texto sem valor em R$, e
--   o resto fica em dúvida.
-- - Filtro 2: compra com cartão (crédito, débito ou benefício) com uma única
--   conta possível entra sozinha, sem categoria, como "não auditada".
-- - O Google Wallet nunca lança: fica em dúvida até aparecer a notificação do
--   banco da mesma compra (mesmo valor, mesmo cartão, até 30 min, em qualquer
--   ordem), e aí vira duplicata dela.
-- - Na caixa de entrada: lançar, descartar ou marcar duplicata (dúvida),
--   conferir (não auditada) e reabrir o que a regra decidiu.
--
-- Do lado seguro, sem regra no spec (vai para dúvida, nunca conta em dobro):
-- - Compra na mesma conta de uma conta fixa ainda prevista no mês fica em
--   dúvida, porque pode ser a própria conta fixa (regra 19).
-- - Compra no crédito numa fatura que já fechou fica em dúvida.
-- - Despesa que veio de notificação não se exclui direto: a da regra se reabre
--   na caixa de entrada, e a lançada por você se desfaz no histórico.
-- =============================================================================

create extension if not exists pg_net with schema extensions;


-- -----------------------------------------------------------------------------
-- Controle da leitura de cada notificação.
--   leitura_pedido_id: pedido em andamento no pg_net (vazio = nenhum)
--   lida_em: vazio = o parser ainda não leu, e a rotina vai mandar
--   tentativas_leitura: falhas seguidas; na 5ª, a notificação fica em dúvida
-- -----------------------------------------------------------------------------
alter table public.notificacao
  add column leitura_pedido_id  bigint,
  add column leitura_pedida_em  timestamptz,
  add column lida_em            timestamptz,
  add column tentativas_leitura smallint not null default 0
    check (tentativas_leitura between 0 and 5);

create index notificacao_a_ler on public.notificacao (chegou_em) where lida_em is null;
create index notificacao_duplicata on public.notificacao (duplicata_de) where duplicata_de is not null;
create index notificacao_despesa on public.notificacao (despesa_id) where despesa_id is not null;


-- -----------------------------------------------------------------------------
-- Gatilho do histórico: igual ao do passo 8, mais a exceção do pedido de
-- leitura, que só controla o envio ao parser (como o sinal de vida do celular).
-- -----------------------------------------------------------------------------
create or replace function public.registrar_historico()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_claims jsonb := auth.jwt();
  v_motivo text := nullif(current_setting('app.motivo', true), '');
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
-- Fatura da compra: igual à do passo 2, mas grava o dono do cartão em vez de
-- usar o de quem chama, porque a regra do parser roda no pg_cron, sem usuário.
-- Para quem está logado dá no mesmo: o RLS só mostra os cartões dele.
-- -----------------------------------------------------------------------------
create or replace function public.fatura_da_compra(cartao_id uuid, data_compra date)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_dono           uuid;
  v_dia_fechamento smallint;
  v_dia_vencimento smallint;
  v_mes_fechamento date;  -- mês em que a fatura fecha (dia 1)
  v_mes date;             -- mês de referência, o do vencimento (dia 1)
  v_id uuid;
  v_fechamento date;
  v_vencimento date;
begin
  select c.dono_id, c.dia_fechamento, c.dia_vencimento into v_dono, v_dia_fechamento, v_dia_vencimento
    from public.conta c
   where c.id = fatura_da_compra.cartao_id and c.tipo = 'cartao';
  if not found then
    raise exception 'Cartão não encontrado' using errcode = 'P0002';
  end if;

  v_mes_fechamento := date_trunc('month', fatura_da_compra.data_compra)::date;
  if fatura_da_compra.data_compra >= least(v_mes_fechamento + (v_dia_fechamento - 1),
                                           (v_mes_fechamento + interval '1 month')::date - 1) then
    v_mes_fechamento := (v_mes_fechamento + interval '1 month')::date;
  end if;

  for v_tentativa in 1..2 loop
    v_mes := case when v_dia_vencimento > v_dia_fechamento then v_mes_fechamento
                  else (v_mes_fechamento + interval '1 month')::date end;

    -- O banco adiou o fechamento da fatura anterior para depois da compra.
    if v_tentativa = 1 then
      select f.id into v_id
        from public.fatura f
       where f.cartao_id = fatura_da_compra.cartao_id
         and f.mes_referencia < v_mes
         and f.data_fechamento > fatura_da_compra.data_compra
       order by f.data_fechamento
       limit 1;
      if v_id is not null then
        return v_id;
      end if;
    end if;

    select f.id, f.data_fechamento into v_id, v_fechamento
      from public.fatura f
     where f.cartao_id = fatura_da_compra.cartao_id and f.mes_referencia = v_mes;
    if v_id is null then
      exit;
    end if;
    if fatura_da_compra.data_compra < v_fechamento then
      return v_id;
    end if;
    -- O banco adiantou o fechamento desta: a compra vai para a próxima.
    v_id := null;
    v_mes_fechamento := (v_mes_fechamento + interval '1 month')::date;
  end loop;

  v_mes := case when v_dia_vencimento > v_dia_fechamento then v_mes_fechamento
                else (v_mes_fechamento + interval '1 month')::date end;
  v_fechamento := least(v_mes_fechamento + (v_dia_fechamento - 1), (v_mes_fechamento + interval '1 month')::date - 1);
  v_vencimento := least(v_mes + (v_dia_vencimento - 1), (v_mes + interval '1 month')::date - 1);

  insert into public.fatura (dono_id, cartao_id, mes_referencia, data_fechamento, vencimento)
  values (v_dono, fatura_da_compra.cartao_id, v_mes, v_fechamento, v_vencimento)
  on conflict do nothing
  returning id into v_id;

  -- Outra gravação criou a mesma fatura ao mesmo tempo.
  if v_id is null then
    select f.id into v_id
      from public.fatura f
     where f.cartao_id = fatura_da_compra.cartao_id and f.mes_referencia = v_mes;
  end if;
  if v_id is null then
    raise exception 'Já existe outra fatura deste cartão fechando em %', to_char(v_fechamento, 'DD/MM/YYYY')
      using errcode = '22023';
  end if;
  return v_id;
end;
$$;


-- -----------------------------------------------------------------------------
-- Duplicata do Google Wallet (pipeline, item 6). Liga a notificação do Wallet
-- à do banco da mesma compra: mesmo valor, mesmo cartão (extraido ->>
-- 'conta_do_cartao') e até 30 min de diferença, em qualquer ordem. Só liga
-- quando há exatamente uma de cada lado sem par; senão, as duas ficam como
-- estão e a auditoria decide. Devolve o id da do banco ligada, ou vazio.
-- Roda na rotina do parser, sem usuário: filtra o dono sempre.
-- -----------------------------------------------------------------------------
create function public.ligar_duplicata(notificacao_id uuid)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  n          public.notificacao;
  v_carteira boolean;
  v_bancos   uuid[];
  v_wallets  uuid[];
  v_banco    public.notificacao;
begin
  select * into n from public.notificacao x where x.id = ligar_duplicata.notificacao_id;
  if not found or n.extraido ->> 'tipo' is distinct from 'compra'
     or n.extraido ->> 'conta_do_cartao' is null or n.status not in ('nova', 'aprovada') then
    return null;
  end if;
  v_carteira := coalesce(n.extraido ->> 'carteira', '') = 'true';

  -- Compras do mesmo cartão e valor na janela, já lidas e sem par.
  with par as (
    select x.id, coalesce(x.extraido ->> 'carteira', '') = 'true' as carteira
      from public.notificacao x
     where x.dono_id = n.dono_id
       and x.lida_em is not null
       and x.extraido ->> 'tipo' = 'compra'
       and x.extraido ->> 'conta_do_cartao' = n.extraido ->> 'conta_do_cartao'
       and x.extraido ->> 'valor' = n.extraido ->> 'valor'
       and x.recebida_em between n.recebida_em - interval '30 minutes' and n.recebida_em + interval '30 minutes'
       and (
         -- Wallet ainda sem decisão
         (coalesce(x.extraido ->> 'carteira', '') = 'true' and x.status = 'nova')
         -- banco que ainda não tem Wallet ligado
         or (coalesce(x.extraido ->> 'carteira', '') <> 'true' and x.status in ('nova', 'aprovada')
             and not exists (select 1 from public.notificacao d where d.duplicata_de = x.id))
       )
  )
  select array_agg(p.id) filter (where not p.carteira), array_agg(p.id) filter (where p.carteira)
    into v_bancos, v_wallets
    from par p;

  if cardinality(v_bancos) is distinct from 1 or cardinality(v_wallets) is distinct from 1 then
    return null;
  end if;
  if n.id <> v_bancos[1] and n.id <> v_wallets[1] then
    return null;
  end if;

  select * into v_banco from public.notificacao x where x.id = v_bancos[1];
  update public.notificacao x
     set status = 'duplicata', classificacao = 'transacao', decidido_por = 'regra',
         motivo = 'Mesma compra da notificação do banco: mesmo valor, mesmo cartão, até 30 min de diferença.',
         decidido_em = now(), duplicata_de = v_banco.id, despesa_id = v_banco.despesa_id
   where x.id = v_wallets[1];
  return v_banco.id;
end;
$$;


-- -----------------------------------------------------------------------------
-- Aplica a leitura do parser a uma notificação ainda não lida. A leitura é o
-- JSON que a rota /api/parser devolve:
--   {"tipo": "descarte", "motivo": "..."}                     filtro 1
--   {"tipo": "compra", "valor": "52.90", "estabelecimento": "...",
--    "final": "1234", "forma": "credito|debito|beneficio", "carteira": false}
--   {"tipo": "desconhecido", "motivo": "..."}                 filtro 3
-- Compra com uma única conta possível vira despesa "não auditada" (filtro 2);
-- o resto fica em dúvida, com o motivo. Roda no pg_cron, sem usuário: o dono
-- vem da notificação, e toda consulta filtra por ele.
-- -----------------------------------------------------------------------------
create function public.aplicar_leitura(notificacao_id uuid, leitura jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  n             public.notificacao;
  v_leitura     jsonb := coalesce(aplicar_leitura.leitura, '{}'::jsonb);
  v_tipo        text := v_leitura ->> 'tipo';
  v_extraido    jsonb := v_leitura - 'id';
  v_carteira    boolean := coalesce(v_leitura ->> 'carteira', '') = 'true';
  v_estab       text := nullif(left(trim(v_leitura ->> 'estabelecimento'), 200), '');
  v_valor       numeric(14,2);
  v_final       text;
  v_forma       public.forma_pagamento;
  v_rotulo      text;
  v_data        date;
  v_contas      uuid[];
  v_cartao      public.conta;  -- conta do cartão, pelo final ou pela instituição do app
  v_conta       public.conta;  -- conta de onde o dinheiro sai
  v_app         text;
  v_instituicao uuid;
  v_prevista    record;
  v_fatura      uuid;
  v_despesa     uuid;
  v_motivo      text;
begin
  select * into n from public.notificacao x
   where x.id = aplicar_leitura.notificacao_id and x.lida_em is null and x.status = 'nova'
     for update;
  if not found then
    return;  -- já lida ou já decidida
  end if;
  v_data := (n.recebida_em at time zone 'America/Sao_Paulo')::date;

  -- Filtro 1: descarte claro.
  if v_tipo = 'descarte' then
    update public.notificacao x
       set lida_em = now(), leitura_pedido_id = null, extraido = v_extraido,
           classificacao = 'informativo', status = 'descartada', decidido_por = 'regra',
           motivo = coalesce(nullif(left(trim(v_leitura ->> 'motivo'), 300), ''), 'Descartada pelo filtro 1.'),
           decidido_em = now()
     where x.id = n.id;
    return;
  end if;

  -- O que veio do parser é conferido de novo aqui.
  if (v_leitura ->> 'valor') ~ '^[0-9]{1,12}(\.[0-9]{1,2})?$' then
    v_valor := (v_leitura ->> 'valor')::numeric(14,2);
  end if;
  if (v_leitura ->> 'final') ~ '^[0-9]{4}$' then
    v_final := v_leitura ->> 'final';
  end if;
  if (v_leitura ->> 'forma') in ('credito', 'debito', 'beneficio') then
    v_forma := (v_leitura ->> 'forma')::public.forma_pagamento;
    v_rotulo := case v_forma when 'credito' then 'crédito' when 'debito' then 'débito' else 'benefício' end;
  end if;

  <<ler>>
  begin
    if v_tipo is distinct from 'compra' then
      v_motivo := coalesce(nullif(left(trim(v_leitura ->> 'motivo'), 300), ''),
                           'O texto não bate com nenhum modelo conhecido deste app.');
      exit ler;
    end if;
    if v_valor is null or v_valor <= 0 then
      v_motivo := 'Não deu para ler o valor da compra.';
      exit ler;
    end if;

    -- O cartão pelo final (regra 32).
    if v_final is not null then
      select array_agg(distinct f.conta_id) into v_contas
        from public.cartao_final f
        join public.conta c on c.id = f.conta_id
       where f.dono_id = n.dono_id and f.final = v_final and not c.arquivada;
      if v_contas is null then
        v_motivo := format('Nenhum cartão com final %s. Cadastre o final em Contas e cartões.', v_final);
        exit ler;
      end if;
      if cardinality(v_contas) > 1 then
        v_motivo := format('O final %s está em mais de um cartão.', v_final);
        exit ler;
      end if;
      select * into v_cartao from public.conta c where c.id = v_contas[1];
    end if;

    -- O Google Wallet não diz se foi débito ou crédito: nunca lança.
    if v_carteira then
      if v_cartao.id is null then
        v_motivo := 'O Google Wallet não diz o final do cartão.';
      else
        v_motivo := 'O Google Wallet não diz se foi débito ou crédito: fica em dúvida até a notificação do banco chegar.';
      end if;
      exit ler;
    end if;

    if v_forma is null then
      v_motivo := 'Não deu para saber a forma de pagamento.';
      exit ler;
    end if;

    if v_final is null then
      -- Sem final, como no iFood: vale a instituição do app de origem.
      select a.nome, a.instituicao_id into v_app, v_instituicao
        from public.app_origem a
       where a.dono_id = n.dono_id and a.id = n.app_origem_id;
      if v_instituicao is null then
        v_motivo := format('Ligue o app %s a uma instituição em Contas e cartões.', coalesce(v_app, n.pacote_android));
        exit ler;
      end if;
      select array_agg(c.id) into v_contas
        from public.conta c
       where c.dono_id = n.dono_id and c.instituicao_id = v_instituicao
         and c.tipo = public.tipo_conta_da_forma(v_forma) and not c.arquivada;
      if v_contas is null then
        v_motivo := format('Nenhuma conta para compra no %s na instituição do app %s.', v_rotulo, v_app);
        exit ler;
      end if;
      if cardinality(v_contas) > 1 then
        v_motivo := format('Mais de uma conta para compra no %s na instituição do app %s: escolha qual.', v_rotulo, v_app);
        exit ler;
      end if;
      select * into v_cartao from public.conta c where c.id = v_contas[1];
      v_conta := v_cartao;
    elsif v_cartao.tipo = public.tipo_conta_da_forma(v_forma) then
      v_conta := v_cartao;
    elsif v_forma = 'debito' and v_cartao.tipo = 'cartao' then
      -- Débito com o final do cartão sai da corrente do mesmo banco (regra 33).
      select array_agg(c.id) into v_contas
        from public.conta c
       where c.dono_id = n.dono_id and c.tipo = 'corrente' and not c.arquivada
         and c.instituicao_id = v_cartao.instituicao_id;
      if cardinality(v_contas) is distinct from 1 then
        v_motivo := format('Compra no débito com o final %s: não deu para achar uma única conta corrente do banco de %s.',
                           v_final, v_cartao.nome);
        exit ler;
      end if;
      select * into v_conta from public.conta c where c.id = v_contas[1];
    else
      v_motivo := format('O final %s é de %s, que não serve para compra no %s.', v_final, v_cartao.nome, v_rotulo);
      exit ler;
    end if;

    -- Conta fixa ainda prevista nesta conta e neste mês: pode ser ela (regra 19).
    select d.id, f.nome into v_prevista
      from public.despesa d
      join public.conta_fixa f on f.id = d.conta_fixa_id
     where d.dono_id = n.dono_id and d.status = 'prevista' and d.conta_id = v_conta.id
       and d.mes_conta_fixa = date_trunc('month', v_data)::date
     order by d.data_compra
     limit 1;
    if found then
      v_extraido := v_extraido || jsonb_build_object('prevista_id', v_prevista.id);
      v_motivo := format('Pode ser a conta fixa %s, prevista para este mês em %s. Confirme a prevista ou lance como compra nova.',
                         v_prevista.nome, v_conta.nome);
      exit ler;
    end if;

    if v_forma = 'credito' then
      v_fatura := public.fatura_da_compra(v_conta.id, v_data);
      if (select f.status from public.fatura f where f.id = v_fatura) <> 'aberta' then
        v_motivo := format('A fatura de %s em que esta compra cai já fechou. Confira antes de lançar.', v_conta.nome);
        exit ler;
      end if;
    end if;
  end;

  if v_cartao.id is not null then
    v_extraido := v_extraido || jsonb_build_object('conta_do_cartao', v_cartao.id);
  end if;
  if v_conta.id is not null then
    v_extraido := v_extraido || jsonb_build_object('conta_id', v_conta.id);
  end if;

  if v_motivo is not null then
    -- Filtro 3: dúvida, com o que foi lido.
    update public.notificacao x
       set lida_em = now(), leitura_pedido_id = null, extraido = v_extraido, motivo = v_motivo
     where x.id = n.id;
  else
    -- Filtro 2: caso claro, entra nas somas como "não auditada".
    insert into public.despesa (dono_id, valor, data_compra, estabelecimento, forma, conta_id, status, fatura_id)
    values (n.dono_id, v_valor, v_data, v_estab, v_forma, v_conta.id,
            case when v_forma = 'credito' then 'na_fatura'::public.status_despesa else 'paga'::public.status_despesa end,
            v_fatura)
    returning id into v_despesa;
    if v_forma <> 'credito' then
      insert into public.movimento (dono_id, tipo, valor, data, conta_id, despesa_id, descricao)
      values (n.dono_id, 'saida', v_valor, v_data, v_conta.id, v_despesa, v_estab);
    end if;

    update public.notificacao x
       set lida_em = now(), leitura_pedido_id = null, extraido = v_extraido,
           classificacao = 'transacao', status = 'aprovada', decidido_por = 'regra',
           motivo = format('Compra no %s em %s, a única conta possível (filtro 2).', v_rotulo, v_conta.nome),
           decidido_em = now(), despesa_id = v_despesa
     where x.id = n.id;
  end if;

  perform public.ligar_duplicata(n.id);
end;
$$;


-- -----------------------------------------------------------------------------
-- Rotina do pg_cron, a cada 10 s:
--   1. aplica as respostas do parser que chegaram;
--   2. a notificação sem resposta em 2 min, ou com resposta ruim, conta uma
--      falha e volta para a fila; na 5ª falha, fica em dúvida;
--   3. manda as próximas não lidas, até 50 por pedido.
-- Sem a URL e o segredo no Vault, não manda nada.
-- -----------------------------------------------------------------------------
create function public.ler_notificacoes()
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_url      text;
  v_segredo  text;
  v_pedido   record;
  v_resposta record;
  v_corpo    jsonb;
  v_leitura  jsonb;
  v_ids      uuid[];
  v_lote     jsonb;
  v_novo     bigint;
  r          record;
begin
  -- Uma rodada por vez: a outra espera esta terminar.
  perform pg_advisory_xact_lock(hashtext('public.ler_notificacoes'));

  -- 1 e 2. Respostas dos pedidos em andamento.
  for v_pedido in
    select x.leitura_pedido_id as id, min(x.leitura_pedida_em) as pedida_em
      from public.notificacao x
     where x.lida_em is null and x.leitura_pedido_id is not null
     group by x.leitura_pedido_id
  loop
    select h.status_code, h.content, h.timed_out into v_resposta
      from net._http_response h where h.id = v_pedido.id;
    if not found then
      if v_pedido.pedida_em < now() - interval '2 minutes' then
        update public.notificacao x
           set leitura_pedido_id = null, tentativas_leitura = least(x.tentativas_leitura + 1, 5)
         where x.leitura_pedido_id = v_pedido.id and x.lida_em is null;
      end if;
      continue;
    end if;

    v_corpo := null;
    if v_resposta.status_code = 200 and not coalesce(v_resposta.timed_out, false) then
      begin
        v_corpo := v_resposta.content::jsonb;
      exception when others then
        v_corpo := null;
      end;
    end if;

    for r in
      select x.id from public.notificacao x
       where x.leitura_pedido_id = v_pedido.id and x.lida_em is null
       order by x.recebida_em, x.chegou_em
    loop
      select l.valor into v_leitura
        from jsonb_array_elements(case when jsonb_typeof(v_corpo -> 'leituras') = 'array'
                                       then v_corpo -> 'leituras' else '[]'::jsonb end) as l (valor)
       where l.valor ->> 'id' = r.id::text
       limit 1;
      if v_leitura is null then
        update public.notificacao x
           set leitura_pedido_id = null, tentativas_leitura = least(x.tentativas_leitura + 1, 5)
         where x.id = r.id;
        continue;
      end if;
      begin
        perform public.aplicar_leitura(r.id, v_leitura);
      exception when others then
        -- Um erro numa notificação não trava as outras: ela fica em dúvida.
        update public.notificacao x
           set lida_em = now(), leitura_pedido_id = null, extraido = v_leitura - 'id',
               motivo = left('Erro ao aplicar a leitura: ' || sqlerrm, 300)
         where x.id = r.id;
      end;
    end loop;
  end loop;

  -- Esgotou as tentativas: fica em dúvida, sem leitura.
  update public.notificacao x
     set lida_em = now(), motivo = 'A leitura automática falhou 5 vezes. Decida pelo texto original.'
   where x.lida_em is null and x.leitura_pedido_id is null and x.tentativas_leitura >= 5;

  -- 3. Próximo pedido.
  select s.decrypted_secret into v_url from vault.decrypted_secrets s where s.name = 'parser_url';
  select s.decrypted_secret into v_segredo from vault.decrypted_secrets s where s.name = 'parser_segredo';
  if v_url is null or v_segredo is null then
    return;
  end if;

  select array_agg(t.id), jsonb_agg(jsonb_build_object('id', t.id, 'pacote', t.pacote_android, 'texto', t.texto_original))
    into v_ids, v_lote
    from (select x.id, x.pacote_android, x.texto_original
            from public.notificacao x
           where x.lida_em is null and x.leitura_pedido_id is null and x.status = 'nova'
             and x.tentativas_leitura < 5
           order by x.chegou_em
           limit 50) t;
  if v_ids is null then
    return;
  end if;

  v_novo := net.http_post(
    url := v_url,
    body := jsonb_build_object('notificacoes', v_lote),
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_segredo),
    timeout_milliseconds := 20000
  );
  update public.notificacao x
     set leitura_pedido_id = v_novo, leitura_pedida_em = now()
   where x.id = any (v_ids);
end;
$$;


-- -----------------------------------------------------------------------------
-- Caixa de entrada: o que você (ou a IA, no MCP) decide. O autor vem da
-- autenticação (regra 35); o motivo, quando há, vai também para o histórico.
-- -----------------------------------------------------------------------------

-- Lança a despesa de uma notificação em dúvida, com os dados conferidos no
-- formulário, pela mesma regra de Despesas. Com prevista_id, confirma a conta
-- fixa prevista em vez de criar uma compra nova (regra 19). Compra parcelada
-- não se lança por aqui por ora: descarte e lance em Despesas.
create function public.lancar_da_notificacao(
  notificacao_id  uuid,
  valor           numeric,
  data_compra     date,
  forma           public.forma_pagamento,
  conta_id        uuid default null,
  categoria_id    uuid default null,
  descricao       text default null,
  estabelecimento text default null,
  pago_em         date default null,
  prevista_id     uuid default null,
  motivo          text default null
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  n         public.notificacao;
  v_motivo  text := nullif(trim(lancar_da_notificacao.motivo), '');
  v_despesa uuid;
begin
  select * into n from public.notificacao x where x.id = lancar_da_notificacao.notificacao_id for update;
  if not found then
    raise exception 'Notificação não encontrada' using errcode = 'P0002';
  end if;
  if n.status <> 'nova' then
    raise exception 'Esta notificação já foi decidida' using errcode = '22023';
  end if;
  if lancar_da_notificacao.prevista_id is not null
     and not exists (select 1 from public.despesa d
                      where d.id = lancar_da_notificacao.prevista_id and d.status = 'prevista') then
    raise exception 'A conta fixa prevista não está mais pendente' using errcode = '22023';
  end if;

  perform set_config('app.motivo', coalesce(v_motivo, ''), true);
  v_despesa := public.salvar_despesa(
    lancar_da_notificacao.prevista_id, lancar_da_notificacao.valor, lancar_da_notificacao.data_compra,
    lancar_da_notificacao.forma, lancar_da_notificacao.conta_id, lancar_da_notificacao.categoria_id,
    lancar_da_notificacao.descricao, lancar_da_notificacao.estabelecimento, lancar_da_notificacao.pago_em);

  update public.notificacao x
     set status = 'aprovada', classificacao = 'transacao',
         decidido_por = case when (select auth.jwt()) ? 'client_id' then 'ia'::public.autor else 'voce'::public.autor end,
         motivo = coalesce(v_motivo, case when lancar_da_notificacao.prevista_id is null
                                          then 'Lançada da caixa de entrada.'
                                          else 'Confirmada como a conta fixa prevista.' end),
         decidido_em = now(), despesa_id = v_despesa, lida_em = coalesce(x.lida_em, now()), leitura_pedido_id = null
   where x.id = n.id;
  -- As duplicatas dela apontam para a mesma despesa.
  update public.notificacao x
     set despesa_id = v_despesa
   where x.duplicata_de = n.id and x.despesa_id is distinct from v_despesa;
  return v_despesa;
end;
$$;

-- Descarta uma notificação em dúvida. O motivo é obrigatório.
create function public.descartar_notificacao(notificacao_id uuid, motivo text)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  n        public.notificacao;
  v_motivo text := nullif(trim(descartar_notificacao.motivo), '');
begin
  if v_motivo is null then
    raise exception 'Diga por que descartar' using errcode = '22023';
  end if;
  select * into n from public.notificacao x where x.id = descartar_notificacao.notificacao_id for update;
  if not found then
    raise exception 'Notificação não encontrada' using errcode = 'P0002';
  end if;
  if n.status <> 'nova' then
    raise exception 'Esta notificação já foi decidida' using errcode = '22023';
  end if;

  perform set_config('app.motivo', v_motivo, true);
  update public.notificacao x
     set status = 'descartada', classificacao = 'informativo',
         decidido_por = case when (select auth.jwt()) ? 'client_id' then 'ia'::public.autor else 'voce'::public.autor end,
         motivo = left(v_motivo, 300), decidido_em = now(), lida_em = coalesce(x.lida_em, now()),
         leitura_pedido_id = null
   where x.id = n.id;
end;
$$;

-- Marca uma notificação em dúvida como a mesma compra de outra (a que
-- prevalece). As que já eram duplicata dela passam a apontar para a outra.
create function public.marcar_duplicata(notificacao_id uuid, duplicata_de uuid, motivo text default null)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  n        public.notificacao;
  v_outra  public.notificacao;
  v_motivo text := nullif(trim(marcar_duplicata.motivo), '');
begin
  select * into n from public.notificacao x where x.id = marcar_duplicata.notificacao_id for update;
  if not found then
    raise exception 'Notificação não encontrada' using errcode = 'P0002';
  end if;
  if n.status <> 'nova' then
    raise exception 'Esta notificação já foi decidida' using errcode = '22023';
  end if;
  select * into v_outra from public.notificacao x where x.id = marcar_duplicata.duplicata_de;
  if not found then
    raise exception 'A outra notificação não foi encontrada' using errcode = 'P0002';
  end if;
  if v_outra.id = n.id then
    raise exception 'Escolha outra notificação' using errcode = '22023';
  end if;
  if v_outra.status not in ('nova', 'aprovada') then
    raise exception 'A outra notificação foi descartada ou já é duplicata: escolha a que vale' using errcode = '22023';
  end if;

  perform set_config('app.motivo', coalesce(v_motivo, ''), true);
  update public.notificacao x
     set status = 'duplicata', classificacao = 'transacao',
         decidido_por = case when (select auth.jwt()) ? 'client_id' then 'ia'::public.autor else 'voce'::public.autor end,
         motivo = coalesce(left(v_motivo, 300), 'Mesma compra de outra notificação.'),
         decidido_em = now(), duplicata_de = v_outra.id, despesa_id = v_outra.despesa_id,
         lida_em = coalesce(x.lida_em, now()), leitura_pedido_id = null
   where x.id = n.id;
  update public.notificacao x
     set duplicata_de = v_outra.id, despesa_id = v_outra.despesa_id
   where x.duplicata_de = n.id;
end;
$$;

-- Confere a compra que a regra lançou: escolhe a categoria, e ela deixa de
-- ser "não auditada".
create function public.conferir_notificacao(notificacao_id uuid, categoria_id uuid default null, motivo text default null)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  n        public.notificacao;
  v_motivo text := nullif(trim(conferir_notificacao.motivo), '');
begin
  select * into n from public.notificacao x where x.id = conferir_notificacao.notificacao_id for update;
  if not found then
    raise exception 'Notificação não encontrada' using errcode = 'P0002';
  end if;
  if n.status <> 'aprovada' or n.decidido_por <> 'regra' then
    raise exception 'Só se confere a compra que a regra lançou' using errcode = '22023';
  end if;

  perform set_config('app.motivo', coalesce(v_motivo, ''), true);
  update public.despesa d
     set categoria_id = conferir_notificacao.categoria_id
   where (d.id = n.despesa_id or d.estorno_de = n.despesa_id)  -- o estorno abate na categoria dela (regra 22)
     and d.categoria_id is distinct from conferir_notificacao.categoria_id;
  update public.notificacao x
     set decidido_por = case when (select auth.jwt()) ? 'client_id' then 'ia'::public.autor else 'voce'::public.autor end,
         motivo = coalesce(left(v_motivo, 300), 'Conferida.'), decidido_em = now()
   where x.id = n.id;
end;
$$;

-- Reabre o que a regra decidiu: a notificação volta para a dúvida, e a
-- despesa que a regra criou é apagada. O que você decidiu se desfaz pelo
-- histórico.
create function public.reabrir_notificacao(notificacao_id uuid, motivo text default null)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  n        public.notificacao;
  v_motivo text := nullif(trim(reabrir_notificacao.motivo), '');
  v_despesa uuid;
begin
  select * into n from public.notificacao x where x.id = reabrir_notificacao.notificacao_id for update;
  if not found then
    raise exception 'Notificação não encontrada' using errcode = 'P0002';
  end if;
  if n.status = 'nova' or n.decidido_por <> 'regra' then
    raise exception 'Só se reabre aqui o que a regra decidiu. O que você decidiu se desfaz pelo histórico'
      using errcode = '22023';
  end if;
  if n.status = 'aprovada' then
    v_despesa := n.despesa_id;
    if exists (select 1 from public.despesa d where d.estorno_de = v_despesa) then
      raise exception 'Esta compra tem estorno: exclua o estorno antes' using errcode = '22023';
    end if;
  end if;

  perform set_config('app.motivo', coalesce(v_motivo, ''), true);
  update public.notificacao x
     set status = 'nova', classificacao = 'duvida', decidido_por = null, decidido_em = null,
         motivo = coalesce(left(v_motivo, 300), left(format('Reaberta. A regra tinha decidido: %s', n.motivo), 300)),
         despesa_id = null, duplicata_de = null
   where x.id = n.id;
  if v_despesa is not null then
    update public.notificacao x set despesa_id = null where x.duplicata_de = n.id;
    perform public.excluir_despesa(v_despesa);
  end if;
end;
$$;


-- -----------------------------------------------------------------------------
-- Excluir despesa: igual à do passo 4, mas recusa a que veio de notificação,
-- que se desfaz pela caixa de entrada (regra) ou pelo histórico (você).
-- -----------------------------------------------------------------------------
create or replace function public.excluir_despesa(despesa_id uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_atual public.despesa;
  v_autor public.autor;
begin
  select * into v_atual from public.despesa d where d.id = excluir_despesa.despesa_id for update;
  if not found then
    raise exception 'Despesa não encontrada' using errcode = 'P0002';
  end if;
  if v_atual.parcelamento_id is not null then
    raise exception 'Parcela de compra parcelada não se exclui por aqui' using errcode = '22023';
  end if;
  if v_atual.status = 'prevista' then
    raise exception 'Despesa prevista de conta fixa não se exclui por aqui' using errcode = '22023';
  end if;
  select x.decidido_por into v_autor
    from public.notificacao x
   where x.despesa_id = excluir_despesa.despesa_id
   order by x.status = 'duplicata'
   limit 1;
  if found then
    if v_autor = 'regra' then
      raise exception 'Esta compra foi lançada pela regra a partir de uma notificação: para apagá-la, reabra a notificação na Caixa de entrada'
        using errcode = '22023';
    end if;
    raise exception 'Esta compra veio de uma notificação: para apagá-la, desfaça o lançamento no Histórico'
      using errcode = '22023';
  end if;

  delete from public.movimento m where m.despesa_id = excluir_despesa.despesa_id;
  delete from public.despesa d where d.id = excluir_despesa.despesa_id;
  perform public.acertar_pagamento(v_atual.fatura_id);
end;
$$;


-- -----------------------------------------------------------------------------
-- Rotinas do pg_cron. O registro de cada rodada fica 3 dias.
-- -----------------------------------------------------------------------------
select cron.schedule('ler-notificacoes', '10 seconds', 'select public.ler_notificacoes()');
select cron.schedule('limpar-registro-do-cron', '30 6 * * *',
  $$delete from cron.job_run_details where end_time < now() - interval '3 days'$$);


-- -----------------------------------------------------------------------------
-- Permissões: a leitura só roda no pg_cron; a caixa de entrada, para quem
-- está logado.
-- -----------------------------------------------------------------------------
revoke execute on function public.ligar_duplicata(uuid), public.aplicar_leitura(uuid, jsonb),
  public.ler_notificacoes()
  from public, anon, authenticated;
revoke execute on function
  public.lancar_da_notificacao(uuid, numeric, date, public.forma_pagamento, uuid, uuid, text, text, date, uuid, text),
  public.descartar_notificacao(uuid, text), public.marcar_duplicata(uuid, uuid, text),
  public.conferir_notificacao(uuid, uuid, text), public.reabrir_notificacao(uuid, text)
  from public, anon;
grant execute on function
  public.lancar_da_notificacao(uuid, numeric, date, public.forma_pagamento, uuid, uuid, text, text, date, uuid, text),
  public.descartar_notificacao(uuid, text), public.marcar_duplicata(uuid, uuid, text),
  public.conferir_notificacao(uuid, uuid, text), public.reabrir_notificacao(uuid, text)
  to authenticated;
