-- Testes da compra parcelada (regras 15 e 16, passo 5 do web). Rodam com
-- `pnpm test:db`.
begin;
create extension if not exists pgtap with schema extensions;

-- Cartão de crédito para os testes: tabela própria, sem saldo.
create function pg_temp.cartao(nome text, fecha int, vence int, pagadora uuid default null,
                                instituicao uuid default null) returns uuid
language sql as $$
  insert into public.cartao (nome, dia_fechamento, dia_vencimento, conta_pagadora_id, instituicao_id)
  values (nome, fecha, vence, pagadora, instituicao) returning id
$$;
select plan(48);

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
create function pg_temp.fatura(mes text) returns uuid language sql as $$
  select f.id from public.fatura f where f.cartao_id = pg_temp.id('latam') and f.mes_referencia = mes::date
$$;
-- O pagamento também aponta para a fatura, mas pelo tipo se separa das parcelas.
create function pg_temp.pagamento(mes text) returns numeric language sql as $$
  select m.valor from public.movimento m where m.fatura_id = pg_temp.fatura(mes) and m.tipo = 'pagamento_fatura'
$$;
create function pg_temp.parcela(compra text, k int) returns uuid language sql as $$
  select d.id from public.movimento d where d.parcelamento_id = pg_temp.id(compra) and d.numero_parcela = k
$$;
-- Valores e meses das faturas das parcelas, na ordem das parcelas.
create function pg_temp.valores(compra text) returns numeric[] language sql as $$
  select array_agg(d.valor order by d.numero_parcela) from public.movimento d where d.parcelamento_id = pg_temp.id(compra)
$$;
create function pg_temp.meses(compra text) returns text[] language sql as $$
  select array_agg(to_char(f.mes_referencia, 'YYYY-MM') order by d.numero_parcela)
    from public.movimento d join public.fatura f on f.id = d.fatura_id
   where d.parcelamento_id = pg_temp.id(compra)
$$;
-- A compra parcelada, lida das parcelas: o total é a soma delas; o número de
-- parcelas está em cada uma (nulo se elas discordam); a data e o
-- estabelecimento são os da parcela 1.
create function pg_temp.compra(compra text)
returns table (valor_total numeric, num_parcelas smallint, data_compra date, estabelecimento text)
language sql as $$
  select sum(d.valor),
         case when min(d.num_parcelas) = max(d.num_parcelas) then min(d.num_parcelas) end,
         min(d.data) filter (where d.numero_parcela = 1),
         min(d.estabelecimento) filter (where d.numero_parcela = 1)
    from public.movimento d where d.parcelamento_id = pg_temp.id(compra)
$$;

select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001');
set local role authenticated;
insert into ids values
  ('nubank', public.criar_conta('Nubank conta', 'corrente')),   -- vira a principal
  ('itau', public.criar_conta('Itaú conta', 'corrente')),
  ('latam', pg_temp.cartao('Latam', 25, 5));
insert into public.categoria (nome, tipo) values ('Casa', 'gasto');
insert into ids select 'casa', id from public.categoria where nome = 'Casa';


-- Lançar ---------------------------------------------------------------------------
-- Latam fecha dia 25 e vence dia 5: compra em 10/12/2026 cai na fatura de janeiro.
insert into ids values
  ('a', public.salvar_parcelamento(null, 600, 6, '2026-12-10', pg_temp.id('latam'), null, null, 'Loja A'));
select is((select (valor_total, num_parcelas, data_compra, estabelecimento)::text from pg_temp.compra('a')),
          (600.00, 6, '2026-12-10'::date, 'Loja A')::text,
          'o total é a soma das parcelas, e o número de parcelas e a data ficam guardados nelas');
select is(pg_temp.valores('a'), array[100, 100, 100, 100, 100, 100]::numeric[], 'todas as parcelas nascem na compra');
select is(pg_temp.meses('a'), array['2027-01', '2027-02', '2027-03', '2027-04', '2027-05', '2027-06'],
          'a 1ª cai na fatura pela data da compra, e cada seguinte na fatura do mês seguinte');
