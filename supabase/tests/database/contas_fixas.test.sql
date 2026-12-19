-- Testes das contas fixas e das previstas dos 12 meses à frente (regras 17 a 20). Rodam com `pnpm test:db`.
begin;
create extension if not exists pgtap with schema extensions;

-- Cartão de crédito para os testes: tabela própria, sem saldo.
create function pg_temp.cartao(nome text, fecha int, vence int, pagadora uuid default null,
                                instituicao uuid default null) returns uuid
language sql as $$
  insert into public.cartao (nome, dia_fechamento, dia_vencimento, conta_pagadora_id, instituicao_id)
  values (nome, fecha, vence, pagadora, instituicao) returning id
$$;
select plan(117);

-- O dia de hoje fica fixo em 10/01/2027 (só nesta transação).
create or replace function public.hoje() returns date language sql stable set search_path = ''
as $$ select '2027-01-10'::date $$;

create function pg_temp.entrar(sub text, aal text default 'aal2') returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub', sub, 'role', 'authenticated', 'aal', aal)::text, true);
  perform set_config('app.motivo', '', true);
end;
$$;

insert into auth.users (id, email, raw_user_meta_data) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'dono@teste', '{"nome":"Dono"}'),
  ('bbbbbbbb-0000-0000-0000-000000000002', 'familia@teste', '{"nome":"Familiar"}');

create temp table ids (nome text primary key, id uuid);
grant all on ids to authenticated;
create function pg_temp.id(n text) returns uuid language sql as $$ select id from ids where nome = n $$;
-- A despesa ou o movimento da conta fixa no mês.
create function pg_temp.despesa(fixa text, mes text) returns public.despesa language sql as $$
  select d from public.despesa d where d.conta_fixa_id = pg_temp.id(fixa) and d.mes_conta_fixa = mes::date
$$;
create function pg_temp.entrada(fixa text, mes text) returns public.movimento language sql as $$
  select m from public.movimento m where m.conta_fixa_id = pg_temp.id(fixa) and m.mes_conta_fixa = mes::date
$$;
create function pg_temp.gerada_ate(fixa text) returns date language sql as $$
  select c.gerada_ate from public.conta_fixa c where c.id = pg_temp.id(fixa)
$$;
create function pg_temp.fixa(n text) returns public.conta_fixa language sql as $$
  select c from public.conta_fixa c where c.id = pg_temp.id(n)
$$;
-- Os lançamentos de conta fixa dos usuários de teste (só como postgres).
create function pg_temp.total() returns bigint language sql as $$
  select (select count(*) from public.despesa d where d.conta_fixa_id is not null
            and d.dono_id in (select id from auth.users where email like '%@teste'))
       + (select count(*) from public.movimento m where m.conta_fixa_id is not null
            and m.dono_id in (select id from auth.users where email like '%@teste'))
$$;
create function pg_temp.lancamentos(fixa text) returns bigint language sql as $$
  select (select count(*) from public.despesa d where d.conta_fixa_id = pg_temp.id(fixa))
       + (select count(*) from public.movimento m where m.conta_fixa_id = pg_temp.id(fixa))
$$;

select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001');
set local role authenticated;
insert into ids values
  ('nubank', public.criar_conta('Nubank conta', 'corrente')),   -- vira a principal
  ('itau', public.criar_conta('Itaú conta', 'corrente')),
  ('vr', public.criar_conta('Reserva', 'poupanca')),
  ('latam', pg_temp.cartao('Latam', 25, 5));
insert into public.categoria (nome, tipo) values ('Casa', 'gasto'), ('Salário', 'entrada');
insert into ids select 'casa', id from public.categoria where nome = 'Casa';
insert into ids select 'salario', id from public.categoria where nome = 'Salário';


-- Cadastrar --------------------------------------------------------------------------
-- Hoje é 10/01: vencimento no dia 15 ainda não passou, então a de janeiro nasce,
-- e as previstas vão até dezembro.
insert into ids values
  ('aluguel', public.salvar_conta_fixa(null, ' Aluguel ', 'saida', 2000, 15, pg_temp.id('casa'), 'boleto'));
select is((select (d.valor, d.data_compra, d.descricao, d.forma, d.conta_id, d.status)::text from pg_temp.despesa('aluguel', '2027-01-01') d),
          (2000.00, '2027-01-15'::date, 'Aluguel', 'boleto', null::uuid, 'prevista')::text,
          'a saída cadastrada antes do vencimento já tem a prevista do mês, com o valor estimado e a data do vencimento');
select is(pg_temp.lancamentos('aluguel'), 12::bigint, 'nascem as previstas deste mês e dos 11 seguintes');
select is((select (d.valor, d.data_compra, d.status)::text from pg_temp.despesa('aluguel', '2027-12-01') d),
          (2000.00, '2027-12-15'::date, 'prevista')::text, 'a de dezembro, com o mesmo valor e o mesmo dia');
