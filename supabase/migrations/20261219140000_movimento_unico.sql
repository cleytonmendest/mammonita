-- =============================================================================
-- Despesa, parcelamento e movimento viram uma tabela só (aprovado em
-- 2026-12-19).
--
-- Compra, parcela, estorno, entrada, transferência, pagamento de fatura e
-- ajuste são todos movimentos: o que muda entre eles é o tipo. Esta migração:
--   * junta despesa, parcelamento e movimento na tabela `movimento`;
--   * dá ao movimento o tipo `pagamento_fatura`, para a compra no crédito não
--     contar duas vezes: a compra conta no orçamento, o pagamento no saldo;
--   * junta os estados da despesa e do movimento: prevista, a pagar, na fatura
--     e realizada (a "paga" de antes);
--   * troca a tabela parcelamento por um id comum às parcelas da mesma compra;
--   * faz a notificação apontar para um movimento só;
--   * refaz as funções com os mesmos nomes, para as telas não mudarem.
-- Fatura e conta fixa continuam: a fatura guarda as datas reais de cada mês
-- (regras 6 e 39) e a conta fixa é a regra que gera as previstas.
-- =============================================================================

-- A mudança de lugar não é uma escrita de ninguém: fica fora do histórico.
alter table public.notificacao disable trigger historico;

-- Cópia do que existe, com os estados em texto, para os tipos poderem ser
-- refeitos.
create temporary table despesa_antiga as
  select d.id, d.dono_id, d.valor, d.data_compra, d.categoria_id, d.descricao, d.estabelecimento,
         d.forma, d.conta_id, d.cartao_id, d.status::text as status, d.fatura_id, d.parcelamento_id,
         d.numero_parcela, d.conta_fixa_id, d.mes_conta_fixa, d.estorno_de, d.criado_em
    from public.despesa d;

create temporary table movimento_antigo as
  select m.id, m.dono_id, m.tipo::text as tipo, m.valor, m.data, m.conta_id, m.conta_destino_id,
         m.categoria_id, m.fatura_id, m.despesa_id, m.conta_fixa_id, m.mes_conta_fixa,
         m.status::text as status, m.descricao, m.motivo, m.saldo_inicial, m.criado_em
    from public.movimento m;

create temporary table parcelamento_antigo as
  select p.id, p.num_parcelas from public.parcelamento p;

-- Leva junto as chaves da notificação para despesa e movimento, refeitas abaixo.
drop table public.movimento, public.despesa, public.parcelamento cascade;
drop function public.salvar_movimento(uuid, public.tipo_movimento, numeric, date, uuid, uuid, uuid, text, text);
drop type public.tipo_movimento;
drop type public.status_movimento;
drop type public.status_despesa;


-- -----------------------------------------------------------------------------
-- movimento
-- -----------------------------------------------------------------------------
create type public.tipo_movimento as enum (
  'saida',             -- compra ou parcela: débito, Pix, boleto, crédito, dinheiro ou sem forma
  'entrada',           -- salário, freela, benefício...
  'transferencia',     -- de uma conta do usuário para outra
  'pagamento_fatura',  -- a conta paga a fatura do cartão; não é compra nova (regra 7)
  'estorno',           -- devolve parte ou toda uma compra (regra 22)
  'ajuste'             -- corrige o saldo, com motivo (regra 31)
);

create type public.status_movimento as enum (
  'prevista',   -- gerada por conta fixa, ainda não aconteceu
  'a_pagar',    -- boleto com valor conhecido, ainda não pago
  'na_fatura',  -- no crédito, com a fatura ainda sem pagar
  'realizada'   -- aconteceu; na compra, a tela chama de "paga"
);

create table public.movimento (
  id               uuid primary key default gen_random_uuid(),
  dono_id          uuid not null default auth.uid() references auth.users (id) on delete restrict,
  tipo             public.tipo_movimento not null,
  status           public.status_movimento not null default 'realizada',
  valor            numeric(14, 2) not null,
  -- Quando a compra, a entrada ou o pagamento aconteceu. No orçamento, a
  -- compra conta por esta data (no crédito, pelo mês da fatura).
  data             date not null,
  -- Só no boleto pago: o dia em que o dinheiro saiu, que pode ser outro. No
  -- resto, o dinheiro se move na própria data.
  data_pagamento   date,
  -- Forma de pagamento da compra e do estorno dela; vazia nos outros tipos.
  forma            public.forma_pagamento,
  conta_id         uuid,
  -- O tipo de conta que a forma exige: corrente, ou dinheiro no dinheiro.
  conta_tipo       public.tipo_conta generated always as
                     (case when tipo in ('saida', 'estorno') then public.tipo_conta_da_forma(forma) end) stored,
  conta_destino_id uuid,             -- só na transferência
  -- No crédito, o cartão e a fatura da compra ou do estorno. No pagamento de
  -- fatura, o cartão e a fatura que ele pagou.
  cartao_id        uuid,
  fatura_id        uuid,
  categoria_id     uuid,             -- de gasto na compra e no estorno; de entrada na entrada
  categoria_tipo   public.tipo_categoria generated always as
                     (case when tipo = 'entrada' then 'entrada'::public.tipo_categoria
                           when tipo in ('saida', 'estorno') then 'gasto'::public.tipo_categoria end) stored,
  descricao        text,
  estabelecimento  text,
  -- Compra parcelada: as parcelas da mesma compra têm o mesmo parcelamento_id.
  -- O valor total é a soma delas (regra 16).
  parcelamento_id  uuid,
  numero_parcela   smallint,
  num_parcelas     smallint,
  conta_fixa_id    uuid,
  mes_conta_fixa   date check (extract(day from mes_conta_fixa) = 1),
  estorno_de       uuid,             -- a compra que o estorno devolve
  motivo           text,             -- obrigatório no ajuste
  saldo_inicial    boolean not null default false,
  criado_em        timestamptz not null default now(),
  unique (dono_id, id),

  -- O ajuste tem sinal; o resto é sempre positivo, e o tipo diz o sentido.
  check ((tipo = 'ajuste' and valor <> 0) or (tipo <> 'ajuste' and valor > 0)),

  -- Compra e estorno têm forma; o resto não.
  check ((tipo in ('saida', 'estorno')) = (forma is not null)),
  -- Fora da compra e do estorno, o dinheiro está sempre numa conta.
  check (tipo in ('saida', 'estorno') or conta_id is not null),
  -- Compra e estorno ficam numa conta ou num cartão, menos a prevista e o
  -- boleto a pagar, que ainda não saíram de lugar nenhum.
  check (tipo not in ('saida', 'estorno') or num_nonnulls(conta_id, cartao_id) = 1
         or status in ('prevista', 'a_pagar')),
  check (forma is distinct from 'credito' or conta_id is null),
  check (cartao_id is null or forma is not distinct from 'credito' or tipo = 'pagamento_fatura'),
  -- A compra no crédito fica na fatura, menos a prevista.
  check (tipo not in ('saida', 'estorno')
         or ((forma = 'credito' and status <> 'prevista') = (fatura_id is not null))),
  check (tipo <> 'pagamento_fatura' or (fatura_id is not null and cartao_id is not null)),
  check (tipo in ('saida', 'estorno', 'pagamento_fatura') or fatura_id is null),

  -- Estados de cada tipo.
  check (status = 'realizada'
         or tipo = 'saida'
         or (tipo = 'estorno' and status = 'na_fatura')
         or (tipo = 'entrada' and status = 'prevista')),
  check (status <> 'prevista' or conta_fixa_id is not null),
  check (status <> 'na_fatura' or forma is not distinct from 'credito'),
  check (forma is distinct from 'credito' or status in ('prevista', 'na_fatura', 'realizada')),
  check ((data_pagamento is not null) = (tipo = 'saida' and forma = 'boleto' and status = 'realizada')),

  check ((tipo = 'transferencia') = (conta_destino_id is not null)),
  check (conta_destino_id <> conta_id),
  check (categoria_id is null or tipo in ('saida', 'estorno', 'entrada')),
  check (tipo <> 'ajuste' or motivo is not null),
  check (not saldo_inicial or tipo = 'ajuste'),

  check ((tipo = 'estorno') = (estorno_de is not null)),
  check (estorno_de <> id),

  check ((parcelamento_id is null) = (numero_parcela is null)),
  check ((parcelamento_id is null) = (num_parcelas is null)),
  check (parcelamento_id is null or (tipo = 'saida' and forma = 'credito')),
  check (num_parcelas between 2 and 99),
  check (numero_parcela between 1 and num_parcelas),

  check ((conta_fixa_id is null) = (mes_conta_fixa is null)),
  check (conta_fixa_id is null or tipo in ('saida', 'entrada')),

  foreign key (dono_id, conta_id) references public.conta (dono_id, id),
  foreign key (dono_id, conta_id, conta_tipo) references public.conta (dono_id, id, tipo),
  foreign key (dono_id, conta_destino_id) references public.conta (dono_id, id),
  foreign key (dono_id, cartao_id) references public.cartao (dono_id, id),
  foreign key (dono_id, fatura_id, cartao_id) references public.fatura (dono_id, id, cartao_id),
  foreign key (dono_id, categoria_id, categoria_tipo) references public.categoria (dono_id, id, tipo),
  foreign key (dono_id, conta_fixa_id) references public.conta_fixa (dono_id, id),
  foreign key (dono_id, estorno_de) references public.movimento (dono_id, id)
);

comment on table public.movimento is
  'Todo dinheiro que se move ou se compromete: compra, parcela, estorno, entrada, transferência, pagamento de fatura e ajuste.';
comment on column public.movimento.saldo_inicial is
  'Marca o ajuste que é o saldo inicial da conta. Só muda por definir_saldo_inicial.';

create index movimento_data on public.movimento (dono_id, data);
create index movimento_conta on public.movimento (conta_id, data);
create index movimento_fatura on public.movimento (fatura_id) where fatura_id is not null;
create index movimento_estorno_de on public.movimento (estorno_de) where estorno_de is not null;
create unique index movimento_parcela_unica on public.movimento (dono_id, parcelamento_id, numero_parcela)
  where parcelamento_id is not null;
