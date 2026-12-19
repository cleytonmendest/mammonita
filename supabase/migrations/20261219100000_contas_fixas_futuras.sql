-- Contas fixas com 12 meses de previstas à frente, e o alcance ao editar e
-- apagar uma prevista: só este mês, este e os próximos, ou todos (regras 17 a 20).

-- O último mês da conta fixa; vazio é sem fim.
alter table public.conta_fixa
  add column termina_em date check (extract(day from termina_em) = 1);


-- Destino da conta fixa -----------------------------------------------------------------
-- As regras da forma, da conta e do cartão, no cadastro e na prevista de um mês.
-- Volta a forma que fica gravada: na entrada, ela sai do tipo da conta.
create function public.conferir_destino_da_conta_fixa(
  direcao public.direcao, forma public.forma_pagamento, conta_id uuid, cartao_id uuid)
returns public.forma_pagamento
language plpgsql
stable
set search_path = ''
as $$
declare
  v_forma public.forma_pagamento := conferir_destino_da_conta_fixa.forma;
  v_tipo_conta public.tipo_conta;
begin
  if conferir_destino_da_conta_fixa.conta_id is not null then
    select c.tipo into v_tipo_conta from public.conta c where c.id = conferir_destino_da_conta_fixa.conta_id;
    if not found then
      raise exception 'Conta não encontrada' using errcode = 'P0002';
    end if;
  end if;

  if conferir_destino_da_conta_fixa.cartao_id is not null
     and not exists (select 1 from public.cartao c where c.id = conferir_destino_da_conta_fixa.cartao_id) then
    raise exception 'Cartão não encontrado' using errcode = 'P0002';
  end if;

  if conferir_destino_da_conta_fixa.direcao = 'saida' then
    if v_forma is null or v_forma = 'nenhuma' then
      raise exception 'Escolha a forma de pagamento' using errcode = '22023';
    end if;
    if v_forma = 'credito' then
      if conferir_destino_da_conta_fixa.cartao_id is null then
        raise exception 'Escolha o cartão' using errcode = '22023';
      end if;
      if conferir_destino_da_conta_fixa.conta_id is not null then
        raise exception 'Compra no crédito vai num cartão, não numa conta' using errcode = '22023';
      end if;
    else
      if conferir_destino_da_conta_fixa.cartao_id is not null then
        raise exception 'Só compra no crédito vai num cartão' using errcode = '22023';
      end if;
      if v_tipo_conta is null and v_forma = 'dinheiro' then
        raise exception 'Escolha a conta' using errcode = '22023';
      end if;
      if v_tipo_conta is not null and v_tipo_conta <> public.tipo_conta_da_forma(v_forma) then
        raise exception 'A conta não combina com a forma de pagamento' using errcode = '22023';
      end if;
    end if;
  else
    if conferir_destino_da_conta_fixa.cartao_id is not null then
      raise exception 'Cartão de crédito não recebe entrada' using errcode = '22023';
    end if;
    -- A entrada cai em qualquer conta, poupança inclusive.
    v_forma := case v_tipo_conta
      when 'dinheiro' then 'dinheiro'::public.forma_pagamento
      else 'pix'::public.forma_pagamento
    end;
    if conferir_destino_da_conta_fixa.conta_id is null
       and (select u.conta_principal_id from public.usuario u where u.id = (select auth.uid())) is null then
      raise exception 'Marque uma conta padrão ou escolha a conta que recebe' using errcode = '22023';
    end if;
  end if;

  return v_forma;
end;
$$;


-- Gerar ---------------------------------------------------------------------------------
-- As previstas existem do mês atual até 11 meses à frente, ou até o último mês
-- da conta fixa. Gera o que falta depois de gerada_ate; um mês que já tem
-- lançamento (confirmado ou prevista) fica como está, e um mês apagado antes de
-- gerada_ate não volta. No cadastro e na reativação, a deste mês só nasce se o
-- vencimento ainda não passou (pular_vencida).
create function public.gerar_previstas_da_conta_fixa(conta_fixa_id uuid, pular_vencida boolean default false)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_fixa public.conta_fixa;
  v_atual date := date_trunc('month', public.hoje())::date;
  v_limite date := (date_trunc('month', public.hoje()) + interval '11 months')::date;
  v_mes date;
