-- Histórico com desfazer (regras 34 e 35, passo 8 do web).
--
-- Decisões aprovadas pelo dono em 2026-12-18:
-- - Uma operação é tudo o que uma ação gravou junto: as linhas do histórico do
--   mesmo dono com a mesma hora (feito_em = now(), que é a hora da transação).
--   Ela se desfaz junto.
-- - Desfazer volta cada registro ao "antes", na ordem inversa. Essa escrita
--   também entra no histórico, com `desfaz` apontando para a linha desfeita.
--   Desfazer um desfazer refaz.
-- - Só desfaz se for seguro: nada do que a operação gravou mudou depois; nada
--   feito depois se apoia nela (um estorno sobre a compra, uma compra ou um
--   pagamento na fatura que ela criou); e a fatura, a compra parcelada ou a
--   compra original para onde algo voltaria não mudou depois. Algumas regras,
--   como o estorno não passar do valor da compra, só são conferidas na hora de
--   lançar; sem essas condições, desfazer poderia quebrá-las.
-- - Não se desfaz por aqui o que a rotina automática gravou (autor `regra`) nem
--   o pareamento ou a revogação do celular (reativaria o token).
-- - O sinal de vida do celular não grava mais no histórico quando só a hora do
--   último contato muda (exceção na regra 34).
--
-- Sem tabela nem coluna nova: dois índices, o gatilho do histórico trocado e
-- três funções (o que bloqueia, ler as operações, desfazer), que o MCP reusa.

-- Para listar as operações pela hora e achar o que já foi desfeito.
create index historico_por_hora on public.historico (dono_id, feito_em desc);
create index historico_desfaz on public.historico (desfaz) where desfaz is not null;


-- -----------------------------------------------------------------------------
-- Gatilho do histórico: igual ao da primeira migração, mais a exceção do sinal
-- de vida do celular.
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
begin
  if tg_op = 'UPDATE' and to_jsonb(old) = to_jsonb(new) then
    return null;  -- nada mudou
  end if;

  -- Sinal de vida do celular: só a hora do último contato mudou.
  if tg_table_name = 'dispositivo' and tg_op = 'UPDATE'
     and (to_jsonb(old) - 'ultimo_contato_em') = (to_jsonb(new) - 'ultimo_contato_em') then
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
-- O que impede desfazer a operação de uma linha do histórico. Vazio = pode.
-- As linhas do sinal de vida gravadas antes desta migração ficam de fora.
-- -----------------------------------------------------------------------------
create function public.bloqueio_do_desfazer(historico_id bigint)
returns text
language plpgsql
stable
security invoker
set search_path = ''
as $$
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
  if 'dispositivo' = any (v_tabelas) then
    return 'Pareamento ou revogação do celular não se desfaz por aqui.';
  end if;
  if not v_tabelas <@ array['instituicao', 'app_origem', 'conta', 'cartao_final', 'categoria', 'fatura',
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
      when 'categoria' then 'A categoria'
      when 'cartao_final' then 'O final do cartão'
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
$$;


-- -----------------------------------------------------------------------------
-- As operações do histórico, da mais recente para a mais antiga.
-- `antes_de` pagina pela hora; `limite` vai de 1 a 100.
-- -----------------------------------------------------------------------------
create function public.operacoes_do_historico(antes_de timestamptz default null, limite integer default 30)
returns table (
  historico_id bigint,        -- a primeira linha da operação: é ela que se desfaz
  feito_em     timestamptz,
  autor        public.autor,
  motivo       text,
  registros    jsonb,         -- [{id, tabela, registro_id, operacao, antes, depois, desfaz}]
  desfaz_id    bigint,        -- quando esta operação desfez outra: a desfeita
  desfeitos    jsonb,         -- e os registros dela, para o resumo
  desfeita_em  timestamptz,   -- quando esta operação foi desfeita
  bloqueio     text           -- vazio = pode desfazer
)
language sql
stable
security invoker
set search_path = ''
as $$
  with grupos as (
    select h.feito_em, min(h.id) as historico_id
      from public.historico h
     where h.dono_id = (select auth.uid())
       and (operacoes_do_historico.antes_de is null or h.feito_em < operacoes_do_historico.antes_de)
       and not (h.tabela = 'dispositivo' and h.operacao = 'UPDATE'
                and (h.antes - 'ultimo_contato_em') = (h.depois - 'ultimo_contato_em'))
     group by h.feito_em
     order by h.feito_em desc
     limit least(greatest(coalesce(operacoes_do_historico.limite, 30), 1), 100)
  )
  select g.historico_id, g.feito_em, l.autor, l.motivo, l.registros,
         d.historico_id, d.registros, u.feito_em,
         public.bloqueio_do_desfazer(g.historico_id)
    from grupos g
   cross join lateral (
     select (array_agg(h.autor order by h.id))[1] as autor,
            max(h.motivo) as motivo,
            jsonb_agg(jsonb_build_object('id', h.id, 'tabela', h.tabela, 'registro_id', h.registro_id,
                                         'operacao', h.operacao, 'antes', h.antes, 'depois', h.depois,
                                         'desfaz', h.desfaz)
                      order by h.id) as registros,
            max(h.desfaz) as desfaz
       from public.historico h
      where h.dono_id = (select auth.uid()) and h.feito_em = g.feito_em
        and not (h.tabela = 'dispositivo' and h.operacao = 'UPDATE'
                 and (h.antes - 'ultimo_contato_em') = (h.depois - 'ultimo_contato_em'))
   ) l
   cross join lateral (
     select min(o.id) as historico_id,
            jsonb_agg(jsonb_build_object('id', o.id, 'tabela', o.tabela, 'registro_id', o.registro_id,
                                         'operacao', o.operacao, 'antes', o.antes, 'depois', o.depois,
                                         'desfaz', o.desfaz)
                      order by o.id) as registros
       from public.historico x
       join public.historico o on o.dono_id = x.dono_id and o.feito_em = x.feito_em
      where x.id = l.desfaz
   ) d
   cross join lateral (
     select min(v.feito_em) as feito_em
       from public.historico h
       join public.historico v on v.desfaz = h.id
      where h.dono_id = (select auth.uid()) and h.feito_em = g.feito_em
   ) u
   order by g.feito_em desc
$$;


-- -----------------------------------------------------------------------------
-- Desfaz a operação de uma linha do histórico: cada registro volta ao "antes",
-- na ordem inversa. O motivo é opcional para você e obrigatório para a IA
-- (o gatilho do histórico recusa escrita da IA sem motivo).
-- -----------------------------------------------------------------------------
create function public.desfazer_operacao(historico_id bigint, motivo text default null)
returns void
language plpgsql
volatile
security invoker
set search_path = ''
as $$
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
       and h.tabela in ('instituicao', 'app_origem', 'conta', 'cartao_final', 'categoria', 'fatura',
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
$$;


revoke execute on function public.bloqueio_do_desfazer(bigint) from public, anon;
revoke execute on function public.operacoes_do_historico(timestamptz, integer) from public, anon;
revoke execute on function public.desfazer_operacao(bigint, text) from public, anon;
grant execute on function public.bloqueio_do_desfazer(bigint) to authenticated;
grant execute on function public.operacoes_do_historico(timestamptz, integer) to authenticated;
grant execute on function public.desfazer_operacao(bigint, text) to authenticated;
