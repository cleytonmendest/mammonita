-- Cor fixa de categorias, contas e cartões (issue #33). Até aqui a cor era
-- calculada na hora pelo nome e mudava quando outro item da lista entrava,
-- saía ou mudava de nome. Agora cada um guarda a sua, escolhida no cadastro.
-- As 14 cores são as do design system: as 8 de antes e 6 novas.

create domain public.cor_marcador as text
  check (value in ('sky', 'violet', 'orange', 'emerald', 'pink', 'amber', 'teal', 'indigo',
                   'lime', 'cyan', 'fuchsia', 'rose', 'yellow', 'blue'));

comment on domain public.cor_marcador is
  'Cor do marcador de categoria, conta ou cartão. A lista é a mesma de lib/cores.ts.';

-- A cor do nome, a mesma conta de corDoNome em lib/cores.ts: soma de cada
-- letra, vezes 31, em 32 bits, entre as seis primeiras cores.
create function public.cor_do_nome(nome text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_soma bigint := 0;
  v_codigo integer;
  v_cores constant text[] := array['sky', 'violet', 'orange', 'emerald', 'pink', 'amber'];
begin
  for i in 1 .. char_length(coalesce(cor_do_nome.nome, '')) loop
    v_codigo := ascii(substr(cor_do_nome.nome, i, 1));
    -- O JavaScript conta em UTF-16: fora do plano básico (emoji), vale a
    -- primeira metade do par.
    if v_codigo > 65535 then
      v_codigo := ((v_codigo - 65536) >> 10) + 55296;
    end if;
    v_soma := (v_soma * 31 + v_codigo) % 4294967296;
  end loop;
  return v_cores[(v_soma % 6) + 1];
end;
$$;

-- A cor sugerida, a mesma de sugerirCor em lib/cores.ts: a cor do nome, ou,
-- se ela já estiver em uso na lista, a primeira livre na ordem das 14. Com as
-- 14 em uso, volta à cor do nome.
create function public.cor_sugerida(nome text, usadas text[])
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when public.cor_do_nome(nome) <> all (coalesce(usadas, '{}')) then public.cor_do_nome(nome)
    else coalesce(
      (select c.cor
         from unnest(array['sky', 'violet', 'orange', 'emerald', 'pink', 'amber', 'teal', 'indigo',
                           'lime', 'cyan', 'fuchsia', 'rose', 'yellow', 'blue']) with ordinality as c (cor, ordem)
        where c.cor <> all (coalesce(usadas, '{}'))
        order by c.ordem
        limit 1),
      public.cor_do_nome(nome))
  end
$$;

revoke execute on function public.cor_do_nome(text), public.cor_sugerida(text, text[])
  from public, anon, authenticated;

alter table public.categoria add column cor public.cor_marcador;
alter table public.conta add column cor public.cor_marcador;
alter table public.cartao add column cor public.cor_marcador;

comment on column public.categoria.cor is 'Cor do marcador, sem repetir entre as categorias do mesmo tipo enquanto houver cor livre.';
comment on column public.conta.cor is 'Cor do marcador, sem repetir entre as contas enquanto houver cor livre.';
comment on column public.cartao.cor is 'Cor do marcador, sem repetir entre os cartões enquanto houver cor livre.';

-- Cada item fica com a cor que a tela mostrava, e só quem repetia cor muda.
-- Primeiro, a cor de antes, calculada como a tela calculava: em ordem
-- alfabética dentro de cada lista (categorias de gasto, categorias de entrada,
-- contas, cartões), quem encontrava a cor do nome ocupada pegava a primeira
-- livre entre as 8; "Sem categoria" ocupava uma cor na lista de gastos. Depois,
-- quem divide a cor com alguém que vem antes na lista pega a primeira das 14
-- que ninguém da lista usa. "Sem categoria" passa a ser cinza e fica de fora.
-- A cópia não é uma operação sua: fica fora do histórico.
alter table public.categoria disable trigger historico;
alter table public.conta disable trigger historico;
alter table public.cartao disable trigger historico;

do $$
declare
  r record;
  v_lista text;
  v_usadas text[];
  v_cor text;
  v_oito constant text[] := array['sky', 'violet', 'orange', 'emerald', 'pink', 'amber', 'teal', 'indigo'];
begin
  create temporary table cor_de_antes (tabela text, id uuid, lista text, nome text, cor text) on commit drop;

  for r in
    select *
      from (select 'categoria' as tabela, k.id, k.dono_id::text || '/' || k.tipo::text as lista, k.nome
              from public.categoria k
            union all
            select 'categoria', null, d.dono_id::text || '/gasto', 'Sem categoria'
              from (select distinct k.dono_id from public.categoria k) as d
             where not exists (select 1 from public.categoria k
                                where k.dono_id = d.dono_id and k.tipo = 'gasto' and k.nome = 'Sem categoria')
            union all
            select 'conta', c.id, c.dono_id::text, c.nome from public.conta c
            union all
            select 'cartao', k.id, k.dono_id::text, k.nome from public.cartao k) as t
     order by t.tabela, t.lista, t.nome collate "pt-BR-x-icu"
  loop
    if v_lista is distinct from r.tabela || ':' || r.lista then
      v_lista := r.tabela || ':' || r.lista;
      v_usadas := '{}';
    end if;
    v_cor := public.cor_do_nome(r.nome);
    if v_cor = any (v_usadas) then
      v_cor := coalesce((select c from unnest(v_oito) with ordinality as o (c, i)
                          where c <> all (v_usadas) order by i limit 1), v_cor);
    end if;
    v_usadas := v_usadas || v_cor;
    insert into cor_de_antes values (r.tabela, r.id, r.lista, r.nome, v_cor);
  end loop;

  delete from cor_de_antes where id is null;

  v_lista := null;
  for r in
    select a.*,
           -- As cores que ficam: a de quem é o primeiro da lista com ela.
           (select array_agg(distinct b.cor) from cor_de_antes b
             where b.tabela = a.tabela and b.lista = a.lista) as da_lista,
           exists (select 1 from cor_de_antes b
                    where b.tabela = a.tabela and b.lista = a.lista and b.cor = a.cor
                      and b.nome collate "pt-BR-x-icu" < a.nome collate "pt-BR-x-icu") as repete
      from cor_de_antes a
     order by a.tabela, a.lista, a.nome collate "pt-BR-x-icu"
  loop
    if v_lista is distinct from r.tabela || ':' || r.lista then
      v_lista := r.tabela || ':' || r.lista;
      v_usadas := r.da_lista;
    end if;
    v_cor := r.cor;
    if r.repete then
      v_cor := coalesce((select c from unnest(array['sky', 'violet', 'orange', 'emerald', 'pink', 'amber', 'teal', 'indigo',
                                                    'lime', 'cyan', 'fuchsia', 'rose', 'yellow', 'blue']) with ordinality as o (c, i)
                          where c <> all (v_usadas) order by i limit 1), r.cor);
      v_usadas := v_usadas || v_cor;
    end if;
    execute format('update public.%I set cor = $1 where id = $2', r.tabela) using v_cor, r.id;
  end loop;
end;
$$;

alter table public.categoria enable trigger historico;
alter table public.conta enable trigger historico;
alter table public.cartao enable trigger historico;

alter table public.categoria alter column cor set not null;
alter table public.conta alter column cor set not null;
alter table public.cartao alter column cor set not null;

-- Quem cadastra sem cor (a IA, o seed) recebe a sugerida. Roda como dono das
-- tabelas para chamar cor_sugerida; só lê a lista do próprio dono da linha.
create function public.sugerir_cor()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_usadas text[];
begin
  if new.cor is not null then
    return new;
  end if;
  if tg_table_name = 'categoria' then
    select coalesce(array_agg(k.cor::text), '{}') into v_usadas
      from public.categoria k
     where k.dono_id = new.dono_id and k.tipo = new.tipo;
  elsif tg_table_name = 'conta' then
    select coalesce(array_agg(c.cor::text), '{}') into v_usadas
      from public.conta c
     where c.dono_id = new.dono_id;
  else
    select coalesce(array_agg(k.cor::text), '{}') into v_usadas
      from public.cartao k
     where k.dono_id = new.dono_id;
  end if;
  new.cor := public.cor_sugerida(new.nome, v_usadas);
  return new;
end;
$$;
revoke execute on function public.sugerir_cor() from public, anon, authenticated;

create trigger sugerir_cor before insert on public.categoria
  for each row execute function public.sugerir_cor();
create trigger sugerir_cor before insert on public.conta
  for each row execute function public.sugerir_cor();
create trigger sugerir_cor before insert on public.cartao
  for each row execute function public.sugerir_cor();


-- -----------------------------------------------------------------------------
-- Conta e cartão gravam pela função, numa operação só: a cor entra nela.
-- Sem cor, o cadastro novo recebe a sugerida e a edição mantém a que está.
-- -----------------------------------------------------------------------------

drop function public.criar_conta(text, public.tipo_conta, uuid, numeric, numeric, boolean);
create function public.criar_conta(
  nome text,
  tipo public.tipo_conta,
  instituicao_id uuid default null,
  saldo_inicial numeric default null,
  cheque_especial numeric default 0,
  padrao boolean default false,
  cor public.cor_marcador default null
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

  insert into public.conta (nome, tipo, instituicao_id, cheque_especial, cor)
  values (
    trim(criar_conta.nome),
    criar_conta.tipo,
    -- Dinheiro em espécie não tem banco.
    case when criar_conta.tipo = 'dinheiro' then null else criar_conta.instituicao_id end,
    v_cheque,
    criar_conta.cor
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
revoke execute on function public.criar_conta(text, public.tipo_conta, uuid, numeric, numeric, boolean, public.cor_marcador) from public, anon;
grant execute on function public.criar_conta(text, public.tipo_conta, uuid, numeric, numeric, boolean, public.cor_marcador) to authenticated;

drop function public.editar_conta(uuid, text, public.tipo_conta, uuid, numeric, numeric, boolean);
create function public.editar_conta(
  conta_id uuid,
  nome text,
  tipo public.tipo_conta,
  instituicao_id uuid default null,
  cheque_especial numeric default 0,
  saldo_inicial numeric default null,
  padrao boolean default false,
  cor public.cor_marcador default null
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
  v_cor public.cor_marcador;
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
  v_cor := coalesce(editar_conta.cor, v_conta.cor);

  -- O gatilho conferir_mudanca confere a troca de tipo.
  update public.conta c
     set nome = v_nome, tipo = editar_conta.tipo, instituicao_id = v_instituicao, cheque_especial = v_cheque, cor = v_cor
   where c.id = v_conta.id
     and (c.nome, c.tipo, c.instituicao_id, c.cheque_especial, c.cor)
         is distinct from (v_nome, editar_conta.tipo, v_instituicao, v_cheque, v_cor);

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
revoke execute on function public.editar_conta(uuid, text, public.tipo_conta, uuid, numeric, numeric, boolean, public.cor_marcador) from public, anon;
grant execute on function public.editar_conta(uuid, text, public.tipo_conta, uuid, numeric, numeric, boolean, public.cor_marcador) to authenticated;

drop function public.salvar_cartao(uuid, text, integer, integer, uuid, public.bandeira_cartao, numeric, uuid, text[]);
create function public.salvar_cartao(
  cartao_id uuid,
  nome text,
  dia_fechamento integer,
  dia_vencimento integer,
  instituicao_id uuid default null,
  bandeira public.bandeira_cartao default null,
  limite numeric default null,
  conta_pagadora_id uuid default null,
  finais text[] default '{}',
  cor public.cor_marcador default null
)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_id uuid;
  v_nome text := nullif(trim(salvar_cartao.nome), '');
  v_finais text[];
  v_cor public.cor_marcador;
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

  -- Sem espaços e sem repetir, na ordem em que vieram.
  select coalesce(array_agg(f.final order by f.primeiro), '{}') into v_finais
    from (select trim(u.final) as final, min(u.ordem) as primeiro
            from unnest(coalesce(salvar_cartao.finais, '{}')) with ordinality as u (final, ordem)
           where trim(u.final) <> ''
           group by trim(u.final)) as f;
  if not public.finais_validos(v_finais) then
    raise exception 'Cada final tem 4 dígitos, como aparece na notificação' using errcode = '22023';
  end if;

  if salvar_cartao.cartao_id is null then
    insert into public.cartao (nome, instituicao_id, bandeira, limite, dia_fechamento, dia_vencimento, conta_pagadora_id, finais, cor)
    values (v_nome, salvar_cartao.instituicao_id, salvar_cartao.bandeira, salvar_cartao.limite,
            salvar_cartao.dia_fechamento, salvar_cartao.dia_vencimento, salvar_cartao.conta_pagadora_id, v_finais,
            salvar_cartao.cor)
    returning id into v_id;
  else
    select k.id, coalesce(salvar_cartao.cor, k.cor) into v_id, v_cor
      from public.cartao k where k.id = salvar_cartao.cartao_id for update;
    if not found then
      raise exception 'Cartão não encontrado' using errcode = 'P0002';
    end if;
    update public.cartao k
       set nome = v_nome, instituicao_id = salvar_cartao.instituicao_id, bandeira = salvar_cartao.bandeira,
           limite = salvar_cartao.limite, dia_fechamento = salvar_cartao.dia_fechamento,
           dia_vencimento = salvar_cartao.dia_vencimento, conta_pagadora_id = salvar_cartao.conta_pagadora_id,
           finais = v_finais, cor = v_cor
     where k.id = v_id
       and (k.nome, k.instituicao_id, k.bandeira, k.limite, k.dia_fechamento, k.dia_vencimento, k.conta_pagadora_id, k.finais, k.cor)
           is distinct from (v_nome, salvar_cartao.instituicao_id, salvar_cartao.bandeira, salvar_cartao.limite,
                             salvar_cartao.dia_fechamento::smallint, salvar_cartao.dia_vencimento::smallint,
                             salvar_cartao.conta_pagadora_id, v_finais, v_cor);
  end if;

  return v_id;
end;
$$;
revoke execute on function public.salvar_cartao(uuid, text, integer, integer, uuid, public.bandeira_cartao, numeric, uuid, text[], public.cor_marcador) from public, anon;
grant execute on function public.salvar_cartao(uuid, text, integer, integer, uuid, public.bandeira_cartao, numeric, uuid, text[], public.cor_marcador) to authenticated;
