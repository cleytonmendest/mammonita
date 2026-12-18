-- =============================================================================
-- Cartão de crédito em tabela própria (aprovado em 2026-12-18).
--
-- Até aqui o cartão era uma conta do tipo `cartao`. Conta e cartão são coisas
-- diferentes: a conta tem saldo; o cartão tem faturas e é pago por uma conta.
-- Esta migração:
--   * cria `cartao` e move para ela os cartões, com o mesmo id;
--   * tira `cartao` de tipo_conta e tira da conta os campos que eram só do
--     cartão (dias de fechamento e vencimento, conta pagadora);
--   * faz fatura e parcelamento apontarem para `cartao`;
--   * dá à despesa e à conta fixa um `cartao_id`, usado no crédito no lugar
--     do `conta_id`;
--   * deixa o final pertencer a um cartão de crédito ou a uma conta (o cartão
--     de débito dela);
--   * acerta o histórico e o que a leitura das notificações guardou, para o
--     desfazer e a caixa de entrada continuarem valendo para o que já existe;
--   * refaz as funções que tratavam o cartão como conta.
-- Nada muda na tela.
-- =============================================================================

-- Os cartões que hoje são contas. Os ids continuam os mesmos na tabela nova.
create temporary table cartoes_movidos as
  select c.id from public.conta c where c.tipo = 'cartao';

-- A mudança de lugar não é uma escrita de ninguém: fica fora do histórico.
alter table public.conta disable trigger historico;
alter table public.cartao_final disable trigger historico;
alter table public.despesa disable trigger historico;
alter table public.conta_fixa disable trigger historico;
alter table public.notificacao disable trigger historico;


-- -----------------------------------------------------------------------------
-- cartao
-- -----------------------------------------------------------------------------
-- A conta pagadora (com a FK que exige conta corrente) entra mais abaixo,
-- depois que o tipo de conta é refeito.
create table public.cartao (
  id                uuid primary key default gen_random_uuid(),
  dono_id           uuid not null default auth.uid() references auth.users (id) on delete restrict,
  nome              text not null,               -- ex.: Nubank, Latam Pass
  instituicao_id    uuid,                        -- o banco que emite o cartão
  -- Dias de referência para criar as faturas. A data real de cada fatura fica
  -- na própria fatura, porque o banco muda o fechamento em feriado e fim de
  -- semana.
  dia_fechamento    smallint not null check (dia_fechamento between 1 and 31),
  dia_vencimento    smallint not null check (dia_vencimento between 1 and 31),
  -- Conta que paga a fatura (regra 11). Vazio = conta principal do momento,
  -- então trocar a principal muda todos que seguem o padrão (regra 12).
  conta_pagadora_id uuid,
  arquivado         boolean not null default false,  -- cartão cancelado; o histórico fica
  criado_em         timestamptz not null default now(),
  unique (dono_id, id),
  unique (dono_id, nome),
  foreign key (dono_id, instituicao_id) references public.instituicao (dono_id, id)
);

insert into public.cartao
  (id, dono_id, nome, instituicao_id, dia_fechamento, dia_vencimento, conta_pagadora_id, arquivado, criado_em)
select c.id, c.dono_id, c.nome, c.instituicao_id, c.dia_fechamento, c.dia_vencimento, c.conta_pagadora_id,
       c.arquivada, c.criado_em
  from public.conta c
 where c.id in (select id from cartoes_movidos);

alter table public.cartao enable row level security;
create policy dono on public.cartao for all to authenticated
  using (dono_id = (select auth.uid()) and (select public.pode_acessar()))
  with check (dono_id = (select auth.uid()) and (select public.pode_acessar()));
create trigger historico after insert or update or delete on public.cartao
  for each row execute function public.registrar_historico();
-- Como no schema inicial: sem login, nada.
revoke all on public.cartao from anon;


-- -----------------------------------------------------------------------------
-- cartao_final: de um cartão de crédito ou de uma conta (cartão de débito)
-- -----------------------------------------------------------------------------
alter table public.cartao_final
  drop constraint cartao_final_conta_id_final_key,
  alter column conta_id drop not null,
  add column cartao_id uuid;

update public.cartao_final f
   set cartao_id = f.conta_id, conta_id = null
 where f.conta_id in (select id from cartoes_movidos);

alter table public.cartao_final
  add foreign key (dono_id, cartao_id) references public.cartao (dono_id, id),
  add check (num_nonnulls(conta_id, cartao_id) = 1),
  add unique (conta_id, final),
  add unique (cartao_id, final);


-- -----------------------------------------------------------------------------
-- fatura e parcelamento: do cartão
-- -----------------------------------------------------------------------------
alter table public.fatura
  drop constraint fatura_dono_id_cartao_id_cartao_tipo_fkey,
  drop column cartao_tipo,
  add foreign key (dono_id, cartao_id) references public.cartao (dono_id, id);

alter table public.parcelamento
  drop constraint parcelamento_dono_id_cartao_id_cartao_tipo_fkey,
  drop column cartao_tipo,
  add foreign key (dono_id, cartao_id) references public.cartao (dono_id, id);


-- -----------------------------------------------------------------------------
-- despesa e conta_fixa: crédito vai no cartão
-- -----------------------------------------------------------------------------
-- A coluna gerada com o tipo de conta e as FKs voltam depois que o tipo de
-- conta é refeito.
alter table public.despesa
  drop constraint despesa_dono_id_conta_id_conta_tipo_fkey,
  drop constraint despesa_dono_id_fatura_id_conta_id_fkey,
  drop constraint despesa_check5,
  drop column conta_tipo,
  add column cartao_id uuid;

update public.despesa d
   set cartao_id = d.conta_id, conta_id = null
 where d.forma = 'credito' and d.conta_id is not null;

alter table public.conta_fixa
  drop constraint conta_fixa_dono_id_conta_id_conta_tipo_fkey,
  drop column conta_tipo,
  add column cartao_id uuid;

