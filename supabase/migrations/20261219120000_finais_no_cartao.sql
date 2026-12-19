-- Os finais do cartão (4 dígitos, nunca o número completo) passam a ser uma
-- coluna do próprio cartão, e a tabela cartao_final sai. O final só diz qual
-- cartão foi usado; débito ou crédito vem da forma que a notificação escreve
-- (regra 33). Os finais de débito ligados a uma conta deixam de existir: a
-- compra no débito com um final que não está em nenhum cartão usa a
-- instituição do app que avisou, como a notificação sem final.

-- Cada final com 4 dígitos, sem repetir no mesmo cartão.
create function public.finais_validos(finais text[])
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(bool_and(f ~ '^[0-9]{4}$'), true) and count(*) = count(distinct f)
    from unnest(finais) as f
$$;
revoke execute on function public.finais_validos(text[]) from public, anon;
grant execute on function public.finais_validos(text[]) to authenticated;

alter table public.cartao
  add column finais text[] not null default '{}'
  constraint cartao_finais_validos check (public.finais_validos(finais));

comment on column public.cartao.finais is
  'Os 4 últimos dígitos que aparecem nas notificações deste cartão: físico, virtual, adicional. Servem para o débito e o crédito.';

-- Os finais que já existiam vão para o cartão, o do cartão físico primeiro. A
-- cópia não é uma operação sua: fica fora do histórico.
alter table public.cartao disable trigger historico;
update public.cartao k
   set finais = f.finais
  from (select f.cartao_id, array_agg(f.final::text order by f.fisico desc, f.criado_em, f.final) as finais
          from public.cartao_final f
         where f.cartao_id is not null
         group by f.cartao_id) as f
 where f.cartao_id = k.id;
alter table public.cartao enable trigger historico;

-- No histórico, o cartão já gravado ganha os finais de hoje: desfazer uma
-- operação antiga nunca mexe neles.
update public.historico h
   set antes = case when h.antes is null or h.antes ? 'finais' then h.antes
                    else h.antes || jsonb_build_object('finais', coalesce(k.finais, '{}')) end,
       depois = case when h.depois is null or h.depois ? 'finais' then h.depois
                     else h.depois || jsonb_build_object('finais', coalesce(k.finais, '{}')) end
  from public.historico g
  left join public.cartao k on k.id = g.registro_id
 where h.id = g.id and h.tabela = 'cartao';

drop table public.cartao_final;

-- O cadastro do cartão recebe a lista de finais no lugar do final do físico.
drop function public.salvar_cartao(uuid, text, integer, integer, uuid, public.bandeira_cartao, numeric, uuid, text);
create function public.salvar_cartao(
  cartao_id uuid,
  nome text,
  dia_fechamento integer,
  dia_vencimento integer,
  instituicao_id uuid default null,
  bandeira public.bandeira_cartao default null,
  limite numeric default null,
  conta_pagadora_id uuid default null,
  finais text[] default '{}'
)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_id uuid;
  v_nome text := nullif(trim(salvar_cartao.nome), '');
  v_finais text[];
begin
  if v_nome is null then
    raise exception 'Dê um nome ao cartão' using errcode = '22023';
  end if;
  if salvar_cartao.dia_fechamento is null or salvar_cartao.dia_fechamento not between 1 and 31
     or salvar_cartao.dia_vencimento is null or salvar_cartao.dia_vencimento not between 1 and 31 then
    raise exception 'Informe os dias de fechamento e de vencimento, de 1 a 31' using errcode = '22023';
  end if;
  if salvar_cartao.limite is not null and salvar_cartao.limite <= 0 then
    raise exception 'O limite precisa ser maior que zero' using errcode = '22023';
  end if;

  -- Sem espaços e sem repetir, na ordem em que vieram.
  select coalesce(array_agg(f.final order by f.primeiro), '{}') into v_finais
    from (select trim(u.final) as final, min(u.ordem) as primeiro
            from unnest(coalesce(salvar_cartao.finais, '{}')) with ordinality as u (final, ordem)
           where trim(u.final) <> ''
           group by trim(u.final)) as f;
  if not public.finais_validos(v_finais) then
    raise exception 'Cada final tem 4 dígitos, como aparece na notificação' using errcode = '22023';
  end if;

  if salvar_cartao.cartao_id is null then
    insert into public.cartao (nome, instituicao_id, bandeira, limite, dia_fechamento, dia_vencimento, conta_pagadora_id, finais)
    values (v_nome, salvar_cartao.instituicao_id, salvar_cartao.bandeira, salvar_cartao.limite,
            salvar_cartao.dia_fechamento, salvar_cartao.dia_vencimento, salvar_cartao.conta_pagadora_id, v_finais)
    returning id into v_id;
  else
    select k.id into v_id from public.cartao k where k.id = salvar_cartao.cartao_id for update;
    if not found then
      raise exception 'Cartão não encontrado' using errcode = 'P0002';
    end if;
    update public.cartao k
       set nome = v_nome, instituicao_id = salvar_cartao.instituicao_id, bandeira = salvar_cartao.bandeira,
           limite = salvar_cartao.limite, dia_fechamento = salvar_cartao.dia_fechamento,
           dia_vencimento = salvar_cartao.dia_vencimento, conta_pagadora_id = salvar_cartao.conta_pagadora_id,
           finais = v_finais
     where k.id = v_id
       and (k.nome, k.instituicao_id, k.bandeira, k.limite, k.dia_fechamento, k.dia_vencimento, k.conta_pagadora_id, k.finais)
           is distinct from (v_nome, salvar_cartao.instituicao_id, salvar_cartao.bandeira, salvar_cartao.limite,
                             salvar_cartao.dia_fechamento::smallint, salvar_cartao.dia_vencimento::smallint,
                             salvar_cartao.conta_pagadora_id, v_finais);
  end if;

  return v_id;