begin
  select * into v_fixa from public.conta_fixa c where c.id = gerar_previstas_da_conta_fixa.conta_fixa_id;
  if not found or not v_fixa.ativa then
    return;
  end if;
  if v_fixa.termina_em is not null and v_fixa.termina_em < v_limite then
    v_limite := v_fixa.termina_em;
  end if;

  v_mes := greatest(v_atual, coalesce((v_fixa.gerada_ate + interval '1 month')::date, v_atual));
  if gerar_previstas_da_conta_fixa.pular_vencida and v_mes = v_atual
     and public.vencimento_no_mes(v_fixa.dia_vencimento, v_atual) < public.hoje() then
    v_mes := (v_atual + interval '1 month')::date;
  end if;

  while v_mes <= v_limite loop
    perform public.gerar_prevista(v_fixa.id, v_mes);
    v_mes := (v_mes + interval '1 month')::date;
  end loop;

  update public.conta_fixa c
     set gerada_ate = v_limite
   where c.id = v_fixa.id and (c.gerada_ate is null or c.gerada_ate < v_limite);
end;
$$;

-- A rotina diária: em geral, só o mês que entra no fim da janela.
create or replace function public.gerar_previstas_do_dia()
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_limite date := (date_trunc('month', public.hoje()) + interval '11 months')::date;
  v_fixa record;
begin
  for v_fixa in
    select c.id from public.conta_fixa c
     where c.ativa
       and (c.gerada_ate is null or c.gerada_ate < least(v_limite, coalesce(c.termina_em, v_limite)))
  loop
    begin
      perform public.gerar_previstas_da_conta_fixa(v_fixa.id);
    exception when others then
      raise warning 'Previstas da conta fixa % não foram geradas: %', v_fixa.id, sqlerrm;
    end;
  end loop;
end;
$$;


-- Cadastrar e editar --------------------------------------------------------------------
-- Leva às previstas pendentes da conta fixa, a partir de desde (todas, se vazio),
-- só os campos que mudaram. O resto de cada mês, como um valor mudado só nele,
-- fica como está; o confirmado não muda.
create function public.mudar_previstas_da_conta_fixa(
  conta_fixa_id uuid,
  desde date,
  nome boolean,
  valor boolean,
  dia boolean,
  categoria boolean,
  destino boolean)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_fixa public.conta_fixa;
  v_desde date := date_trunc('month', mudar_previstas_da_conta_fixa.desde)::date;
  v_principal uuid := (select u.conta_principal_id from public.usuario u where u.id = (select auth.uid()));