select is(pg_temp.gerada_ate('aluguel'), '2027-12-01'::date, 'a conta fixa guarda o último mês gerado');

-- Vencimento no dia 5 já passou: começa em fevereiro.
insert into ids values
  ('escola', public.salvar_conta_fixa(null, 'Escola', 'saida', 900, 5, pg_temp.id('casa'), 'pix', pg_temp.id('itau')));
select is((pg_temp.despesa('escola', '2027-01-01')).id, null, 'cadastrada depois do vencimento, não tem prevista neste mês');
select is(pg_temp.lancamentos('escola'), 11::bigint, 'e começa no mês seguinte, até dezembro');
select is(pg_temp.gerada_ate('escola'), '2027-12-01'::date, 'com o mesmo último mês gerado');

-- Entrada com a conta vazia entra na principal.
insert into ids values
  ('emprego', public.salvar_conta_fixa(null, 'Salário', 'entrada', 5000, 20, pg_temp.id('salario')));
select is((select (m.tipo, m.valor, m.data, m.conta_id, m.categoria_id, m.descricao, m.status)::text from pg_temp.entrada('emprego', '2027-01-01') m),
          ('entrada', 5000.00, '2027-01-20'::date, pg_temp.id('nubank'), pg_temp.id('salario'), 'Salário', 'prevista')::text,
          'a entrada gera um movimento de entrada previsto, na conta principal');
select is((select forma::text from public.conta_fixa where id = pg_temp.id('emprego')), 'pix',
          'a entrada guarda a forma só pelo tipo da conta que recebe');

-- Dia 31 no crédito: a data é o último dia do mês, e a prevista não tem fatura.
insert into ids values
  ('streaming', public.salvar_conta_fixa(null, 'Streaming', 'saida', 55.90, 31, pg_temp.id('casa'), 'credito', null, pg_temp.id('latam')));
select is((select (d.data_compra, d.forma, d.cartao_id, d.fatura_id)::text from pg_temp.despesa('streaming', '2027-01-01') d),
          ('2027-01-31'::date, 'credito', pg_temp.id('latam'), null::uuid)::text,
          'a prevista no crédito ainda não tem fatura');
select is((pg_temp.despesa('streaming', '2027-04-01')).data_compra, '2027-04-30'::date,
          'o dia 31 vira o último dia dos meses de 30 dias');

-- Com o último mês, as previstas param nele.
insert into ids values
  ('ferias', public.salvar_conta_fixa(null, 'Colônia de férias', 'saida', 400, 20, pg_temp.id('casa'), 'pix',
                                      null, null, true, '2027-03-15'));
select is(((pg_temp.fixa('ferias')).termina_em, pg_temp.gerada_ate('ferias'))::text, ('2027-03-01'::date, '2027-03-01'::date)::text,
          'o último mês fica no dia 1º, e a geração para nele');
select is(pg_temp.lancamentos('ferias'), 3::bigint, 'de janeiro a março');

-- Recusas do cadastro.
select throws_ok($$select public.salvar_conta_fixa(null, '  ', 'saida', 10, 1, pg_temp.id('casa'), 'pix')$$,
                 '22023', 'Informe o nome', 'sem nome');
select throws_ok($$select public.salvar_conta_fixa(null, 'X', 'saida', 0, 1, pg_temp.id('casa'), 'pix')$$,
                 '22023', 'O valor estimado precisa ser maior que zero', 'sem valor');
select throws_ok($$select public.salvar_conta_fixa(null, 'X', 'saida', 10, 32, pg_temp.id('casa'), 'pix')$$,
                 '22023', 'O dia do vencimento vai de 1 a 31', 'dia fora do mês');
select throws_ok($$select public.salvar_conta_fixa(null, 'X', 'saida', 10, 1, null, 'pix')$$,
                 '22023', 'Escolha a categoria', 'sem categoria');
select throws_ok($$select public.salvar_conta_fixa(null, 'X', 'saida', 10, 1, pg_temp.id('salario'), 'pix')$$,
                 '23503', null, 'saída com categoria de entrada');
select throws_ok($$select public.salvar_conta_fixa(null, 'X', 'saida', 10, 1, pg_temp.id('casa'), 'nenhuma')$$,
                 '22023', 'Escolha a forma de pagamento', 'saída sem forma');
select throws_ok($$select public.salvar_conta_fixa(null, 'X', 'saida', 10, 1, pg_temp.id('casa'), 'credito')$$,
                 '22023', 'Escolha o cartão', 'crédito sem cartão');
select throws_ok($$select public.salvar_conta_fixa(null, 'X', 'saida', 10, 1, pg_temp.id('casa'), 'dinheiro')$$,
                 '22023', 'Escolha a conta', 'dinheiro sem a conta');
