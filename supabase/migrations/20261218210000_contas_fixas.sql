-- =============================================================================
-- Passo 6 do web: contas fixas e previstas do mês (regras 17 a 20).
--
-- Decisões do dono em 2026-12-18:
--   * Uma rotina diária do pg_cron, às 3h de Brasília, gera a prevista do mês
--     de cada conta fixa ativa, com o valor estimado e a data do vencimento
--     (dia 31 vira o último dia nos meses curtos). Cadastrada no meio do mês,
--     a deste mês só nasce se o vencimento ainda não passou; senão a conta
--     começa no mês seguinte.
--   * Confirmar é salvar a prevista: salvar_despesa (saída) ou
--     salvar_movimento (entrada) com o id dela. A própria prevista vira o
--     lançamento real, pela regra da forma (regra 19).
--   * Dispensar apaga a prevista do mês, e ela não volta.
--   * A prevista que passou do vencimento sem confirmar é o alerta da regra
--     20: as telas a mostram como atrasada.
--   * Editar a conta fixa muda a prevista ainda pendente; o confirmado não
--     muda. A direção não muda depois de criada.
--   * Desativar para de gerar e apaga a pendente. Excluir só se nunca teve
--     lançamento confirmado.
--   * Confirmado, o lançamento é como qualquer outro, ainda ligado à conta
--     fixa e ao mês; excluir não devolve a prevista.
-- =============================================================================

-- Último mês cuja prevista já foi gerada (ou pulada, no cadastro depois do
-- vencimento). A rotina gera o mês atual de quem está atrás, então recupera
-- um dia em que não rodou, e a prevista dispensada não volta.
alter table public.conta_fixa
  add column gerada_ate date check (extract(day from gerada_ate) = 1);


-- Data do vencimento no mês (primeiro dia do mês). Dia 31 vira o último dia
-- nos meses curtos.
create function public.vencimento_no_mes(dia integer, mes date)
returns date
language sql
immutable
security invoker
set search_path = ''
as $$
  select least(vencimento_no_mes.mes + (vencimento_no_mes.dia - 1),
               (vencimento_no_mes.mes + interval '1 month' - interval '1 day')::date)
$$;


-- Gera a prevista da conta fixa no mês, se ainda não houver lançamento dela
-- nesse mês. Saída vira despesa prevista (regra 17); entrada vira movimento de
-- entrada previsto (regra 18), na conta da conta fixa ou na principal. O dono
-- vem da conta fixa, porque a rotina do pg_cron roda sem usuário.
create function public.gerar_prevista(conta_fixa_id uuid, mes date)
returns void
language plpgsql
security invoker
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
    insert into public.despesa
      (dono_id, valor, data_compra, categoria_id, descricao, forma, conta_id, status, conta_fixa_id, mes_conta_fixa)
    values
      (v_fixa.dono_id, v_fixa.valor_estimado, v_data, v_fixa.categoria_id, v_fixa.nome, v_fixa.forma,
       v_fixa.conta_id, 'prevista', v_fixa.id, gerar_prevista.mes)
    on conflict do nothing;  -- já existe lançamento dela neste mês
  else
    v_conta := coalesce(v_fixa.conta_id,
      (select u.conta_principal_id from public.usuario u where u.id = v_fixa.dono_id));
    if v_conta is null then
      raise exception 'Marque uma conta principal ou escolha a conta que recebe' using errcode = '22023';
    end if;
    insert into public.movimento
      (dono_id, tipo, valor, data, conta_id, categoria_id, descricao, status, conta_fixa_id, mes_conta_fixa)
    values
      (v_fixa.dono_id, 'entrada', v_fixa.valor_estimado, v_data, v_conta, v_fixa.categoria_id, v_fixa.nome,
       'prevista', v_fixa.id, gerar_prevista.mes)
    on conflict do nothing;  -- já existe lançamento dela neste mês
  end if;
end;
$$;


-- Rotina diária do pg_cron: gera a prevista do mês atual de cada conta fixa
-- ativa que ainda não tem (regras 17 e 18). Roda sem usuário, como postgres,
-- que passa pelo RLS; o histórico registra como 'regra'. Uma conta fixa com
-- problema não segura as outras e tenta de novo no dia seguinte.
create function public.gerar_previstas_do_dia()
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_mes date := date_trunc('month', public.hoje())::date;
  v_fixa record;