create unique index movimento_conta_fixa_mes on public.movimento (dono_id, conta_fixa_id, mes_conta_fixa)
  where conta_fixa_id is not null;
create unique index movimento_um_pagamento on public.movimento (fatura_id) where tipo = 'pagamento_fatura';
create unique index movimento_um_saldo_inicial on public.movimento (conta_id) where saldo_inicial;


-- -----------------------------------------------------------------------------
-- Os dados de antes, com os mesmos ids
-- -----------------------------------------------------------------------------
-- A despesa e o movimento que saía com ela viram uma linha só, com o id da
-- despesa. O estorno passa a ser positivo, e o tipo diz que ele devolve.
insert into public.movimento
  (id, dono_id, tipo, status, valor, data, data_pagamento, forma, conta_id, cartao_id, fatura_id, categoria_id,
   descricao, estabelecimento, parcelamento_id, numero_parcela, num_parcelas, conta_fixa_id, mes_conta_fixa,
   estorno_de, criado_em)
select d.id, d.dono_id,
       case when d.estorno_de is null then 'saida' else 'estorno' end::public.tipo_movimento,
       case d.status when 'paga' then 'realizada' else d.status end::public.status_movimento,
       abs(d.valor), d.data_compra,
       case when d.estorno_de is null and d.forma = 'boleto' and d.status = 'paga'
            then coalesce(s.data, d.data_compra) end,
       d.forma, d.conta_id, d.cartao_id, d.fatura_id, d.categoria_id, d.descricao, d.estabelecimento,
       d.parcelamento_id, d.numero_parcela, p.num_parcelas, d.conta_fixa_id, d.mes_conta_fixa, d.estorno_de,
       d.criado_em
  from despesa_antiga d
  left join movimento_antigo s on s.despesa_id = d.id and s.tipo = 'saida'
  left join parcelamento_antigo p on p.id = d.parcelamento_id;

-- Os outros movimentos. O de saída com fatura era o pagamento dela.
insert into public.movimento
  (id, dono_id, tipo, status, valor, data, conta_id, conta_destino_id, cartao_id, fatura_id, categoria_id,
   descricao, conta_fixa_id, mes_conta_fixa, motivo, saldo_inicial, criado_em)
select m.id, m.dono_id,
       case when m.fatura_id is not null then 'pagamento_fatura' else m.tipo end::public.tipo_movimento,
       m.status::public.status_movimento, m.valor, m.data, m.conta_id, m.conta_destino_id, f.cartao_id,
       m.fatura_id, m.categoria_id, m.descricao, m.conta_fixa_id, m.mes_conta_fixa, m.motivo, m.saldo_inicial,
       m.criado_em
  from movimento_antigo m
  left join public.fatura f on f.id = m.fatura_id
 where m.despesa_id is null;

alter table public.movimento enable row level security;
create policy dono on public.movimento for all to authenticated
  using (dono_id = (select auth.uid()) and (select public.pode_acessar()))
  with check (dono_id = (select auth.uid()) and (select public.pode_acessar()));
create trigger historico after insert or update or delete on public.movimento
  for each row execute function public.registrar_historico();
-- Como no schema inicial: sem login, nada.
revoke all on public.movimento from anon;


-- -----------------------------------------------------------------------------
-- notificacao: aponta para um movimento só
-- -----------------------------------------------------------------------------
update public.notificacao x
   set movimento_id = coalesce(x.despesa_id,
                               (select m.despesa_id from movimento_antigo m where m.id = x.movimento_id),
                               x.movimento_id)
 where x.despesa_id is not null or x.movimento_id is not null;

alter table public.notificacao
  drop constraint notificacao_check4,
  drop column despesa_id,
  add constraint notificacao_aprovada_tem_movimento
    check (status <> 'aprovada' or movimento_id is not null),
  add foreign key (dono_id, movimento_id) references public.movimento (dono_id, id);
create index notificacao_movimento on public.notificacao (movimento_id) where movimento_id is not null;
comment on column public.notificacao.movimento_id is
  'O movimento que a notificação lançou, ou o da notificação de que ela é duplicata.';

alter table public.notificacao enable trigger historico;


-- -----------------------------------------------------------------------------
-- Histórico
-- -----------------------------------------------------------------------------
-- A notificação gravada antes passa a apontar para o movimento, para o
-- desfazer dela continuar valendo.
update public.historico h
   set antes = case when h.antes is null then null
                    else (h.antes - 'despesa_id')
                         || jsonb_build_object('movimento_id',
                                               coalesce(h.antes -> 'despesa_id', h.antes -> 'movimento_id')) end,
       depois = case when h.depois is null then null
                     else (h.depois - 'despesa_id')
                          || jsonb_build_object('movimento_id',
                                                coalesce(h.depois -> 'despesa_id', h.depois -> 'movimento_id')) end
 where h.tabela = 'notificacao';

-- O movimento gravado antes, sem despesa: a entrada, a transferência, o ajuste
-- e o pagamento de fatura ganham as colunas de hoje. O que tinha despesa foi
-- gravado junto com ela, e essa operação não se desfaz mais (veja
-- bloqueio_do_desfazer).
update public.historico h
   set antes = case when h.antes is null then null
                    else (h.antes - 'despesa_id')
                         || case when h.antes ->> 'fatura_id' is not null
                                 then jsonb_build_object('tipo', 'pagamento_fatura',
                                        'cartao_id', (select f.cartao_id from public.fatura f
                                                       where f.id = (h.antes ->> 'fatura_id')::uuid))
                                 else '{}'::jsonb end end,
       depois = case when h.depois is null then null
                     else (h.depois - 'despesa_id')
                          || case when h.depois ->> 'fatura_id' is not null
                                  then jsonb_build_object('tipo', 'pagamento_fatura',
                                         'cartao_id', (select f.cartao_id from public.fatura f
                                                        where f.id = (h.depois ->> 'fatura_id')::uuid))
                                  else '{}'::jsonb end end
 where h.tabela = 'movimento'
   and coalesce(h.antes ->> 'despesa_id', h.depois ->> 'despesa_id') is null;

drop table despesa_antiga, movimento_antigo, parcelamento_antigo;


-- =============================================================================
-- Compras e estornos
-- =============================================================================
-- Os nomes das funções e dos parâmetros continuam os de antes ("despesa" é a
-- compra), para as telas e a caixa de entrada não mudarem.

create or replace function public.salvar_despesa(
  despesa_id uuid, valor numeric, data_compra date, forma public.forma_pagamento,
  conta_id uuid default null, cartao_id uuid default null, categoria_id uuid default null,
  descricao text default null, estabelecimento text default null, pago_em date default null)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_atual public.movimento;
  v_conta uuid := salvar_despesa.conta_id;
  v_cartao uuid;
  v_status public.status_movimento;
  v_fatura uuid;
  v_status_fatura public.status_fatura;
  v_pagamento date;  -- só no boleto pago
  v_descricao text := nullif(trim(salvar_despesa.descricao), '');
  v_estabelecimento text := nullif(trim(salvar_despesa.estabelecimento), '');
  v_id uuid;
  v_estornado numeric;
  v_primeiro_estorno date;
begin
  if salvar_despesa.valor is null or salvar_despesa.valor <= 0 then
    raise exception 'O valor precisa ser maior que zero' using errcode = '22023';
  end if;
  if salvar_despesa.data_compra is null then
    raise exception 'Informe a data da compra' using errcode = '22023';
  end if;
  -- Crédito vai num cartão; as outras formas, numa conta.
  if salvar_despesa.forma = 'credito' and salvar_despesa.conta_id is not null then
    raise exception 'Compra no crédito vai num cartão, não numa conta' using errcode = '22023';
  end if;
  if salvar_despesa.forma <> 'credito' and salvar_despesa.cartao_id is not null then
    raise exception 'Só compra no crédito vai num cartão' using errcode = '22023';
  end if;
  if salvar_despesa.despesa_id is not null then
    select * into v_atual from public.movimento m
     where m.id = salvar_despesa.despesa_id and m.tipo in ('saida', 'estorno')
       for update;
    if not found then
      raise exception 'Despesa não encontrada' using errcode = 'P0002';
    end if;
    if v_atual.tipo = 'estorno' then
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
        raise exception 'Cadastre uma conta corrente antes: a despesa sem forma sai da conta padrão'
          using errcode = '22023';
      end if;
      v_status := 'realizada';
    when 'credito' then
      v_cartao := salvar_despesa.cartao_id;
      if v_cartao is null then
        raise exception 'Escolha o cartão' using errcode = '22023';
      end if;
      -- Mesmo cartão e mesma data: a fatura fica, porque ela pode ter sido
      -- trocada à mão quando o banco fez diferente (regra 6).
      if v_atual.forma = 'credito' and v_atual.status <> 'prevista' and v_atual.cartao_id = v_cartao
         and v_atual.data = salvar_despesa.data_compra then
        v_fatura := v_atual.fatura_id;
      else
        v_fatura := public.fatura_da_compra(v_cartao, salvar_despesa.data_compra);
      end if;
      select f.status into v_status_fatura from public.fatura f where f.id = v_fatura;
      v_status := case when v_status_fatura = 'paga' then 'realizada'::public.status_movimento
                       else 'na_fatura'::public.status_movimento end;
    when 'boleto' then
      if salvar_despesa.pago_em is null then
        v_status := 'a_pagar';
      else
        if v_conta is null then
          raise exception 'Escolha a conta que pagou o boleto' using errcode = '22023';
        end if;
        v_status := 'realizada';
        v_pagamento := salvar_despesa.pago_em;
      end if;
    else
      if v_conta is null then
        raise exception 'Escolha a conta' using errcode = '22023';
      end if;
      v_status := 'realizada';
  end case;

  if v_atual.id is not null then
    select sum(e.valor), min(e.data) into v_estornado, v_primeiro_estorno
      from public.movimento e where e.estorno_de = v_atual.id;
    if v_estornado is not null then
      -- No crédito, o pagamento é o da fatura: trocar de fatura não conta.
      if (salvar_despesa.forma, v_conta, v_cartao) is distinct from (v_atual.forma, v_atual.conta_id, v_atual.cartao_id)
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
    insert into public.movimento
      (tipo, valor, data, data_pagamento, categoria_id, descricao, estabelecimento, forma, conta_id, cartao_id,
       status, fatura_id)
    values
      ('saida', salvar_despesa.valor, salvar_despesa.data_compra, v_pagamento, salvar_despesa.categoria_id,
       v_descricao, v_estabelecimento, salvar_despesa.forma, v_conta, v_cartao, v_status, v_fatura)
    returning id into v_id;
  else
    v_id := salvar_despesa.despesa_id;
    update public.movimento m
       set valor = salvar_despesa.valor,
           data = salvar_despesa.data_compra,
           data_pagamento = v_pagamento,
           categoria_id = salvar_despesa.categoria_id,
           descricao = v_descricao,
           estabelecimento = v_estabelecimento,
           forma = salvar_despesa.forma,
           conta_id = v_conta,
           cartao_id = v_cartao,
           status = v_status,
           fatura_id = v_fatura
     where m.id = v_id;
    -- O estorno abate a original na categoria dela (regra 22).
    update public.movimento e
       set categoria_id = salvar_despesa.categoria_id,
           estabelecimento = v_estabelecimento
     where e.estorno_de = v_id
       and (e.categoria_id, e.estabelecimento) is distinct from (salvar_despesa.categoria_id, v_estabelecimento);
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

