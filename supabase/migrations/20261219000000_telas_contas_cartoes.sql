-- =============================================================================
-- Telas próprias de Contas e Cartões (schema aprovado em 2026-12-19).
--
--   * Conta é corrente, poupança ou dinheiro. O tipo benefício deixa de existir:
--     cada saldo de benefício vira uma conta corrente própria, e a compra com o
--     cartão dele é débito. A forma de pagamento Benefício também sai.
--   * A poupança não é forma de pagamento de nenhuma compra: não pode ser a
--     conta padrão, não paga fatura e só tem saída por transferência.
--   * Conta corrente tem cheque especial; o disponível é saldo + cheque especial.
--   * Cartão tem limite e bandeira opcionais; um dos finais é o do cartão físico.
--   * O saldo inicial é o ajuste marcado da conta, editável e com desfazer.
--   * A troca de tipo da conta fica bloqueada quando algo depende do tipo, e a
--     conta padrão ou a que paga um cartão não se arquiva.
-- =============================================================================

-- A conversão do benefício e as marcas novas não são escritas de ninguém: ficam
-- fora do histórico, que é acertado no fim para o desfazer continuar valendo.
alter table public.movimento disable trigger historico;
alter table public.notificacao disable trigger historico;

-- -----------------------------------------------------------------------------
-- Troca dos dois tipos. Antes saem as colunas calculadas, as chaves e as
-- restrições que usam os tipos antigos; depois voltam iguais, com os novos.
-- -----------------------------------------------------------------------------

alter table public.usuario drop constraint usuario_id_conta_principal_id_conta_principal_tipo_fkey;
alter table public.cartao drop constraint cartao_dono_id_conta_pagadora_id_conta_pagadora_tipo_fkey;
alter table public.despesa drop constraint despesa_dono_id_conta_id_conta_tipo_fkey;
alter table public.conta_fixa drop constraint conta_fixa_dono_id_conta_id_conta_tipo_fkey;
alter table public.conta drop constraint conta_dono_id_id_tipo_key;

alter table public.usuario drop column conta_principal_tipo;
alter table public.cartao drop column conta_pagadora_tipo;
alter table public.despesa drop column conta_tipo;
alter table public.conta_fixa drop column conta_tipo;

alter table public.conta_fixa drop constraint conta_fixa_check;
alter table public.conta_fixa drop constraint conta_fixa_check1;
alter table public.conta_fixa drop constraint conta_fixa_check2;
alter table public.despesa drop constraint despesa_check2;
alter table public.despesa drop constraint despesa_check3;
alter table public.despesa drop constraint despesa_check4;
alter table public.despesa drop constraint despesa_check5;
alter table public.despesa drop constraint despesa_check7;
alter table public.despesa drop constraint despesa_check9;

-- As funções com os tipos na assinatura voltam na seção de funções.
drop function public.tipo_conta_da_forma(public.forma_pagamento);
drop function public.saldos();
drop function public.criar_conta(text, public.tipo_conta, uuid, numeric);
drop function public.salvar_despesa(uuid, numeric, date, public.forma_pagamento, uuid, uuid, uuid, text, text, date);
drop function public.salvar_conta_fixa(uuid, text, public.direcao, numeric, integer, uuid, public.forma_pagamento, uuid, uuid, boolean);
drop function public.lancar_da_notificacao(uuid, numeric, date, public.forma_pagamento, uuid, uuid, uuid, text, text, date, uuid, text);

alter type public.forma_pagamento rename to forma_pagamento_antiga;
create type public.forma_pagamento as enum ('debito', 'pix', 'boleto', 'credito', 'dinheiro', 'nenhuma');
-- A compra com o cartão do benefício vira débito na conta dele.
alter table public.despesa alter column forma type public.forma_pagamento
  using (case forma::text when 'beneficio' then 'debito' else forma::text end)::public.forma_pagamento;
alter table public.conta_fixa alter column forma type public.forma_pagamento
  using (case forma::text when 'beneficio' then 'debito' else forma::text end)::public.forma_pagamento;
drop type public.forma_pagamento_antiga;

alter type public.tipo_conta rename to tipo_conta_antigo;
create type public.tipo_conta as enum ('corrente', 'poupanca', 'dinheiro');
-- Cada saldo de benefício continua uma conta própria, agora corrente.
alter table public.conta alter column tipo type public.tipo_conta
  using (case tipo::text when 'beneficio' then 'corrente' else tipo::text end)::public.tipo_conta;