begin
  select * into v_fixa from public.conta_fixa c where c.id = mudar_previstas_da_conta_fixa.conta_fixa_id;
  if not found or not (mudar_previstas_da_conta_fixa.nome or mudar_previstas_da_conta_fixa.valor
                       or mudar_previstas_da_conta_fixa.dia or mudar_previstas_da_conta_fixa.categoria
                       or mudar_previstas_da_conta_fixa.destino) then
    return;
  end if;

  with novo as (
    select d.id,
           case when mudar_previstas_da_conta_fixa.nome then v_fixa.nome else d.descricao end as descricao,
           case when mudar_previstas_da_conta_fixa.valor then v_fixa.valor_estimado else d.valor end as valor,
           case when mudar_previstas_da_conta_fixa.dia
                then public.vencimento_no_mes(v_fixa.dia_vencimento, d.mes_conta_fixa) else d.data_compra end as data_compra,
           case when mudar_previstas_da_conta_fixa.categoria then v_fixa.categoria_id else d.categoria_id end as categoria_id,
           case when mudar_previstas_da_conta_fixa.destino then v_fixa.forma else d.forma end as forma,
           case when mudar_previstas_da_conta_fixa.destino then v_fixa.conta_id else d.conta_id end as conta_id,
           case when mudar_previstas_da_conta_fixa.destino then v_fixa.cartao_id else d.cartao_id end as cartao_id
      from public.despesa d
     where d.conta_fixa_id = v_fixa.id and d.status = 'prevista'
       and (v_desde is null or d.mes_conta_fixa >= v_desde))
  update public.despesa d
     set descricao = n.descricao, valor = n.valor, data_compra = n.data_compra, categoria_id = n.categoria_id,
         forma = n.forma, conta_id = n.conta_id, cartao_id = n.cartao_id
    from novo n
   where d.id = n.id
     and (d.descricao, d.valor, d.data_compra, d.categoria_id, d.forma, d.conta_id, d.cartao_id)
         is distinct from (n.descricao, n.valor, n.data_compra, n.categoria_id, n.forma, n.conta_id, n.cartao_id);

  with novo as (
    select m.id,
           case when mudar_previstas_da_conta_fixa.nome then v_fixa.nome else m.descricao end as descricao,
           case when mudar_previstas_da_conta_fixa.valor then v_fixa.valor_estimado else m.valor end as valor,
           case when mudar_previstas_da_conta_fixa.dia
                then public.vencimento_no_mes(v_fixa.dia_vencimento, m.mes_conta_fixa) else m.data end as data,
           case when mudar_previstas_da_conta_fixa.categoria then v_fixa.categoria_id else m.categoria_id end as categoria_id,
           case when mudar_previstas_da_conta_fixa.destino then coalesce(v_fixa.conta_id, v_principal)
                else m.conta_id end as conta_id
      from public.movimento m
     where m.conta_fixa_id = v_fixa.id and m.status = 'prevista'
       and (v_desde is null or m.mes_conta_fixa >= v_desde))
  update public.movimento m
     set descricao = n.descricao, valor = n.valor, data = n.data, categoria_id = n.categoria_id, conta_id = n.conta_id
    from novo n
   where m.id = n.id
     and (m.descricao, m.valor, m.data, m.categoria_id, m.conta_id)
         is distinct from (n.descricao, n.valor, n.data, n.categoria_id, n.conta_id);
end;
$$;

-- Editar pelo cadastro vale para todas as previstas pendentes, mas só no que
-- mudou em relação à conta fixa.
drop function public.salvar_conta_fixa(uuid, text, public.direcao, numeric, integer, uuid,
                                       public.forma_pagamento, uuid, uuid, boolean);

create function public.salvar_conta_fixa(
  conta_fixa_id uuid,
  nome text,
  direcao public.direcao,
  valor_estimado numeric,
  dia_vencimento integer,
  categoria_id uuid,
  forma public.forma_pagamento default null,
  conta_id uuid default null,
  cartao_id uuid default null,
  ativa boolean default true,
  termina_em date default null)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_atual public.conta_fixa;
  v_nome text := nullif(trim(salvar_conta_fixa.nome), '');
  v_forma public.forma_pagamento;
  v_ativa boolean := coalesce(salvar_conta_fixa.ativa, true);
  v_mes date := date_trunc('month', public.hoje())::date;
  v_fim date := date_trunc('month', salvar_conta_fixa.termina_em)::date;
  v_gerada date;
  v_id uuid;
