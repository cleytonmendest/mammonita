-- Conta fixa cadastrada depois do vencimento (issue #28): começar neste mês ou
-- no próximo, e ligar um lançamento já feito à prevista do mês. Rodam com
-- `pnpm test:db`.
begin;
create extension if not exists pgtap with schema extensions;
select plan(32);

-- O dia de hoje fica fixo em 10/01/2027 (só nesta transação).
create or replace function public.hoje() returns date language sql stable set search_path = ''
as $$ select '2027-01-10'::date $$;

create function pg_temp.entrar(sub text) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub', sub, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  perform set_config('app.motivo', '', true);
end;
$$;

insert into auth.users (id, email, raw_user_meta_data) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'dono@teste', '{"nome":"Dono"}'),
  ('bbbbbbbb-0000-0000-0000-000000000002', 'familia@teste', '{"nome":"Familiar"}');

create temp table ids (nome text primary key, id uuid);
grant all on ids to authenticated;
create function pg_temp.id(n text) returns uuid language sql as $$ select id from ids where nome = n $$;
-- O lançamento da conta fixa no mês, prevista ou já feito.
create function pg_temp.do_mes(fixa text, mes text) returns public.movimento language sql as $$
  select m from public.movimento m where m.conta_fixa_id = pg_temp.id(fixa) and m.mes_conta_fixa = mes::date
$$;
create function pg_temp.lancamentos(fixa text) returns bigint language sql as $$
  select count(*) from public.movimento m where m.conta_fixa_id = pg_temp.id(fixa)
$$;
create function pg_temp.ultima() returns bigint language sql as $$
  select historico_id from public.operacoes_do_historico(null, 1)
$$;
-- O teste é uma transação só e o histórico agrupa pela hora da transação: cada
-- passo dá às linhas da operação uma hora só delas.
create temp sequence passos;
create function pg_temp.passo() returns void
language plpgsql security definer set search_path = '' as $$
declare
  k bigint := nextval('pg_temp.passos');
begin
  update public.historico set feito_em = now() - interval '1 day' + k * interval '1 second'
   where feito_em = now();
end;
$$;

select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001');
set local role authenticated;
insert into ids values
  ('nubank', public.criar_conta('Nubank conta', 'corrente')),   -- vira a principal
  ('itau', public.criar_conta('Itaú conta', 'corrente'));
insert into public.categoria (nome, tipo) values ('Casa', 'gasto'), ('Salário', 'entrada');
insert into ids select 'casa', id from public.categoria where nome = 'Casa';
insert into ids select 'salario', id from public.categoria where nome = 'Salário';


-- Começar neste mês ou no próximo -------------------------------------------------
-- Hoje é 10/01. Vencimento no dia 5, sem escolher: começa em fevereiro, como antes.
insert into ids values
  ('escola', public.salvar_conta_fixa(null, 'Escola', 'saida', 900, 5, pg_temp.id('casa'), 'pix', pg_temp.id('itau')));
select is((pg_temp.do_mes('escola', '2027-01-01')).id, null, 'sem escolher, a cadastrada depois do vencimento começa no mês seguinte');
select is(pg_temp.lancamentos('escola'), 11::bigint, 'e tem as previstas de fevereiro a dezembro');

-- Escolhendo este mês: a prevista de janeiro nasce, já atrasada.
insert into ids values
  ('aluguel', public.salvar_conta_fixa(null, 'Aluguel', 'saida', 2000, 5, pg_temp.id('casa'), 'boleto',
                                       incluir_mes_atual => true));
select is((select (d.valor, d.data, d.status)::text from pg_temp.do_mes('aluguel', '2027-01-01') d),
          (2000.00, '2027-01-05'::date, 'prevista')::text,
          'escolhendo este mês, a prevista de janeiro nasce com o vencimento que já passou');
select is(pg_temp.lancamentos('aluguel'), 12::bigint, 'e as previstas vão de janeiro a dezembro');
select is((select gerada_ate from public.conta_fixa where id = pg_temp.id('aluguel')), '2027-12-01'::date,
          'com o mesmo último mês gerado');

-- Na entrada também.
insert into ids values
  ('emprego', public.salvar_conta_fixa(null, 'Salário', 'entrada', 5000, 5, pg_temp.id('salario'),
                                       incluir_mes_atual => true));
select is((select (m.tipo, m.valor, m.data, m.conta_id, m.status)::text from pg_temp.do_mes('emprego', '2027-01-01') m),
          ('entrada', 5000.00, '2027-01-05'::date, pg_temp.id('nubank'), 'prevista')::text,
          'a entrada escolhendo este mês também tem a prevista de janeiro, na conta principal');

-- Antes do vencimento, a escolha não muda nada: janeiro nasce de qualquer jeito.
insert into ids values
  ('internet', public.salvar_conta_fixa(null, 'Internet', 'saida', 100, 20, pg_temp.id('casa'), 'debito',
                                        pg_temp.id('nubank'), incluir_mes_atual => true));