drop type public.tipo_conta_antigo;

-- A conta de cada forma. A poupança não aparece: nenhuma compra sai dela.
create function public.tipo_conta_da_forma(f public.forma_pagamento)
returns public.tipo_conta
language sql
immutable
set search_path = ''
as $$
  select case f
    when 'credito'  then null::public.tipo_conta
    when 'dinheiro' then 'dinheiro'::public.tipo_conta
    else 'corrente'::public.tipo_conta  -- débito, Pix, boleto e despesa livre
  end
$$;
revoke execute on function public.tipo_conta_da_forma(public.forma_pagamento) from public, anon;
grant execute on function public.tipo_conta_da_forma(public.forma_pagamento) to authenticated;

alter table public.conta add unique (dono_id, id, tipo);

alter table public.usuario
  add column conta_principal_tipo public.tipo_conta generated always as ('corrente'::public.tipo_conta) stored,
  add constraint usuario_id_conta_principal_id_conta_principal_tipo_fkey
    foreign key (id, conta_principal_id, conta_principal_tipo) references public.conta (dono_id, id, tipo);
alter table public.cartao
  add column conta_pagadora_tipo public.tipo_conta generated always as ('corrente'::public.tipo_conta) stored,
  add constraint cartao_dono_id_conta_pagadora_id_conta_pagadora_tipo_fkey
    foreign key (dono_id, conta_pagadora_id, conta_pagadora_tipo) references public.conta (dono_id, id, tipo);
alter table public.despesa
  add column conta_tipo public.tipo_conta generated always as (public.tipo_conta_da_forma(forma)) stored,
  add constraint despesa_dono_id_conta_id_conta_tipo_fkey
    foreign key (dono_id, conta_id, conta_tipo) references public.conta (dono_id, id, tipo);
-- A entrada fixa cai em qualquer conta, poupança inclusive: o tipo só se
-- confere na saída, e a chave simples garante que a conta é do dono.
alter table public.conta_fixa
  add column conta_tipo public.tipo_conta
    generated always as (case when direcao = 'saida' then public.tipo_conta_da_forma(forma) end) stored,
  add constraint conta_fixa_dono_id_conta_id_conta_tipo_fkey
    foreign key (dono_id, conta_id, conta_tipo) references public.conta (dono_id, id, tipo),
  add constraint conta_fixa_dono_id_conta_id_fkey
    foreign key (dono_id, conta_id) references public.conta (dono_id, id);

alter table public.conta_fixa add constraint conta_fixa_check CHECK (((direcao = 'saida'::public.direcao) OR (forma <> ALL (ARRAY['credito'::public.forma_pagamento, 'boleto'::public.forma_pagamento]))));
alter table public.conta_fixa add constraint conta_fixa_check1 CHECK (((forma = 'credito'::public.forma_pagamento) = (cartao_id IS NOT NULL)));
alter table public.conta_fixa add constraint conta_fixa_check2 CHECK (((forma <> 'credito'::public.forma_pagamento) OR (conta_id IS NULL)));
alter table public.despesa add constraint despesa_check2 CHECK (((forma = 'credito'::public.forma_pagamento) OR (status <> 'na_fatura'::public.status_despesa)));
alter table public.despesa add constraint despesa_check3 CHECK (((forma <> 'credito'::public.forma_pagamento) OR (status = ANY (ARRAY['prevista'::public.status_despesa, 'na_fatura'::public.status_despesa, 'paga'::public.status_despesa]))));
alter table public.despesa add constraint despesa_check4 CHECK ((((forma = 'credito'::public.forma_pagamento) AND (status <> 'prevista'::public.status_despesa)) = (fatura_id IS NOT NULL)));
alter table public.despesa add constraint despesa_check5 CHECK (((forma = 'credito'::public.forma_pagamento) OR (cartao_id IS NULL)));
alter table public.despesa add constraint despesa_check7 CHECK (((parcelamento_id IS NULL) OR (forma = 'credito'::public.forma_pagamento)));
alter table public.despesa add constraint despesa_check9 CHECK (((forma <> 'credito'::public.forma_pagamento) OR (conta_id IS NULL)));

