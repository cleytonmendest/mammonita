-- Forma da entrada (issue #29). A entrada passa a ter forma de recebimento,
-- como a saída tem a de pagamento: Pix, TED ou depósito, ou dinheiro, e é
-- opcional. Dinheiro só entra na conta de dinheiro; Pix e TED, numa conta do
-- banco (corrente ou poupança). Até aqui a entrada lançada não tinha forma, e a
-- conta fixa de entrada guardava Pix ou dinheiro pelo tipo da conta que recebe,
-- sem o dono escolher.

-- Movimento: obrigatória na saída e no estorno (sem TED), opcional na entrada,
-- vazia no resto.
alter table public.movimento drop constraint movimento_check1;
alter table public.movimento add constraint movimento_forma_por_tipo check (
  case
    when tipo in ('saida', 'estorno') then forma is not null and forma <> 'ted'
    when tipo = 'entrada' then forma is null or forma in ('pix', 'ted', 'dinheiro')
    else forma is null
  end);

-- Conta fixa: obrigatória na saída (sem TED), opcional na entrada. Crédito
-- continua sendo a forma do cartão, agora contando a forma vazia como não
-- crédito.
alter table public.conta_fixa alter column forma drop not null;
alter table public.conta_fixa drop constraint conta_fixa_check, drop constraint conta_fixa_check1;
alter table public.conta_fixa
  add constraint conta_fixa_forma_por_direcao check (
    case
      when direcao = 'saida' then forma is not null and forma <> 'ted'
      else forma is null or forma in ('pix', 'ted', 'dinheiro')
    end),
  add constraint conta_fixa_check1 check ((forma is not distinct from 'credito') = (cartao_id is not null));

-- As contas fixas de entrada guardavam a forma pelo tipo da conta, sem o dono
-- escolher: ficam sem forma, para ele escolher em Contas fixas. A mudança é do
-- sistema, então o histórico fica desligado só neste passo.
alter table public.conta_fixa disable trigger historico;
update public.conta_fixa set forma = null where direcao = 'entrada';
alter table public.conta_fixa enable trigger historico;


-- A forma da entrada combina com a conta que recebe: dinheiro só na conta de
-- dinheiro; Pix e TED, numa conta do banco. Sem forma, vale qualquer conta. Sem
-- conta (a conta fixa que recebe na padrão), dinheiro pede a conta, como na
-- saída.
create function public.conferir_forma_da_entrada(forma public.forma_pagamento, conta_id uuid)
returns void
language plpgsql
stable
set search_path = ''
as $$
declare
  v_tipo public.tipo_conta;
begin
  if conferir_forma_da_entrada.forma is null then
    return;
  end if;
  if conferir_forma_da_entrada.forma not in ('pix', 'ted', 'dinheiro') then
    raise exception 'A entrada chega por Pix, TED ou depósito ou em dinheiro' using errcode = '22023';
  end if;
  if conferir_forma_da_entrada.conta_id is null then
    if conferir_forma_da_entrada.forma = 'dinheiro' then
      raise exception 'Escolha a conta' using errcode = '22023';
    end if;
    return;
  end if;
  select c.tipo into v_tipo from public.conta c where c.id = conferir_forma_da_entrada.conta_id;
  if found and (conferir_forma_da_entrada.forma = 'dinheiro') <> (v_tipo = 'dinheiro') then
    raise exception 'A conta não combina com a forma de recebimento' using errcode = '22023';
  end if;
end;
$$;

revoke execute on function public.conferir_forma_da_entrada(public.forma_pagamento, uuid) from public, anon;
grant execute on function public.conferir_forma_da_entrada(public.forma_pagamento, uuid) to authenticated;


-- Conta fixa: na entrada, a forma é a escolhida, conferida com a conta; TED
-- não é forma de pagamento.
create or replace function public.conferir_destino_da_conta_fixa(direcao public.direcao, forma public.forma_pagamento,
                                                                  conta_id uuid, cartao_id uuid)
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
    if v_forma = 'ted' then
      raise exception 'TED ou depósito é só na entrada' using errcode = '22023';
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
    perform public.conferir_forma_da_entrada(v_forma, conferir_destino_da_conta_fixa.conta_id);
    if conferir_destino_da_conta_fixa.conta_id is null
       and (select u.conta_principal_id from public.usuario u where u.id = (select auth.uid())) is null then
      raise exception 'Marque uma conta padrão ou escolha a conta que recebe' using errcode = '22023';
    end if;
  end if;

  return v_forma;
end;
$$;


-- A prevista de entrada nasce com a forma da conta fixa.
create or replace function public.gerar_prevista(conta_fixa_id uuid, mes date)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_fixa public.conta_fixa;
  v_data date;
  v_conta uuid;
begin
  select * into v_fixa from public.conta_fixa c where c.id = gerar_prevista.conta_fixa_id;
  if not found then
    raise exception 'Conta fixa não encontrada' using errcode = 'P0002';
  end if;
  v_data := public.vencimento_no_mes(v_fixa.dia_vencimento, gerar_prevista.mes);
  if v_fixa.direcao = 'saida' then
    insert into public.movimento
      (dono_id, tipo, valor, data, categoria_id, descricao, forma, conta_id, cartao_id, status, conta_fixa_id,
       mes_conta_fixa)
    values
      (v_fixa.dono_id, 'saida', v_fixa.valor_estimado, v_data, v_fixa.categoria_id, v_fixa.nome, v_fixa.forma,
       v_fixa.conta_id, v_fixa.cartao_id, 'prevista', v_fixa.id, gerar_prevista.mes)
    on conflict do nothing;  -- já existe lançamento dela neste mês
  else
    v_conta := coalesce(v_fixa.conta_id,
      (select u.conta_principal_id from public.usuario u where u.id = v_fixa.dono_id));
    if v_conta is null then
      raise exception 'Marque uma conta padrão ou escolha a conta que recebe' using errcode = '22023';
    end if;
    insert into public.movimento
      (dono_id, tipo, valor, data, forma, conta_id, categoria_id, descricao, status, conta_fixa_id, mes_conta_fixa)
    values
      (v_fixa.dono_id, 'entrada', v_fixa.valor_estimado, v_data, v_fixa.forma, v_conta, v_fixa.categoria_id,
       v_fixa.nome, 'prevista', v_fixa.id, gerar_prevista.mes)
    on conflict do nothing;  -- já existe lançamento dela neste mês
  end if;
end;
$$;


-- Na entrada, o destino agora é a forma com a conta que recebe, como na saída
-- é a forma com a conta ou o cartão.
create or replace function public.mudar_previstas_da_conta_fixa(conta_fixa_id uuid, desde date, nome boolean,
                                                                 valor boolean, dia boolean, categoria boolean,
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
  -- Só os campos que mudaram passam para as previstas pendentes. Na saída, o
  -- destino é a forma com a conta ou o cartão; na entrada, a forma com a conta
  -- que recebe.
  with novo as (
    select m.id,
           case when mudar_previstas_da_conta_fixa.nome then v_fixa.nome else m.descricao end as descricao,
           case when mudar_previstas_da_conta_fixa.valor then v_fixa.valor_estimado else m.valor end as valor,
           case when mudar_previstas_da_conta_fixa.dia
                then public.vencimento_no_mes(v_fixa.dia_vencimento, m.mes_conta_fixa) else m.data end as data,
           case when mudar_previstas_da_conta_fixa.categoria then v_fixa.categoria_id else m.categoria_id end as categoria_id,
           case when mudar_previstas_da_conta_fixa.destino then v_fixa.forma else m.forma end as forma,
           case when not mudar_previstas_da_conta_fixa.destino then m.conta_id
                when m.tipo = 'saida' then v_fixa.conta_id
                else coalesce(v_fixa.conta_id, v_principal) end as conta_id,
           case when mudar_previstas_da_conta_fixa.destino and m.tipo = 'saida' then v_fixa.cartao_id
                else m.cartao_id end as cartao_id
      from public.movimento m
     where m.conta_fixa_id = v_fixa.id and m.status = 'prevista'
       and (v_desde is null or m.mes_conta_fixa >= v_desde))
  update public.movimento m
     set descricao = n.descricao, valor = n.valor, data = n.data, categoria_id = n.categoria_id,
         forma = n.forma, conta_id = n.conta_id, cartao_id = n.cartao_id
    from novo n
   where m.id = n.id
     and (m.descricao, m.valor, m.data, m.categoria_id, m.forma, m.conta_id, m.cartao_id)
         is distinct from (n.descricao, n.valor, n.data, n.categoria_id, n.forma, n.conta_id, n.cartao_id);
end;
$$;


-- Mudar a prevista de um mês: na entrada, mudar a forma conta como mudar o
-- destino, como na saída.
create or replace function public.editar_prevista(conta_fixa_id uuid, mes date, alcance text, nome text,
                                                   valor numeric, dia_vencimento integer, categoria_id uuid,
                                                   forma public.forma_pagamento default null,
                                                   conta_id uuid default null, cartao_id uuid default null)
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
  v_prevista public.movimento;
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
  select * into v_prevista from public.movimento m
   where m.conta_fixa_id = v_fixa.id and m.mes_conta_fixa = v_mes and m.status = 'prevista';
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
  v_dia := extract(day from v_prevista.data)::integer;
  if v_prevista.data = public.vencimento_no_mes(v_fixa.dia_vencimento, v_mes) then
    v_dia := v_fixa.dia_vencimento;
  end if;
  v_nome_mudou := v_nome is distinct from v_fixa.nome;
  v_valor_mudou := editar_prevista.valor is distinct from v_prevista.valor;
  v_dia_mudou := editar_prevista.dia_vencimento is distinct from v_dia;
  v_categoria_mudou := editar_prevista.categoria_id is distinct from v_prevista.categoria_id;
  v_destino_mudou := case when v_fixa.direcao = 'saida'
    then (v_forma, editar_prevista.conta_id, editar_prevista.cartao_id)
         is distinct from (v_prevista.forma, v_prevista.conta_id, v_prevista.cartao_id)
    else (v_forma, v_conta) is distinct from (v_prevista.forma, v_prevista.conta_id) end;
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
    update public.movimento m
       set valor = editar_prevista.valor,
           data = v_data,
           categoria_id = editar_prevista.categoria_id,
           forma = v_forma,
           conta_id = editar_prevista.conta_id,
           cartao_id = editar_prevista.cartao_id
     where m.id = v_prevista.id
       and (m.valor, m.data, m.categoria_id, m.forma, m.conta_id, m.cartao_id)
           is distinct from (editar_prevista.valor, v_data, editar_prevista.categoria_id, v_forma,
                             editar_prevista.conta_id, editar_prevista.cartao_id);
  else
    update public.movimento m
       set valor = editar_prevista.valor,
           data = v_data,
           categoria_id = editar_prevista.categoria_id,
           forma = v_forma,
           conta_id = v_conta
     where m.id = v_prevista.id
       and (m.valor, m.data, m.categoria_id, m.forma, m.conta_id)
           is distinct from (editar_prevista.valor, v_data, editar_prevista.categoria_id, v_forma, v_conta);
  end if;
end;
$$;


-- Entrada, transferência e ajuste: a entrada ganha a forma, opcional; nos
-- outros tipos, a forma vem vazia.
drop function public.salvar_movimento(uuid, public.tipo_movimento, numeric, date, uuid, uuid, uuid, text, text);

create function public.salvar_movimento(movimento_id uuid, tipo public.tipo_movimento, valor numeric, data date,
                                        conta_id uuid, conta_destino_id uuid default null,
                                        categoria_id uuid default null, descricao text default null,
                                        motivo text default null, forma public.forma_pagamento default null)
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

revoke execute on function public.salvar_movimento(uuid, public.tipo_movimento, numeric, date, uuid, uuid, uuid, text,
                                                   text, public.forma_pagamento) from public, anon;
grant execute on function public.salvar_movimento(uuid, public.tipo_movimento, numeric, date, uuid, uuid, uuid, text,
                                                  text, public.forma_pagamento) to authenticated;