select is((select array_agg(distinct (d.data, d.forma, d.cartao_id, d.status, d.estabelecimento)::text)
             from public.movimento d where d.parcelamento_id = pg_temp.id('a')),
          array[('2026-12-10'::date, 'credito', pg_temp.id('latam'), 'na_fatura', 'Loja A')::text],
          'toda parcela guarda a data da compra, no crédito do cartão, na fatura');
select is((select (data_fechamento, vencimento, status)::text from public.fatura where id = pg_temp.fatura('2027-06-01')),
          ('2027-05-25'::date, '2027-06-05'::date, 'aberta')::text,
          'a fatura que ainda não existia é criada pelos dias do cartão');

insert into ids values
  ('b', public.salvar_parcelamento(null, 100, 3, '2026-12-10', pg_temp.id('latam')));
select is(pg_temp.valores('b'), array[33.34, 33.33, 33.33]::numeric[], 'os centavos que sobram vão na 1ª parcela');

insert into ids values
  ('d', public.salvar_parcelamento(null, 90, 3, '2026-12-25', pg_temp.id('latam')));
select is(pg_temp.meses('d'), array['2027-02', '2027-03', '2027-04'],
          'compra no dia do fechamento começa na fatura seguinte');

select throws_ok(format($$select public.salvar_parcelamento(null, 100, 1, '2026-12-10', %L)$$, pg_temp.id('latam')),
                 '22023', 'O número de parcelas vai de 2 a 99', 'à vista não é parcelado');
select throws_ok(format($$select public.salvar_parcelamento(null, 100, 100, '2026-12-10', %L)$$, pg_temp.id('latam')),
                 '22023', 'O número de parcelas vai de 2 a 99', 'nem mais de 99 parcelas');
select throws_ok(format($$select public.salvar_parcelamento(null, 0, 3, '2026-12-10', %L)$$, pg_temp.id('latam')),
                 '22023', 'O valor precisa ser maior que zero', 'o valor é maior que zero');
select throws_ok(format($$select public.salvar_parcelamento(null, 0.02, 3, '2026-12-10', %L)$$, pg_temp.id('latam')),
                 '22023', 'O valor não dá um centavo por parcela', 'cada parcela tem ao menos um centavo');
select throws_ok($$select public.salvar_parcelamento(null, 100, 3, '2026-12-10', null)$$,
                 '22023', 'Escolha o cartão', 'a compra parcelada pede o cartão');
select throws_ok(format($$select public.salvar_parcelamento(null, 100, 3, '2026-12-10', %L)$$, pg_temp.id('itau')),
                 'P0002', 'Cartão não encontrado', 'só cartão de crédito parcela');


-- Parcela em fatura paga -------------------------------------------------------------
select public.pagar_fatura(pg_temp.fatura('2027-01-01'), pg_temp.id('itau'), '2027-01-05');
select is(pg_temp.pagamento('2027-01-01'), 133.34::numeric, 'a fatura de janeiro foi paga com as 1ªs parcelas');
insert into ids values
  ('c', public.salvar_parcelamento(null, 60, 2, '2026-12-15', pg_temp.id('latam')));
select is((select array_agg(d.status::text order by d.numero_parcela) from public.movimento d where d.parcelamento_id = pg_temp.id('c')),
          array['realizada', 'na_fatura'], 'a parcela que cai na fatura paga nasce paga');
select is(pg_temp.pagamento('2027-01-01'), 163.34::numeric, 'e o pagamento acompanha');


-- Editar uma parcela sozinha -------------------------------------------------------
select public.salvar_parcela(pg_temp.parcela('a', 2), 110, pg_temp.id('casa'), 'Com juros', 'Loja A');
select is((select (valor, categoria_id, descricao)::text from public.movimento where id = pg_temp.parcela('a', 2)),
          (110.00, pg_temp.id('casa'), 'Com juros')::text, 'a parcela muda sozinha');
