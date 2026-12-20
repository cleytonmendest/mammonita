-- Finais em conta (issue #40). O cartão de débito ou de benefício que não é
-- um cartão de crédito (o do iFood, por exemplo) guarda os finais na própria
-- conta corrente. No débito, o final de uma conta leva a compra para ela; no
-- crédito, só os cartões valem, como antes (regra 33). O Google Wallet com o
-- final de uma conta continua em dúvida sozinho e vira duplicata quando o
-- aviso do banco da mesma compra chega.

alter table public.conta
  add column finais text[] not null default '{}';

alter table public.conta
  add constraint conta_finais_validos check (public.finais_validos(finais)),
  -- Poupança e dinheiro não têm cartão.
  add constraint conta_finais_so_corrente check (finais = '{}' or tipo = 'corrente');

comment on column public.conta.finais is
  'Os 4 últimos dígitos do cartão de débito ou de benefício desta conta, como aparecem nas notificações. Só na conta corrente.';

-- No histórico, a conta já gravada ganha a lista vazia: desfazer uma operação
-- antiga recria a conta com a coluna preenchida.
update public.historico h
   set antes = case when h.antes is null or h.antes ? 'finais' then h.antes
                    else h.antes || '{"finais": []}'::jsonb end,
       depois = case when h.depois is null or h.depois ? 'finais' then h.depois
                     else h.depois || '{"finais": []}'::jsonb end
 where h.tabela = 'conta';


-- Os finais digitados, sem espaços e sem repetir, na ordem em que vieram.
create function public.limpar_finais(finais text[])
returns text[]
language sql
immutable
set search_path = ''
as $$
  select coalesce(array_agg(f.final order by f.primeiro), '{}')
    from (select trim(u.final) as final, min(u.ordem) as primeiro
            from unnest(coalesce(limpar_finais.finais, '{}')) with ordinality as u (final, ordem)
           where trim(u.final) <> ''
           group by trim(u.final)) as f
$$;
revoke execute on function public.limpar_finais(text[]) from public, anon;
grant execute on function public.limpar_finais(text[]) to authenticated;


-- -----------------------------------------------------------------------------
-- Cadastro e edição da conta recebem os finais.
-- -----------------------------------------------------------------------------

drop function public.criar_conta(text, public.tipo_conta, uuid, numeric, numeric, boolean, public.cor_marcador);
create function public.criar_conta(
  nome text,
  tipo public.tipo_conta,
  instituicao_id uuid default null,
  saldo_inicial numeric default null,
  cheque_especial numeric default 0,
  padrao boolean default false,
  cor public.cor_marcador default null,
  finais text[] default '{}'
)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_id uuid;
  -- Só a corrente tem cheque especial.
  v_cheque numeric := case when criar_conta.tipo = 'corrente' then coalesce(criar_conta.cheque_especial, 0) else 0 end;
  v_finais text[] := public.limpar_finais(criar_conta.finais);
begin
  if nullif(trim(criar_conta.nome), '') is null then
    raise exception 'Dê um nome à conta' using errcode = '22023';
  end if;
  if criar_conta.tipo is null then
    raise exception 'Escolha o tipo da conta' using errcode = '22023';
  end if;
  if v_cheque < 0 then
    raise exception 'O cheque especial não pode ser negativo' using errcode = '22023';
  end if;
  if coalesce(criar_conta.padrao, false) and criar_conta.tipo <> 'corrente' then
    raise exception 'Só a conta corrente pode ser a padrão' using errcode = '22023';
  end if;
  if not public.finais_validos(v_finais) then
    raise exception 'Cada final tem 4 dígitos, como aparece na notificação' using errcode = '22023';
  end if;
  if cardinality(v_finais) > 0 and criar_conta.tipo <> 'corrente' then
    raise exception 'Só a conta corrente tem finais: poupança e dinheiro não têm cartão' using errcode = '22023';
  end if;

  insert into public.conta (nome, tipo, instituicao_id, cheque_especial, cor, finais)
  values (
    trim(criar_conta.nome),
    criar_conta.tipo,
    -- Dinheiro em espécie não tem banco.
    case when criar_conta.tipo = 'dinheiro' then null else criar_conta.instituicao_id end,
    v_cheque,
    criar_conta.cor,
    v_finais
  )
  returning id into v_id;

  perform public.definir_saldo_inicial(v_id, criar_conta.saldo_inicial);

  -- A primeira corrente vira a padrão (a conta principal do usuário). Depois,
  -- só quando a pessoa marca.
  if criar_conta.tipo = 'corrente' then
    update public.usuario u
       set conta_principal_id = v_id
     where u.id = (select auth.uid())
       and (u.conta_principal_id is null or coalesce(criar_conta.padrao, false));
  end if;

  return v_id;
end;
$$;
revoke execute on function public.criar_conta(text, public.tipo_conta, uuid, numeric, numeric, boolean, public.cor_marcador, text[]) from public, anon;
grant execute on function public.criar_conta(text, public.tipo_conta, uuid, numeric, numeric, boolean, public.cor_marcador, text[]) to authenticated;

-- Sem finais (null), a edição mantém os que estão.
drop function public.editar_conta(uuid, text, public.tipo_conta, uuid, numeric, numeric, boolean, public.cor_marcador);
create function public.editar_conta(
  conta_id uuid,
  nome text,
  tipo public.tipo_conta,
  instituicao_id uuid default null,
  cheque_especial numeric default 0,
  saldo_inicial numeric default null,
  padrao boolean default false,
  cor public.cor_marcador default null,
  finais text[] default null
)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_conta public.conta;
  v_nome text := nullif(trim(editar_conta.nome), '');
  -- Sair da corrente zera o cheque especial.
  v_cheque numeric := case when editar_conta.tipo = 'corrente' then coalesce(editar_conta.cheque_especial, 0) else 0 end;
  v_instituicao uuid := case when editar_conta.tipo = 'dinheiro' then null else editar_conta.instituicao_id end;
  v_cor public.cor_marcador;
  v_finais text[];
begin
  select * into v_conta from public.conta c where c.id = editar_conta.conta_id for update;
  if not found then
    raise exception 'Conta não encontrada' using errcode = 'P0002';
  end if;
  if v_nome is null then
    raise exception 'Dê um nome à conta' using errcode = '22023';
  end if;
  if editar_conta.tipo is null then
    raise exception 'Escolha o tipo da conta' using errcode = '22023';
  end if;
  if v_cheque < 0 then
    raise exception 'O cheque especial não pode ser negativo' using errcode = '22023';
  end if;
  if coalesce(editar_conta.padrao, false) then
    if editar_conta.tipo <> 'corrente' then
      raise exception 'Só a conta corrente pode ser a padrão' using errcode = '22023';
    end if;
    if v_conta.arquivada then
      raise exception 'Conta arquivada não pode ser a padrão' using errcode = '22023';
    end if;
  end if;
  v_finais := case when editar_conta.finais is null then v_conta.finais else public.limpar_finais(editar_conta.finais) end;
  if not public.finais_validos(v_finais) then
    raise exception 'Cada final tem 4 dígitos, como aparece na notificação' using errcode = '22023';
  end if;
  if cardinality(v_finais) > 0 and editar_conta.tipo <> 'corrente' then
    raise exception 'Só a conta corrente tem finais. Para mudar o tipo, apague os finais antes' using errcode = '22023';
  end if;
  v_cor := coalesce(editar_conta.cor, v_conta.cor);

  -- O gatilho conferir_mudanca confere a troca de tipo.
  update public.conta c
     set nome = v_nome, tipo = editar_conta.tipo, instituicao_id = v_instituicao, cheque_especial = v_cheque, cor = v_cor,
         finais = v_finais
   where c.id = v_conta.id
     and (c.nome, c.tipo, c.instituicao_id, c.cheque_especial, c.cor, c.finais)
         is distinct from (v_nome, editar_conta.tipo, v_instituicao, v_cheque, v_cor, v_finais);

  if editar_conta.saldo_inicial is not null then
    perform public.definir_saldo_inicial(v_conta.id, editar_conta.saldo_inicial);
  end if;

  if coalesce(editar_conta.padrao, false) then
    update public.usuario u
       set conta_principal_id = v_conta.id
     where u.id = (select auth.uid()) and u.conta_principal_id is distinct from v_conta.id;
  end if;
end;
$$;
revoke execute on function public.editar_conta(uuid, text, public.tipo_conta, uuid, numeric, numeric, boolean, public.cor_marcador, text[]) from public, anon;
grant execute on function public.editar_conta(uuid, text, public.tipo_conta, uuid, numeric, numeric, boolean, public.cor_marcador, text[]) to authenticated;


-- -----------------------------------------------------------------------------
-- A leitura procura o final nos cartões e nas contas.
-- -----------------------------------------------------------------------------
-- O extraído ganha `instituicao_id`: a do app que avisou ou, no Google Wallet,
-- a do cartão ou das contas do final. É por ela que o Wallet acha o aviso do
-- banco que não manda o final, como o do iFood.

create or replace function public.aplicar_leitura(notificacao_id uuid, leitura jsonb)
returns void
language plpgsql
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
  v_cartoes     uuid[];
  v_do_final    uuid[];         -- contas correntes com o final lido
  v_cartao      public.cartao;  -- o cartão do final lido, ou o de crédito pela instituição do app
  v_conta       public.conta;   -- conta de onde o dinheiro sai, fora do crédito
  v_onde        text;           -- nome do cartão (crédito) ou da conta
  v_app         text;
  v_instituicao uuid;           -- a do app que avisou; no Google Wallet, a do final
  v_prevista    record;
  v_fatura      uuid;
  v_compra      uuid;
  v_motivo      text;
  v_aprovada    text;           -- o motivo do filtro 2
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
  if (v_leitura ->> 'forma') in ('credito', 'debito') then
    v_forma := (v_leitura ->> 'forma')::public.forma_pagamento;
    v_rotulo := case v_forma when 'credito' then 'crédito' else 'débito' end;
  end if;
  select a.nome, a.instituicao_id into v_app, v_instituicao
    from public.app_origem a
   where a.dono_id = n.dono_id and a.id = n.app_origem_id;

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

    -- O cartão e as contas pelo final (regra 32). O final só diz qual cartão;
    -- débito ou crédito vem da forma que a notificação escreve (regra 33).
    if v_final is not null then
      select array_agg(k.id) into v_cartoes
        from public.cartao k
       where k.dono_id = n.dono_id and v_final = any (k.finais) and not k.arquivado;
      select array_agg(c.id) into v_do_final
        from public.conta c
       where c.dono_id = n.dono_id and v_final = any (c.finais) and not c.arquivada;
      if cardinality(v_cartoes) = 1 then
        select * into v_cartao from public.cartao k where k.id = v_cartoes[1];
      end if;
    end if;

    -- O Google Wallet não diz se foi débito ou crédito: nunca lança.
    if v_carteira then
      -- A instituição do final, quando o cartão e as contas dele são de uma só.
      select case when count(distinct t.instituicao_id) = 1 and count(*) = count(t.instituicao_id)
                  then min(t.instituicao_id::text)::uuid end
        into v_instituicao
        from (select k.instituicao_id from public.cartao k where k.id = any (coalesce(v_cartoes, '{}'))
              union all
              select c.instituicao_id from public.conta c where c.id = any (coalesce(v_do_final, '{}'))) as t;
      if v_final is null then
        v_motivo := 'O Google Wallet não diz o final do cartão.';
      elsif cardinality(v_cartoes) > 1 then
        v_motivo := format('O final %s está em mais de um cartão.', v_final);
      elsif v_cartoes is null and v_do_final is null then
        v_motivo := format('Nenhum cartão ou conta com final %s. Cadastre o final no cartão ou na conta.', v_final);
      else
        if v_cartao.id is null and cardinality(v_do_final) = 1 then
          select * into v_conta from public.conta c where c.id = v_do_final[1];
        end if;
        v_motivo := 'O Google Wallet não diz se foi débito ou crédito: fica em dúvida até a notificação do banco chegar.';
      end if;
      exit ler;
    end if;

    if v_forma is null then
      v_motivo := 'Não deu para saber a forma de pagamento.';
      exit ler;
    end if;

    if v_forma = 'debito' and v_do_final is not null then
      -- O final de uma conta (cartão de débito ou de benefício) leva a compra
      -- para ela. O mesmo final em mais de uma, como os saldos do iFood, que
      -- dividem o cartão (regra 26): a auditoria escolhe o saldo.
      if cardinality(v_do_final) > 1 then
        v_motivo := format('O final %s está em mais de uma conta: escolha de qual saldo saiu.', v_final);
        exit ler;
      end if;
      select * into v_conta from public.conta c where c.id = v_do_final[1];
      v_aprovada := format('Compra no débito em %s, a conta do final %s (filtro 2).', v_conta.nome, v_final);
    elsif cardinality(v_cartoes) > 1 then
      v_motivo := format('O final %s está em mais de um cartão.', v_final);
      exit ler;
    elsif v_cartao.id is null and v_forma = 'credito' and v_final is not null then
      v_motivo := case when v_do_final is null
                       then format('Nenhum cartão com final %s. Cadastre o final em Cartões.', v_final)
                       else format('O final %s é de uma conta, e a compra foi no crédito. Cadastre o final no cartão de crédito.', v_final)
                  end;
      exit ler;
    elsif v_cartao.id is null then
      -- Sem final, como no iFood, ou débito com um final que não está em
      -- nenhum cartão nem conta: vale a instituição do app.
      if v_instituicao is null then
        v_motivo := format('Ligue o app %s a uma instituição em Contas.', coalesce(v_app, n.pacote_android));
        exit ler;
      end if;
      if v_forma = 'credito' then
        select array_agg(k.id) into v_cartoes
          from public.cartao k
         where k.dono_id = n.dono_id and k.instituicao_id = v_instituicao and not k.arquivado;
        if v_cartoes is null then
          v_motivo := format('Nenhum cartão de crédito na instituição do app %s.', v_app);
          exit ler;
        end if;
        if cardinality(v_cartoes) > 1 then
          v_motivo := format('Mais de um cartão de crédito na instituição do app %s: escolha qual.', v_app);
          exit ler;
        end if;
        select * into v_cartao from public.cartao k where k.id = v_cartoes[1];
      else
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
        select * into v_conta from public.conta c where c.id = v_contas[1];
      end if;
    elsif v_forma = 'debito' then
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
    end if;

    v_onde := case when v_forma = 'credito' then v_cartao.nome else v_conta.nome end;
    -- Conta fixa ainda prevista neste cartão ou nesta conta e neste mês: pode
    -- ser ela (regra 19).
    select m.id, f.nome into v_prevista
      from public.movimento m
      join public.conta_fixa f on f.id = m.conta_fixa_id
     where m.dono_id = n.dono_id and m.tipo = 'saida' and m.status = 'prevista'
       and case when v_forma = 'credito' then m.cartao_id = v_cartao.id else m.conta_id = v_conta.id end
       and m.mes_conta_fixa = date_trunc('month', v_data)::date
     order by m.data
     limit 1;
    if found then
      v_extraido := v_extraido || jsonb_build_object('prevista_id', v_prevista.id);
      v_motivo := format('Pode ser a conta fixa %s, prevista para este mês em %s. Confirme a prevista ou lance como compra nova.',
                         v_prevista.nome, v_onde);
      exit ler;
    end if;

    if v_forma = 'credito' then
      v_fatura := public.fatura_da_compra(v_cartao.id, v_data);
      if (select f.status from public.fatura f where f.id = v_fatura) <> 'aberta' then
        v_motivo := format('A fatura de %s em que esta compra cai já fechou. Confira antes de lançar.', v_cartao.nome);
        exit ler;
      end if;
    end if;
  end;

  -- O cartão lido, a conta de onde o dinheiro sai e a instituição: a caixa de
  -- entrada preenche o lançamento com eles, e a duplicata do Google Wallet se
  -- acha por eles.
  if v_cartao.id is not null then
    v_extraido := v_extraido || jsonb_build_object('cartao_id', v_cartao.id);
  end if;
  if v_conta.id is not null then
    v_extraido := v_extraido || jsonb_build_object('conta_id', v_conta.id);
  end if;
  if v_tipo = 'compra' and v_instituicao is not null then
    v_extraido := v_extraido || jsonb_build_object('instituicao_id', v_instituicao);
  end if;

  if v_motivo is not null then
    -- Filtro 3: dúvida, com o que foi lido.
    update public.notificacao x
       set lida_em = now(), leitura_pedido_id = null, extraido = v_extraido, motivo = v_motivo
     where x.id = n.id;
  else
    -- Filtro 2: caso claro, entra nas somas como "não auditada".
    insert into public.movimento (dono_id, tipo, valor, data, estabelecimento, forma, conta_id, cartao_id, status, fatura_id)
    values (n.dono_id, 'saida', v_valor, v_data, v_estab, v_forma, v_conta.id,
            case when v_forma = 'credito' then v_cartao.id end,  -- no débito da regra 33, o cartão só deu o final
            case when v_forma = 'credito' then 'na_fatura'::public.status_movimento else 'realizada'::public.status_movimento end,
            v_fatura)
    returning id into v_compra;

    update public.notificacao x
       set lida_em = now(), leitura_pedido_id = null, extraido = v_extraido,
           classificacao = 'transacao', status = 'aprovada', decidido_por = 'regra',
           motivo = coalesce(v_aprovada, format('Compra no %s em %s, a única conta possível (filtro 2).', v_rotulo, v_onde)),
           decidido_em = now(), movimento_id = v_compra
     where x.id = n.id;
  end if;

  perform public.ligar_duplicata(n.id);
end;
$$;


-- -----------------------------------------------------------------------------
-- A duplicata do Google Wallet também se acha pela instituição.
-- -----------------------------------------------------------------------------
-- Como antes, o Wallet e o aviso do banco se ligam pelo mesmo cartão ou pela
-- mesma conta. Quando um dos dois avisos não traz o final, como o do iFood,
-- vale a mesma instituição (Pipeline, item 6): é o que liga o Wallet ao aviso
-- do iFood que ficou em dúvida entre dois saldos do mesmo cartão.

create or replace function public.ligar_duplicata(notificacao_id uuid)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  n          public.notificacao;
  v_bancos   uuid[];
  v_wallets  uuid[];
  v_banco    public.notificacao;
  v_wallet   public.notificacao;
begin
  select * into n from public.notificacao x where x.id = ligar_duplicata.notificacao_id;
  if not found or n.extraido ->> 'tipo' is distinct from 'compra'
     or coalesce(n.extraido ->> 'cartao_id', n.extraido ->> 'conta_id', n.extraido ->> 'instituicao_id') is null
     or n.status not in ('nova', 'aprovada') then
    return null;
  end if;

  -- Compras do mesmo valor na janela, pelo mesmo cartão ou conta (ou pela
  -- mesma instituição, quando uma não traz o final), já lidas e sem par.
  with par as (
    select x.id, coalesce(x.extraido ->> 'carteira', '') = 'true' as carteira
      from public.notificacao x
     where x.dono_id = n.dono_id
       and x.lida_em is not null
       and x.extraido ->> 'tipo' = 'compra'
       and (x.id = n.id
            or coalesce(x.extraido ->> 'cartao_id', x.extraido ->> 'conta_id')
               = coalesce(n.extraido ->> 'cartao_id', n.extraido ->> 'conta_id')
            or (x.extraido ->> 'instituicao_id' = n.extraido ->> 'instituicao_id'
                and (coalesce(x.extraido ->> 'final', '') !~ '^[0-9]{4}$'
                     or coalesce(n.extraido ->> 'final', '') !~ '^[0-9]{4}$')))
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
  select * into v_wallet from public.notificacao x where x.id = v_wallets[1];
  update public.notificacao x
     set status = 'duplicata', classificacao = 'transacao', decidido_por = 'regra',
         motivo = case when coalesce(v_banco.extraido ->> 'cartao_id', v_banco.extraido ->> 'conta_id')
                            = coalesce(v_wallet.extraido ->> 'cartao_id', v_wallet.extraido ->> 'conta_id')
                       then 'Mesma compra da notificação do banco: mesmo valor, mesmo cartão, até 30 min de diferença.'
                       else 'Mesma compra da notificação do banco: mesmo valor, mesma instituição, até 30 min de diferença.'
                  end,
         decidido_em = now(), duplicata_de = v_banco.id, movimento_id = v_banco.movimento_id
   where x.id = v_wallet.id;
  return v_banco.id;
end;
$$;
