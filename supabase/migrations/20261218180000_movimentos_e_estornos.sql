-- =============================================================================
-- Passo 3 do web: entradas, transferências, ajustes e estornos à mão.
--
-- Sem tabela nova, só funções, como no passo 2.
--   * Entrada (regra 21), transferência e saque (regras 5 e 23) e ajuste de
--     saldo (regra 31) são movimentos lançados por salvar_movimento.
--   * Estorno (regra 22) é uma despesa negativa ligada à original, lançada
--     por salvar_estorno. No crédito entra na fatura da data do estorno; nas
--     outras formas o dinheiro volta para a conta de onde saiu, num movimento
--     do tipo estorno.
--   * salvar_despesa e excluir_despesa passam a conviver com o estorno: a
--     original não troca de forma, de conta nem de pagamento enquanto tiver
--     estorno, e o estorno se exclui por excluir_despesa.
--
-- Cartão de crédito não tem saldo próprio (regra 1): não recebe entrada,
-- transferência nem ajuste. O dinheiro dele sai no pagamento da fatura, que é
-- do passo 4, junto com a entrada prevista de conta fixa (passo 6).
-- =============================================================================

-- Confere a conta de um movimento: existe para quem chama e não é cartão.
create function public.conta_com_saldo(conta_id uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_tipo public.tipo_conta;
begin
  select c.tipo into v_tipo from public.conta c where c.id = conta_com_saldo.conta_id;
  if not found then
    raise exception 'Conta não encontrada' using errcode = 'P0002';
  end if;
  if v_tipo = 'cartao' then
    raise exception 'Cartão de crédito não tem saldo: o dinheiro dele sai no pagamento da fatura'
      using errcode = '22023';
  end if;
end;
$$;


-- Lança (movimento_id vazio) ou edita uma entrada, uma transferência ou um
-- ajuste de saldo. Saída e estorno nascem da despesa; pagamento de fatura e
-- entrada prevista têm os próprios passos.
--   * entrada: valor positivo entrando na conta, com categoria de entrada
--     opcional (regra 21);
--   * transferencia: valor positivo saindo da conta e entrando na de destino;
--     saque é transferência da corrente para a conta de dinheiro (regra 23);
--   * ajuste: valor com sinal, positivo aumenta o saldo e negativo diminui,
--     com motivo obrigatório (regra 31).
create function public.salvar_movimento(
  movimento_id     uuid,
  tipo             public.tipo_movimento,
  valor            numeric,
  data             date,
  conta_id         uuid,
  conta_destino_id uuid default null,
  categoria_id     uuid default null,
  descricao        text default null,
  motivo           text default null
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_atual public.movimento;
  v_destino uuid;
  v_categoria uuid;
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
  end if;

  if salvar_movimento.movimento_id is not null then
    select * into v_atual from public.movimento m where m.id = salvar_movimento.movimento_id for update;
    if not found then
      raise exception 'Movimento não encontrado' using errcode = 'P0002';
    end if;
    if v_atual.despesa_id is not null then
      raise exception 'Este movimento é de uma despesa ou de um estorno: edite por lá' using errcode = '22023';
    end if;
    if v_atual.fatura_id is not null then
      raise exception 'Pagamento de fatura não se edita por aqui' using errcode = '22023';
    end if;
    if v_atual.conta_fixa_id is not null then
      raise exception 'Entrada de conta fixa não se edita por aqui' using errcode = '22023';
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
           motivo = v_motivo
     where m.id = v_id;
  else
    insert into public.movimento (tipo, valor, data, conta_id, conta_destino_id, categoria_id, descricao, motivo)
    values (salvar_movimento.tipo, salvar_movimento.valor, salvar_movimento.data, salvar_movimento.conta_id,
            v_destino, v_categoria, v_descricao, v_motivo)
    returning id into v_id;
  end if;

  return v_id;
end;
$$;


-- Exclui uma entrada, transferência ou ajuste. O histórico guarda o que foi
-- apagado (regra 34).
create function public.excluir_movimento(movimento_id uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_atual public.movimento;
begin
  select * into v_atual from public.movimento m where m.id = excluir_movimento.movimento_id for update;
  if not found then
    raise exception 'Movimento não encontrado' using errcode = 'P0002';
  end if;
  if v_atual.despesa_id is not null then
    raise exception 'Este movimento é de uma despesa ou de um estorno: exclua por lá' using errcode = '22023';
  end if;
  if v_atual.fatura_id is not null then
    raise exception 'Pagamento de fatura não se exclui por aqui' using errcode = '22023';
  end if;
  if v_atual.conta_fixa_id is not null then
    raise exception 'Entrada de conta fixa não se exclui por aqui' using errcode = '22023';
  end if;

  delete from public.movimento m where m.id = v_atual.id;
end;
$$;


-- Lança (estorno_id vazio) ou edita o estorno de uma despesa (regra 22). O
-- estorno é uma despesa negativa ligada à original, na mesma forma, conta e
-- categoria dela, o que permite estorno parcial. O total estornado não passa
-- do valor da original, e o estorno não vem antes da compra.
--   * Crédito: entra na fatura do cartão na data do estorno, mesmo que a
--     fatura da compra já esteja paga, e conta no mês dessa fatura.
--   * Demais formas: o dinheiro volta para a conta de onde saiu, num
--     movimento do tipo estorno, que não conta como entrada.
create function public.salvar_estorno(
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
    if exists (select 1 from public.fatura f where f.id = v_atual.fatura_id and f.status = 'paga') then
      raise exception 'Este estorno está numa fatura já paga' using errcode = '22023';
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
    if v_status_fatura = 'paga' then
      raise exception 'Essa data cai numa fatura já paga' using errcode = '22023';
    end if;
    v_status := 'na_fatura';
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
  if v_status = 'paga' then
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

  return v_id;
end;
$$;


-- Igual à do passo 2, mais o convívio com o estorno: a original não troca de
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
    if exists (select 1 from public.fatura f where f.id = v_atual.fatura_id and f.status = 'paga') then
      raise exception 'Esta despesa está numa fatura já paga' using errcode = '22023';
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
      if v_status_fatura = 'paga' then
        raise exception 'Essa compra cai numa fatura já paga' using errcode = '22023';
      end if;
      v_status := 'na_fatura';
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
      if (salvar_despesa.forma, v_conta, v_status) is distinct from (v_atual.forma, v_atual.conta_id, v_atual.status) then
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

  return v_id;
end;
$$;


-- Igual à do passo 2, mas agora exclui também o estorno, com o movimento de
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
  if exists (select 1 from public.fatura f where f.id = v_atual.fatura_id and f.status = 'paga') then
    raise exception 'Esta despesa está numa fatura já paga' using errcode = '22023';
  end if;

  delete from public.movimento m where m.despesa_id = excluir_despesa.despesa_id;
  delete from public.despesa d where d.id = excluir_despesa.despesa_id;
end;
$$;

revoke execute on function public.conta_com_saldo(uuid) from public, anon;
revoke execute on function public.salvar_movimento(uuid, public.tipo_movimento, numeric, date, uuid, uuid, uuid, text, text)
  from public, anon;
revoke execute on function public.excluir_movimento(uuid) from public, anon;
revoke execute on function public.salvar_estorno(uuid, uuid, numeric, date, text) from public, anon;
grant execute on function public.conta_com_saldo(uuid) to authenticated;
grant execute on function public.salvar_movimento(uuid, public.tipo_movimento, numeric, date, uuid, uuid, uuid, text, text)
  to authenticated;
grant execute on function public.excluir_movimento(uuid) to authenticated;
grant execute on function public.salvar_estorno(uuid, uuid, numeric, date, text) to authenticated;