select is(pg_temp.lancamentos('internet'), 12::bigint, 'antes do vencimento, nascem os 12 meses, sem prevista repetida');

-- Reativar depois do vencimento segue a mesma escolha.
select public.salvar_conta_fixa(pg_temp.id('escola'), 'Escola', 'saida', 900, 5, pg_temp.id('casa'), 'pix',
                                pg_temp.id('itau'), ativa => false);
select is(pg_temp.lancamentos('escola'), 0::bigint, 'desativada, a escola fica sem previstas');
select public.salvar_conta_fixa(pg_temp.id('escola'), 'Escola', 'saida', 900, 5, pg_temp.id('casa'), 'pix',
                                pg_temp.id('itau'), ativa => true, incluir_mes_atual => true);
select is((pg_temp.do_mes('escola', '2027-01-01')).status::text, 'prevista',
          'reativada escolhendo este mês, volta com a prevista de janeiro');

-- Editar sem reativar não gera de novo o mês que já foi apagado.
select public.apagar_prevista(pg_temp.id('internet'), '2027-01-01', 'so_este');
select public.salvar_conta_fixa(pg_temp.id('internet'), 'Internet', 'saida', 110, 20, pg_temp.id('casa'), 'debito',
                                pg_temp.id('nubank'), incluir_mes_atual => true);
select is((pg_temp.do_mes('internet', '2027-01-01')).id, null, 'na edição, a prevista apagada do mês não volta');


-- Ligar um lançamento já feito à prevista ----------------------------------------
-- O salário de janeiro já tinha sido lançado solto, com o valor real.
insert into ids values
  ('salario_jan', public.salvar_movimento(null, 'entrada', 5123.45, '2027-01-06', pg_temp.id('nubank'), null,
                                          pg_temp.id('salario'), 'Salário de janeiro', null, 'ted'));
select pg_temp.passo();
select lives_ok(format($$select public.ligar_a_prevista(%L, '2027-01-01', %L)$$, pg_temp.id('emprego'), pg_temp.id('salario_jan')),
                'liga a entrada já feita à prevista do salário de janeiro');
select pg_temp.passo();
select is((pg_temp.do_mes('emprego', '2027-01-01')).id, pg_temp.id('salario_jan'),
          'o lançamento já feito passa a ser o de janeiro da conta fixa');
select is((select (m.valor, m.data, m.forma, m.descricao, m.status)::text from public.movimento m where m.id = pg_temp.id('salario_jan')),
          (5123.45, '2027-01-06'::date, 'ted', 'Salário de janeiro', 'realizada')::text,
          'e fica como estava: valor, data, forma, descrição e situação');
select is(pg_temp.lancamentos('emprego'), 12::bigint, 'a prevista de janeiro sai, sem lançamento a mais');
select is((select jsonb_array_length(registros) from public.operacoes_do_historico(null, 1)), 2,
          'no histórico, é uma operação só: a prevista que sai e o lançamento ligado');

-- O Desfazer devolve a prevista e solta o lançamento.
select public.desfazer_operacao(pg_temp.ultima());
select pg_temp.passo();
select is((select (m.valor, m.status)::text from pg_temp.do_mes('emprego', '2027-01-01') m),
          (5000.00, 'prevista')::text, 'desfeito, a prevista de janeiro volta');
select is((select (m.conta_fixa_id, m.mes_conta_fixa)::text from public.movimento m where m.id = pg_temp.id('salario_jan')),
          (null::uuid, null::date)::text, 'e o lançamento volta a ser solto');

-- Na saída: a despesa paga por Pix vira a do aluguel de janeiro.
insert into ids values
  ('aluguel_jan', public.salvar_despesa(null, 1990, '2027-01-04', 'pix', pg_temp.id('itau'), null, pg_temp.id('casa'),
                                        'Aluguel de janeiro', null, null));
select public.ligar_a_prevista(pg_temp.id('aluguel'), '2027-01-15', pg_temp.id('aluguel_jan'));
select is((select (m.id, m.valor, m.forma, m.status)::text from pg_temp.do_mes('aluguel', '2027-01-01') m),
          (pg_temp.id('aluguel_jan'), 1990.00, 'pix', 'realizada')::text,
          'a despesa já paga passa a ser o aluguel de janeiro, e qualquer dia do mês vale como o mês');


-- O que não se liga ---------------------------------------------------------------
insert into ids values
  ('salario_dez', public.salvar_movimento(null, 'entrada', 5000, '2026-12-28', pg_temp.id('nubank'), null,
                                          pg_temp.id('salario'), null, null, null)),
  ('mercado', public.salvar_despesa(null, 300, '2027-01-07', 'debito', pg_temp.id('nubank'), null, pg_temp.id('casa'),
                                    null, 'Mercado', null));