-- -----------------------------------------------------------------------------
-- Colunas novas
-- -----------------------------------------------------------------------------

-- Quanto o banco deixa a corrente ficar negativa. As outras contas não têm.
alter table public.conta
  add column cheque_especial numeric(14,2) not null default 0,
  add constraint conta_cheque_especial_check check (cheque_especial >= 0),
  add constraint conta_cheque_especial_tipo_check check (tipo = 'corrente' or cheque_especial = 0);
comment on column public.conta.cheque_especial is
  'Quanto o banco deixa a conta corrente ficar negativa. O disponível é o saldo mais o cheque especial.';

create type public.bandeira_cartao as enum ('visa', 'mastercard', 'elo', 'amex', 'hipercard', 'outra');

alter table public.cartao
  add column limite numeric(14,2),
  add column bandeira public.bandeira_cartao,
  add constraint cartao_limite_check check (limite > 0);
comment on column public.cartao.limite is
  'Opcional. O limite disponível desconta tudo o que está em fatura sem pagar, parcelas futuras incluídas.';

-- O final do cartão físico. Os outros finais (virtual, adicional) são extras.
alter table public.cartao_final
  add column fisico boolean not null default false,
  add constraint cartao_final_fisico_check check (not fisico or cartao_id is not null);
create unique index cartao_final_um_fisico on public.cartao_final (cartao_id) where fisico;

-- O ajuste que é o saldo inicial da conta: no máximo um, editável.
alter table public.movimento
  add column saldo_inicial boolean not null default false,
  add constraint movimento_saldo_inicial_check check (not saldo_inicial or tipo = 'ajuste');
create unique index movimento_um_saldo_inicial on public.movimento (conta_id) where saldo_inicial;
comment on column public.movimento.saldo_inicial is
  'Marca o ajuste que é o saldo inicial da conta. Só muda por definir_saldo_inicial.';

-- O saldo inicial que já existe é o ajuste que o cadastro da conta gravou.
update public.movimento m
   set saldo_inicial = true
 where m.id in (
   select distinct on (x.conta_id) x.id
     from public.movimento x
    where x.tipo = 'ajuste' and x.motivo = 'Saldo inicial informado no cadastro da conta'
    order by x.conta_id, x.criado_em, x.id
 );

-- -----------------------------------------------------------------------------
-- O que já foi gravado: leitura das notificações e histórico
-- -----------------------------------------------------------------------------

update public.notificacao
   set extraido = jsonb_set(extraido, '{forma}', '"debito"')
 where extraido ->> 'forma' = 'beneficio';

-- O desfazer reaplica o "antes" pelo tipo de hoje, e ao refazer uma exclusão
-- grava todas as colunas: o histórico ganha os valores novos.
create function pg_temp.trocar(j jsonb, chave text, de text, para text)
returns jsonb language sql immutable as $$
  select case when j ->> chave = de then jsonb_set(j, array[chave], to_jsonb(para)) else j end
$$;

update public.historico h
   set antes = pg_temp.trocar(h.antes, 'tipo', 'beneficio', 'corrente')
               || case when h.antes ? 'cheque_especial' then '{}'::jsonb else '{"cheque_especial": 0}'::jsonb end,
       depois = pg_temp.trocar(h.depois, 'tipo', 'beneficio', 'corrente')
                || case when h.depois ? 'cheque_especial' then '{}'::jsonb else '{"cheque_especial": 0}'::jsonb end
 where h.tabela = 'conta';

update public.historico h
   set antes = pg_temp.trocar(pg_temp.trocar(h.antes, 'forma', 'beneficio', 'debito'), 'conta_tipo', 'beneficio', 'corrente'),
       depois = pg_temp.trocar(pg_temp.trocar(h.depois, 'forma', 'beneficio', 'debito'), 'conta_tipo', 'beneficio', 'corrente')
 where h.tabela in ('despesa', 'conta_fixa')
   and (h.antes ->> 'forma' = 'beneficio' or h.depois ->> 'forma' = 'beneficio');

update public.historico h
   set antes = case when h.antes ? 'fisico' or h.antes is null then h.antes else h.antes || '{"fisico": false}' end,
       depois = case when h.depois ? 'fisico' or h.depois is null then h.depois else h.depois || '{"fisico": false}' end
 where h.tabela = 'cartao_final';