select is(pg_temp.valores('a'), array[100, 110, 100, 100, 100, 100]::numeric[], 'as outras ficam como estavam');
select is((select valor_total from pg_temp.compra('a')), 610.00::numeric,
          'o total da compra vira a soma das parcelas');
select public.salvar_parcela(pg_temp.parcela('a', 1), 105, null, null, 'Loja A');
select is(pg_temp.pagamento('2027-01-01'), 168.34::numeric, 'a parcela da fatura paga leva o pagamento junto');
select throws_ok(format($$select public.salvar_parcela(%L, 0)$$, pg_temp.parcela('a', 1)),
                 '22023', 'O valor precisa ser maior que zero', 'a parcela não fica sem valor');
insert into ids values ('debito', public.salvar_despesa(null, 20, '2026-12-11', 'debito', pg_temp.id('nubank')));
select throws_ok(format($$select public.salvar_parcela(%L, 10)$$, pg_temp.id('debito')),
                 '22023', 'Esta despesa não é parcela de compra parcelada', 'despesa comum não se edita como parcela');


-- Editar a compra --------------------------------------------------------------------
select public.salvar_parcelamento(pg_temp.id('a'), 615, 6, '2026-12-10', pg_temp.id('latam'), pg_temp.id('casa'), 'Geladeira', 'Loja A');
select is(pg_temp.valores('a'), array[105, 110, 100, 100, 100, 100]::numeric[],
          'sem mudar total, data, cartão nem parcelas, os ajustes das parcelas ficam');
select is((select array_agg(distinct (d.categoria_id, d.descricao)::text) from public.movimento d where d.parcelamento_id = pg_temp.id('a')),
          array[(pg_temp.id('casa'), 'Geladeira')::text], 'a categoria e a descrição mudadas na compra valem para todas');

select public.salvar_parcelamento(pg_temp.id('a'), 600, 4, '2026-12-10', pg_temp.id('latam'), pg_temp.id('casa'), 'Geladeira', 'Loja A');
select is(pg_temp.valores('a'), array[150, 150, 150, 150]::numeric[],
          'mudar o número de parcelas refaz todas em partes iguais');
select is((select (valor_total, num_parcelas)::text from pg_temp.compra('a')),
          (600.00, 4)::text, 'e a compra guarda o novo total');
select is(pg_temp.pagamento('2027-01-01'), 213.34::numeric, 'a fatura paga acompanha a parcela refeita');

select public.salvar_parcelamento(pg_temp.id('a'), 600, 4, '2026-12-26', pg_temp.id('latam'), pg_temp.id('casa'), 'Geladeira', 'Loja A');
select is(pg_temp.meses('a'), array['2027-02', '2027-03', '2027-04', '2027-05'], 'mudar a data leva as parcelas para as faturas da data nova');
select is(pg_temp.pagamento('2027-01-01'), 63.34::numeric, 'e a fatura paga de onde a 1ª saiu acompanha');
select is((select status::text from public.movimento where id = pg_temp.parcela('a', 1)), 'na_fatura',
          'a parcela que saiu da fatura paga volta a estar só na fatura');


-- Mover de fatura --------------------------------------------------------------------
select is(public.mover_despesa(pg_temp.parcela('b', 2), 'proxima'), pg_temp.fatura('2027-03-01'),
          'a parcela vai para a próxima fatura');
select is(pg_temp.meses('b'), array['2027-01', '2027-03', '2027-04'], 'e leva junto as seguintes, sem mexer nas anteriores');
select public.mover_despesa(pg_temp.parcela('b', 2), 'anterior');
select public.mover_despesa(pg_temp.parcela('b', 3), 'anterior');
select is(pg_temp.meses('b'), array['2027-01', '2027-02', '2027-02'], 'antecipar a última deixa duas na mesma fatura');
select public.mover_despesa(pg_temp.parcela('c', 2), 'anterior');
select is((select (d.status, f.mes_referencia)::text from public.movimento d join public.fatura f on f.id = d.fatura_id
            where d.id = pg_temp.parcela('c', 2)),
          ('realizada', '2027-01-01'::date)::text, 'a parcela que entra na fatura paga fica paga');