select throws_ok($$select public.salvar_conta_fixa(null, 'X', 'saida', 10, 1, pg_temp.id('casa'), 'debito', pg_temp.id('vr'))$$,
                 '22023', 'A conta não combina com a forma de pagamento', 'a poupança não paga conta fixa');
select throws_ok($$select public.salvar_conta_fixa(null, 'X', 'saida', 10, 1, pg_temp.id('casa'), 'pix', null, pg_temp.id('latam'))$$,
                 '22023', 'Só compra no crédito vai num cartão', 'Pix pelo cartão');
select throws_ok($$select public.salvar_conta_fixa(null, 'X', 'saida', 10, 1, pg_temp.id('casa'), 'credito', pg_temp.id('nubank'), pg_temp.id('latam'))$$,
                 '22023', 'Compra no crédito vai num cartão, não numa conta', 'crédito numa conta');
select throws_ok($$select public.salvar_conta_fixa(null, 'X', 'entrada', 10, 1, pg_temp.id('salario'), null, null, pg_temp.id('latam'))$$,
                 '22023', 'Cartão de crédito não recebe entrada', 'entrada no cartão');
select throws_ok($$select public.salvar_conta_fixa(null, 'X', 'saida', 10, 1, pg_temp.id('casa'), 'pix', null, null, true, '2026-12-01')$$,
                 '22023', 'O último mês já passou', 'cadastro com o último mês no passado');


-- Confirmar ---------------------------------------------------------------------------
-- Salvar a prevista é confirmar: ela vira a despesa real, pela regra da forma.
select is(public.salvar_despesa((pg_temp.despesa('aluguel', '2027-01-01')).id, 2100, '2027-01-12', 'pix',
                                pg_temp.id('nubank'), null, pg_temp.id('casa'), 'Aluguel'),
          (pg_temp.despesa('aluguel', '2027-01-01')).id, 'a própria prevista vira o lançamento real');
select is((select (d.valor, d.data_compra, d.forma, d.conta_id, d.status, d.conta_fixa_id, d.mes_conta_fixa)::text from pg_temp.despesa('aluguel', '2027-01-01') d),
          (2100.00, '2027-01-12'::date, 'pix', pg_temp.id('nubank'), 'paga', pg_temp.id('aluguel'), '2027-01-01'::date)::text,
          'confirmada no Pix, fica paga e continua ligada à conta fixa e ao mês');
select is((select (m.tipo, m.valor, m.data, m.conta_id)::text from public.movimento m where m.despesa_id = (pg_temp.despesa('aluguel', '2027-01-01')).id),
          ('saida', 2100.00, '2027-01-12'::date, pg_temp.id('nubank'))::text,
          'e o dinheiro sai da conta no dia informado');

select lives_ok(format($$select public.salvar_despesa(%L, 55.90, '2027-01-08', 'credito', null, %L, %L, 'Streaming')$$,
                       (pg_temp.despesa('streaming', '2027-01-01')).id, pg_temp.id('latam'), pg_temp.id('casa')),
                'confirma a prevista no crédito');
select is((select (d.status, f.mes_referencia)::text from pg_temp.despesa('streaming', '2027-01-01') d join public.fatura f on f.id = d.fatura_id),
          ('na_fatura', '2027-02-01'::date)::text,
          'no crédito, entra na fatura pela data informada');

select lives_ok(format($$select public.salvar_movimento(%L, 'entrada', 5100, '2027-01-09', %L, null, %L, 'Salário')$$,
                       (pg_temp.entrada('emprego', '2027-01-01')).id, pg_temp.id('itau'), pg_temp.id('salario')),
                'confirma a entrada prevista');
select is((select (m.valor, m.data, m.conta_id, m.status, m.mes_conta_fixa)::text from pg_temp.entrada('emprego', '2027-01-01') m),
          (5100.00, '2027-01-09'::date, pg_temp.id('itau'), 'realizada', '2027-01-01'::date)::text,
          'a entrada vira realizada, na conta e no dia informados');
select throws_ok(format($$select public.salvar_movimento(%L, 'transferencia', 5100, '2027-01-09', %L, %L)$$,
                        (pg_temp.entrada('emprego', '2027-01-01')).id, pg_temp.id('itau'), pg_temp.id('nubank')),
                 '22023', 'Entrada de conta fixa continua entrada', 'a entrada de conta fixa não vira outro tipo');


-- Editar a prevista de um mês ---------------------------------------------------------
-- Só este mês: muda a prevista daquele mês e nada mais.
select lives_ok($$select public.editar_prevista(pg_temp.id('aluguel'), '2027-03-01', 'so_este', 'Aluguel', 2500, 20, pg_temp.id('casa'), 'boleto')$$,
                'muda só a prevista de março');
select is((select array_agg((d.valor, d.data_compra)::text order by d.mes_conta_fixa) from public.despesa d
            where d.conta_fixa_id = pg_temp.id('aluguel') and d.mes_conta_fixa in ('2027-03-01', '2027-04-01')),
          array[(2500.00, '2027-03-20'::date)::text, (2000.00, '2027-04-15'::date)::text],
          'março muda, abril fica com o valor e o dia da conta fixa');