create or replace function public.salvar_estorno(
  estorno_id uuid, despesa_id uuid, valor numeric, data date, descricao text default null)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_atual public.movimento;
  v_original public.movimento;
  v_ja_estornado numeric;
  v_fatura uuid;
  v_status public.status_movimento;
  v_status_fatura public.status_fatura;
  v_descricao text := nullif(trim(salvar_estorno.descricao), '');
  v_id uuid;
begin
  if salvar_estorno.valor is null or salvar_estorno.valor <= 0 then
    raise exception 'O valor precisa ser maior que zero' using errcode = '22023';
  end if;
  if salvar_estorno.data is null then
    raise exception 'Informe a data do estorno' using errcode = '22023';
  end if;

  if salvar_estorno.estorno_id is not null then
    select * into v_atual from public.movimento m
     where m.id = salvar_estorno.estorno_id and m.tipo = 'estorno'
       for update;
    if not found then
      raise exception 'Estorno não encontrado' using errcode = 'P0002';
    end if;
  end if;

  -- Trava a original para que dois estornos ao mesmo tempo não passem do valor.
  select * into v_original from public.movimento m
   where m.id = coalesce(v_atual.estorno_de, salvar_estorno.despesa_id) and m.tipo in ('saida', 'estorno')
     for update;
  if not found then
    raise exception 'Despesa não encontrada' using errcode = 'P0002';
  end if;
  if v_original.tipo = 'estorno' then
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
  if salvar_estorno.data < v_original.data then
    raise exception 'O estorno não pode ser antes da compra' using errcode = '22023';
  end if;

  select coalesce(sum(e.valor), 0) into v_ja_estornado
    from public.movimento e
   where e.estorno_de = v_original.id and e.id is distinct from salvar_estorno.estorno_id;
  if v_ja_estornado + salvar_estorno.valor > v_original.valor then
    raise exception 'O estorno passa do valor da despesa: dá para estornar até R$ %',
      replace(to_char(v_original.valor - v_ja_estornado, 'FM999999990.00'), '.', ',')
      using errcode = '22023';
  end if;

  if v_original.forma = 'credito' then
    -- Mesma data: a fatura fica, porque ela pode ter sido trocada à mão (regra 6).
    if v_atual.data = salvar_estorno.data then
      v_fatura := v_atual.fatura_id;
    else
      v_fatura := public.fatura_da_compra(v_original.cartao_id, salvar_estorno.data);
    end if;
    select f.status into v_status_fatura from public.fatura f where f.id = v_fatura;
    v_status := case when v_status_fatura = 'paga' then 'realizada'::public.status_movimento
                     else 'na_fatura'::public.status_movimento end;
  else
    -- Fora do crédito, o dinheiro volta para a conta de onde saiu.
    v_status := 'realizada';
  end if;

  if v_atual.id is null then
    insert into public.movimento
      (tipo, valor, data, categoria_id, descricao, estabelecimento, forma, conta_id, cartao_id, status, fatura_id,
       estorno_de)
    values
      ('estorno', salvar_estorno.valor, salvar_estorno.data, v_original.categoria_id, v_descricao,
       v_original.estabelecimento, v_original.forma, v_original.conta_id, v_original.cartao_id, v_status, v_fatura,
       v_original.id)
    returning id into v_id;
  else
    v_id := v_atual.id;
    update public.movimento m
       set valor = salvar_estorno.valor,
           data = salvar_estorno.data,
           descricao = v_descricao,
           fatura_id = v_fatura,
           status = v_status
     where m.id = v_id;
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

create or replace function public.excluir_despesa(despesa_id uuid)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_atual public.movimento;
  v_autor public.autor;
begin
  select * into v_atual from public.movimento m
   where m.id = excluir_despesa.despesa_id and m.tipo in ('saida', 'estorno')
     for update;
  if not found then
    raise exception 'Despesa não encontrada' using errcode = 'P0002';
  end if;
  if v_atual.parcelamento_id is not null then
    raise exception 'Parcela de compra parcelada não se exclui por aqui' using errcode = '22023';
  end if;
  if v_atual.status = 'prevista' then
    raise exception 'Despesa prevista de conta fixa não se exclui por aqui' using errcode = '22023';
  end if;
  select x.decidido_por into v_autor
    from public.notificacao x
   where x.movimento_id = excluir_despesa.despesa_id
   order by x.status = 'duplicata'
   limit 1;
  if found then
    if v_autor = 'regra' then
      raise exception 'Esta compra foi lançada pela regra a partir de uma notificação: para apagá-la, reabra a notificação na Caixa de entrada'
        using errcode = '22023';
    end if;
    raise exception 'Esta compra veio de uma notificação: para apagá-la, desfaça o lançamento no Histórico'
      using errcode = '22023';
  end if;

  delete from public.movimento m where m.id = excluir_despesa.despesa_id;
  perform public.acertar_pagamento(v_atual.fatura_id);
end;
$$;

-- Compra à vista ou estorno: só ela. Parcela: ela e as seguintes.
create or replace function public.mover_despesa(despesa_id uuid, sentido text)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_despesa public.movimento;
  v_parcela public.movimento;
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
  select * into v_despesa from public.movimento m
   where m.id = mover_despesa.despesa_id and m.tipo in ('saida', 'estorno')
     for update;
  if not found then
    raise exception 'Despesa não encontrada' using errcode = 'P0002';
  end if;
  if v_despesa.forma <> 'credito' or v_despesa.fatura_id is null then
    raise exception 'Só compra no crédito muda de fatura' using errcode = '22023';
  end if;
  for v_parcela in
    select * from public.movimento m
     where m.id = v_despesa.id
        or (m.parcelamento_id = v_despesa.parcelamento_id and m.numero_parcela > v_despesa.numero_parcela)
     order by m.numero_parcela nulls first
       for update
  loop
    select f.mes_referencia into v_mes from public.fatura f where f.id = v_parcela.fatura_id;
    v_alvo := public.fatura_do_mes(
      v_parcela.cartao_id,
      (v_mes + case mover_despesa.sentido when 'anterior' then interval '-1 month' else interval '1 month' end)::date);
    select f.status into v_status_alvo from public.fatura f where f.id = v_alvo;
    update public.movimento m
       set fatura_id = v_alvo,
           status = case when v_status_alvo = 'paga' then 'realizada'::public.status_movimento
                         else 'na_fatura'::public.status_movimento end
     where m.id = v_parcela.id;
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


-- =============================================================================
-- Compra parcelada: as parcelas com o mesmo parcelamento_id
-- =============================================================================
-- O que vale para a compra inteira (data, cartão, número de parcelas) está em
-- todas as parcelas; a descrição, o estabelecimento e a categoria da compra
-- são os da parcela 1. O valor total é a soma das parcelas.