begin
  for v_fixa in
    select c.id from public.conta_fixa c
     where c.ativa and (c.gerada_ate is null or c.gerada_ate < v_mes)
  loop
    begin
      perform public.gerar_prevista(v_fixa.id, v_mes);
      update public.conta_fixa c set gerada_ate = v_mes where c.id = v_fixa.id;
    exception when others then
      raise warning 'Prevista da conta fixa % não foi gerada: %', v_fixa.id, sqlerrm;
    end;
  end loop;
end;
$$;


-- Cadastra (conta_fixa_id vazio) ou edita uma conta fixa.
--   * Saída: a forma diz o tipo da conta que paga. Conta vazia = conta
--     principal do momento (regras 10 a 12), o que só serve para débito, Pix
--     e boleto.
--   * Entrada não tem forma de pagamento; a coluna só fixa o tipo da conta
--     que recebe: corrente (ou vazia, a principal), benefício ou dinheiro.
--   * Ao cadastrar ou reativar, a prevista deste mês nasce se o vencimento
--     ainda não passou; senão a conta começa no mês seguinte.
--   * Ao editar, a prevista pendente acompanha; desativar a apaga.
create function public.salvar_conta_fixa(
  conta_fixa_id  uuid,
  nome           text,
  direcao        public.direcao,
  valor_estimado numeric,
  dia_vencimento integer,
  categoria_id   uuid,
  forma          public.forma_pagamento default null,
  conta_id       uuid default null,
  ativa          boolean default true
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_atual public.conta_fixa;
  v_nome text := nullif(trim(salvar_conta_fixa.nome), '');
  v_forma public.forma_pagamento := salvar_conta_fixa.forma;
  v_tipo_conta public.tipo_conta;
  v_ativa boolean := coalesce(salvar_conta_fixa.ativa, true);
  v_mes date := date_trunc('month', public.hoje())::date;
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

  if salvar_conta_fixa.conta_id is not null then
    select c.tipo into v_tipo_conta from public.conta c where c.id = salvar_conta_fixa.conta_id;
    if not found then
      raise exception 'Conta não encontrada' using errcode = 'P0002';
    end if;
  end if;

  if salvar_conta_fixa.direcao = 'saida' then
    if v_forma is null or v_forma = 'nenhuma' then
      raise exception 'Escolha a forma de pagamento' using errcode = '22023';
    end if;
    if v_tipo_conta is null and v_forma = 'credito' then
      raise exception 'Escolha o cartão' using errcode = '22023';
    end if;
    if v_tipo_conta is null and v_forma in ('beneficio', 'dinheiro') then
      raise exception 'Escolha a conta' using errcode = '22023';
    end if;
    if v_tipo_conta is not null and v_tipo_conta <> public.tipo_conta_da_forma(v_forma) then
      raise exception 'A conta não combina com a forma de pagamento' using errcode = '22023';
    end if;
  else
    v_forma := case v_tipo_conta
      when 'beneficio' then 'beneficio'::public.forma_pagamento
      when 'dinheiro' then 'dinheiro'::public.forma_pagamento
      when 'cartao' then null
      else 'pix'::public.forma_pagamento
    end;
    if v_forma is null then
      raise exception 'Cartão de crédito não recebe entrada' using errcode = '22023';
    end if;
    if salvar_conta_fixa.conta_id is null
       and (select u.conta_principal_id from public.usuario u where u.id = (select auth.uid())) is null then
      raise exception 'Marque uma conta principal ou escolha a conta que recebe' using errcode = '22023';
    end if;
  end if;

  if salvar_conta_fixa.conta_fixa_id is not null then
    select * into v_atual from public.conta_fixa c where c.id = salvar_conta_fixa.conta_fixa_id for update;
    if not found then
      raise exception 'Conta fixa não encontrada' using errcode = 'P0002';
    end if;
    if v_atual.direcao <> salvar_conta_fixa.direcao then
      raise exception 'A direção não muda depois de criada: cadastre outra conta fixa' using errcode = '22023';
    end if;
    v_id := v_atual.id;
    update public.conta_fixa c
       set nome = v_nome,
           valor_estimado = salvar_conta_fixa.valor_estimado,
           dia_vencimento = salvar_conta_fixa.dia_vencimento,
           categoria_id = salvar_conta_fixa.categoria_id,
           forma = v_forma,
           conta_id = salvar_conta_fixa.conta_id,
           ativa = v_ativa
     where c.id = v_id
       and (c.nome, c.valor_estimado, c.dia_vencimento, c.categoria_id, c.forma, c.conta_id, c.ativa)
           is distinct from (v_nome, salvar_conta_fixa.valor_estimado, salvar_conta_fixa.dia_vencimento::smallint,
                             salvar_conta_fixa.categoria_id, v_forma, salvar_conta_fixa.conta_id, v_ativa);

    if not v_ativa then
      delete from public.despesa d where d.conta_fixa_id = v_id and d.status = 'prevista';
      delete from public.movimento m where m.conta_fixa_id = v_id and m.status = 'prevista';
    else
      -- A prevista pendente acompanha a conta fixa; o confirmado não muda.
      update public.despesa d
         set valor = salvar_conta_fixa.valor_estimado,
             data_compra = public.vencimento_no_mes(salvar_conta_fixa.dia_vencimento, d.mes_conta_fixa),
             categoria_id = salvar_conta_fixa.categoria_id,
             descricao = v_nome,
             forma = v_forma,
             conta_id = salvar_conta_fixa.conta_id
       where d.conta_fixa_id = v_id and d.status = 'prevista'
         and (d.valor, d.data_compra, d.categoria_id, d.descricao, d.forma, d.conta_id)
             is distinct from (salvar_conta_fixa.valor_estimado,
                               public.vencimento_no_mes(salvar_conta_fixa.dia_vencimento, d.mes_conta_fixa),
                               salvar_conta_fixa.categoria_id, v_nome, v_forma, salvar_conta_fixa.conta_id);
      update public.movimento m
         set valor = salvar_conta_fixa.valor_estimado,
             data = public.vencimento_no_mes(salvar_conta_fixa.dia_vencimento, m.mes_conta_fixa),
             categoria_id = salvar_conta_fixa.categoria_id,
             descricao = v_nome,
             conta_id = coalesce(salvar_conta_fixa.conta_id,
               (select u.conta_principal_id from public.usuario u where u.id = (select auth.uid())))
       where m.conta_fixa_id = v_id and m.status = 'prevista'
         and (m.valor, m.data, m.categoria_id, m.descricao, m.conta_id)
             is distinct from (salvar_conta_fixa.valor_estimado,
                               public.vencimento_no_mes(salvar_conta_fixa.dia_vencimento, m.mes_conta_fixa),
                               salvar_conta_fixa.categoria_id, v_nome,
                               coalesce(salvar_conta_fixa.conta_id,
                                 (select u.conta_principal_id from public.usuario u where u.id = (select auth.uid()))));
    end if;
  else
    insert into public.conta_fixa (nome, direcao, valor_estimado, dia_vencimento, categoria_id, forma, conta_id, ativa)
    values (v_nome, salvar_conta_fixa.direcao, salvar_conta_fixa.valor_estimado, salvar_conta_fixa.dia_vencimento,
            salvar_conta_fixa.categoria_id, v_forma, salvar_conta_fixa.conta_id, v_ativa)
    returning id into v_id;
  end if;

  -- Cadastro ativo ou reativação: a deste mês só nasce se o vencimento ainda
  -- não passou; depois disso, a rotina diária gera os meses seguintes.
  if v_ativa and (v_atual.id is null or not v_atual.ativa) then
    if public.vencimento_no_mes(salvar_conta_fixa.dia_vencimento, v_mes) >= public.hoje()
       and not exists (select 1 from public.despesa d where d.conta_fixa_id = v_id and d.mes_conta_fixa = v_mes)
       and not exists (select 1 from public.movimento m where m.conta_fixa_id = v_id and m.mes_conta_fixa = v_mes) then
      perform public.gerar_prevista(v_id, v_mes);
    end if;
    update public.conta_fixa c
       set gerada_ate = v_mes
     where c.id = v_id and c.gerada_ate is distinct from greatest(c.gerada_ate, v_mes);
  end if;

  return v_id;
end;
$$;


-- Exclui uma conta fixa que nunca teve lançamento confirmado, com as
-- previstas pendentes. Com lançamento confirmado, desative.
create function public.excluir_conta_fixa(conta_fixa_id uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_atual public.conta_fixa;
begin
  select * into v_atual from public.conta_fixa c where c.id = excluir_conta_fixa.conta_fixa_id for update;
  if not found then
    raise exception 'Conta fixa não encontrada' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.despesa d where d.conta_fixa_id = v_atual.id and d.status <> 'prevista')
     or exists (select 1 from public.movimento m where m.conta_fixa_id = v_atual.id and m.status <> 'prevista') then
    raise exception 'Esta conta fixa já teve lançamento confirmado: desative em vez de excluir'
      using errcode = '22023';
  end if;

  delete from public.despesa d where d.conta_fixa_id = v_atual.id;
  delete from public.movimento m where m.conta_fixa_id = v_atual.id;
  delete from public.conta_fixa c where c.id = v_atual.id;
end;
$$;


-- Dispensa a prevista da conta fixa no mês ("não vai ter este mês"). Ela não
-- volta: a rotina só gera os meses depois de gerada_ate.
create function public.dispensar_prevista(conta_fixa_id uuid, mes date)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_apagadas integer;
  v_soma integer := 0;
begin
  delete from public.despesa d
   where d.conta_fixa_id = dispensar_prevista.conta_fixa_id
     and d.mes_conta_fixa = dispensar_prevista.mes and d.status = 'prevista';
  get diagnostics v_apagadas = row_count;
  v_soma := v_soma + v_apagadas;
  delete from public.movimento m
   where m.conta_fixa_id = dispensar_prevista.conta_fixa_id
     and m.mes_conta_fixa = dispensar_prevista.mes and m.status = 'prevista';
  get diagnostics v_apagadas = row_count;
  v_soma := v_soma + v_apagadas;
  if v_soma = 0 then
    raise exception 'Não há prevista pendente desta conta fixa neste mês' using errcode = 'P0002';
  end if;
end;
$$;


-- Confirmar a prevista de saída é salvá-la: a própria prevista vira a
-- despesa real, pela regra da forma (regra 19).
--
-- Do passo 4: igual à do passo 3, mas aceita fatura paga, e o pagamento dela
-- acompanha o novo total (regra 8).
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
      if v_atual.forma = 'credito' and v_atual.status <> 'prevista' and v_atual.conta_id = v_conta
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


-- Confirmar a entrada prevista de conta fixa é salvá-la: ela vira realizada
-- (regra 19). Confirmada, edita-se como qualquer entrada, mas continua
-- entrada e ligada à conta fixa.
create or replace function public.salvar_movimento(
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
           status = 'realizada'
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


-- Entrada confirmada de conta fixa se exclui como qualquer entrada, e a
-- prevista não volta. A prevista pendente se dispensa em Contas fixas.
create or replace function public.excluir_movimento(movimento_id uuid)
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
  if v_atual.status = 'prevista' then
    raise exception 'Entrada prevista de conta fixa não se exclui por aqui: dispense em Contas fixas'
      using errcode = '22023';
  end if;

  delete from public.movimento m where m.id = v_atual.id;
end;
$$;


-- Rotina diária às 6h UTC, 3h de Brasília (sem horário de verão desde 2019).
create extension if not exists pg_cron with schema pg_catalog;
grant usage on schema cron to postgres;
grant all privileges on all tables in schema cron to postgres;
select cron.schedule('gerar-previstas-das-contas-fixas', '0 6 * * *', 'select public.gerar_previstas_do_dia()');

revoke execute on function public.vencimento_no_mes(integer, date) from public, anon;
revoke execute on function public.gerar_prevista(uuid, date) from public, anon;
revoke execute on function public.gerar_previstas_do_dia() from public, anon, authenticated;
revoke execute on function public.salvar_conta_fixa(uuid, text, public.direcao, numeric, integer, uuid,
  public.forma_pagamento, uuid, boolean) from public, anon;
revoke execute on function public.excluir_conta_fixa(uuid) from public, anon;
revoke execute on function public.dispensar_prevista(uuid, date) from public, anon;
grant execute on function public.vencimento_no_mes(integer, date) to authenticated;
grant execute on function public.gerar_prevista(uuid, date) to authenticated;
grant execute on function public.salvar_conta_fixa(uuid, text, public.direcao, numeric, integer, uuid,
  public.forma_pagamento, uuid, boolean) to authenticated;
grant execute on function public.excluir_conta_fixa(uuid) to authenticated;
grant execute on function public.dispensar_prevista(uuid, date) to authenticated;
