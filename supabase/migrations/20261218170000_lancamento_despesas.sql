-- =============================================================================
-- Passo 2 do web: lançar, editar e excluir despesas à mão (regras 1 a 6).
--
-- Sem tabela nova. A despesa e o movimento de saída dela são gravados juntos
-- por função, como manda o spec para regras que mudam estado, e o RLS de
-- sempre vale porque as funções rodam com o papel de quem chama.
--
-- Fica para os próximos passos, e por isso estas funções recusam por ora:
--   * estorno (passo 3), compra parcelada (passo 5) e despesa prevista de
--     conta fixa (passo 6);
--   * compra que cai numa fatura já paga (passo 4, junto com o pagamento).
-- =============================================================================

-- Fatura em que cai uma compra no crédito (regra 6). Usa a fatura que já
-- existe, com as datas reais dela; se não existir, cria pela previsão dos dias
-- do cartão.
--   * Compra antes da data de fechamento entra na fatura que fecha nessa data;
--     a partir dela, inclusive no próprio dia, vai para a próxima.
--   * O mês de referência é o mês do vencimento previsto (regra 13).
--   * Dia que o mês não tem (ex.: 31 em fevereiro) vira o último dia do mês.
create function public.fatura_da_compra(cartao_id uuid, data_compra date)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_dia_fechamento smallint;
  v_dia_vencimento smallint;
  v_mes_fechamento date;  -- mês em que a fatura fecha (dia 1)
  v_mes date;             -- mês de referência, o do vencimento (dia 1)
  v_id uuid;
  v_fechamento date;
  v_vencimento date;
begin
  select c.dia_fechamento, c.dia_vencimento into v_dia_fechamento, v_dia_vencimento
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

  insert into public.fatura (cartao_id, mes_referencia, data_fechamento, vencimento)
  values (fatura_da_compra.cartao_id, v_mes, v_fechamento, v_vencimento)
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


-- Lança (despesa_id vazio) ou edita uma despesa, com o movimento de saída que
-- ela tiver. O status vem da forma (regras 3 a 6), nunca de quem chama:
--   * sem forma: sai da conta principal do momento e nasce paga (regra 3);
--   * débito, Pix, benefício e dinheiro: nascem pagas, e o dinheiro sai da
--     conta na data da compra (regra 5);
--   * boleto: a pagar até ter pago_em; pago, o dinheiro sai da conta nessa
--     data (regra 5);
--   * crédito: entra na fatura do cartão, sem movimento (regras 1 e 6).
create function public.salvar_despesa(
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
      select u.conta_principal_id into v_conta from public.usuario u where u.id = (select auth.uid());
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


-- Exclui uma despesa e o movimento de saída dela. O histórico guarda o que
-- foi apagado (regra 34). Despesa com estorno ligado não sai: a chave
-- estrangeira do estorno recusa.
create function public.excluir_despesa(despesa_id uuid)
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
  if v_atual.estorno_de is not null then
    raise exception 'Estorno não se exclui por aqui' using errcode = '22023';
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

  delete from public.movimento m where m.despesa_id = excluir_despesa.despesa_id and m.tipo = 'saida';
  delete from public.despesa d where d.id = excluir_despesa.despesa_id;
end;
$$;

revoke execute on function public.fatura_da_compra(uuid, date) from public, anon;
revoke execute on function public.salvar_despesa(uuid, numeric, date, public.forma_pagamento, uuid, uuid, text, text, date)
  from public, anon;
revoke execute on function public.excluir_despesa(uuid) from public, anon;
grant execute on function public.fatura_da_compra(uuid, date) to authenticated;
grant execute on function public.salvar_despesa(uuid, numeric, date, public.forma_pagamento, uuid, uuid, text, text, date)
  to authenticated;
grant execute on function public.excluir_despesa(uuid) to authenticated;