select is(((pg_temp.fixa('aluguel')).valor_estimado, (pg_temp.fixa('aluguel')).dia_vencimento)::text, (2000.00, 15)::text,
          'a conta fixa não muda');
select throws_ok($$select public.editar_prevista(pg_temp.id('aluguel'), '2027-04-01', 'so_este', 'Aluguel da casa', 2000, 15, pg_temp.id('casa'), 'boleto')$$,
                 '22023', 'O nome vale para a conta fixa inteira: escolha este e os próximos ou todos',
                 'o nome não muda só num mês');
select throws_ok($$select public.editar_prevista(pg_temp.id('aluguel'), '2027-04-01', 'so_este', 'Aluguel', 2000, 15, pg_temp.id('casa'), 'credito')$$,
                 '22023', 'Escolha o cartão', 'a prevista de um mês segue as regras da forma');
select throws_ok($$select public.editar_prevista(pg_temp.id('aluguel'), '2027-04-01', 'so_este', 'Aluguel', 2000, 15, pg_temp.id('salario'), 'boleto')$$,
                 '23503', null, 'nem com a categoria de entrada');
select throws_ok($$select public.editar_prevista(pg_temp.id('aluguel'), '2027-01-01', 'so_este', 'Aluguel', 2000, 15, pg_temp.id('casa'), 'boleto')$$,
                 'P0002', 'Não há prevista pendente desta conta fixa neste mês', 'o confirmado não se edita por aqui');
select throws_ok($$select public.editar_prevista(pg_temp.id('aluguel'), '2027-04-01', 'sempre', 'Aluguel', 2000, 15, pg_temp.id('casa'), 'boleto')$$,
                 '22023', 'Escolha se a mudança vale só para este mês, para este e os próximos ou para todos',
                 'sem alcance conhecido');

-- Este e os próximos: muda a conta fixa e as previstas de maio em diante.
select lives_ok($$select public.editar_prevista(pg_temp.id('aluguel'), '2027-05-01', 'este_e_proximos', 'Aluguel novo', 2300, 10, pg_temp.id('casa'), 'boleto')$$,
                'muda maio e os próximos');
select is(((pg_temp.fixa('aluguel')).nome, (pg_temp.fixa('aluguel')).valor_estimado, (pg_temp.fixa('aluguel')).dia_vencimento)::text,
          ('Aluguel novo', 2300.00, 10)::text, 'a conta fixa muda');
select is((select count(*) from public.despesa d where d.conta_fixa_id = pg_temp.id('aluguel') and d.mes_conta_fixa >= '2027-05-01'
             and d.valor = 2300 and extract(day from d.data_compra) = 10 and d.descricao = 'Aluguel novo'),
          8::bigint, 'as previstas de maio a dezembro acompanham');
select is((select array_agg((d.valor, d.data_compra)::text order by d.mes_conta_fixa) from public.despesa d
            where d.conta_fixa_id = pg_temp.id('aluguel') and d.mes_conta_fixa in ('2027-02-01', '2027-03-01')),
          array[(2000.00, '2027-02-15'::date)::text, (2500.00, '2027-03-20'::date)::text],
          'os meses de antes ficam como estavam');

-- Todos: leva às pendentes só o que mudou. O valor muda em todas, e cada mês
-- fica com o seu dia, inclusive março, mudado só nele.
select lives_ok($$select public.editar_prevista(pg_temp.id('aluguel'), '2027-06-01', 'todos', 'Aluguel novo', 2400, 10, pg_temp.id('casa'), 'boleto')$$,
                'muda o valor de todos os meses');
select is((select array_agg((d.valor, extract(day from d.data_compra))::text order by d.mes_conta_fixa) from public.despesa d
            where d.conta_fixa_id = pg_temp.id('aluguel') and d.mes_conta_fixa in ('2027-02-01', '2027-03-01', '2027-06-01')),
          array[(2400.00, 15)::text, (2400.00, 20)::text, (2400.00, 10)::text],
          'o valor vale para todas as pendentes, e o dia de cada mês fica');
select is(((pg_temp.fixa('aluguel')).nome, (pg_temp.fixa('aluguel')).valor_estimado, (pg_temp.fixa('aluguel')).dia_vencimento)::text,
          ('Aluguel novo', 2400.00, 10)::text, 'a conta fixa muda só no valor');
-- Agora o nome e o dia, a partir da prevista de julho: o valor que não mudou fica.
select lives_ok($$select public.editar_prevista(pg_temp.id('aluguel'), '2027-07-01', 'todos', 'Aluguel', 2400, 15, pg_temp.id('casa'), 'boleto')$$,
                'muda o nome e o dia de todos os meses');