begin
  if v_nome is null then
    raise exception 'Informe o nome' using errcode = '22023';
  end if;
  if salvar_conta_fixa.direcao is null then
    raise exception 'Escolha se é saída ou entrada' using errcode = '22023';
  end if;
  if salvar_conta_fixa.valor_estimado is null or salvar_conta_fixa.valor_estimado <= 0 then
    raise exception 'O valor estimado precisa ser maior que zero' using errcode = '22023';
  end if;
  if salvar_conta_fixa.dia_vencimento is null or salvar_conta_fixa.dia_vencimento not between 1 and 31 then
    raise exception 'O dia do vencimento vai de 1 a 31' using errcode = '22023';
  end if;
  if salvar_conta_fixa.categoria_id is null then
    raise exception 'Escolha a categoria' using errcode = '22023';
  end if;
  v_forma := public.conferir_destino_da_conta_fixa(salvar_conta_fixa.direcao, salvar_conta_fixa.forma,
                                                   salvar_conta_fixa.conta_id, salvar_conta_fixa.cartao_id);

  if salvar_conta_fixa.conta_fixa_id is not null then
    select * into v_atual from public.conta_fixa c where c.id = salvar_conta_fixa.conta_fixa_id for update;
    if not found then
      raise exception 'Conta fixa não encontrada' using errcode = 'P0002';
    end if;
    if v_atual.direcao <> salvar_conta_fixa.direcao then
      raise exception 'A direção não muda depois de criada: cadastre outra conta fixa' using errcode = '22023';
    end if;
    v_id := v_atual.id;

    -- Reativada, gera de novo a partir deste mês. Com o fim antes do que já
    -- foi gerado, os meses depois dele voltam a contar como não gerados: se o
    -- fim mudar de novo, eles nascem.
    v_gerada := case when v_ativa and not v_atual.ativa then null else v_atual.gerada_ate end;
    if v_fim is not null and v_gerada > v_fim then
      v_gerada := v_fim;
    end if;

    update public.conta_fixa c
       set nome = v_nome,
           valor_estimado = salvar_conta_fixa.valor_estimado,
           dia_vencimento = salvar_conta_fixa.dia_vencimento,
           categoria_id = salvar_conta_fixa.categoria_id,
           forma = v_forma,
           conta_id = salvar_conta_fixa.conta_id,
           cartao_id = salvar_conta_fixa.cartao_id,
           ativa = v_ativa,
           termina_em = v_fim,
           gerada_ate = v_gerada
     where c.id = v_id
       and (c.nome, c.valor_estimado, c.dia_vencimento, c.categoria_id, c.forma, c.conta_id, c.cartao_id, c.ativa,
            c.termina_em, c.gerada_ate)
           is distinct from (v_nome, salvar_conta_fixa.valor_estimado, salvar_conta_fixa.dia_vencimento::smallint,
                             salvar_conta_fixa.categoria_id, v_forma, salvar_conta_fixa.conta_id,
                             salvar_conta_fixa.cartao_id, v_ativa, v_fim, v_gerada);

    if not v_ativa then
      delete from public.despesa d where d.conta_fixa_id = v_id and d.status = 'prevista';
      delete from public.movimento m where m.conta_fixa_id = v_id and m.status = 'prevista';
    else
      if v_fim is not null then
        delete from public.despesa d where d.conta_fixa_id = v_id and d.status = 'prevista' and d.mes_conta_fixa > v_fim;
        delete from public.movimento m where m.conta_fixa_id = v_id and m.status = 'prevista' and m.mes_conta_fixa > v_fim;
      end if;
      perform public.mudar_previstas_da_conta_fixa(
        v_id, null,
        v_nome is distinct from v_atual.nome,
        salvar_conta_fixa.valor_estimado is distinct from v_atual.valor_estimado,
        salvar_conta_fixa.dia_vencimento is distinct from v_atual.dia_vencimento,
        salvar_conta_fixa.categoria_id is distinct from v_atual.categoria_id,
        (v_forma, salvar_conta_fixa.conta_id, salvar_conta_fixa.cartao_id)
          is distinct from (v_atual.forma, v_atual.conta_id, v_atual.cartao_id));
    end if;
  else
    if v_fim is not null and v_fim < v_mes then
      raise exception 'O último mês já passou' using errcode = '22023';
    end if;
    insert into public.conta_fixa
      (nome, direcao, valor_estimado, dia_vencimento, categoria_id, forma, conta_id, cartao_id, ativa, termina_em)
    values (v_nome, salvar_conta_fixa.direcao, salvar_conta_fixa.valor_estimado, salvar_conta_fixa.dia_vencimento,
            salvar_conta_fixa.categoria_id, v_forma, salvar_conta_fixa.conta_id, salvar_conta_fixa.cartao_id, v_ativa,
            v_fim)
    returning id into v_id;
  end if;

  if v_ativa then
    perform public.gerar_previstas_da_conta_fixa(v_id, true);
  end if;
  return v_id;
end;
$$;