update public.historico h
   set antes = case when h.antes ? 'saldo_inicial' or h.antes is null then h.antes
                    else h.antes || jsonb_build_object('saldo_inicial', exists (select 1 from public.movimento m where m.id = h.registro_id and m.saldo_inicial)) end,
       depois = case when h.depois ? 'saldo_inicial' or h.depois is null then h.depois
                     else h.depois || jsonb_build_object('saldo_inicial', exists (select 1 from public.movimento m where m.id = h.registro_id and m.saldo_inicial)) end
 where h.tabela = 'movimento';

update public.historico h
   set antes = case when h.antes -> 'extraido' ->> 'forma' = 'beneficio' then jsonb_set(h.antes, '{extraido,forma}', '"debito"') else h.antes end,
       depois = case when h.depois -> 'extraido' ->> 'forma' = 'beneficio' then jsonb_set(h.depois, '{extraido,forma}', '"debito"') else h.depois end
 where h.tabela = 'notificacao';

alter table public.movimento enable trigger historico;
alter table public.notificacao enable trigger historico;

-- -----------------------------------------------------------------------------
-- O que depende do tipo da conta, e quem não se arquiva
-- -----------------------------------------------------------------------------

create function public.conferir_mudanca_da_conta()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_cartao text;
  v_padrao boolean := exists (select 1 from public.usuario u where u.conta_principal_id = old.id);
begin
  if new.tipo is distinct from old.tipo then
    if exists (select 1 from public.despesa d where d.conta_id = old.id) then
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
$$;
revoke execute on function public.conferir_mudanca_da_conta() from public, anon, authenticated;

create trigger conferir_mudanca before update on public.conta
  for each row execute function public.conferir_mudanca_da_conta();


-- =============================================================================
-- Funções
-- =============================================================================

-- O saldo de hoje de cada conta, com o cheque especial e o disponível.
create function public.saldos()
returns table (conta_id uuid, nome text, tipo public.tipo_conta, arquivada boolean, saldo numeric,
               cheque_especial numeric, disponivel numeric)
language sql
stable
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
  select c.id, c.nome, c.tipo, c.arquivada, coalesce(sum(l.valor), 0), c.cheque_especial,
         coalesce(sum(l.valor), 0) + c.cheque_especial
    from public.conta c
    left join lancamentos l on l.conta = c.id
   group by c.id
  having not c.arquivada or coalesce(sum(l.valor), 0) <> 0
   order by c.nome
$$;
revoke execute on function public.saldos() from public, anon;
grant execute on function public.saldos() to authenticated;

-- O saldo inicial é o ajuste marcado da conta. Valor diferente de zero cria ou
-- altera o ajuste; zero (ou vazio) apaga. O ajuste novo leva a data em que a
-- conta foi criada, para ficar antes de tudo o que foi lançado nela.
create function public.definir_saldo_inicial(conta_id uuid, valor numeric)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_conta public.conta;
  v_ajuste public.movimento;
  v_valor numeric := round(coalesce(definir_saldo_inicial.valor, 0), 2);
begin
  select * into v_conta from public.conta c where c.id = definir_saldo_inicial.conta_id;
  if not found then
    raise exception 'Conta não encontrada' using errcode = 'P0002';
  end if;

  select * into v_ajuste from public.movimento m where m.conta_id = v_conta.id and m.saldo_inicial;
  if v_ajuste.id is null then
    if v_valor <> 0 then
      insert into public.movimento (tipo, valor, data, conta_id, descricao, motivo, saldo_inicial)
      values ('ajuste', v_valor, (v_conta.criado_em at time zone 'America/Sao_Paulo')::date, v_conta.id,
              'Saldo inicial', 'Saldo inicial informado no cadastro da conta', true);
    end if;
  elsif v_valor = 0 then
    delete from public.movimento m where m.id = v_ajuste.id;
  elsif v_ajuste.valor <> v_valor then
    update public.movimento m set valor = v_valor where m.id = v_ajuste.id;
  end if;
end;
$$;
revoke execute on function public.definir_saldo_inicial(uuid, numeric) from public, anon;
grant execute on function public.definir_saldo_inicial(uuid, numeric) to authenticated;