select is(pg_temp.pagamento('2027-01-01'), 93.34::numeric, 'e o pagamento acompanha');
select ok(exists (select 1 from public.historico h
                   where h.tabela = 'movimento' and h.registro_id = pg_temp.parcela('c', 2) and h.operacao = 'UPDATE'
                     and h.antes ->> 'fatura_id' <> h.depois ->> 'fatura_id'),
          'o histórico registra a troca de fatura');


-- O que continua por outro caminho -------------------------------------------------
select throws_ok(format($$select public.salvar_despesa(%L, 10, '2026-12-10', 'credito', null, %L)$$, pg_temp.parcela('b', 1), pg_temp.id('latam')),
                 '22023', 'Parcela de compra parcelada não se edita por aqui', 'a parcela não se edita como despesa comum');
select throws_ok(format($$select public.excluir_despesa(%L)$$, pg_temp.parcela('b', 1)),
                 '22023', 'Parcela de compra parcelada não se exclui por aqui', 'nem se exclui sozinha');
select throws_ok(format($$select public.salvar_estorno(null, %L, 10, '2027-01-02')$$, pg_temp.parcela('b', 1)),
                 '22023', 'Estorno de compra parcelada ainda não está disponível', 'o estorno de parcelado fica para depois');


-- Excluir ---------------------------------------------------------------------------
select public.excluir_parcelamento(pg_temp.id('c'));
select is((select count(*) from public.movimento where parcelamento_id = pg_temp.id('c')), 0::bigint,
          'excluir apaga todas as parcelas');
-- Sem tabela da compra, ela existe enquanto houver parcela: some com elas.
select throws_ok(format($$select public.excluir_parcelamento(%L)$$, pg_temp.id('c')),
                 'P0002', 'Compra parcelada não encontrada', 'e a compra');
select is(pg_temp.pagamento('2027-01-01'), 33.34::numeric, 'e a fatura paga acompanha');

select throws_ok(format($$select public.salvar_parcelamento(%L, 100, 3, '2026-12-26', %L)$$, pg_temp.id('b'), pg_temp.id('latam')),
                 '22023', 'A fatura de 01/2027 do Latam já foi paga e ficaria com o total zerado ou negativo: desfaça o pagamento dela antes',
                 'a fatura paga não fica zerada');


-- Cada um vê só o que é seu, e só com MFA ------------------------------------------
select pg_temp.entrar('bbbbbbbb-0000-0000-0000-000000000002');
select throws_ok(format($$select public.salvar_parcela(%L, 10)$$, pg_temp.parcela('b', 1)),
                 'P0002', 'Parcela não encontrada', 'outro usuário não edita a parcela');
select throws_ok(format($$select public.salvar_parcelamento(%L, 100, 3, '2026-12-10', %L)$$, pg_temp.id('b'), pg_temp.id('latam')),
                 'P0002', 'Compra parcelada não encontrada', 'nem a compra');
select throws_ok(format($$select public.excluir_parcelamento(%L)$$, pg_temp.id('b')),
                 'P0002', 'Compra parcelada não encontrada', 'nem a exclui');

select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001', 'aal1');
select throws_ok(format($$select public.excluir_parcelamento(%L)$$, pg_temp.id('b')),
                 'P0002', 'Compra parcelada não encontrada', 'sem MFA verificado, nem a compra aparece');
reset role;

select ok(not has_function_privilege('anon', 'public.salvar_parcelamento(uuid, numeric, integer, date, uuid, uuid, text, text)', 'execute'),
          'quem não está logado não lança compra parcelada');

select * from finish();
rollback;
