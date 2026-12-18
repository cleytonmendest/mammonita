-- =============================================================================
-- Painel (passo 7 do web): só funções de leitura, sem tabela nem coluna nova.
-- As contas ficam no banco para o MCP usar as mesmas depois ("quanto gastei
-- com X"). Todas são security invoker: o RLS (pode_acessar) vale como nas
-- telas, e cada um vê só o que é seu.
--
-- Decisões do dono, aprovadas em 2026-12-18:
--   * saldo: soma dos movimentos realizados até hoje (regra 29). Cartão não tem
--     saldo; conta arquivada só aparece se ainda tiver saldo;
--   * orçamento: conta a despesa paga, a pagar ou na fatura. O crédito conta no
--     mês da fatura, que é o do vencimento; o resto, pela data da compra
--     (regra 13). O estorno desconta no mês em que ele cai, pela mesma regra,
--     e não no mês da compra original. A prevista de conta fixa vem à parte,
--     como previsto, fora do gasto;
--   * fluxo de caixa: pela data do movimento realizado (regra 14). Entradas,
--     saídas (com pagamento de fatura) e estornos à parte; transferência e
--     ajuste ficam de fora;
--   * faturas: as que ainda não foram pagas, com o total.
-- =============================================================================

-- Saldo de cada conta com saldo (corrente, benefício e dinheiro).
create function public.saldos()
returns table (conta_id uuid, nome text, tipo public.tipo_conta, arquivada boolean, saldo numeric)
language sql
stable
security invoker
set search_path = ''
as $$
  with lancamentos as (
    -- Saída e transferência tiram da conta; entrada e estorno põem; o ajuste
    -- já vem com o sinal.
    select m.conta_id as conta,
           case when m.tipo in ('saida', 'transferencia') then -m.valor else m.valor end as valor
      from public.movimento m
     where m.status = 'realizada' and m.data <= public.hoje()
    union all
    -- A transferência também põe na conta de destino.
    select m.conta_destino_id, m.valor
      from public.movimento m
     where m.status = 'realizada' and m.data <= public.hoje() and m.tipo = 'transferencia'
  )
  select c.id, c.nome, c.tipo, c.arquivada, coalesce(sum(l.valor), 0)
    from public.conta c
    left join lancamentos l on l.conta = c.id
   where c.tipo <> 'cartao'
   group by c.id
  having not c.arquivada or coalesce(sum(l.valor), 0) <> 0
   order by c.nome
$$;


-- Orçamento do mês por categoria de gasto: o gasto, o previsto (prevista de
-- conta fixa ainda pendente) e o orçamento mensal. A despesa sem categoria vem
-- numa linha com categoria e nome vazios, só quando há alguma.
create function public.orcamento_do_mes(mes date)
returns table (categoria_id uuid, nome text, orcamento numeric, gasto numeric, previsto numeric)
language sql
stable
security invoker
set search_path = ''
as $$
  with valores as (
    select d.categoria_id,
           case when d.status = 'prevista' then 0 else d.valor end as gasto,
           case when d.status = 'prevista' then d.valor else 0 end as previsto
      from public.despesa d
      left join public.fatura f on f.id = d.fatura_id
     where case when d.status = 'prevista' then coalesce(d.mes_conta_fixa, date_trunc('month', d.data_compra)::date)
                -- Crédito fora de prevista sempre tem fatura.
                else coalesce(f.mes_referencia, date_trunc('month', d.data_compra)::date)
           end = date_trunc('month', orcamento_do_mes.mes)::date
  )
  select * from (
    select c.id, c.nome, c.orcamento_mensal, coalesce(sum(v.gasto), 0), coalesce(sum(v.previsto), 0)
      from public.categoria c
      left join valores v on v.categoria_id = c.id
     where c.tipo = 'gasto'
     group by c.id
    union all
    select null, null, null, sum(v.gasto), sum(v.previsto)
      from valores v
     where v.categoria_id is null
    having count(*) > 0
  ) linhas
  order by 2 nulls last
$$;


-- Fluxo de caixa do mês. O resultado é entradas mais estornos menos saídas.
create function public.fluxo_do_mes(mes date)
returns table (entradas numeric, saidas numeric, estornos numeric, resultado numeric)
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(sum(m.valor) filter (where m.tipo = 'entrada'), 0),
         coalesce(sum(m.valor) filter (where m.tipo = 'saida'), 0),
         coalesce(sum(m.valor) filter (where m.tipo = 'estorno'), 0),
         coalesce(sum(case when m.tipo = 'saida' then -m.valor else m.valor end)
                    filter (where m.tipo in ('entrada', 'saida', 'estorno')), 0)
    from public.movimento m
   where m.status = 'realizada'
     and m.data >= date_trunc('month', fluxo_do_mes.mes)::date
     and m.data < (date_trunc('month', fluxo_do_mes.mes) + interval '1 month')::date
$$;


-- Faturas ainda não pagas, com o total (compras menos estornos), pela data do
-- vencimento. Fatura sem nenhuma despesa (criada pela previsão) fica de fora.
create function public.faturas_a_pagar()
returns table (fatura_id uuid, cartao_id uuid, cartao text, mes_referencia date, vencimento date,
               status public.status_fatura, total numeric)
language sql
stable
security invoker
set search_path = ''
as $$
  select f.id, c.id, c.nome, f.mes_referencia, f.vencimento, f.status, sum(d.valor)
    from public.fatura f
    join public.conta c on c.id = f.cartao_id
    join public.despesa d on d.fatura_id = f.id
   where f.status <> 'paga'
   group by f.id, c.id
   order by f.vencimento, c.nome
$$;


revoke execute on function public.saldos() from public, anon;
revoke execute on function public.orcamento_do_mes(date) from public, anon;
revoke execute on function public.fluxo_do_mes(date) from public, anon;
revoke execute on function public.faturas_a_pagar() from public, anon;
grant execute on function public.saldos() to authenticated;
grant execute on function public.orcamento_do_mes(date) to authenticated;
grant execute on function public.fluxo_do_mes(date) to authenticated;
grant execute on function public.faturas_a_pagar() to authenticated;