select throws_ok(format($$select public.ligar_a_prevista(%L, '2027-01-01', %L)$$, pg_temp.id('emprego'), pg_temp.id('salario_dez')),
                 '22023', 'Escolha um lançamento do mesmo mês da prevista', 'lançamento de outro mês não se liga');
select throws_ok(format($$select public.ligar_a_prevista(%L, '2027-01-01', %L)$$, pg_temp.id('emprego'), pg_temp.id('mercado')),
                 '22023', 'A conta fixa é de entrada: escolha uma entrada', 'despesa não se liga a uma entrada fixa');
select throws_ok(format($$select public.ligar_a_prevista(%L, '2027-01-01', %L)$$, pg_temp.id('escola'), pg_temp.id('salario_jan')),
                 '22023', 'A conta fixa é de saída: escolha uma despesa', 'entrada não se liga a uma saída fixa');
select throws_ok(format($$select public.ligar_a_prevista(%L, '2027-01-01', %L)$$, pg_temp.id('escola'), pg_temp.id('aluguel_jan')),
                 '22023', 'Este lançamento já é de uma conta fixa', 'lançamento que já é de uma conta fixa não muda de conta fixa');
select throws_ok(format($$select public.ligar_a_prevista(%L, '2027-01-01', %L)$$, pg_temp.id('escola'), (pg_temp.do_mes('internet', '2027-02-01')).id),
                 '22023', 'Escolha um lançamento já feito, não uma prevista', 'prevista de outra conta fixa não serve');
select throws_ok(format($$select public.ligar_a_prevista(%L, '2027-01-01', %L)$$, pg_temp.id('aluguel'), pg_temp.id('mercado')),
                 'P0002', 'Não há prevista pendente desta conta fixa neste mês', 'mês já confirmado não tem prevista para ligar');
select throws_ok(format($$select public.ligar_a_prevista(%L, '2027-01-01', %L)$$, pg_temp.id('internet'), pg_temp.id('mercado')),
                 'P0002', 'Não há prevista pendente desta conta fixa neste mês', 'nem mês com a prevista apagada');
select throws_ok(format($$select public.ligar_a_prevista(%L, '2027-01-01', %L)$$, pg_temp.id('escola'), gen_random_uuid()),
                 'P0002', 'Lançamento não encontrado', 'lançamento que não existe');

-- Parcela não vira conta fixa.
insert into ids values ('latam', (select id from public.cartao limit 0));
insert into public.cartao (nome, dia_fechamento, dia_vencimento) values ('Latam', 25, 5);
update ids set id = (select id from public.cartao where nome = 'Latam') where nome = 'latam';
insert into ids values
  ('tv', public.salvar_parcelamento(null, 1200, 3, '2027-01-08', pg_temp.id('latam'), pg_temp.id('casa'), 'TV', null));
select throws_ok(format($$select public.ligar_a_prevista(%L, '2027-01-01', %L)$$, pg_temp.id('escola'),
                        (select m.id from public.movimento m where m.parcelamento_id = pg_temp.id('tv') order by m.data limit 1)),
                 '22023', 'Uma parcela não vira conta fixa: escolha um lançamento à vista', 'parcela não se liga');

-- Depois das recusas, nada mudou.
select is((pg_temp.do_mes('escola', '2027-01-01')).status::text, 'prevista', 'a prevista da escola continua lá');
select is((select conta_fixa_id from public.movimento where id = pg_temp.id('mercado')), null, 'e o mercado continua solto');

-- Outro usuário não liga nada do dono.
reset role;
select pg_temp.entrar('bbbbbbbb-0000-0000-0000-000000000002');
set local role authenticated;
select throws_ok(format($$select public.ligar_a_prevista(%L, '2027-01-01', %L)$$, pg_temp.id('escola'), pg_temp.id('mercado')),
                 'P0002', 'Conta fixa não encontrada', 'outro usuário não vê a conta fixa do dono');
insert into ids values ('conta_familia', public.criar_conta('Conta da família', 'corrente'));
insert into public.categoria (nome, tipo) values ('Casa', 'gasto');
insert into ids values
  ('luz', public.salvar_conta_fixa(null, 'Luz', 'saida', 150, 5, (select id from public.categoria where nome = 'Casa'),
                                   'debito', pg_temp.id('conta_familia'), incluir_mes_atual => true));
select throws_ok(format($$select public.ligar_a_prevista(%L, '2027-01-01', %L)$$, pg_temp.id('luz'), pg_temp.id('mercado')),
                 'P0002', 'Lançamento não encontrado', 'nem liga o lançamento do dono à própria conta fixa');
reset role;

-- Anônimo não chega na função.
set local role anon;
select throws_ok($$select public.ligar_a_prevista(gen_random_uuid(), '2027-01-01', gen_random_uuid())$$,
                 '42501', null, 'anônimo não liga nada');
reset role;

select * from finish();
rollback;