create or replace function public.salvar_parcelamento(
  parcelamento_id uuid, valor_total numeric, num_parcelas integer, data_compra date, cartao_id uuid,
  categoria_id uuid default null, descricao text default null, estabelecimento text default null)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_primeira public.movimento;
  v_total_atual numeric;
  v_total numeric := round(salvar_parcelamento.valor_total, 2);
  v_descricao text := nullif(trim(salvar_parcelamento.descricao), '');
  v_estabelecimento text := nullif(trim(salvar_parcelamento.estabelecimento), '');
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
    perform 1 from public.movimento m
     where m.parcelamento_id = salvar_parcelamento.parcelamento_id
     order by m.numero_parcela
       for update;
    if not found then
      raise exception 'Compra parcelada não encontrada' using errcode = 'P0002';
    end if;
    select * into v_primeira from public.movimento m
     where m.parcelamento_id = salvar_parcelamento.parcelamento_id and m.numero_parcela = 1;
    select sum(m.valor), array_agg(distinct m.fatura_id) into v_total_atual, v_faturas
      from public.movimento m where m.parcelamento_id = salvar_parcelamento.parcelamento_id;
    v_refazer := (v_total, salvar_parcelamento.num_parcelas, salvar_parcelamento.data_compra, salvar_parcelamento.cartao_id)
                 is distinct from (v_total_atual, v_primeira.num_parcelas::integer, v_primeira.data, v_primeira.cartao_id);
  end if;

  if not v_refazer then
    -- Só o que mudou na compra vale para todas as parcelas: o ajuste feito
    -- numa parcela fica, a menos que você mude o mesmo campo na compra.
    v_id := salvar_parcelamento.parcelamento_id;
    if v_descricao is distinct from v_primeira.descricao then
      update public.movimento m set descricao = v_descricao where m.parcelamento_id = v_id;
    end if;
    if v_estabelecimento is distinct from v_primeira.estabelecimento then
      update public.movimento m set estabelecimento = v_estabelecimento where m.parcelamento_id = v_id;
    end if;
    if salvar_parcelamento.categoria_id is distinct from v_primeira.categoria_id then
      update public.movimento m set categoria_id = salvar_parcelamento.categoria_id where m.parcelamento_id = v_id;
    end if;
    return v_id;
  end if;

  -- Mesmo cartão e mesma data: a parcela 1 fica na fatura em que está, porque
  -- ela pode ter sido movida quando o banco fez diferente (regra 6).
  if v_primeira.id is not null and v_primeira.cartao_id = salvar_parcelamento.cartao_id
     and v_primeira.data = salvar_parcelamento.data_compra then
    v_ancora := v_primeira.fatura_id;
  else
    v_ancora := public.fatura_da_compra(salvar_parcelamento.cartao_id, salvar_parcelamento.data_compra);
  end if;
  select f.mes_referencia into v_mes from public.fatura f where f.id = v_ancora;

  if v_primeira.id is null then
    v_id := gen_random_uuid();
  else
    v_id := salvar_parcelamento.parcelamento_id;
    delete from public.movimento m
     where m.parcelamento_id = v_id and m.numero_parcela > salvar_parcelamento.num_parcelas;
  end if;
  -- Partes iguais; os centavos que sobram vão na 1ª parcela.
  v_base := trunc(v_total / salvar_parcelamento.num_parcelas, 2);
  for v_k in 1..salvar_parcelamento.num_parcelas loop
    v_valor := case when v_k = 1 then v_total - v_base * (salvar_parcelamento.num_parcelas - 1) else v_base end;
    v_fatura := case when v_k = 1 then v_ancora
                     else public.fatura_do_mes(salvar_parcelamento.cartao_id, (v_mes + make_interval(months => v_k - 1))::date) end;
    select f.status into v_status_fatura from public.fatura f where f.id = v_fatura;
    update public.movimento m
       set valor = v_valor,
           data = salvar_parcelamento.data_compra,
           categoria_id = salvar_parcelamento.categoria_id,
           descricao = v_descricao,
           estabelecimento = v_estabelecimento,
           cartao_id = salvar_parcelamento.cartao_id,
           fatura_id = v_fatura,
           num_parcelas = salvar_parcelamento.num_parcelas,
           status = case when v_status_fatura = 'paga' then 'realizada'::public.status_movimento
                         else 'na_fatura'::public.status_movimento end
     where m.parcelamento_id = v_id and m.numero_parcela = v_k;
    if not found then
      insert into public.movimento
        (tipo, valor, data, categoria_id, descricao, estabelecimento, forma, cartao_id, status, fatura_id,
         parcelamento_id, numero_parcela, num_parcelas)
      values
        ('saida', v_valor, salvar_parcelamento.data_compra, salvar_parcelamento.categoria_id, v_descricao,
         v_estabelecimento, 'credito', salvar_parcelamento.cartao_id,
         case when v_status_fatura = 'paga' then 'realizada'::public.status_movimento
              else 'na_fatura'::public.status_movimento end,
         v_fatura, v_id, v_k, salvar_parcelamento.num_parcelas);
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

create or replace function public.salvar_parcela(
  despesa_id uuid, valor numeric, categoria_id uuid default null, descricao text default null,
  estabelecimento text default null)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_atual public.movimento;
begin
  if salvar_parcela.valor is null or round(salvar_parcela.valor, 2) <= 0 then
    raise exception 'O valor precisa ser maior que zero' using errcode = '22023';
  end if;
  select * into v_atual from public.movimento m
   where m.id = salvar_parcela.despesa_id and m.tipo = 'saida'
     for update;
  if not found then
    raise exception 'Parcela não encontrada' using errcode = 'P0002';
  end if;
  if v_atual.parcelamento_id is null then
    raise exception 'Esta despesa não é parcela de compra parcelada' using errcode = '22023';
  end if;
  update public.movimento m
     set valor = round(salvar_parcela.valor, 2),
         categoria_id = salvar_parcela.categoria_id,
         descricao = nullif(trim(salvar_parcela.descricao), ''),
         estabelecimento = nullif(trim(salvar_parcela.estabelecimento), '')
   where m.id = v_atual.id;
  perform public.acertar_pagamento(v_atual.fatura_id);
  return v_atual.id;
end;
$$;

create or replace function public.excluir_parcelamento(parcelamento_id uuid)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_faturas uuid[];
  v_f uuid;
begin
  perform 1 from public.movimento m
   where m.parcelamento_id = excluir_parcelamento.parcelamento_id
   order by m.numero_parcela
     for update;
  if not found then
    raise exception 'Compra parcelada não encontrada' using errcode = 'P0002';
  end if;
  select coalesce(array_agg(distinct m.fatura_id), '{}') into v_faturas
    from public.movimento m where m.parcelamento_id = excluir_parcelamento.parcelamento_id;
  delete from public.movimento m where m.parcelamento_id = excluir_parcelamento.parcelamento_id;
  for v_f in select unnest(v_faturas) loop
    perform public.acertar_pagamento(v_f);
  end loop;
end;
$$;


-- =============================================================================
-- Faturas
-- =============================================================================
-- O total da fatura é o das compras menos o dos estornos dela. O pagamento
-- também aponta para a fatura, mas é outra coisa: é o dinheiro que saiu da
-- conta para pagá-la.

create or replace function public.acertar_pagamento(fatura_id uuid)
returns void
language plpgsql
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

  select coalesce(sum(case m.tipo when 'estorno' then -m.valor else m.valor end), 0) into v_total
    from public.movimento m
   where m.fatura_id = v_fatura.id and m.tipo in ('saida', 'estorno');
  select m.id into v_pagamento from public.movimento m
   where m.fatura_id = v_fatura.id and m.tipo = 'pagamento_fatura';
  select c.nome into v_nome from public.cartao c where c.id = v_fatura.cartao_id;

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

create or replace function public.pagar_fatura(fatura_id uuid, conta_id uuid, data date)
returns uuid
language plpgsql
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

  select coalesce(sum(case m.tipo when 'estorno' then -m.valor else m.valor end), 0) into v_total
    from public.movimento m
   where m.fatura_id = v_fatura.id and m.tipo in ('saida', 'estorno');
  if v_total < 0 then
    raise exception 'O total da fatura está negativo em R$ %: mova o estorno para a próxima fatura, como o banco faz com o saldo a favor',
      replace(to_char(-v_total, 'FM999999990.00'), '.', ',')
      using errcode = '22023';
  end if;

  if v_total > 0 then
    insert into public.movimento (tipo, valor, data, conta_id, cartao_id, fatura_id)
    values ('pagamento_fatura', v_total, pagar_fatura.data, pagar_fatura.conta_id, v_fatura.cartao_id, v_fatura.id)
    returning id into v_id;
  end if;

  update public.movimento m
     set status = 'realizada'
   where m.fatura_id = v_fatura.id and m.tipo in ('saida', 'estorno') and m.status <> 'realizada';
  update public.fatura f set status = 'paga' where f.id = v_fatura.id;
  return v_id;
end;
$$;

create or replace function public.desfazer_pagamento(fatura_id uuid)
returns void
language plpgsql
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

  delete from public.movimento m where m.fatura_id = v_fatura.id and m.tipo = 'pagamento_fatura';
  update public.movimento m
     set status = 'na_fatura'
   where m.fatura_id = v_fatura.id and m.tipo in ('saida', 'estorno') and m.status = 'realizada';
  update public.fatura f set status = 'fechada' where f.id = v_fatura.id;
end;
$$;

create or replace function public.faturas_a_pagar()
returns table (fatura_id uuid, cartao_id uuid, cartao text, mes_referencia date, vencimento date,
               status public.status_fatura, total numeric)
language sql
stable
set search_path = ''
as $$
  select f.id, c.id, c.nome, f.mes_referencia, f.vencimento, f.status,
         sum(case m.tipo when 'estorno' then -m.valor else m.valor end)
    from public.fatura f
    join public.cartao c on c.id = f.cartao_id
    join public.movimento m on m.fatura_id = f.id and m.tipo in ('saida', 'estorno')
   where f.status <> 'paga'
   group by f.id, c.id
   order by f.vencimento, c.nome
$$;

-- O que está em fatura sem pagar, parcelas futuras incluídas (regra 38).
create or replace function public.limites_dos_cartoes()
returns table (cartao_id uuid, nome text, limite numeric, em_aberto numeric, disponivel numeric)
language sql
stable
set search_path = ''
as $$
  select k.id, k.nome, k.limite,
         coalesce(sum(case m.tipo when 'estorno' then -m.valor else m.valor end), 0),
         k.limite - coalesce(sum(case m.tipo when 'estorno' then -m.valor else m.valor end), 0)
    from public.cartao k
    left join public.fatura f on f.cartao_id = k.id and f.status <> 'paga'
    left join public.movimento m on m.fatura_id = f.id and m.tipo in ('saida', 'estorno')
   group by k.id
   order by k.nome
$$;


-- =============================================================================
-- Saldo, fluxo de caixa e orçamento: as mesmas contas, lidas de uma tabela só
-- =============================================================================
-- O dinheiro mexe na conta quando o movimento está realizado e tem conta: a
-- compra no crédito não tem, e só o pagamento da fatura tira da conta. O boleto
-- tira no dia em que foi pago.

create or replace function public.saldos()
returns table (conta_id uuid, nome text, tipo public.tipo_conta, arquivada boolean, saldo numeric,
               cheque_especial numeric, disponivel numeric)
language sql
stable
set search_path = ''
as $$
  with lancamentos as (
    -- Compra, transferência e pagamento de fatura tiram da conta; entrada e
    -- estorno põem; o ajuste já vem com o sinal.
    select m.conta_id as conta,
           case when m.tipo in ('saida', 'transferencia', 'pagamento_fatura') then -m.valor else m.valor end as valor
      from public.movimento m
     where m.status = 'realizada' and m.conta_id is not null
       and coalesce(m.data_pagamento, m.data) <= public.hoje()
    union all
    -- A transferência também põe na conta de destino.
    select m.conta_destino_id, m.valor
      from public.movimento m
     where m.status = 'realizada' and m.data <= public.hoje() and m.tipo = 'transferencia'
  )
  select c.id, c.nome, c.tipo, c.arquivada, coalesce(sum(l.valor), 0), c.cheque_especial,
         coalesce(sum(l.valor), 0) + c.cheque_especial
    from public.conta c
    left join lancamentos l on l.conta = c.id
   group by c.id
  having not c.arquivada or coalesce(sum(l.valor), 0) <> 0
   order by c.nome