create function public.criar_conta(
  nome text,
  tipo public.tipo_conta,
  instituicao_id uuid default null,
  saldo_inicial numeric default null,
  cheque_especial numeric default 0,
  padrao boolean default false
)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_id uuid;
  -- Só a corrente tem cheque especial.
  v_cheque numeric := case when criar_conta.tipo = 'corrente' then coalesce(criar_conta.cheque_especial, 0) else 0 end;
begin
  if nullif(trim(criar_conta.nome), '') is null then
    raise exception 'Dê um nome à conta' using errcode = '22023';
  end if;
  if criar_conta.tipo is null then
    raise exception 'Escolha o tipo da conta' using errcode = '22023';
  end if;
  if v_cheque < 0 then
    raise exception 'O cheque especial não pode ser negativo' using errcode = '22023';
  end if;
  if coalesce(criar_conta.padrao, false) and criar_conta.tipo <> 'corrente' then
    raise exception 'Só a conta corrente pode ser a padrão' using errcode = '22023';
  end if;

  insert into public.conta (nome, tipo, instituicao_id, cheque_especial)
  values (
    trim(criar_conta.nome),
    criar_conta.tipo,
    -- Dinheiro em espécie não tem banco.
    case when criar_conta.tipo = 'dinheiro' then null else criar_conta.instituicao_id end,
    v_cheque
  )
  returning id into v_id;

  perform public.definir_saldo_inicial(v_id, criar_conta.saldo_inicial);

  -- A primeira corrente vira a padrão (a conta principal do usuário). Depois,
  -- só quando a pessoa marca.
  if criar_conta.tipo = 'corrente' then
    update public.usuario u
       set conta_principal_id = v_id
     where u.id = (select auth.uid())
       and (u.conta_principal_id is null or coalesce(criar_conta.padrao, false));
  end if;

  return v_id;
end;
$$;
revoke execute on function public.criar_conta(text, public.tipo_conta, uuid, numeric, numeric, boolean) from public, anon;
grant execute on function public.criar_conta(text, public.tipo_conta, uuid, numeric, numeric, boolean) to authenticated;

-- A tela de edição grava tudo numa operação só, que se desfaz junto. Saldo
-- inicial vazio mantém o que está; zero apaga. Desmarcar a padrão não existe:
-- marca-se outra.
create function public.editar_conta(
  conta_id uuid,
  nome text,
  tipo public.tipo_conta,
  instituicao_id uuid default null,
  cheque_especial numeric default 0,
  saldo_inicial numeric default null,
  padrao boolean default false
)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_conta public.conta;
  v_nome text := nullif(trim(editar_conta.nome), '');
  -- Sair da corrente zera o cheque especial.
  v_cheque numeric := case when editar_conta.tipo = 'corrente' then coalesce(editar_conta.cheque_especial, 0) else 0 end;
  v_instituicao uuid := case when editar_conta.tipo = 'dinheiro' then null else editar_conta.instituicao_id end;
begin
  select * into v_conta from public.conta c where c.id = editar_conta.conta_id for update;
  if not found then
    raise exception 'Conta não encontrada' using errcode = 'P0002';
  end if;
  if v_nome is null then
    raise exception 'Dê um nome à conta' using errcode = '22023';
  end if;
  if editar_conta.tipo is null then
    raise exception 'Escolha o tipo da conta' using errcode = '22023';
  end if;
  if v_cheque < 0 then
    raise exception 'O cheque especial não pode ser negativo' using errcode = '22023';
  end if;
  if coalesce(editar_conta.padrao, false) then
    if editar_conta.tipo <> 'corrente' then
      raise exception 'Só a conta corrente pode ser a padrão' using errcode = '22023';
    end if;
    if v_conta.arquivada then
      raise exception 'Conta arquivada não pode ser a padrão' using errcode = '22023';
    end if;
  end if;

  -- O gatilho conferir_mudanca confere a troca de tipo.
  update public.conta c
     set nome = v_nome, tipo = editar_conta.tipo, instituicao_id = v_instituicao, cheque_especial = v_cheque
   where c.id = v_conta.id
     and (c.nome, c.tipo, c.instituicao_id, c.cheque_especial)
         is distinct from (v_nome, editar_conta.tipo, v_instituicao, v_cheque);

  if editar_conta.saldo_inicial is not null then
    perform public.definir_saldo_inicial(v_conta.id, editar_conta.saldo_inicial);
  end if;

  if coalesce(editar_conta.padrao, false) then
    update public.usuario u
       set conta_principal_id = v_conta.id
     where u.id = (select auth.uid()) and u.conta_principal_id is distinct from v_conta.id;
  end if;
