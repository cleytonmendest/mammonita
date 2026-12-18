-- =============================================================================
-- Passo 4 do web: faturas (regras 6 a 8 e 10 a 13).
--
-- Sem tabela nova. Fechar, pagar, desfazer o pagamento, corrigir as datas
-- reais e mover uma compra de fatura são funções. As funções de despesa e de
-- estorno passam a aceitar fatura paga, e o pagamento acompanha o novo total
-- (regra 8).
--
-- Decidido com o dono em 2026-12-18, além do spec:
--   * fechar só marca a fatura; a compra continua caindo pela data, e você
--     move se o banco fizer diferente;
--   * pagar só a partir da data de fechamento, e pagar também fecha;
--   * total zero fica pago sem movimento; total negativo não se paga: o
--     estorno vai para a próxima fatura, como o banco faz com o saldo a favor;
--   * numa fatura paga, mudança que deixaria o total zerado ou negativo é
--     recusada: desfaça o pagamento antes;
--   * mover só para a fatura anterior ou a próxima do mesmo cartão, criada
--     pela previsão se ainda não existir;
--   * corrigir as datas da fatura não move as compras que já estão nela, e o
--     mês da fatura não muda.
-- =============================================================================

-- Hoje no fuso de São Paulo, como as datas de compra e de movimento. Função
-- própria para os testes poderem fixar o dia.
create function public.hoje()
returns date
language sql
stable
security invoker
set search_path = ''
as $$
  select (now() at time zone 'America/Sao_Paulo')::date
$$;


-- Fatura do cartão no mês de referência (o do vencimento). Se não existir,
-- cria pela previsão dos dias do cartão, como fatura_da_compra.
create function public.fatura_do_mes(cartao_id uuid, mes date)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_dia_fechamento smallint;
  v_dia_vencimento smallint;
  v_mes date := date_trunc('month', fatura_do_mes.mes)::date;
  v_mes_fechamento date;
  v_fechamento date;
  v_vencimento date;
  v_id uuid;
begin
  select f.id into v_id
    from public.fatura f
   where f.cartao_id = fatura_do_mes.cartao_id and f.mes_referencia = v_mes;
  if v_id is not null then
    return v_id;
  end if;

  select c.dia_fechamento, c.dia_vencimento into v_dia_fechamento, v_dia_vencimento
    from public.conta c
   where c.id = fatura_do_mes.cartao_id and c.tipo = 'cartao';
  if not found then
    raise exception 'Cartão não encontrado' using errcode = 'P0002';
  end if;

  v_mes_fechamento := case when v_dia_vencimento > v_dia_fechamento then v_mes
                           else (v_mes - interval '1 month')::date end;
  v_fechamento := least(v_mes_fechamento + (v_dia_fechamento - 1), (v_mes_fechamento + interval '1 month')::date - 1);
  v_vencimento := least(v_mes + (v_dia_vencimento - 1), (v_mes + interval '1 month')::date - 1);

  insert into public.fatura (cartao_id, mes_referencia, data_fechamento, vencimento)
  values (fatura_do_mes.cartao_id, v_mes, v_fechamento, v_vencimento)
  on conflict do nothing
  returning id into v_id;

  -- Outra gravação criou a mesma fatura ao mesmo tempo.
  if v_id is null then
    select f.id into v_id
      from public.fatura f
     where f.cartao_id = fatura_do_mes.cartao_id and f.mes_referencia = v_mes;
  end if;
  if v_id is null then
    raise exception 'Já existe outra fatura deste cartão fechando em %', to_char(v_fechamento, 'DD/MM/YYYY')
      using errcode = '22023';
  end if;
  return v_id;
end;
$$;


