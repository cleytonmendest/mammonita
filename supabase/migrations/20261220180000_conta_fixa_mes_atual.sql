-- Conta fixa cadastrada depois do vencimento (issue #28).
--
-- 1. Quem cadastra depois do vencimento do mês escolhe se a conta fixa começa
--    neste mês ou no próximo: incluir_mes_atual faz nascer a prevista deste mês,
--    já atrasada. Sem ele, começa no mês seguinte, como antes.
-- 2. ligar_a_prevista: um lançamento já feito no mês passa a ser o daquele mês
--    da conta fixa, e a prevista pendente sai. É uma operação só no histórico,
--    e o Desfazer devolve a prevista e solta o lançamento.

drop function public.salvar_conta_fixa(uuid, text, public.direcao, numeric, integer, uuid, public.forma_pagamento, uuid, uuid, boolean, date);
create function public.salvar_conta_fixa(conta_fixa_id uuid, nome text, direcao public.direcao, valor_estimado numeric, dia_vencimento integer, categoria_id uuid, forma public.forma_pagamento DEFAULT NULL::public.forma_pagamento, conta_id uuid DEFAULT NULL::uuid, cartao_id uuid DEFAULT NULL::uuid, ativa boolean DEFAULT true, termina_em date DEFAULT NULL::date, incluir_mes_atual boolean DEFAULT false)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
      delete from public.movimento m where m.conta_fixa_id = v_id and m.status = 'prevista';
    else
      if v_fim is not null then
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

  -- Cadastrada (ou reativada) depois do vencimento deste mês, começa no mês
  -- seguinte, a não ser que quem cadastra escolha incluir este mês: a prevista
  -- dele nasce já atrasada (issue #28).
  if v_ativa then
    perform public.gerar_previstas_da_conta_fixa(v_id, not coalesce(salvar_conta_fixa.incluir_mes_atual, false));
  end if;
  return v_id;
end;
$function$;
revoke execute on function public.salvar_conta_fixa(uuid, text, public.direcao, numeric, integer, uuid, public.forma_pagamento, uuid, uuid, boolean, date, boolean) from public, anon;
grant execute on function public.salvar_conta_fixa(uuid, text, public.direcao, numeric, integer, uuid, public.forma_pagamento, uuid, uuid, boolean, date, boolean) to authenticated;


create function public.ligar_a_prevista(conta_fixa_id uuid, mes date, movimento_id uuid)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_fixa public.conta_fixa;
  v_mes date := date_trunc('month', ligar_a_prevista.mes)::date;
  v_lancamento public.movimento;
begin
  select * into v_fixa from public.conta_fixa c where c.id = ligar_a_prevista.conta_fixa_id for update;
  if not found then
    raise exception 'Conta fixa não encontrada' using errcode = 'P0002';
  end if;
  if not exists (select 1 from public.movimento m
                  where m.conta_fixa_id = v_fixa.id and m.mes_conta_fixa = v_mes and m.status = 'prevista') then
    raise exception 'Não há prevista pendente desta conta fixa neste mês' using errcode = 'P0002';
  end if;

  select * into v_lancamento from public.movimento m where m.id = ligar_a_prevista.movimento_id for update;
  if not found then
    raise exception 'Lançamento não encontrado' using errcode = 'P0002';
  end if;
  if v_lancamento.status = 'prevista' then
    raise exception 'Escolha um lançamento já feito, não uma prevista' using errcode = '22023';
  end if;
  if v_lancamento.conta_fixa_id is not null then
    raise exception 'Este lançamento já é de uma conta fixa' using errcode = '22023';
  end if;
  if v_lancamento.tipo::text <> v_fixa.direcao::text then
    raise exception '%', case v_fixa.direcao when 'saida' then 'A conta fixa é de saída: escolha uma despesa'
                                             else 'A conta fixa é de entrada: escolha uma entrada' end
      using errcode = '22023';
  end if;
  if v_lancamento.parcelamento_id is not null then
    raise exception 'Uma parcela não vira conta fixa: escolha um lançamento à vista' using errcode = '22023';
  end if;
  if date_trunc('month', v_lancamento.data)::date <> v_mes then
    raise exception 'Escolha um lançamento do mesmo mês da prevista' using errcode = '22023';
  end if;

  -- A prevista sai antes: só pode haver um lançamento da conta fixa por mês.
  delete from public.movimento m
   where m.conta_fixa_id = v_fixa.id and m.mes_conta_fixa = v_mes and m.status = 'prevista';
  update public.movimento m
     set conta_fixa_id = v_fixa.id, mes_conta_fixa = v_mes
   where m.id = v_lancamento.id;
end;
$$;
revoke execute on function public.ligar_a_prevista(uuid, date, uuid) from public, anon;
grant execute on function public.ligar_a_prevista(uuid, date, uuid) to authenticated;