select is((select count(*) from public.despesa d where d.conta_fixa_id = pg_temp.id('aluguel') and d.status = 'prevista'
             and d.valor = 2400 and extract(day from d.data_compra) = 15 and d.descricao = 'Aluguel'),
          11::bigint, 'as 11 pendentes acompanham, março inclusive');
-- O dia 31 que caiu no dia 30 de abril não conta como mudado.
select lives_ok($$select public.editar_prevista(pg_temp.id('streaming'), '2027-04-01', 'todos', 'Streaming', 59.90, 31, pg_temp.id('casa'), 'credito', null, pg_temp.id('latam'))$$,
                'muda o valor do streaming pela prevista de abril');
select is((select array_agg((d.valor, d.data_compra)::text order by d.mes_conta_fixa) from public.despesa d
            where d.conta_fixa_id = pg_temp.id('streaming') and d.mes_conta_fixa in ('2027-04-01', '2027-05-01')),
          array[(59.90, '2027-04-30'::date)::text, (59.90, '2027-05-31'::date)::text],
          'o dia segue 31, e abril segue no dia 30');
select is((select (d.valor, d.status)::text from pg_temp.despesa('aluguel', '2027-01-01') d), (2100.00, 'paga')::text,
          'a confirmada fica de fora');

-- Na entrada, só este mês muda o valor, o dia e a conta que recebe.
select lives_ok($$select public.editar_prevista(pg_temp.id('emprego'), '2027-03-01', 'so_este', 'Salário', 5300, 22, pg_temp.id('salario'), null, pg_temp.id('itau'))$$,
                'muda a entrada de março');
select is((select array_agg((m.valor, m.data, m.conta_id)::text order by m.mes_conta_fixa) from public.movimento m
            where m.conta_fixa_id = pg_temp.id('emprego') and m.mes_conta_fixa in ('2027-03-01', '2027-04-01')),
          array[(5300.00, '2027-03-22'::date, pg_temp.id('itau'))::text, (5000.00, '2027-04-20'::date, pg_temp.id('nubank'))::text],
          'março muda, abril segue a conta fixa');


-- Apagar a prevista de um mês ---------------------------------------------------------
insert into ids values
  ('academia', public.salvar_conta_fixa(null, 'Academia', 'saida', 120, 20, pg_temp.id('casa'), 'debito'));
select lives_ok($$select public.apagar_prevista(pg_temp.id('academia'), '2027-03-01', 'so_este')$$, 'apaga só março');
select is(pg_temp.lancamentos('academia'), 11::bigint, 'a de março some, e as outras ficam');
select throws_ok($$select public.apagar_prevista(pg_temp.id('academia'), '2027-03-01', 'so_este')$$,
                 'P0002', 'Não há prevista pendente desta conta fixa neste mês', 'não há o que apagar de novo');
select throws_ok($$select public.apagar_prevista(pg_temp.id('aluguel'), '2027-01-01', 'todos')$$,
                 'P0002', 'Não há prevista pendente desta conta fixa neste mês', 'o confirmado não se apaga por aqui');

-- Este e os próximos: a conta fixa termina no mês anterior.
select lives_ok($$select public.apagar_prevista(pg_temp.id('academia'), '2027-10-01', 'este_e_proximos')$$,
                'apaga outubro e os próximos');
select is(((pg_temp.fixa('academia')).termina_em, pg_temp.gerada_ate('academia'))::text,
          ('2027-09-01'::date, '2027-09-01'::date)::text, 'a conta fixa termina em setembro');
select is(pg_temp.lancamentos('academia'), 8::bigint, 'ficam janeiro, fevereiro e de abril a setembro');
select lives_ok($$select public.salvar_conta_fixa(pg_temp.id('academia'), 'Academia', 'saida', 120, 20, pg_temp.id('casa'), 'debito')$$,
                'tira o último mês pelo cadastro');
select is((pg_temp.lancamentos('academia'), pg_temp.gerada_ate('academia'))::text, (11, '2027-12-01'::date)::text,
          'outubro a dezembro voltam, e março, apagado antes, não');

-- Todos: com lançamento confirmado, a conta fixa fica desativada.
insert into ids values
  ('musica', public.salvar_conta_fixa(null, 'Música', 'saida', 150, 25, pg_temp.id('casa'), 'pix'));
select lives_ok(format($$select public.salvar_despesa(%L, 150, '2027-01-08', 'pix', %L, null, %L, 'Música')$$,
                       (pg_temp.despesa('musica', '2027-01-01')).id, pg_temp.id('nubank'), pg_temp.id('casa')),
                'confirma a música de janeiro');
select lives_ok($$select public.apagar_prevista(pg_temp.id('musica'), '2027-02-01', 'todos')$$, 'apaga todos os meses');
select is(((pg_temp.fixa('musica')).ativa, pg_temp.lancamentos('musica'))::text, (false, 1)::text,
          'a conta fixa fica desativada, só com o lançamento confirmado');