-- A prevista de um mês ------------------------------------------------------------------
-- Editar a prevista pendente de um mês. Vale só o que mudou em relação a ela.
-- Só este mês muda só ela (o nome é da conta fixa inteira); este e os próximos
-- e todos levam o que mudou à conta fixa e às previstas pendentes daquele mês
-- em diante ou de todos os meses.
create function public.editar_prevista(
  conta_fixa_id uuid,
  mes date,
  alcance text,
  nome text,
  valor numeric,
  dia_vencimento integer,
  categoria_id uuid,
  forma public.forma_pagamento default null,
  conta_id uuid default null,
  cartao_id uuid default null)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_fixa public.conta_fixa;
  v_mes date := date_trunc('month', editar_prevista.mes)::date;
  v_nome text := nullif(trim(editar_prevista.nome), '');
  v_forma public.forma_pagamento;
  v_data date;
  v_conta uuid;
  v_despesa public.despesa;
  v_movimento public.movimento;
  v_dia integer;
  v_nome_mudou boolean;
  v_valor_mudou boolean;
  v_dia_mudou boolean;
  v_categoria_mudou boolean;
  v_destino_mudou boolean;
begin
  if editar_prevista.alcance is null or editar_prevista.alcance not in ('so_este', 'este_e_proximos', 'todos') then
    raise exception 'Escolha se a mudança vale só para este mês, para este e os próximos ou para todos'
      using errcode = '22023';
  end if;
  select * into v_fixa from public.conta_fixa c where c.id = editar_prevista.conta_fixa_id for update;
  if not found then
    raise exception 'Conta fixa não encontrada' using errcode = 'P0002';
  end if;
  if v_fixa.direcao = 'saida' then
    select * into v_despesa from public.despesa d
     where d.conta_fixa_id = v_fixa.id and d.mes_conta_fixa = v_mes and d.status = 'prevista';
  else
    select * into v_movimento from public.movimento m
     where m.conta_fixa_id = v_fixa.id and m.mes_conta_fixa = v_mes and m.status = 'prevista';
  end if;
  if not found then
    raise exception 'Não há prevista pendente desta conta fixa neste mês' using errcode = 'P0002';
  end if;

  if v_nome is null then
    raise exception 'Informe o nome' using errcode = '22023';
  end if;
  if editar_prevista.valor is null or editar_prevista.valor <= 0 then
    raise exception 'O valor precisa ser maior que zero' using errcode = '22023';
  end if;
  if editar_prevista.dia_vencimento is null or editar_prevista.dia_vencimento not between 1 and 31 then
    raise exception 'O dia do vencimento vai de 1 a 31' using errcode = '22023';
  end if;
  if editar_prevista.categoria_id is null then
    raise exception 'Escolha a categoria' using errcode = '22023';
  end if;
  v_forma := public.conferir_destino_da_conta_fixa(v_fixa.direcao, editar_prevista.forma,
                                                   editar_prevista.conta_id, editar_prevista.cartao_id);
  v_data := public.vencimento_no_mes(editar_prevista.dia_vencimento, v_mes);
  v_conta := coalesce(editar_prevista.conta_id,
    (select u.conta_principal_id from public.usuario u where u.id = (select auth.uid())));

  -- O que mudou, comparado com a prevista do mês. O dia dela é o da conta fixa
  -- quando cai no vencimento (o dia 31 vira 30 em abril); senão, o dia da data.
  v_dia := extract(day from coalesce(v_despesa.data_compra, v_movimento.data))::integer;
  if coalesce(v_despesa.data_compra, v_movimento.data) = public.vencimento_no_mes(v_fixa.dia_vencimento, v_mes) then
    v_dia := v_fixa.dia_vencimento;
  end if;
  v_nome_mudou := v_nome is distinct from v_fixa.nome;
  v_valor_mudou := editar_prevista.valor is distinct from coalesce(v_despesa.valor, v_movimento.valor);
  v_dia_mudou := editar_prevista.dia_vencimento is distinct from v_dia;
  v_categoria_mudou := editar_prevista.categoria_id is distinct from coalesce(v_despesa.categoria_id, v_movimento.categoria_id);
  v_destino_mudou := case when v_fixa.direcao = 'saida'
    then (v_forma, editar_prevista.conta_id, editar_prevista.cartao_id)
         is distinct from (v_despesa.forma, v_despesa.conta_id, v_despesa.cartao_id)
    else v_conta is distinct from v_movimento.conta_id end;

  if editar_prevista.alcance <> 'so_este' then
    update public.conta_fixa c
       set nome = case when v_nome_mudou then v_nome else c.nome end,
           valor_estimado = case when v_valor_mudou then editar_prevista.valor else c.valor_estimado end,
           dia_vencimento = case when v_dia_mudou then editar_prevista.dia_vencimento else c.dia_vencimento end,
           categoria_id = case when v_categoria_mudou then editar_prevista.categoria_id else c.categoria_id end,
           forma = case when v_destino_mudou then v_forma else c.forma end,
           conta_id = case when v_destino_mudou then editar_prevista.conta_id else c.conta_id end,
           cartao_id = case when v_destino_mudou then editar_prevista.cartao_id else c.cartao_id end
     where c.id = v_fixa.id
       and (v_nome_mudou or v_valor_mudou or v_dia_mudou or v_categoria_mudou or v_destino_mudou);
    perform public.mudar_previstas_da_conta_fixa(
      v_fixa.id, case when editar_prevista.alcance = 'este_e_proximos' then v_mes end,
      v_nome_mudou, v_valor_mudou, v_dia_mudou, v_categoria_mudou, v_destino_mudou);
    return;
  end if;

  if v_nome_mudou then
    raise exception 'O nome vale para a conta fixa inteira: escolha este e os próximos ou todos' using errcode = '22023';
  end if;
  if v_fixa.direcao = 'saida' then
    update public.despesa d
       set valor = editar_prevista.valor,
           data_compra = v_data,
           categoria_id = editar_prevista.categoria_id,
           forma = v_forma,
           conta_id = editar_prevista.conta_id,
           cartao_id = editar_prevista.cartao_id
     where d.id = v_despesa.id
       and (d.valor, d.data_compra, d.categoria_id, d.forma, d.conta_id, d.cartao_id)
           is distinct from (editar_prevista.valor, v_data, editar_prevista.categoria_id, v_forma,
                             editar_prevista.conta_id, editar_prevista.cartao_id);
  else
    update public.movimento m
       set valor = editar_prevista.valor,
           data = v_data,
           categoria_id = editar_prevista.categoria_id,
           conta_id = v_conta
     where m.id = v_movimento.id
       and (m.valor, m.data, m.categoria_id, m.conta_id)
           is distinct from (editar_prevista.valor, v_data, editar_prevista.categoria_id, v_conta);
  end if;