end;
$$;
revoke execute on function public.editar_conta(uuid, text, public.tipo_conta, uuid, numeric, numeric, boolean) from public, anon;
grant execute on function public.editar_conta(uuid, text, public.tipo_conta, uuid, numeric, numeric, boolean) to authenticated;

-- Cria (cartao_id vazio) ou edita um cartão, com o final do cartão físico,
-- numa operação só. Mudar os dias vale para as faturas que ainda vão nascer:
-- cada fatura já criada guarda as próprias datas.
create function public.salvar_cartao(
  cartao_id uuid,
  nome text,
  dia_fechamento integer,
  dia_vencimento integer,
  instituicao_id uuid default null,
  bandeira public.bandeira_cartao default null,
  limite numeric default null,
  conta_pagadora_id uuid default null,
  final text default null
)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_id uuid;
  v_nome text := nullif(trim(salvar_cartao.nome), '');
  v_final text := nullif(trim(salvar_cartao.final), '');
  v_fisico public.cartao_final;
begin
  if v_nome is null then
    raise exception 'Dê um nome ao cartão' using errcode = '22023';
  end if;
  if salvar_cartao.dia_fechamento is null or salvar_cartao.dia_fechamento not between 1 and 31
     or salvar_cartao.dia_vencimento is null or salvar_cartao.dia_vencimento not between 1 and 31 then
    raise exception 'Informe os dias de fechamento e de vencimento, de 1 a 31' using errcode = '22023';
  end if;
  if salvar_cartao.limite is not null and salvar_cartao.limite <= 0 then
    raise exception 'O limite precisa ser maior que zero' using errcode = '22023';
  end if;
  if v_final is not null and v_final !~ '^[0-9]{4}$' then
    raise exception 'O final tem 4 dígitos, como aparece na notificação' using errcode = '22023';
  end if;

  if salvar_cartao.cartao_id is null then
    insert into public.cartao (nome, instituicao_id, bandeira, limite, dia_fechamento, dia_vencimento, conta_pagadora_id)
    values (v_nome, salvar_cartao.instituicao_id, salvar_cartao.bandeira, salvar_cartao.limite,
            salvar_cartao.dia_fechamento, salvar_cartao.dia_vencimento, salvar_cartao.conta_pagadora_id)
    returning id into v_id;
  else
    select k.id into v_id from public.cartao k where k.id = salvar_cartao.cartao_id for update;
    if not found then
      raise exception 'Cartão não encontrado' using errcode = 'P0002';
    end if;
    update public.cartao k
       set nome = v_nome, instituicao_id = salvar_cartao.instituicao_id, bandeira = salvar_cartao.bandeira,
           limite = salvar_cartao.limite, dia_fechamento = salvar_cartao.dia_fechamento,
           dia_vencimento = salvar_cartao.dia_vencimento, conta_pagadora_id = salvar_cartao.conta_pagadora_id
     where k.id = v_id
       and (k.nome, k.instituicao_id, k.bandeira, k.limite, k.dia_fechamento, k.dia_vencimento, k.conta_pagadora_id)
           is distinct from (v_nome, salvar_cartao.instituicao_id, salvar_cartao.bandeira, salvar_cartao.limite,
                             salvar_cartao.dia_fechamento::smallint, salvar_cartao.dia_vencimento::smallint,
                             salvar_cartao.conta_pagadora_id);
  end if;

  -- O final do cartão físico. Se ele já estava entre os extras, vira o físico;
  -- o físico anterior fica como extra.
  select * into v_fisico from public.cartao_final f where f.cartao_id = v_id and f.fisico;
  if v_final is null then
    if v_fisico.id is not null then
      delete from public.cartao_final f where f.id = v_fisico.id;
    end if;
  elsif v_fisico.id is null or v_fisico.final <> v_final then
    if exists (select 1 from public.cartao_final f where f.cartao_id = v_id and f.final = v_final) then
      update public.cartao_final f set fisico = false where f.id = v_fisico.id;
      update public.cartao_final f set fisico = true where f.cartao_id = v_id and f.final = v_final;
    elsif v_fisico.id is not null then
      update public.cartao_final f set final = v_final where f.id = v_fisico.id;
    else
      insert into public.cartao_final (cartao_id, final, fisico) values (v_id, v_final, true);
    end if;
  end if;

  return v_id;
