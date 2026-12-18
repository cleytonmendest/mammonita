-- =============================================================================
-- Passo 5 do web: compra parcelada (regras 15 e 16).
--
-- Sem tabela nova: usa parcelamento e despesa como estão no schema aprovado.
--
-- Decidido com o dono em 2026-12-18, além do spec:
--   * todas as parcelas nascem na compra, já nas faturas dos meses seguintes
--     (era o item "Criação das parcelas" do "Em aberto");
--   * só no crédito, de 2 a 99 parcelas; a parcela 1 cai na fatura pela data
--     da compra e cada seguinte na fatura do mês seguinte, criada pela
--     previsão dos dias do cartão se ainda não existir;
--   * você informa o total e o número de parcelas; os centavos que sobram
--     vão na 1ª parcela;
--   * cada parcela se edita sozinha (valor, categoria, descrição e
--     estabelecimento), e o total da compra passa a ser a soma das parcelas;
--   * na compra, mudar o total, a data, o cartão ou o número de parcelas
--     refaz todas em partes iguais, e os ajustes feitos nelas se perdem; a
--     categoria, a descrição ou o estabelecimento mudados na compra valem
--     para todas as parcelas;
--   * excluir apaga a compra inteira; parcela não se exclui sozinha;
--   * mover uma parcela de fatura leva junto as seguintes;
--   * o estorno de compra parcelada fica para depois, porque cada banco faz
--     de um jeito: continua recusado.
-- Parcela que cai numa fatura paga nasce paga, e o pagamento dela acompanha
-- o novo total (regra 8, passo 4).
-- =============================================================================

