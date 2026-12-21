-- Metas (issue #42). A meta é dinheiro separado para um objetivo, sem conta nem
-- banco: guardar tira do saldo de uma conta e põe na meta; tirar devolve para
-- uma conta. O que está na meta fica fora do saldo das contas. Guardar e tirar
-- não são gasto nem entrada: ficam fora do fluxo do mês, do orçamento e das
-- categorias, como a transferência entre contas. O ajuste da meta corrige o
-- que ela tem sem mexer em conta nenhuma (rendimento da caixinha, dinheiro que
-- já estava guardado antes do app). Concluir só grava a data: o dinheiro fica
-- na meta até ser tirado.

alter table public.meta add column concluida_em date;
comment on column public.meta.concluida_em is
  'Dia em que a meta foi concluída. Concluída sai das ativas, mas o que ela ainda tem continua fora do saldo até ser tirado.';

alter table public.movimento
  add column meta_id uuid,
  add constraint movimento_meta_fkey foreign key (dono_id, meta_id) references public.meta (dono_id, id);
comment on column public.movimento.meta_id is
  'A meta do guardar, do tirar e do ajuste da meta. Meta com lançamento não se exclui: conclui-se.';
create index movimento_meta_idx on public.movimento (meta_id) where meta_id is not null;

-- O ajuste corrige uma conta ou uma meta. Guardar e tirar têm conta e meta;
-- nenhum outro tipo tem meta. O saldo inicial é sempre de uma conta.
alter table public.movimento drop constraint movimento_check2;
alter table public.movimento
  add constraint movimento_conta_por_tipo check (
    tipo in ('saida', 'estorno') or conta_id is not null or (tipo = 'ajuste' and meta_id is not null)),
  add constraint movimento_meta_por_tipo check (
    case
      when tipo in ('guardar_meta', 'tirar_meta') then meta_id is not null and conta_id is not null and status = 'realizada'
      when tipo = 'ajuste' then num_nonnulls(conta_id, meta_id) = 1 and not (saldo_inicial and meta_id is not null)
      else meta_id is null
    end);


-- A meta não fica negativa: tirar, ajustar, editar ou excluir um lançamento não
-- pode deixar a meta com menos que zero. Conta tudo o que a meta já teve, até o
-- lançado com data futura.
create function public.conferir_saldo_da_meta()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_meta uuid;
  v_total numeric;
  v_nome text;
begin
  foreach v_meta in array array_remove(array[
      case when tg_op in ('UPDATE', 'DELETE') then old.meta_id end,
      case when tg_op in ('INSERT', 'UPDATE') then new.meta_id end], null)
  loop
    select coalesce(sum(case when m.tipo = 'tirar_meta' then -m.valor else m.valor end), 0)
      into v_total
      from public.movimento m
     where m.meta_id = v_meta;
    if v_total < 0 then
      select mt.nome into v_nome from public.meta mt where mt.id = v_meta;
      raise exception 'A meta % ficaria negativa, em −R$ %', v_nome,
        replace(to_char(-v_total, 'FM999999990.00'), '.', ',')
        using errcode = '22023';
    end if;
  end loop;
  return null;
end;
$$;
revoke execute on function public.conferir_saldo_da_meta() from public, anon, authenticated;

create trigger meta_sem_saldo_negativo
  after insert or update or delete on public.movimento
  for each row execute function public.conferir_saldo_da_meta();


-- Saldos: guardar na meta tira da conta, como a transferência; tirar da meta
-- põe de volta. O ajuste da meta não tem conta e fica de fora.
create or replace function public.saldos()
returns table (conta_id uuid, nome text, tipo public.tipo_conta, arquivada boolean, saldo numeric,
               cheque_especial numeric, disponivel numeric)
language sql
stable
set search_path = ''
as $$
  with lancamentos as (
    -- Compra, transferência, pagamento de fatura e guardar na meta tiram da
    -- conta; entrada, estorno e tirar da meta põem; o ajuste já vem com o sinal.
    select m.conta_id as conta,
           case when m.tipo in ('saida', 'transferencia', 'pagamento_fatura', 'guardar_meta') then -m.valor else m.valor end as valor
      from public.movimento m
     where m.status = 'realizada' and m.conta_id is not null
       and coalesce(m.data_pagamento, m.data) <= public.hoje()
    union all
    -- A transferência também põe na conta de destino.
    select m.conta_destino_id, m.valor
      from public.movimento m
     where m.status = 'realizada' and m.data <= public.hoje() and m.tipo = 'transferencia'
  )
  select c.id, c.nome, c.tipo, c.arquivada, coalesce(sum(l.valor), 0), c.cheque_especial,
         coalesce(sum(l.valor), 0) + c.cheque_especial
    from public.conta c
    left join lancamentos l on l.conta = c.id
   group by c.id
  having not c.arquivada or coalesce(sum(l.valor), 0) <> 0
   order by c.nome
$$;


-- Entrada, transferência e ajuste de conta continuam aqui. O lançamento de uma
-- meta se edita pela meta (salvar_movimento_da_meta).
create or replace function public.salvar_movimento(
  movimento_id uuid,
  tipo public.tipo_movimento,
  valor numeric,
  data date,
  conta_id uuid,
  conta_destino_id uuid default null,
  categoria_id uuid default null,
  descricao text default null,
  motivo text default null,
  forma public.forma_pagamento default null
)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_atual public.movimento;
  v_destino uuid;
  v_categoria uuid;
  v_forma public.forma_pagamento;
  v_motivo text;
  v_descricao text := nullif(trim(salvar_movimento.descricao), '');
  v_id uuid;
begin
  if salvar_movimento.tipo is null or salvar_movimento.tipo not in ('entrada', 'transferencia', 'ajuste') then
    raise exception 'Saída e estorno se lançam pela despesa' using errcode = '22023';
  end if;
  if salvar_movimento.tipo = 'ajuste' then
    if salvar_movimento.valor is null or salvar_movimento.valor = 0 then
      raise exception 'O ajuste precisa de um valor diferente de zero' using errcode = '22023';
    end if;
    v_motivo := nullif(trim(salvar_movimento.motivo), '');
    if v_motivo is null then
      raise exception 'Informe o motivo do ajuste' using errcode = '22023';
    end if;
  elsif salvar_movimento.valor is null or salvar_movimento.valor <= 0 then
    raise exception 'O valor precisa ser maior que zero' using errcode = '22023';
  end if;
  if salvar_movimento.data is null then
    raise exception 'Informe a data' using errcode = '22023';
  end if;
  if salvar_movimento.conta_id is null then
    raise exception 'Escolha a conta' using errcode = '22023';
  end if;
  perform public.conta_com_saldo(salvar_movimento.conta_id);
  if salvar_movimento.tipo = 'transferencia' then
    v_destino := salvar_movimento.conta_destino_id;
    if v_destino is null then
      raise exception 'Escolha a conta de destino' using errcode = '22023';
    end if;
    if v_destino = salvar_movimento.conta_id then
      raise exception 'A conta de destino precisa ser outra' using errcode = '22023';
    end if;
    perform public.conta_com_saldo(v_destino);
  end if;
  if salvar_movimento.tipo = 'entrada' then
    v_categoria := salvar_movimento.categoria_id;
    v_forma := salvar_movimento.forma;
    perform public.conferir_forma_da_entrada(v_forma, salvar_movimento.conta_id);
  elsif salvar_movimento.forma is not null then
    raise exception 'Só a entrada tem forma por aqui' using errcode = '22023';
  end if;

  if salvar_movimento.movimento_id is not null then
    select * into v_atual from public.movimento m where m.id = salvar_movimento.movimento_id for update;
    if not found then
      raise exception 'Movimento não encontrado' using errcode = 'P0002';
    end if;
    if v_atual.tipo in ('saida', 'estorno') then
      raise exception 'Este movimento é de uma despesa ou de um estorno: edite por lá' using errcode = '22023';
    end if;
    if v_atual.tipo = 'pagamento_fatura' then
      raise exception 'Pagamento de fatura não se edita por aqui' using errcode = '22023';
    end if;
    if v_atual.meta_id is not null then
      raise exception 'Este lançamento é de uma meta: edite pela meta' using errcode = '22023';
    end if;
    if v_atual.saldo_inicial then
      raise exception 'O saldo inicial se muda na tela da conta' using errcode = '22023';
    end if;
    if v_atual.conta_fixa_id is not null and salvar_movimento.tipo <> 'entrada' then
      raise exception 'Entrada de conta fixa continua entrada' using errcode = '22023';
    end if;
    v_id := v_atual.id;
    update public.movimento m
       set tipo = salvar_movimento.tipo,
           valor = salvar_movimento.valor,
           data = salvar_movimento.data,
           conta_id = salvar_movimento.conta_id,
           conta_destino_id = v_destino,
           categoria_id = v_categoria,
           descricao = v_descricao,
           motivo = v_motivo,
           forma = v_forma,
           status = 'realizada'
     where m.id = v_id;
  else
    insert into public.movimento (tipo, valor, data, conta_id, conta_destino_id, categoria_id, descricao, motivo, forma)
    values (salvar_movimento.tipo, salvar_movimento.valor, salvar_movimento.data, salvar_movimento.conta_id,
            v_destino, v_categoria, v_descricao, v_motivo, v_forma)
    returning id into v_id;
  end if;
  return v_id;
end;
$$;


-- Lança (movimento_id vazio) ou edita um lançamento da meta: guardar (sai da
-- conta e entra na meta), tirar (sai da meta e volta para a conta) ou ajuste
-- (corrige a meta, com motivo, sem conta). O tipo não muda na edição. Meta
-- concluída não recebe dinheiro novo: tirar e ajustar continuam valendo.
create function public.salvar_movimento_da_meta(
  movimento_id uuid,
  meta_id uuid,
  tipo public.tipo_movimento,
  valor numeric,
  data date,
  conta_id uuid default null,
  motivo text default null,
  descricao text default null
)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_atual public.movimento;
  v_meta public.meta;
  v_conta uuid;
  v_motivo text;
  v_descricao text := nullif(trim(salvar_movimento_da_meta.descricao), '');
  v_id uuid;
begin
  if salvar_movimento_da_meta.tipo is null
     or salvar_movimento_da_meta.tipo not in ('guardar_meta', 'tirar_meta', 'ajuste') then
    raise exception 'Na meta se guarda, se tira ou se ajusta' using errcode = '22023';
  end if;
  select * into v_meta from public.meta m where m.id = salvar_movimento_da_meta.meta_id;
  if not found then
    raise exception 'Meta não encontrada' using errcode = 'P0002';
  end if;
  if salvar_movimento_da_meta.tipo = 'ajuste' then
    if salvar_movimento_da_meta.valor is null or salvar_movimento_da_meta.valor = 0 then
      raise exception 'O ajuste precisa de um valor diferente de zero' using errcode = '22023';
    end if;
    v_motivo := nullif(trim(salvar_movimento_da_meta.motivo), '');
    if v_motivo is null then
      raise exception 'Informe o motivo do ajuste' using errcode = '22023';
    end if;
    if salvar_movimento_da_meta.conta_id is not null then
      raise exception 'O ajuste da meta não mexe em conta' using errcode = '22023';
    end if;
  else
    if salvar_movimento_da_meta.valor is null or salvar_movimento_da_meta.valor <= 0 then
      raise exception 'O valor precisa ser maior que zero' using errcode = '22023';
    end if;
    if salvar_movimento_da_meta.conta_id is null then
      raise exception '%', case salvar_movimento_da_meta.tipo
        when 'guardar_meta' then 'Escolha a conta de onde sai o dinheiro'
        else 'Escolha a conta para onde volta o dinheiro' end
        using errcode = '22023';
    end if;
    perform public.conta_com_saldo(salvar_movimento_da_meta.conta_id);
    v_conta := salvar_movimento_da_meta.conta_id;
  end if;
  if salvar_movimento_da_meta.data is null then
    raise exception 'Informe a data' using errcode = '22023';
  end if;

  if salvar_movimento_da_meta.movimento_id is not null then
    select * into v_atual from public.movimento m where m.id = salvar_movimento_da_meta.movimento_id for update;
    if not found then
      raise exception 'Movimento não encontrado' using errcode = 'P0002';
    end if;
    if v_atual.meta_id is null then
      raise exception 'Este lançamento não é de uma meta' using errcode = '22023';
    end if;
    if v_atual.tipo <> salvar_movimento_da_meta.tipo then
      raise exception 'O tipo do lançamento da meta não muda: exclua e lance de novo' using errcode = '22023';
    end if;
  end if;
  if salvar_movimento_da_meta.tipo = 'guardar_meta' and v_meta.concluida_em is not null
     and (v_atual.id is null or v_atual.meta_id <> v_meta.id) then
    raise exception 'A meta % está concluída: reabra para guardar de novo', v_meta.nome using errcode = '22023';
  end if;

  if v_atual.id is not null then
    v_id := v_atual.id;
    update public.movimento m
       set meta_id = v_meta.id,
           valor = salvar_movimento_da_meta.valor,
           data = salvar_movimento_da_meta.data,
           conta_id = v_conta,
           motivo = v_motivo,
           descricao = v_descricao
     where m.id = v_id;
  else
    insert into public.movimento (tipo, status, valor, data, conta_id, meta_id, motivo, descricao)
    values (salvar_movimento_da_meta.tipo, 'realizada', salvar_movimento_da_meta.valor, salvar_movimento_da_meta.data,
            v_conta, v_meta.id, v_motivo, v_descricao)
    returning id into v_id;
  end if;
  return v_id;
end;
$$;
revoke execute on function public.salvar_movimento_da_meta(uuid, uuid, public.tipo_movimento, numeric, date, uuid, text, text)
  from public, anon;
grant execute on function public.salvar_movimento_da_meta(uuid, uuid, public.tipo_movimento, numeric, date, uuid, text, text)
  to authenticated;


-- Exclui a meta que nunca teve lançamento. A que já teve se conclui: o
-- histórico do dinheiro dela fica.
create function public.excluir_meta(meta_id uuid)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if not exists (select 1 from public.meta m where m.id = excluir_meta.meta_id) then
    raise exception 'Meta não encontrada' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.movimento m where m.meta_id = excluir_meta.meta_id) then
    raise exception 'Esta meta já tem lançamentos, então não dá para excluir: conclua quando não precisar mais dela'
      using errcode = '22023';
  end if;
  delete from public.meta m where m.id = excluir_meta.meta_id;
