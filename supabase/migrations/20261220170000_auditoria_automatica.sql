-- Auditoria automática (feature 7). A regra faz mais duas coisas sozinha: a
-- compra lançada pelo filtro 2 ganha a categoria das compras anteriores no
-- mesmo estabelecimento, quando todas têm a mesma; e o segundo aviso de uma
-- compra igual (mesmo valor, mesmo cartão ou conta, até 30 minutos) vai para
-- a dúvida, em vez de lançar duas vezes. O resto da auditoria fica com a IA,
-- pelo MCP. Nenhuma tabela muda.


-- O nome do estabelecimento para comparar: sem acento, em minúsculas e com um
-- espaço só entre as palavras. "PADARIA  Pão Quente" e "padaria pao quente"
-- são o mesmo lugar.
create function public.nome_do_estabelecimento(nome text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select nullif(trim(regexp_replace(lower(translate(nome_do_estabelecimento.nome,
                'ÁÀÂÃÄáàâãäÉÈÊËéèêëÍÌÎÏíìîïÓÒÔÕÖóòôõöÚÙÛÜúùûüÇçÑñ',
                'AAAAAaaaaaEEEEeeeeIIIIiiiiOOOOOoooooUUUUuuuuCcNn')), '\s+', ' ', 'g')), '')
$$;
revoke execute on function public.nome_do_estabelecimento(text) from public, anon;
grant execute on function public.nome_do_estabelecimento(text) to authenticated;


-- As categorias das compras anteriores em cada estabelecimento pedido, com
-- quantas compras em cada uma (a parcelada conta uma vez). O estabelecimento
-- volta escrito como foi pedido. Só vale categoria que alguém conferiu: a que
-- a regra pôs e ainda não foi auditada fica de fora, para um erro da regra não
-- se espalhar. Para o MCP.
create function public.categorias_do_estabelecimento(nomes text[])
returns table (estabelecimento text, categoria_id uuid, compras bigint)
language sql
stable
security invoker
set search_path = ''
as $$
  select u.nome, m.categoria_id, count(distinct coalesce(m.parcelamento_id, m.id))
    from unnest(categorias_do_estabelecimento.nomes) as u (nome)
    join public.movimento m
      on public.nome_do_estabelecimento(m.estabelecimento) = public.nome_do_estabelecimento(u.nome)
   where m.tipo = 'saida' and m.categoria_id is not null and m.status <> 'prevista'
     and not exists (select 1 from public.notificacao x
                      where x.movimento_id = m.id and x.status = 'aprovada' and x.decidido_por = 'regra')
   group by u.nome, m.categoria_id
$$;
revoke execute on function public.categorias_do_estabelecimento(text[]) from public, anon;
grant execute on function public.categorias_do_estabelecimento(text[]) to authenticated;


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
  v_igual       timestamptz;    -- quando chegou a outra compra igual
  v_minutos     integer;
  v_categoria   public.categoria;  -- a das compras anteriores no estabelecimento
  v_compras     bigint := 0;       -- quantas compras anteriores lá, com categoria
  v_categorias  bigint := 0;       -- em quantas categorias diferentes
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

    -- Outra compra igual do banco, no mesmo cartão ou conta, a até 30 minutos:
    -- pode ser compra repetida ou aviso repetido. A regra não escolhe.
    select x.recebida_em into v_igual
      from public.notificacao x
     where x.dono_id = n.dono_id and x.id <> n.id and x.lida_em is not null
       and x.status in ('nova', 'aprovada')
       and x.extraido ->> 'tipo' = 'compra'
       and coalesce(x.extraido ->> 'carteira', '') <> 'true'
       and coalesce(x.extraido ->> 'cartao_id', x.extraido ->> 'conta_id') = coalesce(v_cartao.id, v_conta.id)::text
       and x.extraido ->> 'valor' ~ '^[0-9]{1,12}(\.[0-9]{1,2})?$'
       and (x.extraido ->> 'valor')::numeric = v_valor
       and x.recebida_em between n.recebida_em - interval '30 minutes' and n.recebida_em + interval '30 minutes'
     order by abs(extract(epoch from x.recebida_em - n.recebida_em))
     limit 1;
    if found then
      v_minutos := floor(abs(extract(epoch from n.recebida_em - v_igual)) / 60);
      v_motivo := format('Outra compra igual %s, no mesmo valor e %s. Confira se foram duas compras ou se o banco avisou duas vezes.',
                         case when v_igual > n.recebida_em
                              then case when v_minutos < 1 then 'chegou menos de 1 minuto depois'
                                        when v_minutos = 1 then 'chegou 1 minuto depois'
                                        else format('chegou %s minutos depois', v_minutos) end
                              else case when v_minutos < 1 then 'há menos de 1 minuto'
                                        when v_minutos = 1 then 'há 1 minuto'
                                        else format('há %s minutos', v_minutos) end
                         end,
                         case when v_forma = 'credito' then 'no mesmo cartão' else 'na mesma conta' end);
      exit ler;
    end if;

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

  -- A categoria das compras anteriores no mesmo estabelecimento, quando todas
  -- têm a mesma. Só conta categoria conferida: a que a regra pôs e ninguém
  -- auditou ainda fica de fora. Vai junto com o que foi lido, para a caixa de
  -- entrada mostrar de onde veio, e entra na compra do filtro 2.
  v_extraido := v_extraido - 'categoria_id' - 'compras_no_estabelecimento' - 'categorias_no_estabelecimento';
  if v_tipo = 'compra' and public.nome_do_estabelecimento(v_estab) is not null then
    select count(distinct m.categoria_id), count(distinct coalesce(m.parcelamento_id, m.id)), min(m.categoria_id::text)::uuid
      into v_categorias, v_compras, v_categoria.id
      from public.movimento m
     where m.dono_id = n.dono_id and m.tipo = 'saida' and m.categoria_id is not null and m.status <> 'prevista'
       and public.nome_do_estabelecimento(m.estabelecimento) = public.nome_do_estabelecimento(v_estab)
       and not exists (select 1 from public.notificacao x
                        where x.movimento_id = m.id and x.status = 'aprovada' and x.decidido_por = 'regra');
    if v_categorias = 1 then
      select * into v_categoria from public.categoria c where c.id = v_categoria.id;
      v_extraido := v_extraido || jsonb_build_object('categoria_id', v_categoria.id);
    else
      v_categoria := null;
    end if;
    v_extraido := v_extraido || jsonb_build_object('compras_no_estabelecimento', v_compras,
                                                   'categorias_no_estabelecimento', v_categorias);
  end if;

  if v_motivo is not null then
    -- Filtro 3: dúvida, com o que foi lido.
    update public.notificacao x
       set lida_em = now(), leitura_pedido_id = null, extraido = v_extraido, motivo = v_motivo
     where x.id = n.id;
  else
    -- Filtro 2: caso claro, entra nas somas como "não auditada".
    insert into public.movimento (dono_id, tipo, valor, data, estabelecimento, forma, conta_id, cartao_id, status, fatura_id,
                                  categoria_id)
    values (n.dono_id, 'saida', v_valor, v_data, v_estab, v_forma, v_conta.id,
            case when v_forma = 'credito' then v_cartao.id end,  -- no débito da regra 33, o cartão só deu o final
            case when v_forma = 'credito' then 'na_fatura'::public.status_movimento else 'realizada'::public.status_movimento end,
            v_fatura, v_categoria.id)
    returning id into v_compra;

    update public.notificacao x
       set lida_em = now(), leitura_pedido_id = null, extraido = v_extraido,
           classificacao = 'transacao', status = 'aprovada', decidido_por = 'regra',
           motivo = coalesce(v_aprovada, format('Compra no %s em %s, a única conta possível (filtro 2).', v_rotulo, v_onde))
                    || case when v_categoria.id is null then ''
                            when v_compras = 1 then format(' Categoria %s, a da compra anterior aqui.', v_categoria.nome)
                            else format(' Categoria %s, a das %s compras anteriores aqui.', v_categoria.nome, v_compras) end,
           decidido_em = now(), movimento_id = v_compra
     where x.id = n.id;
  end if;

  perform public.ligar_duplicata(n.id);
end;
$$;
