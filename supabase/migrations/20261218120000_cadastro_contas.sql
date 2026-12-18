-- =============================================================================
-- Fase 3a: cadastro de contas e cartões (regra 28).
--
-- Instituições, finais, apps de origem e a edição de uma conta são escritas
-- simples, feitas direto nas tabelas com o RLS de sempre. Só a criação de
-- conta passa por função, porque grava duas coisas juntas: a conta e o saldo
-- inicial como movimento de ajuste (regra 30).
-- =============================================================================

create function public.criar_conta(
  nome              text,
  tipo              public.tipo_conta,
  instituicao_id    uuid default null,
  dia_fechamento    smallint default null,
  dia_vencimento    smallint default null,
  conta_pagadora_id uuid default null,
  saldo_inicial     numeric default null
)
returns uuid
language plpgsql
security invoker  -- o RLS da conta e do movimento vale como em qualquer escrita
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if nullif(trim(criar_conta.nome), '') is null then
    raise exception 'Dê um nome à conta' using errcode = '22023';
  end if;
  -- No cartão de crédito o dinheiro só sai no pagamento da fatura (regra 7):
  -- não há saldo para informar.
  if criar_conta.tipo = 'cartao' and coalesce(criar_conta.saldo_inicial, 0) <> 0 then
    raise exception 'Cartão de crédito não tem saldo inicial' using errcode = '22023';
  end if;

  insert into public.conta (nome, tipo, instituicao_id, dia_fechamento, dia_vencimento, conta_pagadora_id)
  values (
    trim(criar_conta.nome),
    criar_conta.tipo,
    criar_conta.instituicao_id,
    criar_conta.dia_fechamento,
    criar_conta.dia_vencimento,
    criar_conta.conta_pagadora_id
  )
  returning id into v_id;

  -- Saldo zero não vira movimento: o ajuste exige valor diferente de zero.
  if coalesce(criar_conta.saldo_inicial, 0) <> 0 then
    insert into public.movimento (tipo, valor, data, conta_id, descricao, motivo)
    values (
      'ajuste',
      criar_conta.saldo_inicial,
      (now() at time zone 'America/Sao_Paulo')::date,
      v_id,
      'Saldo inicial',
      'Saldo inicial informado no cadastro da conta'
    );
  end if;

  -- A conta principal fica vazia só até a primeira corrente (comentário de
  -- usuario.conta_principal_id). Depois, quem troca é o usuário.
  if criar_conta.tipo = 'corrente' then
    update public.usuario
       set conta_principal_id = v_id
     where id = (select auth.uid())
       and conta_principal_id is null;
  end if;

  return v_id;
end;
$$;

revoke execute on function public.criar_conta(text, public.tipo_conta, uuid, smallint, smallint, uuid, numeric)
  from public, anon;
grant execute on function public.criar_conta(text, public.tipo_conta, uuid, smallint, smallint, uuid, numeric)
  to authenticated;