-- Sem lançamento confirmado, a conta fixa é excluída.
insert into ids values
  ('revista', public.salvar_conta_fixa(null, 'Revista', 'saida', 30, 28, pg_temp.id('casa'), 'pix'));
select lives_ok($$select public.apagar_prevista(pg_temp.id('revista'), '2027-05-01', 'todos')$$, 'apaga todos os meses da revista');
select is(((select count(*) from public.conta_fixa where id = pg_temp.id('revista')), pg_temp.lancamentos('revista'))::text,
          (0, 0)::text, 'a conta fixa some, com as previstas');
select throws_ok($$select public.apagar_prevista(pg_temp.id('academia'), '2027-04-01', 'nunca')$$,
                 '22023', 'Escolha se apaga só este mês, este e os próximos ou todos', 'sem alcance conhecido');

-- A prevista pendente não se exclui por Despesas nem por Movimentos.
insert into ids values
  ('bico', public.salvar_conta_fixa(null, 'Bico', 'entrada', 300, 25, pg_temp.id('salario'), null, pg_temp.id('vr')));
select throws_ok(format($$select public.excluir_movimento(%L)$$, (pg_temp.entrada('bico', '2027-01-01')).id),
                 '22023', 'Entrada prevista de conta fixa não se exclui por aqui: apague em Contas fixas',
                 'a entrada prevista se apaga em Contas fixas');
select is((select (m.conta_id, f.forma)::text from pg_temp.entrada('bico', '2027-01-01') m, public.conta_fixa f where f.id = pg_temp.id('bico')),
          (pg_temp.id('vr'), 'pix')::text, 'a entrada fixa pode cair na poupança');
reset role;


-- A rotina do dia ---------------------------------------------------------------------
-- Ela roda sem usuário, como postgres. Mesmo dia: nada a gerar.
select set_config('request.jwt.claims', '', true);
create temp table antes as select pg_temp.total() as n;
select public.gerar_previstas_do_dia();
select is(pg_temp.total(), (select n from antes), 'no mesmo dia, a rotina não gera nada');
select is((pg_temp.despesa('academia', '2027-03-01')).id, null, 'nem traz de volta a prevista apagada');

-- Fevereiro: a rotina gera janeiro de 2028 para toda conta fixa ativa e sem fim antes dele.
create or replace function public.hoje() returns date language sql stable set search_path = ''
as $$ select '2027-02-02'::date $$;
select public.gerar_previstas_do_dia();
select is((select array_agg((c.nome, c.gerada_ate)::text order by c.nome) from public.conta_fixa c
             where c.dono_id in (select id from auth.users where email like '%@teste')),
          array[('Academia', '2028-01-01'::date)::text, ('Aluguel', '2028-01-01'::date)::text, ('Bico', '2028-01-01'::date)::text,
                ('Colônia de férias', '2027-03-01'::date)::text, ('Escola', '2028-01-01'::date)::text,
                ('Música', '2027-12-01'::date)::text, ('Salário', '2028-01-01'::date)::text, ('Streaming', '2028-01-01'::date)::text],
          'no mês novo, a rotina gera o mês que entra na janela; a que terminou e a desativada ficam de fora');
select is((select (d.valor, d.data_compra, d.status)::text from pg_temp.despesa('escola', '2028-01-01') d),
          (900.00, '2028-01-05'::date, 'prevista')::text, 'a escola ganha janeiro de 2028');
select is((select d.data_compra from pg_temp.despesa('streaming', '2027-02-01') d), '2027-02-28'::date,
          'o dia 31 vira o último dia de fevereiro');
select is((select (m.valor, m.status)::text from pg_temp.entrada('emprego', '2027-02-01') m),
          (5000.00, 'prevista')::text, 'a entrada de fevereiro fica com o valor estimado');
select is((select h.autor::text from public.historico h
            where h.tabela = 'despesa' and h.registro_id = (pg_temp.despesa('escola', '2028-01-01')).id),
          'regra', 'o histórico registra a rotina como regra');

select public.gerar_previstas_do_dia();
select is((select count(*) from public.despesa d where d.mes_conta_fixa = '2028-01-01'
             and d.dono_id in (select id from auth.users where email like '%@teste'))
          + (select count(*) from public.movimento m where m.mes_conta_fixa = '2028-01-01'
             and m.dono_id in (select id from auth.users where email like '%@teste')),
          6::bigint, 'rodar de novo no mesmo mês não duplica');
select is((select schedule from cron.job where jobname = 'gerar-previstas-das-contas-fixas'), '0 6 * * *',
          'a rotina roda todo dia às 6h UTC, 3h de Brasília');


-- Editar a conta fixa -----------------------------------------------------------------
-- Pelo cadastro, a mudança vale para todas as pendentes.
select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001');
set local role authenticated;
select lives_ok($$select public.salvar_conta_fixa(pg_temp.id('aluguel'), 'Aluguel', 'saida', 2200, 16, pg_temp.id('casa'), 'boleto')$$,
                'edita a conta fixa');