update public.conta_fixa f
   set cartao_id = f.conta_id, conta_id = null
 where f.forma = 'credito' and f.conta_id is not null;


-- -----------------------------------------------------------------------------
-- conta: sem cartão
-- -----------------------------------------------------------------------------
alter table public.usuario
  drop constraint usuario_id_conta_principal_id_conta_principal_tipo_fkey,
  drop column conta_principal_tipo;

alter table public.conta
  drop constraint conta_dono_id_conta_pagadora_id_conta_pagadora_tipo_fkey,
  drop constraint conta_check,
  drop constraint conta_check1,
  drop constraint conta_check2,
  drop constraint conta_dono_id_id_tipo_key;

delete from public.conta c where c.id in (select id from cartoes_movidos);

alter table public.conta
  drop column dia_fechamento,
  drop column dia_vencimento,
  drop column conta_pagadora_id,
  drop column conta_pagadora_tipo;

-- O tipo de conta sem `cartao`. As funções com ele na assinatura saem antes e
-- voltam refeitas mais abaixo.
drop function public.saldos();
drop function public.criar_conta(text, public.tipo_conta, uuid, smallint, smallint, uuid, numeric);
drop function public.tipo_conta_da_forma(public.forma_pagamento);

alter type public.tipo_conta rename to tipo_conta_antigo;
create type public.tipo_conta as enum ('corrente', 'beneficio', 'dinheiro');
alter table public.conta alter column tipo type public.tipo_conta using tipo::text::public.tipo_conta;
drop type public.tipo_conta_antigo;

-- Tipo de conta que cada forma de pagamento exige. Crédito não usa conta: vai
-- no cartão. Usada nas colunas geradas de despesa e conta_fixa, para a FK
-- recusar, por exemplo, benefício numa conta corrente.
create function public.tipo_conta_da_forma(f public.forma_pagamento)
returns public.tipo_conta
language sql
immutable
set search_path = ''
as $$
  select case f
    when 'credito'   then null::public.tipo_conta
    when 'beneficio' then 'beneficio'::public.tipo_conta
    when 'dinheiro'  then 'dinheiro'::public.tipo_conta
    else 'corrente'::public.tipo_conta  -- débito, Pix, boleto e despesa livre
  end
$$;
revoke execute on function public.tipo_conta_da_forma(public.forma_pagamento) from public, anon;
grant execute on function public.tipo_conta_da_forma(public.forma_pagamento) to authenticated;

alter table public.conta add unique (dono_id, id, tipo);

-- A conta principal continua tendo de ser corrente.
alter table public.usuario
  add column conta_principal_tipo public.tipo_conta generated always as ('corrente') stored,
  add foreign key (id, conta_principal_id, conta_principal_tipo) references public.conta (dono_id, id, tipo);

-- A fatura do cartão se paga por uma conta corrente.
alter table public.cartao
  add column conta_pagadora_tipo public.tipo_conta generated always as ('corrente') stored,
  add foreign key (dono_id, conta_pagadora_id, conta_pagadora_tipo) references public.conta (dono_id, id, tipo);

-- Despesa: o crédito aponta para o cartão (e para uma fatura dele); as outras
-- formas, para uma conta do tipo que a forma exige.
alter table public.despesa
  add column conta_tipo public.tipo_conta generated always as (public.tipo_conta_da_forma(forma)) stored,
  add foreign key (dono_id, conta_id, conta_tipo) references public.conta (dono_id, id, tipo),
  add foreign key (dono_id, cartao_id) references public.cartao (dono_id, id),
  add foreign key (dono_id, fatura_id, cartao_id) references public.fatura (dono_id, id, cartao_id),
  add check (forma = 'credito' or cartao_id is null),
  add check (forma <> 'credito' or conta_id is null),
  -- Só pode ficar sem conta ou cartão enquanto está prevista ou a pagar.
  add check (num_nonnulls(conta_id, cartao_id) = 1 or status in ('prevista', 'a_pagar'));

-- Conta fixa no crédito sempre tem cartão; nas outras formas, a conta vazia é
-- a principal do momento.
alter table public.conta_fixa
  add column conta_tipo public.tipo_conta generated always as (public.tipo_conta_da_forma(forma)) stored,
  add foreign key (dono_id, conta_id, conta_tipo) references public.conta (dono_id, id, tipo),
  add foreign key (dono_id, cartao_id) references public.cartao (dono_id, id),
  add check ((forma = 'credito') = (cartao_id is not null)),
  add check (forma <> 'credito' or conta_id is null);


-- -----------------------------------------------------------------------------
-- O que já existe: histórico e leitura das notificações no formato novo
-- -----------------------------------------------------------------------------
-- O desfazer grava de volta o "antes" do histórico na tabela de hoje, e a
-- caixa de entrada lê o que a leitura guardou. Os dois passam a usar os nomes
-- novos.

-- A leitura guardava `conta_do_cartao` (o dono do final, ou a conta achada
-- pela instituição do app) e `conta_id` (de onde o dinheiro sai, que no
-- crédito era o cartão). Agora: `cartao_id` quando o final é de um cartão de
-- crédito, e `conta_id` para a conta.
create function pg_temp.extraido_novo(e jsonb)
returns jsonb
language sql
as $$
  select case
    when e is null or jsonb_typeof(e) <> 'object' or not (e ? 'conta_do_cartao' or e ? 'conta_id') then e
    else (e - 'conta_do_cartao' - 'conta_id')
         || case when (e ->> 'conta_do_cartao')::uuid in (select id from cartoes_movidos)
                 then jsonb_build_object('cartao_id', e -> 'conta_do_cartao')
                 else '{}'::jsonb end
         || coalesce(
              case when e ? 'conta_id' and (e ->> 'conta_id')::uuid not in (select id from cartoes_movidos)
                   then jsonb_build_object('conta_id', e -> 'conta_id') end,
              case when e ? 'conta_do_cartao' and (e ->> 'conta_do_cartao')::uuid not in (select id from cartoes_movidos)
                   then jsonb_build_object('conta_id', e -> 'conta_do_cartao') end,
              '{}'::jsonb)
  end