-- Fatura paga continua editável, e o pagamento acompanha o novo total
-- (regra 8). Chamada depois de toda mudança nas despesas de uma fatura; não
-- faz nada se ela não estiver paga. Total zerado ou negativo numa fatura paga
-- é recusado: desfaça o pagamento antes.
create function public.acertar_pagamento(fatura_id uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_fatura public.fatura;
  v_nome text;
  v_total numeric;
  v_pagamento uuid;
begin
  select * into v_fatura from public.fatura f where f.id = acertar_pagamento.fatura_id for update;
  if not found or v_fatura.status <> 'paga' then
    return;
  end if;

  select coalesce(sum(d.valor), 0) into v_total from public.despesa d where d.fatura_id = v_fatura.id;
  select m.id into v_pagamento from public.movimento m where m.fatura_id = v_fatura.id;
  select c.nome into v_nome from public.conta c where c.id = v_fatura.cartao_id;

  if v_pagamento is null then
    -- Quitada com total zero, sem movimento: não há pagamento para acompanhar.
    if v_total <> 0 then
      raise exception 'A fatura de % do % foi quitada com total zero: desfaça o pagamento dela antes de mudar o total',
        to_char(v_fatura.mes_referencia, 'MM/YYYY'), v_nome
        using errcode = '22023';
    end if;
  elsif v_total <= 0 then
    raise exception 'A fatura de % do % já foi paga e ficaria com o total zerado ou negativo: desfaça o pagamento dela antes',
      to_char(v_fatura.mes_referencia, 'MM/YYYY'), v_nome
      using errcode = '22023';
  else
    update public.movimento m
       set valor = v_total
     where m.id = v_pagamento and m.valor <> v_total;
  end if;
end;
$$;


-- Marca a fatura como fechada. Só marca: compra com data antes do
-- fechamento continua caindo nela.
create function public.fechar_fatura(fatura_id uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_fatura public.fatura;
begin
  select * into v_fatura from public.fatura f where f.id = fechar_fatura.fatura_id for update;
  if not found then
    raise exception 'Fatura não encontrada' using errcode = 'P0002';
  end if;
  if v_fatura.status = 'paga' then
    raise exception 'Esta fatura já foi paga' using errcode = '22023';
  end if;
  if v_fatura.status = 'fechada' then
    raise exception 'Esta fatura já está fechada' using errcode = '22023';
  end if;
  if public.hoje() < v_fatura.data_fechamento then
    raise exception 'A fatura só fecha em %', to_char(v_fatura.data_fechamento, 'DD/MM/YYYY')
      using errcode = '22023';
  end if;

  update public.fatura f set status = 'fechada' where f.id = v_fatura.id;
end;
$$;


-- Paga a fatura inteira (regras 7 e 8): um movimento de saída com o total,
-- compras menos estornos, da conta corrente escolhida. A tela já vem com a
-- pagadora do cartão ou a principal (regras 10 e 11). Todas as despesas da
-- fatura ficam pagas. Devolve o movimento, ou vazio quando o total é zero.
create function public.pagar_fatura(fatura_id uuid, conta_id uuid, data date)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_fatura public.fatura;
  v_tipo public.tipo_conta;
  v_total numeric;
  v_id uuid;
begin
  select * into v_fatura from public.fatura f where f.id = pagar_fatura.fatura_id for update;
  if not found then
    raise exception 'Fatura não encontrada' using errcode = 'P0002';
  end if;
  if v_fatura.status = 'paga' then
    raise exception 'Esta fatura já foi paga' using errcode = '22023';
  end if;
  -- Antes do fechamento, compras que ainda caem nela mudariam o valor pago.
  if public.hoje() < v_fatura.data_fechamento then
    raise exception 'A fatura só fecha em %: dá para pagar a partir daí', to_char(v_fatura.data_fechamento, 'DD/MM/YYYY')
      using errcode = '22023';
  end if;
  if pagar_fatura.conta_id is null then
    raise exception 'Escolha a conta que pagou' using errcode = '22023';
  end if;
  if pagar_fatura.data is null then
    raise exception 'Informe a data do pagamento' using errcode = '22023';
  end if;
  if pagar_fatura.data < v_fatura.data_fechamento then
    raise exception 'O pagamento não pode ser antes do fechamento (%)', to_char(v_fatura.data_fechamento, 'DD/MM/YYYY')
      using errcode = '22023';
  end if;

  select c.tipo into v_tipo from public.conta c where c.id = pagar_fatura.conta_id;
  if not found then
    raise exception 'Conta não encontrada' using errcode = 'P0002';
  end if;
  if v_tipo <> 'corrente' then
    raise exception 'A fatura se paga por uma conta corrente' using errcode = '22023';
  end if;

  select coalesce(sum(d.valor), 0) into v_total from public.despesa d where d.fatura_id = v_fatura.id;
  if v_total < 0 then
    raise exception 'O total da fatura está negativo em R$ %: mova o estorno para a próxima fatura, como o banco faz com o saldo a favor',
      replace(to_char(-v_total, 'FM999999990.00'), '.', ',')
      using errcode = '22023';
  end if;

  if v_total > 0 then
    insert into public.movimento (tipo, valor, data, conta_id, fatura_id)
    values ('saida', v_total, pagar_fatura.data, pagar_fatura.conta_id, v_fatura.id)
    returning id into v_id;
  end if;

  update public.despesa d set status = 'paga' where d.fatura_id = v_fatura.id and d.status <> 'paga';
  update public.fatura f set status = 'paga' where f.id = v_fatura.id;
  return v_id;
end;
$$;


-- Desfaz o pagamento, para corrigir a conta ou a data dele: apaga o
-- movimento, as despesas voltam para a fatura e ela volta a fechada.
create function public.desfazer_pagamento(fatura_id uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_fatura public.fatura;
begin
  select * into v_fatura from public.fatura f where f.id = desfazer_pagamento.fatura_id for update;
  if not found then
    raise exception 'Fatura não encontrada' using errcode = 'P0002';
  end if;
  if v_fatura.status <> 'paga' then
    raise exception 'Esta fatura não está paga' using errcode = '22023';
  end if;

  delete from public.movimento m where m.fatura_id = v_fatura.id;
  update public.despesa d set status = 'na_fatura' where d.fatura_id = v_fatura.id and d.status = 'paga';
  update public.fatura f set status = 'fechada' where f.id = v_fatura.id;
end;
$$;


-- Datas reais da fatura, quando o banco muda o fechamento ou o vencimento
-- (regra 6). As compras que já estão nela ficam, e o mês dela não muda
-- (regra 13); só as compras lançadas depois seguem as datas novas.
create function public.corrigir_datas_fatura(fatura_id uuid, data_fechamento date, vencimento date)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_fatura public.fatura;
  v_anterior date;
  v_proxima date;
begin
  select * into v_fatura from public.fatura f where f.id = corrigir_datas_fatura.fatura_id for update;
  if not found then
    raise exception 'Fatura não encontrada' using errcode = 'P0002';
  end if;
  if v_fatura.status = 'paga' then
    raise exception 'Esta fatura já foi paga: desfaça o pagamento para mudar as datas' using errcode = '22023';
  end if;
  if corrigir_datas_fatura.data_fechamento is null then
    raise exception 'Informe a data de fechamento' using errcode = '22023';
  end if;
  if corrigir_datas_fatura.vencimento is null then
    raise exception 'Informe o vencimento' using errcode = '22023';
  end if;
  if corrigir_datas_fatura.vencimento <= corrigir_datas_fatura.data_fechamento then
    raise exception 'O vencimento precisa ser depois do fechamento' using errcode = '22023';
  end if;

  select max(f.data_fechamento) into v_anterior
    from public.fatura f
   where f.cartao_id = v_fatura.cartao_id and f.mes_referencia < v_fatura.mes_referencia;
  select min(f.data_fechamento) into v_proxima
    from public.fatura f
   where f.cartao_id = v_fatura.cartao_id and f.mes_referencia > v_fatura.mes_referencia;
  if corrigir_datas_fatura.data_fechamento <= v_anterior then
    raise exception 'O fechamento precisa ser depois do da fatura anterior (%)', to_char(v_anterior, 'DD/MM/YYYY')
      using errcode = '22023';
  end if;
  if corrigir_datas_fatura.data_fechamento >= v_proxima then
    raise exception 'O fechamento precisa ser antes do da próxima fatura (%)', to_char(v_proxima, 'DD/MM/YYYY')
      using errcode = '22023';
  end if;

  update public.fatura f
     set data_fechamento = corrigir_datas_fatura.data_fechamento,
         vencimento = corrigir_datas_fatura.vencimento
   where f.id = v_fatura.id;
end;
$$;


-- Move uma compra ou um estorno no crédito para a fatura anterior ou a
-- próxima do mesmo cartão, quando o banco fez diferente da data (regra 6). O
-- histórico registra a mudança. Se uma das duas faturas estiver paga, o
-- pagamento dela acompanha o novo total.
create function public.mover_despesa(despesa_id uuid, sentido text)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_despesa public.despesa;
  v_mes date;
  v_destino uuid;
  v_status_destino public.status_fatura;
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
  if v_despesa.parcelamento_id is not null then
    raise exception 'Parcela de compra parcelada ainda não muda de fatura' using errcode = '22023';
  end if;

  select f.mes_referencia into v_mes from public.fatura f where f.id = v_despesa.fatura_id;
  v_destino := public.fatura_do_mes(
    v_despesa.conta_id,
    (v_mes + case mover_despesa.sentido when 'anterior' then interval '-1 month' else interval '1 month' end)::date);
  select f.status into v_status_destino from public.fatura f where f.id = v_destino;

  update public.despesa d
     set fatura_id = v_destino,
         status = case when v_status_destino = 'paga' then 'paga'::public.status_despesa
                       else 'na_fatura'::public.status_despesa end
   where d.id = v_despesa.id;

  perform public.acertar_pagamento(v_despesa.fatura_id);
  perform public.acertar_pagamento(v_destino);
  return v_destino;
end;
$$;


-- Igual à do passo 3, mas aceita fatura paga: o estorno no crédito que cai
-- numa fatura paga nasce pago e abate o pagamento dela (regra 8).
--
-- Lança (estorno_id vazio) ou edita o estorno de uma despesa (regra 22). O
-- estorno é uma despesa negativa ligada à original, na mesma forma, conta e
-- categoria dela, o que permite estorno parcial. O total estornado não passa
-- do valor da original, e o estorno não vem antes da compra.
--   * Crédito: entra na fatura do cartão na data do estorno, mesmo que a
--     fatura da compra já esteja paga, e conta no mês dessa fatura.
--   * Demais formas: o dinheiro volta para a conta de onde saiu, num
--     movimento do tipo estorno, que não conta como entrada.
create or replace function public.salvar_estorno(
  estorno_id uuid,
  despesa_id uuid,
  valor      numeric,
  data       date,
  descricao  text default null
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_atual public.despesa;
  v_original public.despesa;
  v_ja_estornado numeric;
  v_fatura uuid;
  v_status public.status_despesa;
  v_status_fatura public.status_fatura;
  v_descricao text := nullif(trim(salvar_estorno.descricao), '');
  v_id uuid;
  v_volta uuid;
begin
  if salvar_estorno.valor is null or salvar_estorno.valor <= 0 then
    raise exception 'O valor precisa ser maior que zero' using errcode = '22023';
  end if;
  if salvar_estorno.data is null then
    raise exception 'Informe a data do estorno' using errcode = '22023';
  end if;

  if salvar_estorno.estorno_id is not null then
    select * into v_atual from public.despesa d
     where d.id = salvar_estorno.estorno_id and d.estorno_de is not null
       for update;
    if not found then
      raise exception 'Estorno não encontrado' using errcode = 'P0002';
    end if;
  end if;

  -- Trava a original para que dois estornos ao mesmo tempo não passem do valor.
  select * into v_original from public.despesa d
   where d.id = coalesce(v_atual.estorno_de, salvar_estorno.despesa_id)
     for update;
  if not found then
    raise exception 'Despesa não encontrada' using errcode = 'P0002';
  end if;
  if v_original.estorno_de is not null then
    raise exception 'Estorno não se estorna: edite o valor dele' using errcode = '22023';
  end if;
  if v_original.parcelamento_id is not null then
    raise exception 'Estorno de compra parcelada ainda não está disponível' using errcode = '22023';
  end if;
  if v_original.status = 'prevista' then
    raise exception 'Despesa prevista de conta fixa não se estorna' using errcode = '22023';
  end if;
  if v_original.status = 'a_pagar' then
    raise exception 'Boleto a pagar não se estorna: corrija o valor da despesa' using errcode = '22023';
  end if;
  if salvar_estorno.data < v_original.data_compra then
    raise exception 'O estorno não pode ser antes da compra' using errcode = '22023';
  end if;

  select coalesce(sum(-d.valor), 0) into v_ja_estornado
    from public.despesa d
   where d.estorno_de = v_original.id and d.id is distinct from salvar_estorno.estorno_id;
  if v_ja_estornado + salvar_estorno.valor > v_original.valor then
    raise exception 'O estorno passa do valor da despesa: dá para estornar até R$ %',
      replace(to_char(v_original.valor - v_ja_estornado, 'FM999999990.00'), '.', ',')
      using errcode = '22023';
  end if;

  if v_original.forma = 'credito' then
    -- Mesma data: a fatura fica, porque ela pode ter sido trocada à mão (regra 6).
    if v_atual.data_compra = salvar_estorno.data then
      v_fatura := v_atual.fatura_id;
    else
      v_fatura := public.fatura_da_compra(v_original.conta_id, salvar_estorno.data);
    end if;
    select f.status into v_status_fatura from public.fatura f where f.id = v_fatura;
    v_status := case when v_status_fatura = 'paga' then 'paga'::public.status_despesa
                     else 'na_fatura'::public.status_despesa end;
  else
    v_status := 'paga';
  end if;

  if v_atual.id is null then
    insert into public.despesa
      (valor, data_compra, categoria_id, descricao, estabelecimento, forma, conta_id, status, fatura_id, estorno_de)
    values
      (-salvar_estorno.valor, salvar_estorno.data, v_original.categoria_id, v_descricao, v_original.estabelecimento,
       v_original.forma, v_original.conta_id, v_status, v_fatura, v_original.id)
    returning id into v_id;
  else
    v_id := v_atual.id;
    update public.despesa d
       set valor = -salvar_estorno.valor,
           data_compra = salvar_estorno.data,
           descricao = v_descricao,
           fatura_id = v_fatura
     where d.id = v_id;
  end if;

  -- Fora do crédito, o dinheiro volta para a conta de onde saiu.
  if v_original.forma <> 'credito' then
    select m.id into v_volta from public.movimento m where m.despesa_id = v_id;
    if v_volta is null then
      insert into public.movimento (tipo, valor, data, conta_id, despesa_id, descricao)
      values ('estorno', salvar_estorno.valor, salvar_estorno.data, v_original.conta_id, v_id,
              coalesce(v_original.estabelecimento, v_original.descricao));
    else
      update public.movimento m
         set valor = salvar_estorno.valor,
             data = salvar_estorno.data
       where m.id = v_volta
         and (m.valor, m.data) is distinct from (salvar_estorno.valor, salvar_estorno.data);
    end if;
  end if;

  -- No crédito, a fatura paga de onde o estorno saiu e a de onde ele entrou
  -- acompanham o novo total.
  if v_atual.fatura_id is distinct from v_fatura then
    perform public.acertar_pagamento(v_atual.fatura_id);
  end if;
  perform public.acertar_pagamento(v_fatura);

  return v_id;
end;
$$;


-- Igual à do passo 3, mas aceita fatura paga: a compra que cai numa fatura
-- paga nasce paga, e o pagamento dela acompanha o novo total (regra 8).
--
-- Do passo 3: igual à do passo 2, mais o convívio com o estorno: a original não troca de
-- forma, conta ou pagamento enquanto tiver estorno, não fica abaixo do que já
-- foi estornado nem depois do estorno, e a categoria nova vale para os
-- estornos dela.
create or replace function public.salvar_despesa(
  despesa_id      uuid,
  valor           numeric,
  data_compra     date,
  forma           public.forma_pagamento,
  conta_id        uuid default null,
  categoria_id    uuid default null,
  descricao       text default null,
  estabelecimento text default null,
  pago_em         date default null
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_atual public.despesa;
  v_conta uuid := salvar_despesa.conta_id;
  v_status public.status_despesa;
  v_fatura uuid;
  v_status_fatura public.status_fatura;
  v_data_saida date;  -- data do movimento de saída; vazio = sem movimento
  v_descricao text := nullif(trim(salvar_despesa.descricao), '');
  v_estabelecimento text := nullif(trim(salvar_despesa.estabelecimento), '');
  v_id uuid;
  v_saida uuid;
  v_estornado numeric;
  v_primeiro_estorno date;
begin
  if salvar_despesa.valor is null or salvar_despesa.valor <= 0 then
    raise exception 'O valor precisa ser maior que zero' using errcode = '22023';
  end if;
  if salvar_despesa.data_compra is null then
    raise exception 'Informe a data da compra' using errcode = '22023';
  end if;

  if salvar_despesa.despesa_id is not null then
    select * into v_atual from public.despesa d where d.id = salvar_despesa.despesa_id for update;
    if not found then
      raise exception 'Despesa não encontrada' using errcode = 'P0002';
    end if;
    if v_atual.estorno_de is not null then
      raise exception 'Estorno não se edita por aqui' using errcode = '22023';
    end if;
    if v_atual.parcelamento_id is not null then
      raise exception 'Parcela de compra parcelada não se edita por aqui' using errcode = '22023';
    end if;
    if v_atual.status = 'prevista' then
      raise exception 'Despesa prevista de conta fixa não se edita por aqui' using errcode = '22023';
    end if;
  end if;

  case salvar_despesa.forma
    when 'nenhuma' then
      -- Sem forma, editar mantém a conta de onde o dinheiro saiu; só a
      -- despesa nova pega a principal do momento (regra 3).
      if v_atual.forma = 'nenhuma' then
        v_conta := v_atual.conta_id;
      else
        select u.conta_principal_id into v_conta from public.usuario u where u.id = (select auth.uid());
      end if;
      if v_conta is null then
        raise exception 'Cadastre uma conta corrente antes: a despesa sem forma sai da conta principal'
          using errcode = '22023';
      end if;
      v_status := 'paga';
      v_data_saida := salvar_despesa.data_compra;
    when 'credito' then
      if v_conta is null then
        raise exception 'Escolha o cartão' using errcode = '22023';
      end if;
      -- Mesmo cartão e mesma data: a fatura fica, porque ela pode ter sido
      -- trocada à mão quando o banco fez diferente (regra 6).
      if v_atual.forma = 'credito' and v_atual.conta_id = v_conta
         and v_atual.data_compra = salvar_despesa.data_compra then
        v_fatura := v_atual.fatura_id;
      else
        v_fatura := public.fatura_da_compra(v_conta, salvar_despesa.data_compra);
      end if;
      select f.status into v_status_fatura from public.fatura f where f.id = v_fatura;
      v_status := case when v_status_fatura = 'paga' then 'paga'::public.status_despesa
                       else 'na_fatura'::public.status_despesa end;
    when 'boleto' then
      if salvar_despesa.pago_em is null then
        v_status := 'a_pagar';
      else
        if v_conta is null then
          raise exception 'Escolha a conta que pagou o boleto' using errcode = '22023';
        end if;
        v_status := 'paga';
        v_data_saida := salvar_despesa.pago_em;
      end if;
    else
      if v_conta is null then
        raise exception 'Escolha a conta' using errcode = '22023';
      end if;
      v_status := 'paga';
      v_data_saida := salvar_despesa.data_compra;
  end case;

  if v_atual.id is not null then
    select sum(-d.valor), min(d.data_compra) into v_estornado, v_primeiro_estorno
      from public.despesa d where d.estorno_de = v_atual.id;
    if v_estornado is not null then
      -- No crédito, o pagamento é o da fatura: trocar de fatura não conta.
      if (salvar_despesa.forma, v_conta) is distinct from (v_atual.forma, v_atual.conta_id)
         or (salvar_despesa.forma <> 'credito' and v_status is distinct from v_atual.status) then
        raise exception 'Esta despesa tem estorno: para trocar a forma, a conta ou o pagamento, exclua o estorno antes'
          using errcode = '22023';
      end if;
      if salvar_despesa.valor < v_estornado then
        raise exception 'O valor não pode ficar abaixo do que já foi estornado (R$ %)',
          replace(to_char(v_estornado, 'FM999999990.00'), '.', ',')
          using errcode = '22023';
      end if;
      if salvar_despesa.data_compra > v_primeiro_estorno then
        raise exception 'A compra não pode ficar depois do estorno dela' using errcode = '22023';
      end if;
    end if;
  end if;

  if salvar_despesa.despesa_id is null then
    insert into public.despesa
      (valor, data_compra, categoria_id, descricao, estabelecimento, forma, conta_id, status, fatura_id)
    values
      (salvar_despesa.valor, salvar_despesa.data_compra, salvar_despesa.categoria_id, v_descricao,
       v_estabelecimento, salvar_despesa.forma, v_conta, v_status, v_fatura)
    returning id into v_id;
  else
    v_id := salvar_despesa.despesa_id;
    update public.despesa d
       set valor = salvar_despesa.valor,
           data_compra = salvar_despesa.data_compra,
           categoria_id = salvar_despesa.categoria_id,
           descricao = v_descricao,
           estabelecimento = v_estabelecimento,
           forma = salvar_despesa.forma,
           conta_id = v_conta,
           status = v_status,
           fatura_id = v_fatura
     where d.id = v_id;
    -- O estorno abate a original na categoria dela (regra 22).
    update public.despesa d
       set categoria_id = salvar_despesa.categoria_id,
           estabelecimento = v_estabelecimento
     where d.estorno_de = v_id
       and (d.categoria_id, d.estabelecimento) is distinct from (salvar_despesa.categoria_id, v_estabelecimento);
  end if;

  -- O movimento de saída acompanha a despesa (regra 1).
  select m.id into v_saida from public.movimento m where m.despesa_id = v_id and m.tipo = 'saida';
  if v_data_saida is null then
    delete from public.movimento m where m.id = v_saida;
  elsif v_saida is null then
    insert into public.movimento (tipo, valor, data, conta_id, despesa_id, descricao)
    values ('saida', salvar_despesa.valor, v_data_saida, v_conta, v_id, coalesce(v_estabelecimento, v_descricao));
  else
    update public.movimento m
       set valor = salvar_despesa.valor,
           data = v_data_saida,
           conta_id = v_conta,
           descricao = coalesce(v_estabelecimento, v_descricao)
     where m.id = v_saida
       and (m.valor, m.data, m.conta_id, m.descricao)
           is distinct from (salvar_despesa.valor, v_data_saida, v_conta, coalesce(v_estabelecimento, v_descricao));
  end if;

  -- A fatura paga de onde a compra saiu e a de onde ela entrou acompanham o
  -- novo total.
  if v_atual.fatura_id is distinct from v_fatura then
    perform public.acertar_pagamento(v_atual.fatura_id);
  end if;
  perform public.acertar_pagamento(v_fatura);

  return v_id;
end;
$$;


-- Igual à do passo 3, mas aceita fatura paga, e o pagamento dela acompanha o
-- novo total (regra 8).
--
-- Do passo 3: igual à do passo 2, mas agora exclui também o estorno, com o movimento de
-- volta dele. A original com estorno ligado continua recusada pela chave
-- estrangeira: exclua os estornos antes.
create or replace function public.excluir_despesa(despesa_id uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_atual public.despesa;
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

  delete from public.movimento m where m.despesa_id = excluir_despesa.despesa_id;
  delete from public.despesa d where d.id = excluir_despesa.despesa_id;
  perform public.acertar_pagamento(v_atual.fatura_id);
end;
$$;

revoke execute on function public.hoje() from public, anon;
revoke execute on function public.fatura_do_mes(uuid, date) from public, anon;
revoke execute on function public.acertar_pagamento(uuid) from public, anon;
revoke execute on function public.fechar_fatura(uuid) from public, anon;
revoke execute on function public.pagar_fatura(uuid, uuid, date) from public, anon;
revoke execute on function public.desfazer_pagamento(uuid) from public, anon;
revoke execute on function public.corrigir_datas_fatura(uuid, date, date) from public, anon;
revoke execute on function public.mover_despesa(uuid, text) from public, anon;
grant execute on function public.hoje() to authenticated;
grant execute on function public.fatura_do_mes(uuid, date) to authenticated;
grant execute on function public.acertar_pagamento(uuid) to authenticated;
grant execute on function public.fechar_fatura(uuid) to authenticated;
grant execute on function public.pagar_fatura(uuid, uuid, date) to authenticated;
grant execute on function public.desfazer_pagamento(uuid) to authenticated;
grant execute on function public.corrigir_datas_fatura(uuid, date, date) to authenticated;
grant execute on function public.mover_despesa(uuid, text) to authenticated;