end;
$$;
revoke execute on function public.excluir_meta(uuid) from public, anon;
grant execute on function public.excluir_meta(uuid) to authenticated;


-- O progresso de cada meta, a mesma conta para a tela e para a IA. Conta o que
-- já aconteceu (data até hoje), como os saldos.
--   guardado: guardar menos tirar, mais os ajustes da meta;
--   guardado_no_mes: quanto o total mudou no mês de hoje;
--   ritmo: média por mês dos últimos 3 meses (guardar, tirar e ajustes);
--   meses_ate_prazo: do mês de hoje ao mês do prazo, contando os dois; 0 se o
--     prazo já passou;
--   por_mes: quanto guardar por mês para chegar no prazo;
--   mes_previsto: o mês em que chega ao alvo no ritmo dos últimos 3 meses;
--   atingida_em: o dia em que o total alcançou o alvo de hoje, se ainda está lá;
--   maior_guardado: o máximo que a meta já teve, o que ela juntou mesmo depois
--     de tirado.
-- Ordem: as ativas antes das concluídas; entre as ativas, as que atingiram o
-- alvo primeiro (pedem Concluir), depois o prazo mais próximo e as sem prazo no
-- fim.
create function public.metas_com_progresso()
returns table (
  meta_id uuid, nome text, descricao text, valor_alvo numeric, prazo date, concluida_em date,
  guardado numeric, falta numeric, guardado_no_mes numeric, ritmo numeric, meses_ate_prazo integer,
  por_mes numeric, mes_previsto date, atingida_em date, maior_guardado numeric, tem_lancamentos boolean
)
language sql
stable
set search_path = ''
as $$
  with hoje as (
    select public.hoje() as dia, date_trunc('month', public.hoje())::date as mes
  ),
  lancamentos as (
    select m.meta_id, m.data, m.criado_em, m.id,
           case when m.tipo = 'tirar_meta' then -m.valor else m.valor end as valor
      from public.movimento m
     where m.meta_id is not null
  ),
  passados as (
    select l.*, sum(l.valor) over (partition by l.meta_id order by l.data, l.criado_em, l.id) as total
      from lancamentos l, hoje h
     where l.data <= h.dia
  ),
  somas as (
    select p.meta_id,
           sum(p.valor) as guardado,
           max(p.total) as maior,
           coalesce(sum(p.valor) filter (where p.data >= h.mes), 0) as no_mes,
           round(coalesce(sum(p.valor) filter (where p.data > (h.dia - interval '3 months')::date), 0) / 3, 2) as ritmo
      from passados p, hoje h
     group by p.meta_id
  ),
  base as (
    select mt.id, mt.nome, mt.descricao, mt.valor_alvo, mt.prazo, mt.concluida_em,
           coalesce(s.guardado, 0) as guardado,
           greatest(mt.valor_alvo - coalesce(s.guardado, 0), 0) as falta,
           coalesce(s.no_mes, 0) as no_mes,
           coalesce(s.ritmo, 0) as ritmo,
           case when mt.prazo is not null then
             greatest((extract(year from mt.prazo) * 12 + extract(month from mt.prazo))::int
                      - (extract(year from h.mes) * 12 + extract(month from h.mes))::int + 1, 0)
           end as meses,
           h.mes as mes_de_hoje,
           greatest(coalesce(s.maior, 0), 0) as maior,
           exists (select 1 from lancamentos l where l.meta_id = mt.id) as tem_lancamentos
      from public.meta mt
      cross join hoje h
      left join somas s on s.meta_id = mt.id
  )
  select b.id, b.nome, b.descricao, b.valor_alvo, b.prazo, b.concluida_em,
         b.guardado, b.falta, b.no_mes, b.ritmo, b.meses,
         case when b.falta > 0 and b.meses > 0 then round(b.falta / b.meses, 2) end,
         case when b.falta > 0 and b.ritmo > 0
              then (b.mes_de_hoje + make_interval(months => ceil(b.falta / b.ritmo)::int - 1))::date end,
         case when b.falta = 0 then (
           select max(p.data) from passados p
            where p.meta_id = b.id and p.total >= b.valor_alvo and p.total - p.valor < b.valor_alvo)
         end,
         b.maior,
         b.tem_lancamentos
    from base b
   order by b.concluida_em is not null, b.concluida_em desc, b.falta = 0 desc, b.prazo nulls last, b.nome
$$;
revoke execute on function public.metas_com_progresso() from public, anon;
grant execute on function public.metas_com_progresso() to authenticated;