$$;

-- Uma linha de despesa ou conta fixa no crédito: a conta vira cartão.
create function pg_temp.credito_no_cartao(l jsonb)
returns jsonb
language sql
as $$
  select case
    when l is null or l ->> 'forma' is distinct from 'credito' or l ->> 'conta_id' is null then l
    else (l - 'conta_id' - 'conta_tipo') || jsonb_build_object('conta_id', null, 'cartao_id', l -> 'conta_id')
  end
$$;

-- Uma linha de cartão, que era de conta.
create function pg_temp.linha_de_cartao(l jsonb)
returns jsonb
language sql
as $$
  select case when l is null then null
    else (l - 'tipo' - 'conta_pagadora_tipo' - 'arquivada') || jsonb_build_object('arquivado', l -> 'arquivada')
  end
$$;

-- Um final de cartão de crédito.
create function pg_temp.final_de_cartao(l jsonb)
returns jsonb
language sql
as $$
  select case
    when l is null or (l ->> 'conta_id')::uuid not in (select id from cartoes_movidos) then l
    else l || jsonb_build_object('conta_id', null, 'cartao_id', l -> 'conta_id')
  end
$$;

update public.notificacao n set extraido = pg_temp.extraido_novo(n.extraido)
 where n.extraido is distinct from pg_temp.extraido_novo(n.extraido);

update public.historico h
   set tabela = 'cartao', antes = pg_temp.linha_de_cartao(h.antes), depois = pg_temp.linha_de_cartao(h.depois)
 where h.tabela = 'conta' and h.registro_id in (select id from cartoes_movidos);

update public.historico h
   set antes = pg_temp.credito_no_cartao(h.antes), depois = pg_temp.credito_no_cartao(h.depois)
 where h.tabela in ('despesa', 'conta_fixa')
   and (h.antes ->> 'forma' = 'credito' or h.depois ->> 'forma' = 'credito');

update public.historico h
   set antes = pg_temp.final_de_cartao(h.antes), depois = pg_temp.final_de_cartao(h.depois)
 where h.tabela = 'cartao_final'
   and coalesce(h.antes, h.depois) ->> 'conta_id' is not null
   and (coalesce(h.antes, h.depois) ->> 'conta_id')::uuid in (select id from cartoes_movidos);

update public.historico h
   set antes = case when h.antes ? 'extraido'
                    then jsonb_set(h.antes, '{extraido}', coalesce(pg_temp.extraido_novo(h.antes -> 'extraido'), 'null'::jsonb))
                    else h.antes end,
       depois = case when h.depois ? 'extraido'
                     then jsonb_set(h.depois, '{extraido}', coalesce(pg_temp.extraido_novo(h.depois -> 'extraido'), 'null'::jsonb))
                     else h.depois end
 where h.tabela = 'notificacao';

alter table public.conta enable trigger historico;
alter table public.cartao_final enable trigger historico;
alter table public.despesa enable trigger historico;
alter table public.conta_fixa enable trigger historico;
alter table public.notificacao enable trigger historico;

drop table cartoes_movidos;


-- -----------------------------------------------------------------------------
-- Funções
-- -----------------------------------------------------------------------------