end;
$$;
revoke execute on function public.salvar_cartao(uuid, text, integer, integer, uuid, public.bandeira_cartao, numeric, uuid, text) from public, anon;
grant execute on function public.salvar_cartao(uuid, text, integer, integer, uuid, public.bandeira_cartao, numeric, uuid, text) to authenticated;

-- O limite de cada cartão e o que está tomando ele: tudo o que está em fatura
-- sem pagar, com as parcelas futuras (que já nascem nas faturas dos meses
-- seguintes). O mesmo total de faturas_a_pagar. Sem limite, sem disponível.
create function public.limites_dos_cartoes()
returns table (cartao_id uuid, nome text, limite numeric, em_aberto numeric, disponivel numeric)
language sql
stable
set search_path = ''
as $$
  select k.id, k.nome, k.limite, coalesce(sum(d.valor), 0), k.limite - coalesce(sum(d.valor), 0)
    from public.cartao k
    left join public.fatura f on f.cartao_id = k.id and f.status <> 'paga'
    left join public.despesa d on d.fatura_id = f.id
   group by k.id
   order by k.nome
$$;
revoke execute on function public.limites_dos_cartoes() from public, anon;
grant execute on function public.limites_dos_cartoes() to authenticated;


-- Funções que saíram por causa da troca dos tipos voltam iguais, sem o benefício.

CREATE OR REPLACE FUNCTION public.salvar_despesa(despesa_id uuid, valor numeric, data_compra date, forma forma_pagamento, conta_id uuid DEFAULT NULL::uuid, cartao_id uuid DEFAULT NULL::uuid, categoria_id uuid DEFAULT NULL::uuid, descricao text DEFAULT NULL::text, estabelecimento text DEFAULT NULL::text, pago_em date DEFAULT NULL::date)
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
        raise exception 'Cadastre uma conta corrente antes: a despesa sem forma sai da conta padrão'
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

CREATE OR REPLACE FUNCTION public.lancar_da_notificacao(notificacao_id uuid, valor numeric, data_compra date, forma forma_pagamento, conta_id uuid DEFAULT NULL::uuid, cartao_id uuid DEFAULT NULL::uuid, categoria_id uuid DEFAULT NULL::uuid, descricao text DEFAULT NULL::text, estabelecimento text DEFAULT NULL::text, pago_em date DEFAULT NULL::date, prevista_id uuid DEFAULT NULL::uuid, motivo text DEFAULT NULL::text)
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

CREATE OR REPLACE FUNCTION public.salvar_conta_fixa(conta_fixa_id uuid, nome text, direcao direcao, valor_estimado numeric, dia_vencimento integer, categoria_id uuid, forma forma_pagamento DEFAULT NULL::forma_pagamento, conta_id uuid DEFAULT NULL::uuid, cartao_id uuid DEFAULT NULL::uuid, ativa boolean DEFAULT true)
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
      if v_tipo_conta is null and v_forma = 'dinheiro' then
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
    -- A entrada cai em qualquer conta, poupança inclusive.
    v_forma := case v_tipo_conta
      when 'dinheiro' then 'dinheiro'::public.forma_pagamento
      else 'pix'::public.forma_pagamento
    end;
    if salvar_conta_fixa.conta_id is null
       and (select u.conta_principal_id from public.usuario u where u.id = (select auth.uid())) is null then
      raise exception 'Marque uma conta padrão ou escolha a conta que recebe' using errcode = '22023';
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
        v_motivo := format('Nenhum cartão com final %s. Cadastre o final em Cartões, ou em Contas se for do débito.', v_final);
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

CREATE OR REPLACE FUNCTION public.gerar_prevista(conta_fixa_id uuid, mes date)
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
$function$;

CREATE OR REPLACE FUNCTION public.salvar_movimento(movimento_id uuid, tipo tipo_movimento, valor numeric, data date, conta_id uuid, conta_destino_id uuid DEFAULT NULL::uuid, categoria_id uuid DEFAULT NULL::uuid, descricao text DEFAULT NULL::text, motivo text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
$function$;
