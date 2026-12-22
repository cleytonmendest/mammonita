-- Compras planejadas (issue #44). Uma lista do que se quer comprar nos
-- próximos meses, com preço, prazo, prioridade e se dá para parcelar. A conta
-- de em que mês cada item cabe fica no app (lib/compras): ela cruza a lista
-- com os Próximos meses e com a média do gasto do dia a dia por categoria, que
-- vem de gasto_do_dia_a_dia(). Comprado o item, ele se liga ao lançamento da
-- compra e sai da lista; se o lançamento for excluído, o item volta.

create type public.prioridade_compra as enum ('alta', 'media', 'baixa');

create table public.compra_planejada (
  id              uuid primary key default gen_random_uuid(),
  dono_id         uuid not null default auth.uid() references auth.users (id) on delete restrict,
  nome            text not null check (btrim(nome) <> ''),
  -- O preço à vista, estimado.
  preco           numeric(14,2) not null check (preco > 0),
  -- Em até quantas vezes dá para parcelar no cartão. Vazio = só à vista.
  parcelas_max    smallint check (parcelas_max between 2 and 24),
  -- O total no parcelado, quando não é o mesmo do à vista (juros ou desconto à vista).
  preco_parcelado numeric(14,2) check (preco_parcelado > 0),
  -- Comprar até este mês (o dia 1 do mês). Vazio = sem data, entra pela prioridade.
  prazo           date check (extract(day from prazo) = 1),
  prioridade      public.prioridade_compra not null default 'media',
  -- Para a compra já nascer com ela. Só de gasto (conferido no gatilho).
  categoria_id    uuid,
  -- A meta que junta dinheiro para esta compra. O que ela guardou desconta do preço.
  meta_id         uuid,
  descricao       text,
  -- Comprada: sai da lista. Pode não ter lançamento (presente, compra fora do app).
  comprada_em     date,
  -- O lançamento da compra: a despesa à vista ou, no parcelado, a parcela 1.
  movimento_id    uuid unique,
  criado_em       timestamptz not null default now(),
  unique (dono_id, id),
  -- Excluir a categoria, a meta ou o lançamento não esbarra na lista: o item
  -- só perde a ligação (soltar_compra_planejada, mais abaixo).
  foreign key (dono_id, categoria_id) references public.categoria (dono_id, id),
  foreign key (dono_id, meta_id) references public.meta (dono_id, id),
  foreign key (dono_id, movimento_id) references public.movimento (dono_id, id),
  check (preco_parcelado is null or parcelas_max is not null),
  check (movimento_id is null or comprada_em is not null)
);
comment on table public.compra_planejada is
  'Lista de compras planejadas (issue #44). Em que mês cada uma cabe é calculado no app, com os Próximos meses e a média do dia a dia.';

alter table public.compra_planejada enable row level security;
create policy dono on public.compra_planejada for all to authenticated
  using (dono_id = (select auth.uid()) and (select public.pode_acessar()))
  with check (dono_id = (select auth.uid()) and (select public.pode_acessar()));
create trigger historico after insert or update or delete on public.compra_planejada
  for each row execute function public.registrar_historico();
revoke all on public.compra_planejada from anon;


-- A categoria é de gasto. O lançamento ligado precisa ser a compra de fato: uma despesa que não é
-- prevista e, no parcelado, a parcela 1 (a que nunca é refeita quando a compra
-- muda). Ligar sem a data marca a compra no dia do lançamento. Quando o
-- lançamento some (excluído ou desligado), o item volta para a lista.
create function public.conferir_compra_planejada()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_compra public.movimento;
begin
  new.nome := btrim(new.nome);
  new.descricao := nullif(btrim(new.descricao), '');

  if new.categoria_id is not null
     and (tg_op = 'INSERT' or new.categoria_id is distinct from old.categoria_id)
     and exists (select 1 from public.categoria c where c.id = new.categoria_id and c.tipo <> 'gasto') then
    raise exception 'Escolha uma categoria de gasto' using errcode = '22023';
  end if;

  if tg_op = 'UPDATE' and old.movimento_id is not null and new.movimento_id is null
     and new.comprada_em is not distinct from old.comprada_em then
    new.comprada_em := null;
  end if;

  if new.movimento_id is not null
     and (tg_op = 'INSERT' or new.movimento_id is distinct from old.movimento_id) then
    select * into v_compra from public.movimento m where m.id = new.movimento_id;
    if found and (v_compra.tipo <> 'saida' or v_compra.status = 'prevista'
                  or coalesce(v_compra.numero_parcela, 1) <> 1) then
      raise exception 'Ligue a uma despesa já lançada; no parcelado, à parcela 1' using errcode = '22023';
    end if;
    if found and new.comprada_em is null then
      new.comprada_em := v_compra.data;
    end if;
  end if;
  return new;
end;
$$;
revoke execute on function public.conferir_compra_planejada() from public, anon, authenticated;

create trigger conferir before insert or update on public.compra_planejada
  for each row execute function public.conferir_compra_planejada();


-- Antes de excluir uma categoria, uma meta ou um lançamento, os itens da lista
-- que apontam para ele perdem a ligação. É um gatilho, e não "on delete set
-- null" na chave, para o histórico gravar o item antes da exclusão: desfazer
-- volta a ordem ao contrário, e o registro excluído volta antes de o item
-- apontar de novo para ele.
create function public.soltar_compra_planejada()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  case tg_table_name
    when 'movimento' then
      update public.compra_planejada c set movimento_id = null where c.movimento_id = old.id;
    when 'meta' then
      update public.compra_planejada c set meta_id = null where c.meta_id = old.id;
    when 'categoria' then
      update public.compra_planejada c set categoria_id = null where c.categoria_id = old.id;
  end case;
  return old;
end;
$$;
revoke execute on function public.soltar_compra_planejada() from public, anon, authenticated;

create trigger soltar_compra_planejada before delete on public.movimento
  for each row execute function public.soltar_compra_planejada();
create trigger soltar_compra_planejada before delete on public.meta
  for each row execute function public.soltar_compra_planejada();
create trigger soltar_compra_planejada before delete on public.categoria
  for each row execute function public.soltar_compra_planejada();


-- O gasto do dia a dia de cada mês, por categoria, pela conta do Orçamento
-- (regra 13): o crédito conta no mês da fatura, e o estorno desconta no mês
-- dele. Ficam de fora o que já está na projeção de outro jeito, para não
-- contar duas vezes: as previstas e as compras de conta fixa (estão nas contas
-- fixas), os parcelados (as parcelas futuras estão nas faturas) e o que foi
-- comprado pela lista (compra de uma vez). O estorno segue a compra dele.
-- Sem categoria, a linha vem com categoria_id vazio.
create function public.gasto_do_dia_a_dia()
returns table (mes date, categoria_id uuid, gasto numeric)
language sql
stable
set search_path = ''
as $$
  select coalesce(f.mes_referencia, date_trunc('month', m.data)::date) as mes,
         m.categoria_id,
         sum(case when m.tipo = 'estorno' then -m.valor else m.valor end) as gasto
    from public.movimento m
    left join public.fatura f on f.id = m.fatura_id
    left join public.movimento o on o.id = m.estorno_de
   where m.tipo in ('saida', 'estorno')
     and m.status <> 'prevista'
     and coalesce(o.parcelamento_id, m.parcelamento_id) is null
     and coalesce(o.conta_fixa_id, m.conta_fixa_id) is null
     and not exists (select 1 from public.compra_planejada c
                      where c.movimento_id = coalesce(m.estorno_de, m.id))
   group by 1, 2
   order by 1, 2
$$;
revoke execute on function public.gasto_do_dia_a_dia() from public, anon;
grant execute on function public.gasto_do_dia_a_dia() to authenticated;


-- "Juntar numa meta": cria a meta com o nome, o preço e o prazo do item e liga
-- os dois, numa operação só do histórico (desfazer apaga a meta e a ligação).
create function public.juntar_numa_meta(compra_id uuid)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_compra public.compra_planejada;
  v_meta uuid;
begin
  select * into v_compra from public.compra_planejada c where c.id = juntar_numa_meta.compra_id for update;
  if not found then
    raise exception 'Item da lista não encontrado' using errcode = 'P0002';
  end if;
  if v_compra.meta_id is not null then
    raise exception 'Este item já tem uma meta' using errcode = '22023';
  end if;
  insert into public.meta (nome, valor_alvo, prazo)
  values (v_compra.nome, v_compra.preco, v_compra.prazo)
  returning id into v_meta;
  update public.compra_planejada c set meta_id = v_meta where c.id = v_compra.id;
  return v_meta;
end;
$$;
revoke execute on function public.juntar_numa_meta(uuid) from public, anon;
grant execute on function public.juntar_numa_meta(uuid) to authenticated;


-- Desfazer pelo histórico também vale para a lista de compras.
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
  v_tipo    text;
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
  if v_tabelas && array['despesa', 'parcelamento']
     or exists (select 1 from public.historico h
                 where h.id = any (v_ids) and h.tabela = 'movimento'
                   and coalesce(h.antes, h.depois) ? 'despesa_id') then
    return 'Despesas, parcelados e movimentos agora ficam numa tabela só: esta operação, de antes da mudança, não se desfaz por aqui.';
  end if;
  if 'dispositivo' = any (v_tabelas) then
    return 'Pareamento ou revogação do celular não se desfaz por aqui.';
  end if;
  if not v_tabelas <@ array['instituicao', 'app_origem', 'conta', 'cartao', 'categoria', 'fatura', 'conta_fixa',
                            'movimento', 'notificacao', 'meta', 'compra_planejada', 'usuario'] then
    return 'Esta operação não se desfaz por aqui.';
  end if;

  if exists (select 1 from public.historico u where u.desfaz = any (v_ids)) then
    return 'Já foi desfeita.';
  end if;

  -- Algo do que a operação gravou mudou depois.
  select h.tabela, coalesce(h.depois, h.antes) ->> 'tipo' into v_tabela, v_tipo
    from public.historico g
    join public.historico h
      on h.dono_id = v_dono and h.tabela = g.tabela and h.registro_id = g.registro_id
     and h.id > v_min and h.feito_em <> v_hora
   where g.id = any (v_ids)
   order by h.id
   limit 1;
  if found then
    return case v_tabela
      when 'movimento' then case v_tipo when 'saida' then 'A despesa' when 'estorno' then 'O estorno'
                                        else 'O movimento' end
      when 'fatura' then 'A fatura'
      when 'conta_fixa' then 'A conta fixa'
      when 'conta' then 'A conta'
      when 'cartao' then 'O cartão'
      when 'categoria' then 'A categoria'
      when 'instituicao' then 'A instituição'
      when 'app_origem' then 'O app de origem'
      when 'usuario' then 'O seu perfil'
      when 'meta' then 'A meta'
      when 'compra_planejada' then 'A compra planejada'
      when 'notificacao' then 'A notificação'
      else 'Um registro'
    end || ' mudou depois. Desfaça antes a mudança mais recente.';
  end if;

  -- Algo feito depois se apoia num registro da operação.
  select c.coluna into v_coluna
    from public.historico h
   cross join lateral unnest(array['estorno_de', 'fatura_id']) as c (coluna)
   where h.dono_id = v_dono and h.id > v_min and h.feito_em <> v_hora
     and h.tabela = 'movimento'
     and (h.depois ->> c.coluna)::uuid in (select g.registro_id from public.historico g where g.id = any (v_ids))
   order by h.id
   limit 1;
  if found then
    return case v_coluna
      when 'estorno_de' then 'Um estorno feito depois se apoia nesta compra.'
      else 'Uma compra ou um pagamento feito depois está na mesma fatura.'
    end || ' Desfaça antes o que veio depois.';
  end if;

  -- Uma parcela da mesma compra mudou depois, mesmo que a operação não a
  -- tenha tocado.
  if exists (
    select 1
      from public.historico g
      join public.historico h
        on h.dono_id = v_dono and h.tabela = 'movimento' and h.id > v_min and h.feito_em <> v_hora
       and coalesce(h.depois ->> 'parcelamento_id', h.antes ->> 'parcelamento_id')
           in (g.antes ->> 'parcelamento_id', g.depois ->> 'parcelamento_id')
     where g.id = any (v_ids) and g.tabela = 'movimento') then
    return 'Uma parcela desta compra mudou depois. Desfaça antes o que veio depois.';
  end if;

  -- O lugar para onde algo voltaria mudou depois: a fatura ou a compra
  -- original de um registro que a operação alterou ou apagou.
  select h.tabela into v_tabela
    from public.historico g
   cross join lateral (values ('estorno_de', 'movimento'), ('fatura_id', 'fatura')) as c (coluna, tabela)
    join public.historico h
      on h.dono_id = v_dono and h.tabela = c.tabela and h.registro_id = (g.antes ->> c.coluna)::uuid
     and h.id > v_min and h.feito_em <> v_hora
   where g.id = any (v_ids) and g.tabela = 'movimento' and g.antes is not null
   order by h.id
   limit 1;
  if found then
    return case v_tabela when 'fatura' then 'A fatura' else 'A compra' end
      || ' para onde isto voltaria mudou depois. Desfaça antes a mudança mais recente.';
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
                        'conta_fixa', 'movimento', 'notificacao', 'meta', 'compra_planejada', 'usuario')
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