end;
$$;

-- Apagar a prevista pendente de um mês. Só este mês não volta; este e os
-- próximos encerra a conta fixa no mês anterior; todos apaga as pendentes e
-- desativa a conta fixa, ou a exclui se ela nunca teve lançamento confirmado.
create function public.apagar_prevista(conta_fixa_id uuid, mes date, alcance text)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_fixa public.conta_fixa;
  v_mes date := date_trunc('month', apagar_prevista.mes)::date;
  v_fim date := (date_trunc('month', apagar_prevista.mes) - interval '1 month')::date;
begin
  if apagar_prevista.alcance is null or apagar_prevista.alcance not in ('so_este', 'este_e_proximos', 'todos') then
    raise exception 'Escolha se apaga só este mês, este e os próximos ou todos' using errcode = '22023';
  end if;
  select * into v_fixa from public.conta_fixa c where c.id = apagar_prevista.conta_fixa_id for update;
  if not found then
    raise exception 'Conta fixa não encontrada' using errcode = 'P0002';
  end if;
  if not exists (select 1 from public.despesa d
                  where d.conta_fixa_id = v_fixa.id and d.mes_conta_fixa = v_mes and d.status = 'prevista')
     and not exists (select 1 from public.movimento m
                      where m.conta_fixa_id = v_fixa.id and m.mes_conta_fixa = v_mes and m.status = 'prevista') then
    raise exception 'Não há prevista pendente desta conta fixa neste mês' using errcode = 'P0002';
  end if;

  if apagar_prevista.alcance = 'so_este' then
    delete from public.despesa d where d.conta_fixa_id = v_fixa.id and d.mes_conta_fixa = v_mes and d.status = 'prevista';
    delete from public.movimento m where m.conta_fixa_id = v_fixa.id and m.mes_conta_fixa = v_mes and m.status = 'prevista';
  elsif apagar_prevista.alcance = 'este_e_proximos' then
    update public.conta_fixa c
       set termina_em = v_fim,
           gerada_ate = least(c.gerada_ate, v_fim)
     where c.id = v_fixa.id;
    delete from public.despesa d where d.conta_fixa_id = v_fixa.id and d.status = 'prevista' and d.mes_conta_fixa >= v_mes;
    delete from public.movimento m where m.conta_fixa_id = v_fixa.id and m.status = 'prevista' and m.mes_conta_fixa >= v_mes;
  elsif exists (select 1 from public.despesa d where d.conta_fixa_id = v_fixa.id and d.status <> 'prevista')
        or exists (select 1 from public.movimento m where m.conta_fixa_id = v_fixa.id and m.status <> 'prevista') then
    update public.conta_fixa c set ativa = false where c.id = v_fixa.id;
    delete from public.despesa d where d.conta_fixa_id = v_fixa.id and d.status = 'prevista';
    delete from public.movimento m where m.conta_fixa_id = v_fixa.id and m.status = 'prevista';
  else
    perform public.excluir_conta_fixa(v_fixa.id);
  end if;