end;
$$;
revoke execute on function public.salvar_cartao(uuid, text, integer, integer, uuid, public.bandeira_cartao, numeric, uuid, text[]) from public, anon;
grant execute on function public.salvar_cartao(uuid, text, integer, integer, uuid, public.bandeira_cartao, numeric, uuid, text[]) to authenticated;

-- O parser acha o cartão pelo final na coluna nova; o débito com um final que
-- não está em nenhum cartão vai pela instituição do app.
CREATE OR REPLACE FUNCTION public.aplicar_leitura(notificacao_id uuid, leitura jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
  v_cartao      public.cartao;  -- o cartão do final lido, ou o de crédito pela instituição do app
  v_conta       public.conta;   -- conta de onde o dinheiro sai, fora do crédito
  v_onde        text;           -- nome do cartão (crédito) ou da conta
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
  if (v_leitura ->> 'forma') in ('credito', 'debito') then
    v_forma := (v_leitura ->> 'forma')::public.forma_pagamento;
    v_rotulo := case v_forma when 'credito' then 'crédito' else 'débito' end;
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

    -- O cartão pelo final (regra 32). O final só diz qual cartão; débito ou
    -- crédito vem da forma que a notificação escreve (regra 33).
    if v_final is not null then
      select array_agg(k.id) into v_cartoes
        from public.cartao k
       where k.dono_id = n.dono_id and v_final = any (k.finais) and not k.arquivado;
      if cardinality(v_cartoes) > 1 then
        v_motivo := format('O final %s está em mais de um cartão.', v_final);
        exit ler;
      end if;
      select * into v_cartao from public.cartao k where k.id = v_cartoes[1];
    end if;
    -- O Google Wallet não diz se foi débito ou crédito: nunca lança.
    if v_carteira then
      if v_final is null then
        v_motivo := 'O Google Wallet não diz o final do cartão.';
      elsif v_cartao.id is null then
        v_motivo := format('Nenhum cartão com final %s. Cadastre o final em Cartões.', v_final);
      else
        v_motivo := 'O Google Wallet não diz se foi débito ou crédito: fica em dúvida até a notificação do banco chegar.';
      end if;
      exit ler;
    end if;

    if v_forma is null then
      v_motivo := 'Não deu para saber a forma de pagamento.';
      exit ler;
    end if;

    if v_cartao.id is null and v_forma = 'credito' and v_final is not null then
      v_motivo := format('Nenhum cartão com final %s. Cadastre o final em Cartões.', v_final);
      exit ler;
    end if;

    if v_cartao.id is null then
      -- Sem final, como no iFood, ou débito com um final que não está em
      -- nenhum cartão (o cartão só de débito): vale a instituição do app.
      select a.nome, a.instituicao_id into v_app, v_instituicao
        from public.app_origem a
       where a.dono_id = n.dono_id and a.id = n.app_origem_id;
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
    select d.id, f.nome into v_prevista
      from public.despesa d
      join public.conta_fixa f on f.id = d.conta_fixa_id
     where d.dono_id = n.dono_id and d.status = 'prevista'
       and case when v_forma = 'credito' then d.cartao_id = v_cartao.id else d.conta_id = v_conta.id end
       and d.mes_conta_fixa = date_trunc('month', v_data)::date
     order by d.data_compra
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

  -- O cartão lido e a conta de onde o dinheiro sai: a caixa de entrada
  -- preenche o lançamento com eles, e a duplicata do Google Wallet se acha
  -- por eles.
  if v_cartao.id is not null then
    v_extraido := v_extraido || jsonb_build_object('cartao_id', v_cartao.id);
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
    insert into public.despesa (dono_id, valor, data_compra, estabelecimento, forma, conta_id, cartao_id, status, fatura_id)
    values (n.dono_id, v_valor, v_data, v_estab, v_forma, v_conta.id,
            case when v_forma = 'credito' then v_cartao.id end,  -- no débito da regra 33, o cartão só deu o final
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
           motivo = format('Compra no %s em %s, a única conta possível (filtro 2).', v_rotulo, v_onde),
           decidido_em = now(), despesa_id = v_despesa
     where x.id = n.id;
  end if;

  perform public.ligar_duplicata(n.id);
end;
$function$;

-- O Desfazer deixa de travar e restaurar a tabela que saiu. A operação antiga
-- que gravou um final avisa que não se desfaz mais.
CREATE OR REPLACE FUNCTION public.bloqueio_do_desfazer(historico_id bigint)
 RETURNS text
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  v_hora    timestamptz;
  v_dono    uuid;
  v_min     bigint;
  v_ids     bigint[];
  v_autor   public.autor;
  v_tabelas text[];
  v_tabela  text;
  v_coluna  text;
begin
  select h.feito_em, h.dono_id into v_hora, v_dono
    from public.historico h where h.id = bloqueio_do_desfazer.historico_id;
  if not found then
    return 'Operação não encontrada.';
  end if;

  select min(h.id), array_agg(h.id), (array_agg(h.autor order by h.id))[1], array_agg(distinct h.tabela)
    into v_min, v_ids, v_autor, v_tabelas
    from public.historico h
   where h.dono_id = v_dono and h.feito_em = v_hora
     and not (h.tabela = 'dispositivo' and h.operacao = 'UPDATE'
              and (h.antes - 'ultimo_contato_em') = (h.depois - 'ultimo_contato_em'));
  if v_min is null then
    return 'Operação não encontrada.';
  end if;

  if v_autor = 'regra' then
    return 'Gravada pela rotina automática. Não se desfaz por aqui.';
  end if;
  if 'cartao_final' = any (v_tabelas) then
    return 'Os finais agora ficam no cadastro do cartão: esta operação, de antes da mudança, não se desfaz por aqui.';
  end if;
  if 'dispositivo' = any (v_tabelas) then
    return 'Pareamento ou revogação do celular não se desfaz por aqui.';
  end if;
  if not v_tabelas <@ array['instituicao', 'app_origem', 'conta', 'cartao', 'categoria', 'fatura',
                            'parcelamento', 'conta_fixa', 'despesa', 'movimento', 'notificacao', 'meta',
                            'usuario'] then
    return 'Esta operação não se desfaz por aqui.';
  end if;

  if exists (select 1 from public.historico u where u.desfaz = any (v_ids)) then
    return 'Já foi desfeita.';
  end if;

  -- Algo do que a operação gravou mudou depois.
  select h.tabela into v_tabela
    from public.historico g
    join public.historico h
      on h.dono_id = v_dono and h.tabela = g.tabela and h.registro_id = g.registro_id
     and h.id > v_min and h.feito_em <> v_hora
   where g.id = any (v_ids)
   order by h.id
   limit 1;
  if found then
    return case v_tabela
      when 'despesa' then 'A despesa'
      when 'movimento' then 'O movimento'
      when 'fatura' then 'A fatura'
      when 'parcelamento' then 'A compra parcelada'
      when 'conta_fixa' then 'A conta fixa'
      when 'conta' then 'A conta'
      when 'cartao' then 'O cartão'
      when 'categoria' then 'A categoria'
      when 'instituicao' then 'A instituição'
      when 'app_origem' then 'O app de origem'
      when 'usuario' then 'O seu perfil'
      when 'meta' then 'A meta'
      when 'notificacao' then 'A notificação'
      else 'Um registro'
    end || ' mudou depois. Desfaça antes a mudança mais recente.';
  end if;

  -- Algo feito depois se apoia num registro da operação.
  select c.coluna into v_coluna
    from public.historico h
   cross join lateral unnest(array['estorno_de', 'fatura_id', 'parcelamento_id', 'despesa_id']) as c (coluna)
   where h.dono_id = v_dono and h.id > v_min and h.feito_em <> v_hora
     and h.tabela in ('despesa', 'movimento')
     and (h.depois ->> c.coluna)::uuid in (select g.registro_id from public.historico g where g.id = any (v_ids))
   order by h.id
   limit 1;
  if found then
    return case v_coluna
      when 'estorno_de' then 'Um estorno feito depois se apoia nesta compra.'
      when 'fatura_id' then 'Uma compra ou um pagamento feito depois está na mesma fatura.'
      when 'parcelamento_id' then 'Uma parcela desta compra mudou depois.'
      else 'Um movimento feito depois se apoia nesta despesa.'
    end || ' Desfaça antes o que veio depois.';
  end if;

  -- O lugar para onde algo voltaria mudou depois: a fatura, a compra parcelada
  -- ou a compra original de um registro que a operação alterou ou apagou.
  select h.tabela into v_tabela
    from public.historico g
   cross join lateral (values ('estorno_de', 'despesa'), ('fatura_id', 'fatura'),
                              ('parcelamento_id', 'parcelamento'), ('despesa_id', 'despesa')) as c (coluna, tabela)
    join public.historico h
      on h.dono_id = v_dono and h.tabela = c.tabela and h.registro_id = (g.antes ->> c.coluna)::uuid
     and h.id > v_min and h.feito_em <> v_hora
   where g.id = any (v_ids) and g.antes is not null
   order by h.id
   limit 1;
  if found then
    return case v_tabela
      when 'fatura' then 'A fatura'
      when 'parcelamento' then 'A compra parcelada'
      else 'A compra'
    end || ' para onde isto voltaria mudou depois. Desfaça antes a mudança mais recente.';
  end if;

  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION public.desfazer_operacao(historico_id bigint, motivo text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_hora     timestamptz;
  v_dono     uuid;
  v_bloqueio text;
  v_colunas  text;
  v_linhas   integer;
  r          record;
begin
  select h.feito_em, h.dono_id into v_hora, v_dono
    from public.historico h where h.id = desfazer_operacao.historico_id;
  if not found then
    raise exception 'Não dá para desfazer: operação não encontrada.';
  end if;

  -- Trava os registros da operação, para nada mudar entre a conferência e o desfazer.
  for r in
    select distinct h.tabela, h.registro_id
      from public.historico h
     where h.dono_id = v_dono and h.feito_em = v_hora
       and h.tabela in ('instituicao', 'app_origem', 'conta', 'cartao', 'categoria', 'fatura',
                        'parcelamento', 'conta_fixa', 'despesa', 'movimento', 'notificacao', 'meta', 'usuario')
  loop
    execute format('select 1 from public.%I where id = $1 for update', r.tabela) using r.registro_id;
  end loop;

  v_bloqueio := public.bloqueio_do_desfazer(desfazer_operacao.historico_id);
  if v_bloqueio is not null then
    raise exception 'Não dá para desfazer: %', v_bloqueio;
  end if;

  perform set_config('app.motivo', coalesce(desfazer_operacao.motivo, ''), true);
  begin
    for r in
      select h.id, h.tabela, h.registro_id, h.operacao, h.antes, h.depois
        from public.historico h
       where h.dono_id = v_dono and h.feito_em = v_hora
       order by h.id desc
    loop
      perform set_config('app.desfaz', r.id::text, true);

      if r.operacao = 'INSERT' then
        execute format('delete from public.%I where id = $1', r.tabela) using r.registro_id;
      elsif r.operacao = 'UPDATE' then
        -- Só as colunas que mudaram, porque no perfil a pessoa só pode mudar
        -- algumas; as calculadas pelo banco ficam de fora.
        select string_agg(quote_ident(a.attname), ', ' order by a.attnum) into v_colunas
          from pg_catalog.pg_attribute a
         where a.attrelid = format('public.%I', r.tabela)::regclass
           and a.attnum > 0 and not a.attisdropped and a.attgenerated = ''
           and (r.antes -> a.attname::text) is distinct from (r.depois -> a.attname::text);
        if v_colunas is null then
          continue;
        end if;
        execute format('update public.%1$I set (%2$s) = (select %2$s from jsonb_populate_record(null::public.%1$I, $1)) where id = $2',
                       r.tabela, v_colunas)
          using r.antes, r.registro_id;
      else
        select string_agg(quote_ident(a.attname), ', ' order by a.attnum) into v_colunas
          from pg_catalog.pg_attribute a
         where a.attrelid = format('public.%I', r.tabela)::regclass
           and a.attnum > 0 and not a.attisdropped and a.attgenerated = '';
        execute format('insert into public.%1$I (%2$s) select %2$s from jsonb_populate_record(null::public.%1$I, $1)',
                       r.tabela, v_colunas)
          using r.antes;
      end if;

      get diagnostics v_linhas = row_count;
      if v_linhas <> 1 then
        raise exception 'Não dá para desfazer: um registro mudou depois.';
      end if;
    end loop;
  exception
    when foreign_key_violation then
      raise exception 'Não dá para desfazer: outro registro depende desta operação.';
    when unique_violation then
      raise exception 'Não dá para desfazer: já existe um registro igual ao que voltaria.';
    when check_violation or not_null_violation then
      raise exception 'Não dá para desfazer: o registro não passaria nas regras de hoje.';
  end;

  perform set_config('app.desfaz', '', true);
end;
$function$;