-- Lança (parcelamento_id vazio) ou edita uma compra parcelada no crédito.
create function public.salvar_parcelamento(
  parcelamento_id uuid,
  valor_total     numeric,
  num_parcelas    integer,
  data_compra     date,
  cartao_id       uuid,
  categoria_id    uuid default null,
  descricao       text default null,
  estabelecimento text default null
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_atual public.parcelamento;
  v_total numeric := round(salvar_parcelamento.valor_total, 2);
  v_descricao text := nullif(trim(salvar_parcelamento.descricao), '');
  v_estabelecimento text := nullif(trim(salvar_parcelamento.estabelecimento), '');
  v_categoria_atual uuid;
  v_refazer boolean := true;
  v_id uuid;
  v_ancora uuid;
  v_mes date;
  v_base numeric;
  v_valor numeric;
  v_fatura uuid;
  v_status_fatura public.status_fatura;
  v_faturas uuid[] := '{}';
  v_f uuid;
begin
  if v_total is null or v_total <= 0 then
    raise exception 'O valor precisa ser maior que zero' using errcode = '22023';
  end if;
  if salvar_parcelamento.num_parcelas is null or salvar_parcelamento.num_parcelas not between 2 and 99 then
    raise exception 'O número de parcelas vai de 2 a 99' using errcode = '22023';
  end if;
  if v_total < salvar_parcelamento.num_parcelas * 0.01 then
    raise exception 'O valor não dá um centavo por parcela' using errcode = '22023';
  end if;
  if salvar_parcelamento.data_compra is null then
    raise exception 'Informe a data da compra' using errcode = '22023';
  end if;
  if salvar_parcelamento.cartao_id is null then
    raise exception 'Escolha o cartão' using errcode = '22023';
  end if;

  if salvar_parcelamento.parcelamento_id is not null then
    select * into v_atual from public.parcelamento p
     where p.id = salvar_parcelamento.parcelamento_id for update;
    if not found then
      raise exception 'Compra parcelada não encontrada' using errcode = 'P0002';
    end if;
    perform 1 from public.despesa d where d.parcelamento_id = v_atual.id for update;
    select coalesce(array_agg(distinct d.fatura_id), '{}') into v_faturas
      from public.despesa d where d.parcelamento_id = v_atual.id;
    select d.categoria_id into v_categoria_atual
      from public.despesa d where d.parcelamento_id = v_atual.id and d.numero_parcela = 1;
    v_refazer := (v_total, salvar_parcelamento.num_parcelas, salvar_parcelamento.data_compra, salvar_parcelamento.cartao_id)
                 is distinct from (v_atual.valor_total, v_atual.num_parcelas::integer, v_atual.data_compra, v_atual.cartao_id);
  end if;

  if not v_refazer then
    -- Só o que mudou na compra vale para todas as parcelas: o ajuste feito
    -- numa parcela fica, a menos que você mude o mesmo campo na compra.
    v_id := v_atual.id;
    update public.parcelamento p
       set descricao = v_descricao,
           estabelecimento = v_estabelecimento
     where p.id = v_id
       and (p.descricao, p.estabelecimento) is distinct from (v_descricao, v_estabelecimento);
    if v_descricao is distinct from v_atual.descricao then
      update public.despesa d set descricao = v_descricao where d.parcelamento_id = v_id;
    end if;
    if v_estabelecimento is distinct from v_atual.estabelecimento then
      update public.despesa d set estabelecimento = v_estabelecimento where d.parcelamento_id = v_id;
    end if;
    if salvar_parcelamento.categoria_id is distinct from v_categoria_atual then
      update public.despesa d set categoria_id = salvar_parcelamento.categoria_id where d.parcelamento_id = v_id;
    end if;
    return v_id;
  end if;

  -- Mesmo cartão e mesma data: a parcela 1 fica na fatura em que está, porque
  -- ela pode ter sido movida quando o banco fez diferente (regra 6).
  if v_atual.id is not null and v_atual.cartao_id = salvar_parcelamento.cartao_id
     and v_atual.data_compra = salvar_parcelamento.data_compra then
    select d.fatura_id into v_ancora
      from public.despesa d where d.parcelamento_id = v_atual.id and d.numero_parcela = 1;
  else
    v_ancora := public.fatura_da_compra(salvar_parcelamento.cartao_id, salvar_parcelamento.data_compra);
  end if;
  select f.mes_referencia into v_mes from public.fatura f where f.id = v_ancora;

  if v_atual.id is null then
    insert into public.parcelamento (cartao_id, valor_total, num_parcelas, data_compra, descricao, estabelecimento)
    values (salvar_parcelamento.cartao_id, v_total, salvar_parcelamento.num_parcelas,
            salvar_parcelamento.data_compra, v_descricao, v_estabelecimento)
    returning id into v_id;
  else
    v_id := v_atual.id;
    update public.parcelamento p
       set cartao_id = salvar_parcelamento.cartao_id,
           valor_total = v_total,
           num_parcelas = salvar_parcelamento.num_parcelas,
           data_compra = salvar_parcelamento.data_compra,
           descricao = v_descricao,
           estabelecimento = v_estabelecimento
     where p.id = v_id;
    delete from public.despesa d
     where d.parcelamento_id = v_id and d.numero_parcela > salvar_parcelamento.num_parcelas;
  end if;

  -- Partes iguais; os centavos que sobram vão na 1ª parcela.
  v_base := trunc(v_total / salvar_parcelamento.num_parcelas, 2);
  for v_k in 1..salvar_parcelamento.num_parcelas loop
    v_valor := case when v_k = 1 then v_total - v_base * (salvar_parcelamento.num_parcelas - 1) else v_base end;
    v_fatura := case when v_k = 1 then v_ancora
                     else public.fatura_do_mes(salvar_parcelamento.cartao_id, (v_mes + make_interval(months => v_k - 1))::date) end;
    select f.status into v_status_fatura from public.fatura f where f.id = v_fatura;

    update public.despesa d
       set valor = v_valor,
           data_compra = salvar_parcelamento.data_compra,
           categoria_id = salvar_parcelamento.categoria_id,
           descricao = v_descricao,
           estabelecimento = v_estabelecimento,
           conta_id = salvar_parcelamento.cartao_id,
           fatura_id = v_fatura,
           status = case when v_status_fatura = 'paga' then 'paga'::public.status_despesa
                         else 'na_fatura'::public.status_despesa end
     where d.parcelamento_id = v_id and d.numero_parcela = v_k;
    if not found then
      insert into public.despesa
        (valor, data_compra, categoria_id, descricao, estabelecimento, forma, conta_id, status, fatura_id,
         parcelamento_id, numero_parcela)
      values
        (v_valor, salvar_parcelamento.data_compra, salvar_parcelamento.categoria_id, v_descricao, v_estabelecimento,
         'credito', salvar_parcelamento.cartao_id,
         case when v_status_fatura = 'paga' then 'paga'::public.status_despesa
              else 'na_fatura'::public.status_despesa end,
         v_fatura, v_id, v_k);
    end if;
    v_faturas := v_faturas || v_fatura;
  end loop;

  -- As faturas pagas de onde as parcelas saíram e onde entraram acompanham o
  -- novo total.
  for v_f in select distinct x from unnest(v_faturas) x loop
    perform public.acertar_pagamento(v_f);
  end loop;
  return v_id;
end;
$$;


-- Edita uma parcela sozinha. O total da compra passa a ser a soma das
-- parcelas, e a fatura paga em que ela está acompanha o novo total.
create function public.salvar_parcela(
  despesa_id      uuid,
  valor           numeric,
  categoria_id    uuid default null,
  descricao       text default null,
  estabelecimento text default null
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_atual public.despesa;
begin
  if salvar_parcela.valor is null or round(salvar_parcela.valor, 2) <= 0 then
    raise exception 'O valor precisa ser maior que zero' using errcode = '22023';
  end if;
  select * into v_atual from public.despesa d where d.id = salvar_parcela.despesa_id for update;
  if not found then
    raise exception 'Parcela não encontrada' using errcode = 'P0002';
  end if;
  if v_atual.parcelamento_id is null then
    raise exception 'Esta despesa não é parcela de compra parcelada' using errcode = '22023';
  end if;
  perform 1 from public.parcelamento p where p.id = v_atual.parcelamento_id for update;

  update public.despesa d
     set valor = round(salvar_parcela.valor, 2),
         categoria_id = salvar_parcela.categoria_id,
         descricao = nullif(trim(salvar_parcela.descricao), ''),
         estabelecimento = nullif(trim(salvar_parcela.estabelecimento), '')
   where d.id = v_atual.id;
  update public.parcelamento p
     set valor_total = (select sum(d.valor) from public.despesa d where d.parcelamento_id = p.id)
   where p.id = v_atual.parcelamento_id;

  perform public.acertar_pagamento(v_atual.fatura_id);
  return v_atual.id;
end;
$$;


-- Exclui a compra parcelada inteira, com todas as parcelas. As faturas pagas
-- em que elas estavam acompanham o novo total.
create function public.excluir_parcelamento(parcelamento_id uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_faturas uuid[];
  v_f uuid;
begin
  perform 1 from public.parcelamento p where p.id = excluir_parcelamento.parcelamento_id for update;
  if not found then
    raise exception 'Compra parcelada não encontrada' using errcode = 'P0002';
  end if;
  select coalesce(array_agg(distinct d.fatura_id), '{}') into v_faturas
    from public.despesa d where d.parcelamento_id = excluir_parcelamento.parcelamento_id;

  delete from public.despesa d where d.parcelamento_id = excluir_parcelamento.parcelamento_id;
  delete from public.parcelamento p where p.id = excluir_parcelamento.parcelamento_id;

  for v_f in select unnest(v_faturas) loop
    perform public.acertar_pagamento(v_f);
  end loop;
end;
$$;


-- Igual à do passo 4, mas a parcela de compra parcelada também muda de
-- fatura, e leva junto as parcelas seguintes. Isso cobre o banco que empurrou
-- as parcelas para a frente e a antecipação de parcelas.
--
-- Do passo 4: move uma compra ou um estorno no crédito para a fatura anterior
-- ou a próxima do mesmo cartão, quando o banco fez diferente da data
-- (regra 6). O histórico registra a mudança. Se uma das faturas estiver paga,
-- o pagamento dela acompanha o novo total.
create or replace function public.mover_despesa(despesa_id uuid, sentido text)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_despesa public.despesa;
  v_parcela public.despesa;
  v_mes date;
  v_alvo uuid;
  v_destino uuid;
  v_status_alvo public.status_fatura;
  v_faturas uuid[] := '{}';
  v_f uuid;
begin
  if mover_despesa.sentido is null or mover_despesa.sentido not in ('anterior', 'proxima') then
    raise exception 'Escolha a fatura anterior ou a próxima' using errcode = '22023';
  end if;
  select * into v_despesa from public.despesa d where d.id = mover_despesa.despesa_id for update;
  if not found then
    raise exception 'Despesa não encontrada' using errcode = 'P0002';
  end if;
  if v_despesa.forma <> 'credito' or v_despesa.fatura_id is null then
    raise exception 'Só compra no crédito muda de fatura' using errcode = '22023';
  end if;

  -- Compra à vista ou estorno: só ela. Parcela: ela e as seguintes.
  for v_parcela in
    select * from public.despesa d
     where d.id = v_despesa.id
        or (d.parcelamento_id = v_despesa.parcelamento_id and d.numero_parcela > v_despesa.numero_parcela)
     order by d.numero_parcela nulls first
       for update
  loop
    select f.mes_referencia into v_mes from public.fatura f where f.id = v_parcela.fatura_id;
    v_alvo := public.fatura_do_mes(
      v_parcela.conta_id,
      (v_mes + case mover_despesa.sentido when 'anterior' then interval '-1 month' else interval '1 month' end)::date);
    select f.status into v_status_alvo from public.fatura f where f.id = v_alvo;

    update public.despesa d
       set fatura_id = v_alvo,
           status = case when v_status_alvo = 'paga' then 'paga'::public.status_despesa
                         else 'na_fatura'::public.status_despesa end
     where d.id = v_parcela.id;

    v_faturas := v_faturas || v_parcela.fatura_id || v_alvo;
    if v_parcela.id = v_despesa.id then
      v_destino := v_alvo;
    end if;
  end loop;

  for v_f in select distinct x from unnest(v_faturas) x loop
    perform public.acertar_pagamento(v_f);
  end loop;
  return v_destino;
end;
$$;

revoke execute on function public.salvar_parcelamento(uuid, numeric, integer, date, uuid, uuid, text, text) from public, anon;
revoke execute on function public.salvar_parcela(uuid, numeric, uuid, text, text) from public, anon;
revoke execute on function public.excluir_parcelamento(uuid) from public, anon;
grant execute on function public.salvar_parcelamento(uuid, numeric, integer, date, uuid, uuid, text, text) to authenticated;
grant execute on function public.salvar_parcela(uuid, numeric, uuid, text, text) to authenticated;
grant execute on function public.excluir_parcelamento(uuid) to authenticated;