$$;

-- Regra 14: entradas, saídas (com o pagamento de fatura) e estornos, pela data
-- em que o dinheiro se moveu.
create or replace function public.fluxo_do_mes(mes date)
returns table (entradas numeric, saidas numeric, estornos numeric, resultado numeric)
language sql
stable
set search_path = ''
as $$
  select coalesce(sum(m.valor) filter (where m.tipo = 'entrada'), 0),
         coalesce(sum(m.valor) filter (where m.tipo in ('saida', 'pagamento_fatura')), 0),
         coalesce(sum(m.valor) filter (where m.tipo = 'estorno'), 0),
         coalesce(sum(case when m.tipo in ('saida', 'pagamento_fatura') then -m.valor else m.valor end)
                    filter (where m.tipo in ('entrada', 'saida', 'pagamento_fatura', 'estorno')), 0)
    from public.movimento m
   where m.status = 'realizada' and m.conta_id is not null
     and coalesce(m.data_pagamento, m.data) >= date_trunc('month', fluxo_do_mes.mes)::date
     and coalesce(m.data_pagamento, m.data) < (date_trunc('month', fluxo_do_mes.mes) + interval '1 month')::date
$$;

-- Regra 13: a compra conta pela data dela; no crédito, pelo mês da fatura. O
-- estorno desconta no mês em que cai. A prevista fica à parte.
create or replace function public.orcamento_do_mes(mes date)
returns table (categoria_id uuid, nome text, orcamento numeric, gasto numeric, previsto numeric)
language sql
stable
set search_path = ''
as $$
  with valores as (
    select m.categoria_id,
           case when m.status = 'prevista' then 0
                when m.tipo = 'estorno' then -m.valor
                else m.valor end as gasto,
           case when m.status = 'prevista' then m.valor else 0 end as previsto
      from public.movimento m
      left join public.fatura f on f.id = m.fatura_id
     where m.tipo in ('saida', 'estorno')
       and case when m.status = 'prevista' then coalesce(m.mes_conta_fixa, date_trunc('month', m.data)::date)
                -- Crédito fora de prevista sempre tem fatura.
                else coalesce(f.mes_referencia, date_trunc('month', m.data)::date)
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


-- =============================================================================
-- Entrada, transferência e ajuste (tela Movimentos)
-- =============================================================================

create function public.salvar_movimento(
  movimento_id uuid, tipo public.tipo_movimento, valor numeric, data date, conta_id uuid,
  conta_destino_id uuid default null, categoria_id uuid default null, descricao text default null,
  motivo text default null)
returns uuid
language plpgsql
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
revoke execute on function public.salvar_movimento(uuid, public.tipo_movimento, numeric, date, uuid, uuid, uuid, text, text)
  from public, anon;
grant execute on function public.salvar_movimento(uuid, public.tipo_movimento, numeric, date, uuid, uuid, uuid, text, text)
  to authenticated;

create or replace function public.excluir_movimento(movimento_id uuid)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_atual public.movimento;
begin
  select * into v_atual from public.movimento m where m.id = excluir_movimento.movimento_id for update;
  if not found then
    raise exception 'Movimento não encontrado' using errcode = 'P0002';
  end if;
  if v_atual.tipo in ('saida', 'estorno') then
    raise exception 'Este movimento é de uma despesa ou de um estorno: exclua por lá' using errcode = '22023';
  end if;
  if v_atual.tipo = 'pagamento_fatura' then
    raise exception 'Pagamento de fatura não se exclui por aqui' using errcode = '22023';
  end if;
  if v_atual.status = 'prevista' then
    raise exception 'Entrada prevista de conta fixa não se exclui por aqui: apague em Contas fixas'
      using errcode = '22023';
  end if;

  delete from public.movimento m where m.id = v_atual.id;
end;
$$;


-- =============================================================================
-- Contas fixas: as previstas de saída e de entrada são movimentos
-- =============================================================================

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
      (dono_id, tipo, valor, data, conta_id, categoria_id, descricao, status, conta_fixa_id, mes_conta_fixa)
    values
      (v_fixa.dono_id, 'entrada', v_fixa.valor_estimado, v_data, v_conta, v_fixa.categoria_id, v_fixa.nome,
       'prevista', v_fixa.id, gerar_prevista.mes)
    on conflict do nothing;  -- já existe lançamento dela neste mês
  end if;
end;
$$;

create or replace function public.dispensar_prevista(conta_fixa_id uuid, mes date)
returns void
language plpgsql
set search_path = ''
as $$
begin
  delete from public.movimento m
   where m.conta_fixa_id = dispensar_prevista.conta_fixa_id
     and m.mes_conta_fixa = dispensar_prevista.mes and m.status = 'prevista';
  if not found then
    raise exception 'Não há prevista pendente desta conta fixa neste mês' using errcode = 'P0002';
  end if;
end;
$$;

create or replace function public.excluir_conta_fixa(conta_fixa_id uuid)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_atual public.conta_fixa;
begin
  select * into v_atual from public.conta_fixa c where c.id = excluir_conta_fixa.conta_fixa_id for update;
  if not found then
    raise exception 'Conta fixa não encontrada' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.movimento m where m.conta_fixa_id = v_atual.id and m.status <> 'prevista') then
    raise exception 'Esta conta fixa já teve lançamento confirmado: desative em vez de excluir'
      using errcode = '22023';
  end if;
  delete from public.movimento m where m.conta_fixa_id = v_atual.id;
  delete from public.conta_fixa c where c.id = v_atual.id;
end;
$$;

create or replace function public.apagar_prevista(conta_fixa_id uuid, mes date, alcance text)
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
  if not exists (select 1 from public.movimento m
                  where m.conta_fixa_id = v_fixa.id and m.mes_conta_fixa = v_mes and m.status = 'prevista') then
    raise exception 'Não há prevista pendente desta conta fixa neste mês' using errcode = 'P0002';
  end if;
  if apagar_prevista.alcance = 'so_este' then
    delete from public.movimento m
     where m.conta_fixa_id = v_fixa.id and m.mes_conta_fixa = v_mes and m.status = 'prevista';
  elsif apagar_prevista.alcance = 'este_e_proximos' then
    update public.conta_fixa c
       set termina_em = v_fim,
           gerada_ate = least(c.gerada_ate, v_fim)
     where c.id = v_fixa.id;
    delete from public.movimento m
     where m.conta_fixa_id = v_fixa.id and m.status = 'prevista' and m.mes_conta_fixa >= v_mes;
  elsif exists (select 1 from public.movimento m where m.conta_fixa_id = v_fixa.id and m.status <> 'prevista') then
    update public.conta_fixa c set ativa = false where c.id = v_fixa.id;
    delete from public.movimento m where m.conta_fixa_id = v_fixa.id and m.status = 'prevista';
  else
    perform public.excluir_conta_fixa(v_fixa.id);
  end if;
end;
$$;