select is((select array_agg((d.valor, d.data_compra)::text order by d.mes_conta_fixa) from public.despesa d
            where d.conta_fixa_id = pg_temp.id('aluguel') and d.mes_conta_fixa in ('2027-01-01', '2027-02-01', '2028-01-01')),
          array[(2100.00, '2027-01-12'::date)::text, (2200.00, '2027-02-16'::date)::text, (2200.00, '2028-01-16'::date)::text],
          'as previstas pendentes acompanham a edição, e o confirmado não muda');
select throws_ok($$select public.salvar_conta_fixa(pg_temp.id('aluguel'), 'Aluguel', 'entrada', 2200, 16, pg_temp.id('salario'))$$,
                 '22023', 'A direção não muda depois de criada: cadastre outra conta fixa', 'a direção não muda');
select lives_ok($$select public.salvar_conta_fixa(pg_temp.id('emprego'), 'Salário', 'entrada', 5200, 20, pg_temp.id('salario'), null, pg_temp.id('itau'))$$,
                'edita a entrada');
select is((select array_agg((m.valor, m.data, m.conta_id)::text order by m.mes_conta_fixa) from public.movimento m
            where m.conta_fixa_id = pg_temp.id('emprego') and m.mes_conta_fixa in ('2027-02-01', '2027-03-01')),
          array[(5200.00, '2027-02-20'::date, pg_temp.id('itau'))::text, (5200.00, '2027-03-22'::date, pg_temp.id('itau'))::text],
          'as entradas previstas acompanham valor e conta, e março fica com o dia mudado só nele');

-- O último mês pelo cadastro. Mudar só ele não mexe no valor nem no dia de cada mês.
select lives_ok($$select public.editar_prevista(pg_temp.id('aluguel'), '2027-03-01', 'so_este', 'Aluguel', 2250, 18, pg_temp.id('casa'), 'boleto')$$,
                'muda só a prevista de março');
select lives_ok($$select public.salvar_conta_fixa(pg_temp.id('aluguel'), 'Aluguel', 'saida', 2200, 16, pg_temp.id('casa'), 'boleto', null, null, true, '2027-08-01')$$,
                'marca agosto como o último mês');
select is(((select count(*) from public.despesa d where d.conta_fixa_id = pg_temp.id('aluguel') and d.mes_conta_fixa > '2027-08-01'),
           pg_temp.gerada_ate('aluguel'))::text, (0, '2027-08-01'::date)::text,
          'as previstas depois de agosto somem');
select lives_ok($$select public.salvar_conta_fixa(pg_temp.id('aluguel'), 'Aluguel', 'saida', 2200, 16, pg_temp.id('casa'), 'boleto')$$,
                'tira o último mês');
select is(((select count(*) from public.despesa d where d.conta_fixa_id = pg_temp.id('aluguel') and d.status = 'prevista'),
           pg_temp.gerada_ate('aluguel'))::text, (12, '2028-01-01'::date)::text,
          'os meses até janeiro de 2028 voltam');
select is((select (d.valor, d.data_compra)::text from pg_temp.despesa('aluguel', '2027-03-01') d), (2250.00, '2027-03-18'::date)::text,
          'e março fica como foi mudado só nele');

-- Desativar e reativar.
select lives_ok($$select public.salvar_conta_fixa(pg_temp.id('academia'), 'Academia', 'saida', 120, 20, pg_temp.id('casa'), 'debito', null, null, false)$$,
                'desativa a conta fixa');
select is(pg_temp.lancamentos('academia'), 0::bigint, 'desativar apaga as previstas pendentes');
reset role;
select set_config('request.jwt.claims', '', true);
update public.conta_fixa set gerada_ate = '2027-01-01' where id = pg_temp.id('academia');
select public.gerar_previstas_do_dia();
select is(pg_temp.lancamentos('academia'), 0::bigint, 'a rotina não gera a conta fixa desativada');
select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001');
set local role authenticated;
select lives_ok($$select public.salvar_conta_fixa(pg_temp.id('academia'), 'Academia', 'saida', 120, 20, pg_temp.id('casa'), 'debito')$$,
                'reativa a conta fixa');
select is((select (d.data_compra, d.status)::text from pg_temp.despesa('academia', '2027-02-01') d),
          ('2027-02-20'::date, 'prevista')::text, 'reativada antes do vencimento, a prevista do mês volta');
select is((pg_temp.lancamentos('academia'), pg_temp.gerada_ate('academia'))::text, (12, '2028-01-01'::date)::text,
          'com os 11 meses seguintes');


-- Excluir -----------------------------------------------------------------------------
select throws_ok($$select public.excluir_conta_fixa(pg_temp.id('aluguel'))$$,
                 '22023', 'Esta conta fixa já teve lançamento confirmado: desative em vez de excluir',
                 'com lançamento confirmado, não se exclui');