end;
$$;

-- A prevista de entrada se apaga em Contas fixas.
create or replace function public.excluir_movimento(movimento_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
  if v_atual.status = 'prevista' then
    raise exception 'Entrada prevista de conta fixa não se exclui por aqui: apague em Contas fixas'
      using errcode = '22023';
  end if;

  delete from public.movimento m where m.id = v_atual.id;
end;
$function$

;


-- Permissões ----------------------------------------------------------------------------
revoke execute on function public.conferir_destino_da_conta_fixa(public.direcao, public.forma_pagamento, uuid, uuid)
  from public, anon;
revoke execute on function public.gerar_previstas_da_conta_fixa(uuid, boolean) from public, anon;
revoke execute on function public.mudar_previstas_da_conta_fixa(uuid, date, boolean, boolean, boolean, boolean, boolean)
  from public, anon;
revoke execute on function public.salvar_conta_fixa(uuid, text, public.direcao, numeric, integer, uuid,
  public.forma_pagamento, uuid, uuid, boolean, date) from public, anon;
revoke execute on function public.editar_prevista(uuid, date, text, text, numeric, integer, uuid,
  public.forma_pagamento, uuid, uuid) from public, anon;
revoke execute on function public.apagar_prevista(uuid, date, text) from public, anon;

grant execute on function public.conferir_destino_da_conta_fixa(public.direcao, public.forma_pagamento, uuid, uuid)
  to authenticated;
grant execute on function public.gerar_previstas_da_conta_fixa(uuid, boolean) to authenticated;
grant execute on function public.mudar_previstas_da_conta_fixa(uuid, date, boolean, boolean, boolean, boolean, boolean)
  to authenticated;
grant execute on function public.salvar_conta_fixa(uuid, text, public.direcao, numeric, integer, uuid,
  public.forma_pagamento, uuid, uuid, boolean, date) to authenticated;
grant execute on function public.editar_prevista(uuid, date, text, text, numeric, integer, uuid,
  public.forma_pagamento, uuid, uuid) to authenticated;
grant execute on function public.apagar_prevista(uuid, date, text) to authenticated;


-- As contas fixas que já existem ganham os meses à frente agora, sem esperar a rotina.
do $$
declare
  v_fixa record;
begin
  for v_fixa in select c.id from public.conta_fixa c where c.ativa loop
    perform public.gerar_previstas_da_conta_fixa(v_fixa.id);
  end loop;
end;
$$;