create or replace function public.editar_prevista(
  conta_fixa_id uuid, mes date, alcance text, nome text, valor numeric, dia_vencimento integer,
  categoria_id uuid, forma public.forma_pagamento default null, conta_id uuid default null,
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
    else v_conta is distinct from v_prevista.conta_id end;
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
           conta_id = v_conta
     where m.id = v_prevista.id
       and (m.valor, m.data, m.categoria_id, m.conta_id)
           is distinct from (editar_prevista.valor, v_data, editar_prevista.categoria_id, v_conta);
  end if;
end;
$$;

create or replace function public.mudar_previstas_da_conta_fixa(
  conta_fixa_id uuid, desde date, nome boolean, valor boolean, dia boolean, categoria boolean, destino boolean)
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
  -- destino é a forma com a conta ou o cartão; na entrada, a conta que recebe.
  with novo as (
    select m.id,
           case when mudar_previstas_da_conta_fixa.nome then v_fixa.nome else m.descricao end as descricao,
           case when mudar_previstas_da_conta_fixa.valor then v_fixa.valor_estimado else m.valor end as valor,
           case when mudar_previstas_da_conta_fixa.dia
                then public.vencimento_no_mes(v_fixa.dia_vencimento, m.mes_conta_fixa) else m.data end as data,
           case when mudar_previstas_da_conta_fixa.categoria then v_fixa.categoria_id else m.categoria_id end as categoria_id,
           case when mudar_previstas_da_conta_fixa.destino and m.tipo = 'saida' then v_fixa.forma
                else m.forma end as forma,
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


-- =============================================================================
-- Conta fixa, conta e caixa de entrada: as mesmas funções, lendo movimento e
-- com a notificação apontando para um movimento só
-- =============================================================================

CREATE OR REPLACE FUNCTION public.salvar_conta_fixa(conta_fixa_id uuid, nome text, direcao public.direcao, valor_estimado numeric, dia_vencimento integer, categoria_id uuid, forma public.forma_pagamento DEFAULT NULL::public.forma_pagamento, conta_id uuid DEFAULT NULL::uuid, cartao_id uuid DEFAULT NULL::uuid, ativa boolean DEFAULT true, termina_em date DEFAULT NULL::date)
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

  if v_ativa then
    perform public.gerar_previstas_da_conta_fixa(v_id, true);
  end if;
  return v_id;
end;
$function$;
CREATE OR REPLACE FUNCTION public.conferir_mudanca_da_conta()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_cartao text;
  v_padrao boolean := exists (select 1 from public.usuario u where u.conta_principal_id = old.id);
begin
  if new.tipo is distinct from old.tipo then
    if exists (select 1 from public.movimento m where m.conta_id = old.id and m.tipo in ('saida', 'estorno')) then
      raise exception 'Esta conta tem compras lançadas: o tipo não pode mudar' using errcode = '22023';
    end if;
    if exists (select 1 from public.conta_fixa f where f.conta_id = old.id) then
      raise exception 'Esta conta tem contas fixas: o tipo não pode mudar' using errcode = '22023';
    end if;
    if new.tipo <> 'corrente' then
      if v_padrao then
        raise exception 'A conta padrão é sempre corrente: marque outra como padrão antes de mudar o tipo' using errcode = '22023';
      end if;
      select k.nome into v_cartao from public.cartao k where k.conta_pagadora_id = old.id order by k.nome limit 1;
      if found then
        raise exception 'Esta conta paga a fatura do cartão %: troque a conta do cartão antes de mudar o tipo', v_cartao
          using errcode = '22023';
      end if;
      -- Só a corrente tem cheque especial, e o dinheiro em espécie não tem banco.
      new.cheque_especial := 0;
    end if;
    if new.tipo = 'dinheiro' then
      new.instituicao_id := null;
    end if;
  end if;

  if new.arquivada and not old.arquivada then
    if v_padrao then
      raise exception 'A conta padrão não pode ser arquivada: marque outra como padrão antes' using errcode = '22023';
    end if;
    select k.nome into v_cartao
      from public.cartao k
     where k.conta_pagadora_id = old.id and not k.arquivado
     order by k.nome limit 1;
    if found then
      raise exception 'Esta conta paga a fatura do cartão %: troque a conta do cartão antes de arquivar', v_cartao
        using errcode = '22023';
    end if;
  end if;

  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION public.aplicar_leitura(notificacao_id uuid, leitura jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  n             public.notificacao;
  v_leitura     jsonb := coalesce(aplicar_leitura.leitura, '{}'::jsonb);
  v_tipo        text := v_leitura ->> 'tipo';
  v_extraido    jsonb := v_leitura - 'id';
  v_carteira    boolean := coalesce(v_leitura ->> 'carteira', '') = 'true';
  v_estab       text := nullif(left(trim(v_leitura ->> 'estabelecimento'), 200), '');
  v_valor       numeric(14,2);
  v_final       text;
  v_forma       public.forma_pagamento;
  v_rotulo      text;
  v_data        date;
  v_contas      uuid[];
  v_cartoes     uuid[];
  v_cartao      public.cartao;  -- o cartão do final lido, ou o de crédito pela instituição do app
  v_conta       public.conta;   -- conta de onde o dinheiro sai, fora do crédito
  v_onde        text;           -- nome do cartão (crédito) ou da conta
  v_app         text;
  v_instituicao uuid;
  v_prevista    record;
  v_fatura      uuid;
  v_compra      uuid;
  v_motivo      text;
begin
  select * into n from public.notificacao x
   where x.id = aplicar_leitura.notificacao_id and x.lida_em is null and x.status = 'nova'
     for update;
  if not found then
    return;  -- já lida ou já decidida
  end if;
  v_data := (n.recebida_em at time zone 'America/Sao_Paulo')::date;

  -- Filtro 1: descarte claro.
  if v_tipo = 'descarte' then
    update public.notificacao x
       set lida_em = now(), leitura_pedido_id = null, extraido = v_extraido,
           classificacao = 'informativo', status = 'descartada', decidido_por = 'regra',
           motivo = coalesce(nullif(left(trim(v_leitura ->> 'motivo'), 300), ''), 'Descartada pelo filtro 1.'),
           decidido_em = now()
     where x.id = n.id;
    return;
  end if;

  -- O que veio do parser é conferido de novo aqui.
  if (v_leitura ->> 'valor') ~ '^[0-9]{1,12}(\.[0-9]{1,2})?$' then
    v_valor := (v_leitura ->> 'valor')::numeric(14,2);
  end if;
  if (v_leitura ->> 'final') ~ '^[0-9]{4}$' then
    v_final := v_leitura ->> 'final';
  end if;
  if (v_leitura ->> 'forma') in ('credito', 'debito') then
    v_forma := (v_leitura ->> 'forma')::public.forma_pagamento;
    v_rotulo := case v_forma when 'credito' then 'crédito' else 'débito' end;
  end if;

  <<ler>>
  begin
    if v_tipo is distinct from 'compra' then
      v_motivo := coalesce(nullif(left(trim(v_leitura ->> 'motivo'), 300), ''),
                           'O texto não bate com nenhum modelo conhecido deste app.');
      exit ler;
    end if;
    if v_valor is null or v_valor <= 0 then
      v_motivo := 'Não deu para ler o valor da compra.';
      exit ler;
    end if;

    -- O cartão pelo final (regra 32). O final só diz qual cartão; débito ou
    -- crédito vem da forma que a notificação escreve (regra 33).
    if v_final is not null then
      select array_agg(k.id) into v_cartoes
        from public.cartao k
       where k.dono_id = n.dono_id and v_final = any (k.finais) and not k.arquivado;
      if cardinality(v_cartoes) > 1 then
        v_motivo := format('O final %s está em mais de um cartão.', v_final);
        exit ler;
      end if;
      select * into v_cartao from public.cartao k where k.id = v_cartoes[1];
    end if;
    -- O Google Wallet não diz se foi débito ou crédito: nunca lança.
    if v_carteira then
      if v_final is null then
        v_motivo := 'O Google Wallet não diz o final do cartão.';
      elsif v_cartao.id is null then
        v_motivo := format('Nenhum cartão com final %s. Cadastre o final em Cartões.', v_final);
      else
        v_motivo := 'O Google Wallet não diz se foi débito ou crédito: fica em dúvida até a notificação do banco chegar.';
      end if;
      exit ler;
    end if;

    if v_forma is null then
      v_motivo := 'Não deu para saber a forma de pagamento.';
      exit ler;
    end if;

    if v_cartao.id is null and v_forma = 'credito' and v_final is not null then
      v_motivo := format('Nenhum cartão com final %s. Cadastre o final em Cartões.', v_final);
      exit ler;
    end if;

    if v_cartao.id is null then
      -- Sem final, como no iFood, ou débito com um final que não está em
      -- nenhum cartão (o cartão só de débito): vale a instituição do app.
      select a.nome, a.instituicao_id into v_app, v_instituicao
        from public.app_origem a
       where a.dono_id = n.dono_id and a.id = n.app_origem_id;
      if v_instituicao is null then
        v_motivo := format('Ligue o app %s a uma instituição em Contas.', coalesce(v_app, n.pacote_android));
        exit ler;
      end if;
      if v_forma = 'credito' then
        select array_agg(k.id) into v_cartoes
          from public.cartao k
         where k.dono_id = n.dono_id and k.instituicao_id = v_instituicao and not k.arquivado;
        if v_cartoes is null then
          v_motivo := format('Nenhum cartão de crédito na instituição do app %s.', v_app);
          exit ler;
        end if;
        if cardinality(v_cartoes) > 1 then
          v_motivo := format('Mais de um cartão de crédito na instituição do app %s: escolha qual.', v_app);
          exit ler;
        end if;
        select * into v_cartao from public.cartao k where k.id = v_cartoes[1];
      else
        select array_agg(c.id) into v_contas
          from public.conta c
         where c.dono_id = n.dono_id and c.instituicao_id = v_instituicao
           and c.tipo = public.tipo_conta_da_forma(v_forma) and not c.arquivada;
        if v_contas is null then
          v_motivo := format('Nenhuma conta para compra no %s na instituição do app %s.', v_rotulo, v_app);
          exit ler;
        end if;
        if cardinality(v_contas) > 1 then
          v_motivo := format('Mais de uma conta para compra no %s na instituição do app %s: escolha qual.', v_rotulo, v_app);
          exit ler;
        end if;
        select * into v_conta from public.conta c where c.id = v_contas[1];
      end if;
    elsif v_forma = 'debito' then
      -- Débito com o final do cartão sai da corrente do mesmo banco (regra 33).
      select array_agg(c.id) into v_contas
        from public.conta c
       where c.dono_id = n.dono_id and c.tipo = 'corrente' and not c.arquivada
         and c.instituicao_id = v_cartao.instituicao_id;
      if cardinality(v_contas) is distinct from 1 then
        v_motivo := format('Compra no débito com o final %s: não deu para achar uma única conta corrente do banco de %s.',
                           v_final, v_cartao.nome);
        exit ler;
      end if;
      select * into v_conta from public.conta c where c.id = v_contas[1];
    end if;

    v_onde := case when v_forma = 'credito' then v_cartao.nome else v_conta.nome end;
    -- Conta fixa ainda prevista neste cartão ou nesta conta e neste mês: pode
    -- ser ela (regra 19).
    select m.id, f.nome into v_prevista
      from public.movimento m
      join public.conta_fixa f on f.id = m.conta_fixa_id
     where m.dono_id = n.dono_id and m.tipo = 'saida' and m.status = 'prevista'
       and case when v_forma = 'credito' then m.cartao_id = v_cartao.id else m.conta_id = v_conta.id end
       and m.mes_conta_fixa = date_trunc('month', v_data)::date
     order by m.data
     limit 1;
    if found then
      v_extraido := v_extraido || jsonb_build_object('prevista_id', v_prevista.id);
      v_motivo := format('Pode ser a conta fixa %s, prevista para este mês em %s. Confirme a prevista ou lance como compra nova.',
                         v_prevista.nome, v_onde);
      exit ler;
    end if;

    if v_forma = 'credito' then
      v_fatura := public.fatura_da_compra(v_cartao.id, v_data);
      if (select f.status from public.fatura f where f.id = v_fatura) <> 'aberta' then
        v_motivo := format('A fatura de %s em que esta compra cai já fechou. Confira antes de lançar.', v_cartao.nome);
        exit ler;
      end if;
    end if;
  end;

  -- O cartão lido e a conta de onde o dinheiro sai: a caixa de entrada
  -- preenche o lançamento com eles, e a duplicata do Google Wallet se acha
  -- por eles.
  if v_cartao.id is not null then
    v_extraido := v_extraido || jsonb_build_object('cartao_id', v_cartao.id);
  end if;
  if v_conta.id is not null then
    v_extraido := v_extraido || jsonb_build_object('conta_id', v_conta.id);
  end if;

  if v_motivo is not null then
    -- Filtro 3: dúvida, com o que foi lido.
    update public.notificacao x
       set lida_em = now(), leitura_pedido_id = null, extraido = v_extraido, motivo = v_motivo
     where x.id = n.id;
  else
    -- Filtro 2: caso claro, entra nas somas como "não auditada".
    insert into public.movimento (dono_id, tipo, valor, data, estabelecimento, forma, conta_id, cartao_id, status, fatura_id)
    values (n.dono_id, 'saida', v_valor, v_data, v_estab, v_forma, v_conta.id,
            case when v_forma = 'credito' then v_cartao.id end,  -- no débito da regra 33, o cartão só deu o final
            case when v_forma = 'credito' then 'na_fatura'::public.status_movimento else 'realizada'::public.status_movimento end,
            v_fatura)
    returning id into v_compra;

    update public.notificacao x
       set lida_em = now(), leitura_pedido_id = null, extraido = v_extraido,
           classificacao = 'transacao', status = 'aprovada', decidido_por = 'regra',
           motivo = format('Compra no %s em %s, a única conta possível (filtro 2).', v_rotulo, v_onde),
           decidido_em = now(), movimento_id = v_compra
     where x.id = n.id;
  end if;

  perform public.ligar_duplicata(n.id);
end;
$function$;
CREATE OR REPLACE FUNCTION public.lancar_da_notificacao(notificacao_id uuid, valor numeric, data_compra date, forma public.forma_pagamento, conta_id uuid DEFAULT NULL::uuid, cartao_id uuid DEFAULT NULL::uuid, categoria_id uuid DEFAULT NULL::uuid, descricao text DEFAULT NULL::text, estabelecimento text DEFAULT NULL::text, pago_em date DEFAULT NULL::date, prevista_id uuid DEFAULT NULL::uuid, motivo text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  n         public.notificacao;
  v_motivo  text := nullif(trim(lancar_da_notificacao.motivo), '');
  v_compra uuid;
begin
  select * into n from public.notificacao x where x.id = lancar_da_notificacao.notificacao_id for update;
  if not found then
    raise exception 'Notificação não encontrada' using errcode = 'P0002';
  end if;
  if n.status <> 'nova' then
    raise exception 'Esta notificação já foi decidida' using errcode = '22023';
  end if;
  if lancar_da_notificacao.prevista_id is not null
     and not exists (select 1 from public.movimento m
                      where m.id = lancar_da_notificacao.prevista_id and m.tipo = 'saida' and m.status = 'prevista') then
    raise exception 'A conta fixa prevista não está mais pendente' using errcode = '22023';
  end if;

  perform set_config('app.motivo', coalesce(v_motivo, ''), true);
  v_compra := public.salvar_despesa(
    lancar_da_notificacao.prevista_id, lancar_da_notificacao.valor, lancar_da_notificacao.data_compra,
    lancar_da_notificacao.forma, lancar_da_notificacao.conta_id, lancar_da_notificacao.cartao_id,
    lancar_da_notificacao.categoria_id,
    lancar_da_notificacao.descricao, lancar_da_notificacao.estabelecimento, lancar_da_notificacao.pago_em);

  update public.notificacao x
     set status = 'aprovada', classificacao = 'transacao',
         decidido_por = case when (select auth.jwt()) ? 'client_id' then 'ia'::public.autor else 'voce'::public.autor end,
         motivo = coalesce(v_motivo, case when lancar_da_notificacao.prevista_id is null
                                          then 'Lançada da caixa de entrada.'
                                          else 'Confirmada como a conta fixa prevista.' end),
         decidido_em = now(), movimento_id = v_compra, lida_em = coalesce(x.lida_em, now()), leitura_pedido_id = null
   where x.id = n.id;
  -- As duplicatas dela apontam para a mesma compra.
  update public.notificacao x
     set movimento_id = v_compra
   where x.duplicata_de = n.id and x.movimento_id is distinct from v_compra;
  return v_compra;
end;
$function$;
CREATE OR REPLACE FUNCTION public.conferir_notificacao(notificacao_id uuid, categoria_id uuid DEFAULT NULL::uuid, motivo text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  n        public.notificacao;
  v_motivo text := nullif(trim(conferir_notificacao.motivo), '');
begin
  select * into n from public.notificacao x where x.id = conferir_notificacao.notificacao_id for update;
  if not found then
    raise exception 'Notificação não encontrada' using errcode = 'P0002';
  end if;
  if n.status <> 'aprovada' or n.decidido_por <> 'regra' then
    raise exception 'Só se confere a compra que a regra lançou' using errcode = '22023';
  end if;

  perform set_config('app.motivo', coalesce(v_motivo, ''), true);
  update public.movimento m
     set categoria_id = conferir_notificacao.categoria_id
   where (m.id = n.movimento_id or m.estorno_de = n.movimento_id)  -- o estorno abate na categoria dela (regra 22)
     and m.categoria_id is distinct from conferir_notificacao.categoria_id;
  update public.notificacao x
     set decidido_por = case when (select auth.jwt()) ? 'client_id' then 'ia'::public.autor else 'voce'::public.autor end,
         motivo = coalesce(left(v_motivo, 300), 'Conferida.'), decidido_em = now()
   where x.id = n.id;
end;
$function$;
CREATE OR REPLACE FUNCTION public.reabrir_notificacao(notificacao_id uuid, motivo text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  n        public.notificacao;
  v_motivo text := nullif(trim(reabrir_notificacao.motivo), '');
  v_compra uuid;
begin
  select * into n from public.notificacao x where x.id = reabrir_notificacao.notificacao_id for update;
  if not found then
    raise exception 'Notificação não encontrada' using errcode = 'P0002';
  end if;
  if n.status = 'nova' or n.decidido_por <> 'regra' then
    raise exception 'Só se reabre aqui o que a regra decidiu. O que você decidiu se desfaz pelo histórico'
      using errcode = '22023';
  end if;
  if n.status = 'aprovada' then
    v_compra := n.movimento_id;
    if exists (select 1 from public.movimento m where m.estorno_de = v_compra) then
      raise exception 'Esta compra tem estorno: exclua o estorno antes' using errcode = '22023';
    end if;
  end if;

  perform set_config('app.motivo', coalesce(v_motivo, ''), true);
  update public.notificacao x
     set status = 'nova', classificacao = 'duvida', decidido_por = null, decidido_em = null,
         motivo = coalesce(left(v_motivo, 300), left(format('Reaberta. A regra tinha decidido: %s', n.motivo), 300)),
         movimento_id = null, duplicata_de = null
   where x.id = n.id;
  if v_compra is not null then
    update public.notificacao x set movimento_id = null where x.duplicata_de = n.id;
    perform public.excluir_despesa(v_compra);
  end if;
end;
$function$;
CREATE OR REPLACE FUNCTION public.marcar_duplicata(notificacao_id uuid, duplicata_de uuid, motivo text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  n        public.notificacao;
  v_outra  public.notificacao;
  v_motivo text := nullif(trim(marcar_duplicata.motivo), '');
begin
  select * into n from public.notificacao x where x.id = marcar_duplicata.notificacao_id for update;
  if not found then
    raise exception 'Notificação não encontrada' using errcode = 'P0002';
  end if;
  if n.status <> 'nova' then
    raise exception 'Esta notificação já foi decidida' using errcode = '22023';
  end if;
  select * into v_outra from public.notificacao x where x.id = marcar_duplicata.duplicata_de;
  if not found then
    raise exception 'A outra notificação não foi encontrada' using errcode = 'P0002';
  end if;
  if v_outra.id = n.id then
    raise exception 'Escolha outra notificação' using errcode = '22023';
  end if;
  if v_outra.status not in ('nova', 'aprovada') then
    raise exception 'A outra notificação foi descartada ou já é duplicata: escolha a que vale' using errcode = '22023';
  end if;

  perform set_config('app.motivo', coalesce(v_motivo, ''), true);
  update public.notificacao x
     set status = 'duplicata', classificacao = 'transacao',
         decidido_por = case when (select auth.jwt()) ? 'client_id' then 'ia'::public.autor else 'voce'::public.autor end,
         motivo = coalesce(left(v_motivo, 300), 'Mesma compra de outra notificação.'),
         decidido_em = now(), duplicata_de = v_outra.id, movimento_id = v_outra.movimento_id,
         lida_em = coalesce(x.lida_em, now()), leitura_pedido_id = null
   where x.id = n.id;
  update public.notificacao x
     set duplicata_de = v_outra.id, movimento_id = v_outra.movimento_id
   where x.duplicata_de = n.id;
end;
$function$;
CREATE OR REPLACE FUNCTION public.ligar_duplicata(notificacao_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  n          public.notificacao;
  v_carteira boolean;
  v_bancos   uuid[];
  v_wallets  uuid[];
  v_banco    public.notificacao;
begin
  select * into n from public.notificacao x where x.id = ligar_duplicata.notificacao_id;
  if not found or n.extraido ->> 'tipo' is distinct from 'compra'
     or coalesce(n.extraido ->> 'cartao_id', n.extraido ->> 'conta_id') is null
     or n.status not in ('nova', 'aprovada') then
    return null;
  end if;
  v_carteira := coalesce(n.extraido ->> 'carteira', '') = 'true';

  -- Compras do mesmo cartão e valor na janela, já lidas e sem par.
  with par as (
    select x.id, coalesce(x.extraido ->> 'carteira', '') = 'true' as carteira
      from public.notificacao x
     where x.dono_id = n.dono_id
       and x.lida_em is not null
       and x.extraido ->> 'tipo' = 'compra'
       and coalesce(x.extraido ->> 'cartao_id', x.extraido ->> 'conta_id')
           = coalesce(n.extraido ->> 'cartao_id', n.extraido ->> 'conta_id')
       and x.extraido ->> 'valor' = n.extraido ->> 'valor'
       and x.recebida_em between n.recebida_em - interval '30 minutes' and n.recebida_em + interval '30 minutes'
       and (
         -- Wallet ainda sem decisão
         (coalesce(x.extraido ->> 'carteira', '') = 'true' and x.status = 'nova')
         -- banco que ainda não tem Wallet ligado
         or (coalesce(x.extraido ->> 'carteira', '') <> 'true' and x.status in ('nova', 'aprovada')
             and not exists (select 1 from public.notificacao d where d.duplicata_de = x.id))
       )
  )
  select array_agg(p.id) filter (where not p.carteira), array_agg(p.id) filter (where p.carteira)
    into v_bancos, v_wallets
    from par p;

  if cardinality(v_bancos) is distinct from 1 or cardinality(v_wallets) is distinct from 1 then
    return null;
  end if;
  if n.id <> v_bancos[1] and n.id <> v_wallets[1] then
    return null;
  end if;

  select * into v_banco from public.notificacao x where x.id = v_bancos[1];
  update public.notificacao x
     set status = 'duplicata', classificacao = 'transacao', decidido_por = 'regra',
         motivo = 'Mesma compra da notificação do banco: mesmo valor, mesmo cartão, até 30 min de diferença.',
         decidido_em = now(), duplicata_de = v_banco.id, movimento_id = v_banco.movimento_id
   where x.id = v_wallets[1];
  return v_banco.id;
end;
$function$;

-- =============================================================================
-- Histórico: o desfazer com a tabela única
-- =============================================================================
-- A operação gravada antes desta mudança, com despesa ou compra parcelada, não
-- se desfaz mais: o "antes" dela tem a forma das tabelas que saíram. A compra
-- parcelada não tem mais registro próprio: no lugar de "a compra parcelada
-- mudou depois", vale "uma parcela da mesma compra mudou depois".

create or replace function public.bloqueio_do_desfazer(historico_id bigint)
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  v_hora    timestamptz;
  v_dono    uuid;
  v_min     bigint;
  v_ids     bigint[];
  v_autor   public.autor;
  v_tabelas text[];
  v_tabela  text;
  v_tipo    text;
  v_coluna  text;
begin
  select h.feito_em, h.dono_id into v_hora, v_dono
    from public.historico h where h.id = bloqueio_do_desfazer.historico_id;
  if not found then
    return 'Operação não encontrada.';
  end if;

  select min(h.id), array_agg(h.id), (array_agg(h.autor order by h.id))[1], array_agg(distinct h.tabela)
    into v_min, v_ids, v_autor, v_tabelas
    from public.historico h
   where h.dono_id = v_dono and h.feito_em = v_hora
     and not (h.tabela = 'dispositivo' and h.operacao = 'UPDATE'
              and (h.antes - 'ultimo_contato_em') = (h.depois - 'ultimo_contato_em'));
  if v_min is null then
    return 'Operação não encontrada.';
  end if;

  if v_autor = 'regra' then
    return 'Gravada pela rotina automática. Não se desfaz por aqui.';
  end if;
  if 'cartao_final' = any (v_tabelas) then
    return 'Os finais agora ficam no cadastro do cartão: esta operação, de antes da mudança, não se desfaz por aqui.';
  end if;
  if v_tabelas && array['despesa', 'parcelamento']
     or exists (select 1 from public.historico h
                 where h.id = any (v_ids) and h.tabela = 'movimento'
                   and coalesce(h.antes, h.depois) ? 'despesa_id') then
    return 'Despesas, parcelados e movimentos agora ficam numa tabela só: esta operação, de antes da mudança, não se desfaz por aqui.';
  end if;
  if 'dispositivo' = any (v_tabelas) then
    return 'Pareamento ou revogação do celular não se desfaz por aqui.';
  end if;
  if not v_tabelas <@ array['instituicao', 'app_origem', 'conta', 'cartao', 'categoria', 'fatura', 'conta_fixa',
                            'movimento', 'notificacao', 'meta', 'usuario'] then
    return 'Esta operação não se desfaz por aqui.';
  end if;

  if exists (select 1 from public.historico u where u.desfaz = any (v_ids)) then
    return 'Já foi desfeita.';
  end if;

  -- Algo do que a operação gravou mudou depois.
  select h.tabela, coalesce(h.depois, h.antes) ->> 'tipo' into v_tabela, v_tipo
    from public.historico g
    join public.historico h
      on h.dono_id = v_dono and h.tabela = g.tabela and h.registro_id = g.registro_id
     and h.id > v_min and h.feito_em <> v_hora
   where g.id = any (v_ids)
   order by h.id
   limit 1;
  if found then
    return case v_tabela
      when 'movimento' then case v_tipo when 'saida' then 'A despesa' when 'estorno' then 'O estorno'
                                        else 'O movimento' end
      when 'fatura' then 'A fatura'
      when 'conta_fixa' then 'A conta fixa'
      when 'conta' then 'A conta'
      when 'cartao' then 'O cartão'
      when 'categoria' then 'A categoria'
      when 'instituicao' then 'A instituição'
      when 'app_origem' then 'O app de origem'
      when 'usuario' then 'O seu perfil'
      when 'meta' then 'A meta'
      when 'notificacao' then 'A notificação'
      else 'Um registro'
    end || ' mudou depois. Desfaça antes a mudança mais recente.';
  end if;

  -- Algo feito depois se apoia num registro da operação.
  select c.coluna into v_coluna
    from public.historico h
   cross join lateral unnest(array['estorno_de', 'fatura_id']) as c (coluna)
   where h.dono_id = v_dono and h.id > v_min and h.feito_em <> v_hora
     and h.tabela = 'movimento'
     and (h.depois ->> c.coluna)::uuid in (select g.registro_id from public.historico g where g.id = any (v_ids))
   order by h.id
   limit 1;
  if found then
    return case v_coluna
      when 'estorno_de' then 'Um estorno feito depois se apoia nesta compra.'
      else 'Uma compra ou um pagamento feito depois está na mesma fatura.'
    end || ' Desfaça antes o que veio depois.';
  end if;

  -- Uma parcela da mesma compra mudou depois, mesmo que a operação não a
  -- tenha tocado.
  if exists (
    select 1
      from public.historico g
      join public.historico h
        on h.dono_id = v_dono and h.tabela = 'movimento' and h.id > v_min and h.feito_em <> v_hora
       and coalesce(h.depois ->> 'parcelamento_id', h.antes ->> 'parcelamento_id')
           in (g.antes ->> 'parcelamento_id', g.depois ->> 'parcelamento_id')
     where g.id = any (v_ids) and g.tabela = 'movimento') then
    return 'Uma parcela desta compra mudou depois. Desfaça antes o que veio depois.';
  end if;

  -- O lugar para onde algo voltaria mudou depois: a fatura ou a compra
  -- original de um registro que a operação alterou ou apagou.
  select h.tabela into v_tabela
    from public.historico g
   cross join lateral (values ('estorno_de', 'movimento'), ('fatura_id', 'fatura')) as c (coluna, tabela)
    join public.historico h
      on h.dono_id = v_dono and h.tabela = c.tabela and h.registro_id = (g.antes ->> c.coluna)::uuid
     and h.id > v_min and h.feito_em <> v_hora
   where g.id = any (v_ids) and g.tabela = 'movimento' and g.antes is not null
   order by h.id
   limit 1;
  if found then
    return case v_tabela when 'fatura' then 'A fatura' else 'A compra' end
      || ' para onde isto voltaria mudou depois. Desfaça antes a mudança mais recente.';
  end if;

  return null;
end;
$$;


CREATE OR REPLACE FUNCTION public.desfazer_operacao(historico_id bigint, motivo text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_hora     timestamptz;
  v_dono     uuid;
  v_bloqueio text;
  v_colunas  text;
  v_linhas   integer;
  r          record;
begin
  select h.feito_em, h.dono_id into v_hora, v_dono
    from public.historico h where h.id = desfazer_operacao.historico_id;
  if not found then
    raise exception 'Não dá para desfazer: operação não encontrada.';
  end if;

  -- Trava os registros da operação, para nada mudar entre a conferência e o desfazer.
  for r in
    select distinct h.tabela, h.registro_id
      from public.historico h
     where h.dono_id = v_dono and h.feito_em = v_hora
       and h.tabela in ('instituicao', 'app_origem', 'conta', 'cartao', 'categoria', 'fatura',
                        'conta_fixa', 'movimento', 'notificacao', 'meta', 'usuario')
  loop
    execute format('select 1 from public.%I where id = $1 for update', r.tabela) using r.registro_id;
  end loop;

  v_bloqueio := public.bloqueio_do_desfazer(desfazer_operacao.historico_id);
  if v_bloqueio is not null then
    raise exception 'Não dá para desfazer: %', v_bloqueio;
  end if;

  perform set_config('app.motivo', coalesce(desfazer_operacao.motivo, ''), true);
  begin
    for r in
      select h.id, h.tabela, h.registro_id, h.operacao, h.antes, h.depois
        from public.historico h
       where h.dono_id = v_dono and h.feito_em = v_hora
       order by h.id desc
    loop
      perform set_config('app.desfaz', r.id::text, true);

      if r.operacao = 'INSERT' then
        execute format('delete from public.%I where id = $1', r.tabela) using r.registro_id;
      elsif r.operacao = 'UPDATE' then
        -- Só as colunas que mudaram, porque no perfil a pessoa só pode mudar
        -- algumas; as calculadas pelo banco ficam de fora.
        select string_agg(quote_ident(a.attname), ', ' order by a.attnum) into v_colunas
          from pg_catalog.pg_attribute a
         where a.attrelid = format('public.%I', r.tabela)::regclass
           and a.attnum > 0 and not a.attisdropped and a.attgenerated = ''
           and (r.antes -> a.attname::text) is distinct from (r.depois -> a.attname::text);
        if v_colunas is null then
          continue;
        end if;
        execute format('update public.%1$I set (%2$s) = (select %2$s from jsonb_populate_record(null::public.%1$I, $1)) where id = $2',
                       r.tabela, v_colunas)
          using r.antes, r.registro_id;
      else
        select string_agg(quote_ident(a.attname), ', ' order by a.attnum) into v_colunas
          from pg_catalog.pg_attribute a
         where a.attrelid = format('public.%I', r.tabela)::regclass
           and a.attnum > 0 and not a.attisdropped and a.attgenerated = '';
        execute format('insert into public.%1$I (%2$s) select %2$s from jsonb_populate_record(null::public.%1$I, $1)',
                       r.tabela, v_colunas)
          using r.antes;
      end if;

      get diagnostics v_linhas = row_count;
      if v_linhas <> 1 then
        raise exception 'Não dá para desfazer: um registro mudou depois.';
      end if;
    end loop;
  exception
    when foreign_key_violation then
      raise exception 'Não dá para desfazer: outro registro depende desta operação.';
    when unique_violation then
      raise exception 'Não dá para desfazer: já existe um registro igual ao que voltaria.';
    when check_violation or not_null_violation then
      raise exception 'Não dá para desfazer: o registro não passaria nas regras de hoje.';
  end;

  perform set_config('app.desfaz', '', true);
end;
$function$;