select lives_ok($$select public.excluir_conta_fixa(pg_temp.id('academia'))$$, 'exclui a conta fixa que só tem prevista');
select is((select count(*) from public.conta_fixa where id = pg_temp.id('academia')), 0::bigint, 'a conta fixa some');
select is(pg_temp.lancamentos('academia'), 0::bigint, 'com as previstas dela');

-- O confirmado se exclui como qualquer lançamento, e a prevista não volta.
select lives_ok(format($$select public.excluir_movimento(%L)$$, (pg_temp.entrada('emprego', '2027-01-01')).id),
                'exclui a entrada confirmada');
select is((select count(*) from public.movimento m where m.conta_fixa_id = pg_temp.id('emprego') and m.mes_conta_fixa = '2027-01-01'),
          0::bigint, 'a prevista daquele mês não volta');


-- Cada um vê só o que é seu, e só com MFA ---------------------------------------------
select pg_temp.entrar('bbbbbbbb-0000-0000-0000-000000000002');
insert into public.categoria (nome, tipo) values ('Renda', 'entrada');
insert into ids select 'renda', id from public.categoria where nome = 'Renda';
select throws_ok($$select public.salvar_conta_fixa(null, 'Renda', 'entrada', 100, 1, pg_temp.id('renda'))$$,
                 '22023', 'Marque uma conta padrão ou escolha a conta que recebe',
                 'entrada sem conta e sem conta principal');
select throws_ok($$select public.salvar_conta_fixa(pg_temp.id('aluguel'), 'Aluguel', 'saida', 1, 1, pg_temp.id('casa'), 'boleto')$$,
                 'P0002', 'Conta fixa não encontrada', 'outro usuário não edita a conta fixa de outro');
select throws_ok($$select public.editar_prevista(pg_temp.id('escola'), '2027-03-01', 'so_este', 'Escola', 1, 1, pg_temp.id('casa'), 'pix')$$,
                 'P0002', 'Conta fixa não encontrada', 'nem a prevista de outro');
select throws_ok($$select public.apagar_prevista(pg_temp.id('escola'), '2027-03-01', 'todos')$$,
                 'P0002', 'Conta fixa não encontrada', 'nem apaga a prevista de outro');
select throws_ok($$select public.dispensar_prevista(pg_temp.id('escola'), '2027-02-01')$$,
                 'P0002', 'Não há prevista pendente desta conta fixa neste mês', 'nem dispensa pelo caminho antigo');
select throws_ok($$select public.excluir_conta_fixa(pg_temp.id('escola'))$$,
                 'P0002', 'Conta fixa não encontrada', 'nem exclui a conta fixa de outro');

select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001', 'aal1');
select throws_ok($$select public.excluir_conta_fixa(pg_temp.id('escola'))$$,
                 'P0002', 'Conta fixa não encontrada', 'sem MFA verificado, nem a conta fixa aparece');
reset role;

select ok(not has_function_privilege('anon', 'public.salvar_conta_fixa(uuid, text, public.direcao, numeric, integer, uuid, public.forma_pagamento, uuid, uuid, boolean, date)', 'execute'),
          'quem não está logado não cadastra conta fixa');
select ok(not has_function_privilege('anon', 'public.editar_prevista(uuid, date, text, text, numeric, integer, uuid, public.forma_pagamento, uuid, uuid)', 'execute')
          and not has_function_privilege('anon', 'public.apagar_prevista(uuid, date, text)', 'execute'),
          'nem edita ou apaga prevista');
select ok(not has_function_privilege('authenticated', 'public.gerar_previstas_do_dia()', 'execute'),
          'só a rotina gera as previstas de todo mundo');


-- Meses sem rodar ---------------------------------------------------------------------
-- A rotina recupera a partir do mês atual, mesmo com o vencimento já passado.
select set_config('request.jwt.claims', '', true);
delete from public.despesa where conta_fixa_id = pg_temp.id('escola') and mes_conta_fixa > '2027-02-01';
update public.conta_fixa set gerada_ate = '2027-02-01' where id = pg_temp.id('escola');
create or replace function public.hoje() returns date language sql stable set search_path = ''
as $$ select '2027-04-12'::date $$;
select public.gerar_previstas_do_dia();
select is((select array_agg(d.mes_conta_fixa order by d.mes_conta_fixa) from public.despesa d
            where d.conta_fixa_id = pg_temp.id('escola') and d.mes_conta_fixa <= '2027-05-01'),
          array['2027-02-01'::date, '2027-04-01'::date, '2027-05-01'::date],
          'depois de meses sem rodar, gera do mês atual em diante, e o vencido de abril também');
select is(pg_temp.gerada_ate('escola'), '2028-03-01'::date, 'até 11 meses à frente');

select * from finish();
rollback;