create or replace function public.conta_com_saldo(conta_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  -- Cartão de crédito não é conta: o dinheiro dele sai no pagamento da fatura.
  if not exists (select 1 from public.conta c where c.id = conta_com_saldo.conta_id) then
    raise exception 'Conta não encontrada' using errcode = 'P0002';
  end if;
end;
$function$;

create or replace function public.saldos()
 RETURNS TABLE(conta_id uuid, nome text, tipo tipo_conta, arquivada boolean, saldo numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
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
   group by c.id
  having not c.arquivada or coalesce(sum(l.valor), 0) <> 0
   order by c.nome
$function$;
revoke execute on function public.saldos() from public, anon;
grant execute on function public.saldos() to authenticated;

create or replace function public.criar_conta(
  nome           text,
  tipo           public.tipo_conta,
  instituicao_id uuid default null,
  saldo_inicial  numeric default null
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
  if criar_conta.tipo is null then
    raise exception 'Escolha o tipo da conta' using errcode = '22023';
  end if;

  insert into public.conta (nome, tipo, instituicao_id)
  values (trim(criar_conta.nome), criar_conta.tipo, criar_conta.instituicao_id)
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
revoke execute on function public.criar_conta(text, public.tipo_conta, uuid, numeric) from public, anon;
grant execute on function public.criar_conta(text, public.tipo_conta, uuid, numeric) to authenticated;

create or replace function public.fatura_da_compra(cartao_id uuid, data_compra date)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_dono           uuid;
  v_dia_fechamento smallint;
  v_dia_vencimento smallint;
  v_mes_fechamento date;  -- mês em que a fatura fecha (dia 1)
  v_mes date;             -- mês de referência, o do vencimento (dia 1)
  v_id uuid;
  v_fechamento date;
  v_vencimento date;
begin
  select c.dono_id, c.dia_fechamento, c.dia_vencimento into v_dono, v_dia_fechamento, v_dia_vencimento
    from public.cartao c
   where c.id = fatura_da_compra.cartao_id;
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

  insert into public.fatura (dono_id, cartao_id, mes_referencia, data_fechamento, vencimento)
  values (v_dono, fatura_da_compra.cartao_id, v_mes, v_fechamento, v_vencimento)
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
$function$;

create or replace function public.fatura_do_mes(cartao_id uuid, mes date)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
    from public.cartao c
   where c.id = fatura_do_mes.cartao_id;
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
$function$;

create or replace function public.faturas_a_pagar()
 RETURNS TABLE(fatura_id uuid, cartao_id uuid, cartao text, mes_referencia date, vencimento date, status status_fatura, total numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select f.id, c.id, c.nome, f.mes_referencia, f.vencimento, f.status, sum(d.valor)
    from public.fatura f
    join public.cartao c on c.id = f.cartao_id
    join public.despesa d on d.fatura_id = f.id
   where f.status <> 'paga'
   group by f.id, c.id
   order by f.vencimento, c.nome
$function$;

create or replace function public.acertar_pagamento(fatura_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
$function$;

create or replace function public.mover_despesa(despesa_id uuid, sentido text)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_despesa public.despesa;
  v_parcela public.despesa;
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
  select * into v_despesa from public.despesa d where d.id = mover_despesa.despesa_id for update;
  if not found then
    raise exception 'Despesa não encontrada' using errcode = 'P0002';
  end if;
  if v_despesa.forma <> 'credito' or v_despesa.fatura_id is null then
    raise exception 'Só compra no crédito muda de fatura' using errcode = '22023';
  end if;

  -- Compra à vista ou estorno: só ela. Parcela: ela e as seguintes.
  for v_parcela in
    select * from public.despesa d
     where d.id = v_despesa.id
        or (d.parcelamento_id = v_despesa.parcelamento_id and d.numero_parcela > v_despesa.numero_parcela)
     order by d.numero_parcela nulls first
       for update
  loop
    select f.mes_referencia into v_mes from public.fatura f where f.id = v_parcela.fatura_id;
    v_alvo := public.fatura_do_mes(
      v_parcela.cartao_id,
      (v_mes + case mover_despesa.sentido when 'anterior' then interval '-1 month' else interval '1 month' end)::date);
    select f.status into v_status_alvo from public.fatura f where f.id = v_alvo;

    update public.despesa d
       set fatura_id = v_alvo,
           status = case when v_status_alvo = 'paga' then 'paga'::public.status_despesa
                         else 'na_fatura'::public.status_despesa end
     where d.id = v_parcela.id;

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
$function$;

drop function if exists public.salvar_despesa(uuid, numeric, date, public.forma_pagamento, uuid, uuid, text, text, date);
create or replace function public.salvar_despesa(despesa_id uuid, valor numeric, data_compra date, forma forma_pagamento, conta_id uuid DEFAULT NULL::uuid, cartao_id uuid DEFAULT NULL::uuid, categoria_id uuid DEFAULT NULL::uuid, descricao text DEFAULT NULL::text, estabelecimento text DEFAULT NULL::text, pago_em date DEFAULT NULL::date)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_atual public.despesa;
  v_conta uuid := salvar_despesa.conta_id;
  v_cartao uuid;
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
  -- Crédito vai num cartão; as outras formas, numa conta.
  if salvar_despesa.forma = 'credito' and salvar_despesa.conta_id is not null then
    raise exception 'Compra no crédito vai num cartão, não numa conta' using errcode = '22023';
  end if;
  if salvar_despesa.forma <> 'credito' and salvar_despesa.cartao_id is not null then
    raise exception 'Só compra no crédito vai num cartão' using errcode = '22023';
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
      v_cartao := salvar_despesa.cartao_id;
      if v_cartao is null then
        raise exception 'Escolha o cartão' using errcode = '22023';
      end if;
      -- Mesmo cartão e mesma data: a fatura fica, porque ela pode ter sido
      -- trocada à mão quando o banco fez diferente (regra 6).
      if v_atual.forma = 'credito' and v_atual.status <> 'prevista' and v_atual.cartao_id = v_cartao
         and v_atual.data_compra = salvar_despesa.data_compra then
        v_fatura := v_atual.fatura_id;
      else
        v_fatura := public.fatura_da_compra(v_cartao, salvar_despesa.data_compra);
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
    insert into public.despesa
      (valor, data_compra, categoria_id, descricao, estabelecimento, forma, conta_id, cartao_id, status, fatura_id)
    values
      (salvar_despesa.valor, salvar_despesa.data_compra, salvar_despesa.categoria_id, v_descricao,
       v_estabelecimento, salvar_despesa.forma, v_conta, v_cartao, v_status, v_fatura)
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
           cartao_id = v_cartao,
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
$function$;
revoke execute on function public.salvar_despesa(uuid, numeric, date, public.forma_pagamento, uuid, uuid, uuid, text, text, date) from public, anon;
grant execute on function public.salvar_despesa(uuid, numeric, date, public.forma_pagamento, uuid, uuid, uuid, text, text, date) to authenticated;

create or replace function public.salvar_estorno(estorno_id uuid, despesa_id uuid, valor numeric, data date, descricao text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
      v_fatura := public.fatura_da_compra(v_original.cartao_id, salvar_estorno.data);
    end if;
    select f.status into v_status_fatura from public.fatura f where f.id = v_fatura;
    v_status := case when v_status_fatura = 'paga' then 'paga'::public.status_despesa
                     else 'na_fatura'::public.status_despesa end;
  else
    v_status := 'paga';
  end if;

  if v_atual.id is null then
    insert into public.despesa
      (valor, data_compra, categoria_id, descricao, estabelecimento, forma, conta_id, cartao_id, status, fatura_id, estorno_de)
    values
      (-salvar_estorno.valor, salvar_estorno.data, v_original.categoria_id, v_descricao, v_original.estabelecimento,
       v_original.forma, v_original.conta_id, v_original.cartao_id, v_status, v_fatura, v_original.id)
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
$function$;

create or replace function public.salvar_parcelamento(parcelamento_id uuid, valor_total numeric, num_parcelas integer, data_compra date, cartao_id uuid, categoria_id uuid DEFAULT NULL::uuid, descricao text DEFAULT NULL::text, estabelecimento text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_atual public.parcelamento;
  v_total numeric := round(salvar_parcelamento.valor_total, 2);
  v_descricao text := nullif(trim(salvar_parcelamento.descricao), '');
  v_estabelecimento text := nullif(trim(salvar_parcelamento.estabelecimento), '');
  v_categoria_atual uuid;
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
    select * into v_atual from public.parcelamento p
     where p.id = salvar_parcelamento.parcelamento_id for update;
    if not found then
      raise exception 'Compra parcelada não encontrada' using errcode = 'P0002';
    end if;
    perform 1 from public.despesa d where d.parcelamento_id = v_atual.id for update;
    select coalesce(array_agg(distinct d.fatura_id), '{}') into v_faturas
      from public.despesa d where d.parcelamento_id = v_atual.id;
    select d.categoria_id into v_categoria_atual
      from public.despesa d where d.parcelamento_id = v_atual.id and d.numero_parcela = 1;
    v_refazer := (v_total, salvar_parcelamento.num_parcelas, salvar_parcelamento.data_compra, salvar_parcelamento.cartao_id)
                 is distinct from (v_atual.valor_total, v_atual.num_parcelas::integer, v_atual.data_compra, v_atual.cartao_id);
  end if;

  if not v_refazer then
    -- Só o que mudou na compra vale para todas as parcelas: o ajuste feito
    -- numa parcela fica, a menos que você mude o mesmo campo na compra.
    v_id := v_atual.id;
    update public.parcelamento p
       set descricao = v_descricao,
           estabelecimento = v_estabelecimento
     where p.id = v_id
       and (p.descricao, p.estabelecimento) is distinct from (v_descricao, v_estabelecimento);
    if v_descricao is distinct from v_atual.descricao then
      update public.despesa d set descricao = v_descricao where d.parcelamento_id = v_id;
    end if;
    if v_estabelecimento is distinct from v_atual.estabelecimento then
      update public.despesa d set estabelecimento = v_estabelecimento where d.parcelamento_id = v_id;
    end if;
    if salvar_parcelamento.categoria_id is distinct from v_categoria_atual then
      update public.despesa d set categoria_id = salvar_parcelamento.categoria_id where d.parcelamento_id = v_id;
    end if;
    return v_id;
  end if;

  -- Mesmo cartão e mesma data: a parcela 1 fica na fatura em que está, porque
  -- ela pode ter sido movida quando o banco fez diferente (regra 6).
  if v_atual.id is not null and v_atual.cartao_id = salvar_parcelamento.cartao_id
     and v_atual.data_compra = salvar_parcelamento.data_compra then
    select d.fatura_id into v_ancora
      from public.despesa d where d.parcelamento_id = v_atual.id and d.numero_parcela = 1;
  else
    v_ancora := public.fatura_da_compra(salvar_parcelamento.cartao_id, salvar_parcelamento.data_compra);
  end if;
  select f.mes_referencia into v_mes from public.fatura f where f.id = v_ancora;

  if v_atual.id is null then
    insert into public.parcelamento (cartao_id, valor_total, num_parcelas, data_compra, descricao, estabelecimento)
    values (salvar_parcelamento.cartao_id, v_total, salvar_parcelamento.num_parcelas,
            salvar_parcelamento.data_compra, v_descricao, v_estabelecimento)
    returning id into v_id;
  else
    v_id := v_atual.id;
    update public.parcelamento p
       set cartao_id = salvar_parcelamento.cartao_id,
           valor_total = v_total,
           num_parcelas = salvar_parcelamento.num_parcelas,
           data_compra = salvar_parcelamento.data_compra,
           descricao = v_descricao,
           estabelecimento = v_estabelecimento
     where p.id = v_id;
    delete from public.despesa d
     where d.parcelamento_id = v_id and d.numero_parcela > salvar_parcelamento.num_parcelas;
  end if;

  -- Partes iguais; os centavos que sobram vão na 1ª parcela.
  v_base := trunc(v_total / salvar_parcelamento.num_parcelas, 2);
  for v_k in 1..salvar_parcelamento.num_parcelas loop
    v_valor := case when v_k = 1 then v_total - v_base * (salvar_parcelamento.num_parcelas - 1) else v_base end;
    v_fatura := case when v_k = 1 then v_ancora
                     else public.fatura_do_mes(salvar_parcelamento.cartao_id, (v_mes + make_interval(months => v_k - 1))::date) end;
    select f.status into v_status_fatura from public.fatura f where f.id = v_fatura;

    update public.despesa d
       set valor = v_valor,
           data_compra = salvar_parcelamento.data_compra,
           categoria_id = salvar_parcelamento.categoria_id,
           descricao = v_descricao,
           estabelecimento = v_estabelecimento,
           cartao_id = salvar_parcelamento.cartao_id,
           fatura_id = v_fatura,
           status = case when v_status_fatura = 'paga' then 'paga'::public.status_despesa
                         else 'na_fatura'::public.status_despesa end
     where d.parcelamento_id = v_id and d.numero_parcela = v_k;
    if not found then
      insert into public.despesa
        (valor, data_compra, categoria_id, descricao, estabelecimento, forma, cartao_id, status, fatura_id,
         parcelamento_id, numero_parcela)
      values
        (v_valor, salvar_parcelamento.data_compra, salvar_parcelamento.categoria_id, v_descricao, v_estabelecimento,
         'credito', salvar_parcelamento.cartao_id,
         case when v_status_fatura = 'paga' then 'paga'::public.status_despesa
              else 'na_fatura'::public.status_despesa end,
         v_fatura, v_id, v_k);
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
$function$;

drop function if exists public.salvar_conta_fixa(uuid, text, public.direcao, numeric, integer, uuid, public.forma_pagamento, uuid, boolean);
create or replace function public.salvar_conta_fixa(conta_fixa_id uuid, nome text, direcao direcao, valor_estimado numeric, dia_vencimento integer, categoria_id uuid, forma forma_pagamento DEFAULT NULL::forma_pagamento, conta_id uuid DEFAULT NULL::uuid, cartao_id uuid DEFAULT NULL::uuid, ativa boolean DEFAULT true)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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

  if salvar_conta_fixa.cartao_id is not null
     and not exists (select 1 from public.cartao c where c.id = salvar_conta_fixa.cartao_id) then
    raise exception 'Cartão não encontrado' using errcode = 'P0002';
  end if;
  if salvar_conta_fixa.direcao = 'saida' then
    if v_forma is null or v_forma = 'nenhuma' then
      raise exception 'Escolha a forma de pagamento' using errcode = '22023';
    end if;
    if v_forma = 'credito' then
      if salvar_conta_fixa.cartao_id is null then
        raise exception 'Escolha o cartão' using errcode = '22023';
      end if;
      if salvar_conta_fixa.conta_id is not null then
        raise exception 'Compra no crédito vai num cartão, não numa conta' using errcode = '22023';
      end if;
    else
      if salvar_conta_fixa.cartao_id is not null then
        raise exception 'Só compra no crédito vai num cartão' using errcode = '22023';
      end if;
      if v_tipo_conta is null and v_forma in ('beneficio', 'dinheiro') then
        raise exception 'Escolha a conta' using errcode = '22023';
      end if;
      if v_tipo_conta is not null and v_tipo_conta <> public.tipo_conta_da_forma(v_forma) then
        raise exception 'A conta não combina com a forma de pagamento' using errcode = '22023';
      end if;
    end if;
  else
    if salvar_conta_fixa.cartao_id is not null then
      raise exception 'Cartão de crédito não recebe entrada' using errcode = '22023';
    end if;
    v_forma := case v_tipo_conta
      when 'beneficio' then 'beneficio'::public.forma_pagamento
      when 'dinheiro' then 'dinheiro'::public.forma_pagamento
      else 'pix'::public.forma_pagamento
    end;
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
           cartao_id = salvar_conta_fixa.cartao_id,
           ativa = v_ativa
     where c.id = v_id
       and (c.nome, c.valor_estimado, c.dia_vencimento, c.categoria_id, c.forma, c.conta_id, c.cartao_id, c.ativa)
           is distinct from (v_nome, salvar_conta_fixa.valor_estimado, salvar_conta_fixa.dia_vencimento::smallint,
                             salvar_conta_fixa.categoria_id, v_forma, salvar_conta_fixa.conta_id,
                             salvar_conta_fixa.cartao_id, v_ativa);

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
             conta_id = salvar_conta_fixa.conta_id,
             cartao_id = salvar_conta_fixa.cartao_id
       where d.conta_fixa_id = v_id and d.status = 'prevista'
         and (d.valor, d.data_compra, d.categoria_id, d.descricao, d.forma, d.conta_id, d.cartao_id)
             is distinct from (salvar_conta_fixa.valor_estimado,
                               public.vencimento_no_mes(salvar_conta_fixa.dia_vencimento, d.mes_conta_fixa),
                               salvar_conta_fixa.categoria_id, v_nome, v_forma, salvar_conta_fixa.conta_id,
                               salvar_conta_fixa.cartao_id);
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
    insert into public.conta_fixa
      (nome, direcao, valor_estimado, dia_vencimento, categoria_id, forma, conta_id, cartao_id, ativa)
    values (v_nome, salvar_conta_fixa.direcao, salvar_conta_fixa.valor_estimado, salvar_conta_fixa.dia_vencimento,
            salvar_conta_fixa.categoria_id, v_forma, salvar_conta_fixa.conta_id, salvar_conta_fixa.cartao_id, v_ativa)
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
$function$;
revoke execute on function public.salvar_conta_fixa(uuid, text, public.direcao, numeric, integer, uuid, public.forma_pagamento, uuid, uuid, boolean) from public, anon;
grant execute on function public.salvar_conta_fixa(uuid, text, public.direcao, numeric, integer, uuid, public.forma_pagamento, uuid, uuid, boolean) to authenticated;

create or replace function public.gerar_prevista(conta_fixa_id uuid, mes date)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
      (dono_id, valor, data_compra, categoria_id, descricao, forma, conta_id, cartao_id, status, conta_fixa_id, mes_conta_fixa)
    values
      (v_fixa.dono_id, v_fixa.valor_estimado, v_data, v_fixa.categoria_id, v_fixa.nome, v_fixa.forma,
       v_fixa.conta_id, v_fixa.cartao_id, 'prevista', v_fixa.id, gerar_prevista.mes)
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
$function$;

create or replace function public.aplicar_leitura(notificacao_id uuid, leitura jsonb)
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
  v_cartao      public.cartao;  -- cartão de crédito, pelo final ou pela instituição do app
  v_do_final    public.conta;   -- conta dona do final lido (o cartão de débito dela)
  v_conta       public.conta;   -- conta de onde o dinheiro sai, fora do crédito
  v_onde        text;           -- nome do cartão (crédito) ou da conta
  v_app         text;
  v_instituicao uuid;
  v_prevista    record;
  v_fatura      uuid;
  v_despesa     uuid;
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
  if (v_leitura ->> 'forma') in ('credito', 'debito', 'beneficio') then
    v_forma := (v_leitura ->> 'forma')::public.forma_pagamento;
    v_rotulo := case v_forma when 'credito' then 'crédito' when 'debito' then 'débito' else 'benefício' end;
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

    -- O cartão pelo final (regra 32): um cartão de crédito ou o cartão de
    -- débito de uma conta.
    if v_final is not null then
      select array_agg(distinct f.cartao_id) filter (where f.cartao_id is not null),
             array_agg(distinct f.conta_id) filter (where f.conta_id is not null)
        into v_cartoes, v_contas
        from public.cartao_final f
        left join public.cartao k on k.id = f.cartao_id
        left join public.conta c on c.id = f.conta_id
       where f.dono_id = n.dono_id and f.final = v_final and not coalesce(k.arquivado, c.arquivada);
      if v_cartoes is null and v_contas is null then
        v_motivo := format('Nenhum cartão com final %s. Cadastre o final em Contas e cartões.', v_final);
        exit ler;
      end if;
      if coalesce(cardinality(v_cartoes), 0) + coalesce(cardinality(v_contas), 0) > 1 then
        v_motivo := format('O final %s está em mais de um cartão.', v_final);
        exit ler;
      end if;
      select * into v_cartao from public.cartao k where k.id = v_cartoes[1];
      select * into v_do_final from public.conta c where c.id = v_contas[1];
    end if;
    -- O Google Wallet não diz se foi débito ou crédito: nunca lança.
    if v_carteira then
      if v_cartao.id is null and v_do_final.id is null then
        v_motivo := 'O Google Wallet não diz o final do cartão.';
      else
        v_motivo := 'O Google Wallet não diz se foi débito ou crédito: fica em dúvida até a notificação do banco chegar.';
      end if;
      exit ler;
    end if;

    if v_forma is null then
      v_motivo := 'Não deu para saber a forma de pagamento.';
      exit ler;
    end if;

    if v_final is null then
      -- Sem final, como no iFood: vale a instituição do app de origem.
      select a.nome, a.instituicao_id into v_app, v_instituicao
        from public.app_origem a
       where a.dono_id = n.dono_id and a.id = n.app_origem_id;
      if v_instituicao is null then
        v_motivo := format('Ligue o app %s a uma instituição em Contas e cartões.', coalesce(v_app, n.pacote_android));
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
    elsif v_forma = 'credito' then
      -- O final é de uma conta: o cartão de débito dela não compra no crédito.
      if v_cartao.id is null then
        v_motivo := format('O final %s é de %s, que não serve para compra no %s.', v_final, v_do_final.nome, v_rotulo);
        exit ler;
      end if;
    elsif v_do_final.id is not null then
      if v_do_final.tipo <> public.tipo_conta_da_forma(v_forma) then
        v_motivo := format('O final %s é de %s, que não serve para compra no %s.', v_final, v_do_final.nome, v_rotulo);
        exit ler;
      end if;
      v_conta := v_do_final;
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
    else
      v_motivo := format('O final %s é de %s, que não serve para compra no %s.', v_final, v_cartao.nome, v_rotulo);
      exit ler;
    end if;

    v_onde := case when v_forma = 'credito' then v_cartao.nome else v_conta.nome end;
    -- Conta fixa ainda prevista neste cartão ou nesta conta e neste mês: pode
    -- ser ela (regra 19).
    select d.id, f.nome into v_prevista
      from public.despesa d
      join public.conta_fixa f on f.id = d.conta_fixa_id
     where d.dono_id = n.dono_id and d.status = 'prevista'
       and case when v_forma = 'credito' then d.cartao_id = v_cartao.id else d.conta_id = v_conta.id end
       and d.mes_conta_fixa = date_trunc('month', v_data)::date
     order by d.data_compra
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

  -- O cartão de crédito lido e a conta (de onde o dinheiro sai ou dona do
  -- final): a caixa de entrada preenche o lançamento com eles, e a duplicata
  -- do Google Wallet se acha por eles.
  if v_cartao.id is not null then
    v_extraido := v_extraido || jsonb_build_object('cartao_id', v_cartao.id);
  end if;
  if coalesce(v_conta.id, v_do_final.id) is not null then
    v_extraido := v_extraido || jsonb_build_object('conta_id', coalesce(v_conta.id, v_do_final.id));
  end if;

  if v_motivo is not null then
    -- Filtro 3: dúvida, com o que foi lido.
    update public.notificacao x
       set lida_em = now(), leitura_pedido_id = null, extraido = v_extraido, motivo = v_motivo
     where x.id = n.id;
  else
    -- Filtro 2: caso claro, entra nas somas como "não auditada".
    insert into public.despesa (dono_id, valor, data_compra, estabelecimento, forma, conta_id, cartao_id, status, fatura_id)
    values (n.dono_id, v_valor, v_data, v_estab, v_forma, v_conta.id,
            case when v_forma = 'credito' then v_cartao.id end,  -- no débito da regra 33, o cartão só deu o final
            case when v_forma = 'credito' then 'na_fatura'::public.status_despesa else 'paga'::public.status_despesa end,
            v_fatura)
    returning id into v_despesa;
    if v_forma <> 'credito' then
      insert into public.movimento (dono_id, tipo, valor, data, conta_id, despesa_id, descricao)
      values (n.dono_id, 'saida', v_valor, v_data, v_conta.id, v_despesa, v_estab);
    end if;

    update public.notificacao x
       set lida_em = now(), leitura_pedido_id = null, extraido = v_extraido,
           classificacao = 'transacao', status = 'aprovada', decidido_por = 'regra',
           motivo = format('Compra no %s em %s, a única conta possível (filtro 2).', v_rotulo, v_onde),
           decidido_em = now(), despesa_id = v_despesa
     where x.id = n.id;
  end if;

  perform public.ligar_duplicata(n.id);
end;
$function$;

create or replace function public.ligar_duplicata(notificacao_id uuid)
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
         decidido_em = now(), duplicata_de = v_banco.id, despesa_id = v_banco.despesa_id
   where x.id = v_wallets[1];
  return v_banco.id;
end;
$function$;

drop function if exists public.lancar_da_notificacao(uuid, numeric, date, public.forma_pagamento, uuid, uuid, text, text, date, uuid, text);
create or replace function public.lancar_da_notificacao(notificacao_id uuid, valor numeric, data_compra date, forma forma_pagamento, conta_id uuid DEFAULT NULL::uuid, cartao_id uuid DEFAULT NULL::uuid, categoria_id uuid DEFAULT NULL::uuid, descricao text DEFAULT NULL::text, estabelecimento text DEFAULT NULL::text, pago_em date DEFAULT NULL::date, prevista_id uuid DEFAULT NULL::uuid, motivo text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  n         public.notificacao;
  v_motivo  text := nullif(trim(lancar_da_notificacao.motivo), '');
  v_despesa uuid;
begin
  select * into n from public.notificacao x where x.id = lancar_da_notificacao.notificacao_id for update;
  if not found then
    raise exception 'Notificação não encontrada' using errcode = 'P0002';
  end if;
  if n.status <> 'nova' then
    raise exception 'Esta notificação já foi decidida' using errcode = '22023';
  end if;
  if lancar_da_notificacao.prevista_id is not null
     and not exists (select 1 from public.despesa d
                      where d.id = lancar_da_notificacao.prevista_id and d.status = 'prevista') then
    raise exception 'A conta fixa prevista não está mais pendente' using errcode = '22023';
  end if;

  perform set_config('app.motivo', coalesce(v_motivo, ''), true);
  v_despesa := public.salvar_despesa(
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
         decidido_em = now(), despesa_id = v_despesa, lida_em = coalesce(x.lida_em, now()), leitura_pedido_id = null
   where x.id = n.id;
  -- As duplicatas dela apontam para a mesma despesa.
  update public.notificacao x
     set despesa_id = v_despesa
   where x.duplicata_de = n.id and x.despesa_id is distinct from v_despesa;
  return v_despesa;
end;
$function$;
revoke execute on function public.lancar_da_notificacao(uuid, numeric, date, public.forma_pagamento, uuid, uuid, uuid, text, text, date, uuid, text) from public, anon;
grant execute on function public.lancar_da_notificacao(uuid, numeric, date, public.forma_pagamento, uuid, uuid, uuid, text, text, date, uuid, text) to authenticated;

create or replace function public.bloqueio_do_desfazer(historico_id bigint)
 RETURNS text
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  v_hora    timestamptz;
  v_dono    uuid;
  v_min     bigint;
  v_ids     bigint[];
  v_autor   public.autor;
  v_tabelas text[];
  v_tabela  text;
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
  if 'dispositivo' = any (v_tabelas) then
    return 'Pareamento ou revogação do celular não se desfaz por aqui.';
  end if;
  if not v_tabelas <@ array['instituicao', 'app_origem', 'conta', 'cartao', 'cartao_final', 'categoria', 'fatura',
                            'parcelamento', 'conta_fixa', 'despesa', 'movimento', 'notificacao', 'meta',
                            'usuario'] then
    return 'Esta operação não se desfaz por aqui.';
  end if;

  if exists (select 1 from public.historico u where u.desfaz = any (v_ids)) then
    return 'Já foi desfeita.';
  end if;

  -- Algo do que a operação gravou mudou depois.
  select h.tabela into v_tabela
    from public.historico g
    join public.historico h
      on h.dono_id = v_dono and h.tabela = g.tabela and h.registro_id = g.registro_id
     and h.id > v_min and h.feito_em <> v_hora
   where g.id = any (v_ids)
   order by h.id
   limit 1;
  if found then
    return case v_tabela
      when 'despesa' then 'A despesa'
      when 'movimento' then 'O movimento'
      when 'fatura' then 'A fatura'
      when 'parcelamento' then 'A compra parcelada'
      when 'conta_fixa' then 'A conta fixa'
      when 'conta' then 'A conta'
      when 'cartao' then 'O cartão'
      when 'categoria' then 'A categoria'
      when 'cartao_final' then 'O final do cartão'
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
   cross join lateral unnest(array['estorno_de', 'fatura_id', 'parcelamento_id', 'despesa_id']) as c (coluna)
   where h.dono_id = v_dono and h.id > v_min and h.feito_em <> v_hora
     and h.tabela in ('despesa', 'movimento')
     and (h.depois ->> c.coluna)::uuid in (select g.registro_id from public.historico g where g.id = any (v_ids))
   order by h.id
   limit 1;
  if found then
    return case v_coluna
      when 'estorno_de' then 'Um estorno feito depois se apoia nesta compra.'
      when 'fatura_id' then 'Uma compra ou um pagamento feito depois está na mesma fatura.'
      when 'parcelamento_id' then 'Uma parcela desta compra mudou depois.'
      else 'Um movimento feito depois se apoia nesta despesa.'
    end || ' Desfaça antes o que veio depois.';
  end if;

  -- O lugar para onde algo voltaria mudou depois: a fatura, a compra parcelada
  -- ou a compra original de um registro que a operação alterou ou apagou.
  select h.tabela into v_tabela
    from public.historico g
   cross join lateral (values ('estorno_de', 'despesa'), ('fatura_id', 'fatura'),
                              ('parcelamento_id', 'parcelamento'), ('despesa_id', 'despesa')) as c (coluna, tabela)
    join public.historico h
      on h.dono_id = v_dono and h.tabela = c.tabela and h.registro_id = (g.antes ->> c.coluna)::uuid
     and h.id > v_min and h.feito_em <> v_hora
   where g.id = any (v_ids) and g.antes is not null
   order by h.id
   limit 1;
  if found then
    return case v_tabela
      when 'fatura' then 'A fatura'
      when 'parcelamento' then 'A compra parcelada'
      else 'A compra'
    end || ' para onde isto voltaria mudou depois. Desfaça antes a mudança mais recente.';
  end if;

  return null;
end;
$function$;

create or replace function public.desfazer_operacao(historico_id bigint, motivo text DEFAULT NULL::text)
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
       and h.tabela in ('instituicao', 'app_origem', 'conta', 'cartao', 'cartao_final', 'categoria', 'fatura',
                        'parcelamento', 'conta_fixa', 'despesa', 'movimento', 'notificacao', 'meta', 'usuario')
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
