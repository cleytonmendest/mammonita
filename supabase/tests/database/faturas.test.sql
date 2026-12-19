-- Testes das faturas (regras 6 a 8 e 10 a 13, passo 4 do web). Rodam com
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
select plan(43);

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
-- Fatura do Latam pelo mês de referência (o do vencimento).
create function pg_temp.fatura(mes text) returns uuid language sql as $$
  select f.id from public.fatura f where f.cartao_id = pg_temp.id('latam') and f.mes_referencia = mes::date
$$;
-- O pagamento também aponta para a fatura, mas pelo tipo se separa das compras.
create function pg_temp.pagamento(mes text) returns numeric language sql as $$
  select m.valor from public.movimento m where m.fatura_id = pg_temp.fatura(mes) and m.tipo = 'pagamento_fatura'
$$;
create function pg_temp.mes_da(despesa text) returns date language sql as $$
  select f.mes_referencia from public.movimento d join public.fatura f on f.id = d.fatura_id where d.id = pg_temp.id(despesa)
$$;

select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001');
set local role authenticated;
insert into ids values
  ('nubank', public.criar_conta('Nubank conta', 'corrente')),   -- vira a principal
  ('itau', public.criar_conta('Itaú conta', 'corrente')),
  ('latam', pg_temp.cartao('Latam', 25, 5));

-- Latam fecha dia 25 e vence dia 5. Janeiro fecha em 25/12/2026, fevereiro em 25/01/2027.
insert into ids values
  ('c1', public.salvar_despesa(null, 100, '2026-12-10', 'credito', null, pg_temp.id('latam'))),
  ('c2', public.salvar_despesa(null, 50, '2026-12-20', 'credito', null, pg_temp.id('latam'))),
  ('c3', public.salvar_despesa(null, 40, '2026-12-28', 'credito', null, pg_temp.id('latam')));
insert into ids values ('e1', public.salvar_estorno(null, pg_temp.id('c1'), 20, '2026-12-21'));


-- Fechar só marca ----------------------------------------------------------------
select throws_ok(format($$select public.fechar_fatura(%L)$$, pg_temp.fatura('2027-02-01')),
                 '22023', 'A fatura só fecha em 25/01/2027', 'fatura não fecha antes da data de fechamento');
select public.fechar_fatura(pg_temp.fatura('2027-01-01'));
select is((select status::text from public.fatura where id = pg_temp.fatura('2027-01-01')), 'fechada',
          'a partir da data de fechamento, a fatura fecha');
select throws_ok(format($$select public.fechar_fatura(%L)$$, pg_temp.fatura('2027-01-01')),
                 '22023', 'Esta fatura já está fechada', 'fatura fechada não fecha de novo');
insert into ids values ('c4', public.salvar_despesa(null, 30, '2026-12-24', 'credito', null, pg_temp.id('latam')));
select is((select (status, pg_temp.mes_da('c4'))::text from public.movimento where id = pg_temp.id('c4')),
          ('na_fatura', '2027-01-01'::date)::text,
          'compra com data antes do fechamento continua caindo na fatura fechada');


-- Pagar --------------------------------------------------------------------------
select throws_ok(format($$select public.pagar_fatura(%L, %L, '2027-01-26')$$, pg_temp.fatura('2027-02-01'), pg_temp.id('itau')),
                 '22023', 'A fatura só fecha em 25/01/2027: dá para pagar a partir daí',
                 'fatura não se paga antes da data de fechamento');
select throws_ok(format($$select public.pagar_fatura(%L, %L, '2026-12-24')$$, pg_temp.fatura('2027-01-01'), pg_temp.id('itau')),
                 '22023', 'O pagamento não pode ser antes do fechamento (25/12/2026)',
                 'o pagamento não vem antes do fechamento');
select throws_ok(format($$select public.pagar_fatura(%L, %L, '2027-01-05')$$, pg_temp.fatura('2027-01-01'), pg_temp.id('latam')),
                 'P0002', 'Conta não encontrada', 'cartão não paga fatura');
select throws_ok(format($$select public.pagar_fatura(%L, null, '2027-01-05')$$, pg_temp.fatura('2027-01-01')),
                 '22023', 'Escolha a conta que pagou', 'o pagamento pede a conta');

insert into ids values ('pagamento', public.pagar_fatura(pg_temp.fatura('2027-01-01'), pg_temp.id('itau'), '2027-01-05'));
select is((select (tipo, valor, data, conta_id, cartao_id, fatura_id)::text from public.movimento where id = pg_temp.id('pagamento')),
          ('pagamento_fatura', 160.00, '2027-01-05'::date, pg_temp.id('itau'), pg_temp.id('latam'), pg_temp.fatura('2027-01-01'))::text,
          'o pagamento é um pagamento de fatura com o total, compras menos estornos, da conta escolhida');
select is((select (f.status, array_agg(distinct d.status))::text from public.fatura f
             join public.movimento d on d.fatura_id = f.id and d.tipo in ('saida', 'estorno')
            where f.id = pg_temp.fatura('2027-01-01') group by f.status),
          ('paga', array['realizada']::public.status_movimento[])::text, 'a fatura e todas as despesas dela ficam pagas');
select throws_ok(format($$select public.pagar_fatura(%L, %L, '2027-01-05')$$, pg_temp.fatura('2027-01-01'), pg_temp.id('itau')),
                 '22023', 'Esta fatura já foi paga', 'fatura paga não se paga de novo');
select throws_ok(format($$select public.fechar_fatura(%L)$$, pg_temp.fatura('2027-01-01')),
                 '22023', 'Esta fatura já foi paga', 'nem se fecha');


-- Fatura paga continua editável (regra 8) ----------------------------------------
insert into ids values ('c5', public.salvar_despesa(null, 25, '2026-12-15', 'credito', null, pg_temp.id('latam')));
select is((select (status, pg_temp.pagamento('2027-01-01'))::text from public.movimento where id = pg_temp.id('c5')),
          ('realizada', 185.00)::text, 'compra nova numa fatura paga nasce paga e entra no pagamento');
select public.salvar_despesa(pg_temp.id('c2'), 70, '2026-12-20', 'credito', null, pg_temp.id('latam'));
select is(pg_temp.pagamento('2027-01-01'), 205.00, 'editar o valor acompanha o pagamento');
select public.salvar_despesa(pg_temp.id('c2'), 70, '2026-12-26', 'credito', null, pg_temp.id('latam'));
select is((select (status, pg_temp.mes_da('c2'), pg_temp.pagamento('2027-01-01'))::text from public.movimento
            where id = pg_temp.id('c2')),
          ('na_fatura', '2027-02-01'::date, 135.00)::text,
          'a compra que muda de data sai da fatura paga, que diminui o pagamento');
select public.excluir_despesa(pg_temp.id('c5'));
select is(pg_temp.pagamento('2027-01-01'), 110.00, 'excluir uma compra da fatura paga diminui o pagamento');


-- Mover (regra 6) ----------------------------------------------------------------
select public.mover_despesa(pg_temp.id('c3'), 'anterior');
select is((select (status, pg_temp.mes_da('c3'), pg_temp.pagamento('2027-01-01'))::text from public.movimento
            where id = pg_temp.id('c3')),
          ('realizada', '2027-01-01'::date, 150.00)::text, 'a compra movida para a fatura paga fica paga e entra no pagamento');
select is((select count(*) from public.historico
            where tabela = 'movimento' and registro_id = pg_temp.id('c3') and operacao = 'UPDATE'
              and antes ->> 'fatura_id' is distinct from depois ->> 'fatura_id'),
          1::bigint, 'o histórico registra a troca de fatura');
select public.mover_despesa(pg_temp.id('c3'), 'proxima');
select is((select (status, pg_temp.mes_da('c3'), pg_temp.pagamento('2027-01-01'))::text from public.movimento
            where id = pg_temp.id('c3')),
          ('na_fatura', '2027-02-01'::date, 110.00)::text, 'de volta à próxima, ela sai do pagamento');
select public.mover_despesa(pg_temp.id('c3'), 'proxima');
select is((select (mes_referencia, data_fechamento, vencimento, status)::text from public.fatura
            where id = pg_temp.fatura('2027-03-01')),
          ('2027-03-01'::date, '2027-02-25'::date, '2027-03-05'::date, 'aberta')::text,
          'a próxima fatura que ainda não existe é criada pela previsão do cartão');
select is(pg_temp.mes_da('c3'), '2027-03-01'::date, 'e a compra vai para ela');
insert into ids values ('debito', public.salvar_despesa(null, 10, '2026-12-10', 'debito', pg_temp.id('itau')));
select throws_ok(format($$select public.mover_despesa(%L, 'proxima')$$, pg_temp.id('debito')),
                 '22023', 'Só compra no crédito muda de fatura', 'só o crédito muda de fatura');
select throws_ok(format($$select public.mover_despesa(%L, 'depois')$$, pg_temp.id('c3')),
                 '22023', 'Escolha a fatura anterior ou a próxima', 'só para a anterior ou a próxima');

-- Na fatura paga, o total não fica zerado nem negativo.
select public.excluir_despesa(pg_temp.id('c4'));
select is(pg_temp.pagamento('2027-01-01'), 80.00, 'restam a compra de 100 e o estorno de 20');
select throws_ok(format($$select public.mover_despesa(%L, 'proxima')$$, pg_temp.id('c1')),
                 '22023', 'A fatura de 01/2027 do Latam já foi paga e ficaria com o total zerado ou negativo: desfaça o pagamento dela antes',
                 'mudança que deixaria a fatura paga negativa é recusada');


-- Desfazer o pagamento -----------------------------------------------------------
select public.desfazer_pagamento(pg_temp.fatura('2027-01-01'));
select is((select (f.status, array_agg(distinct d.status), count(m.id))::text from public.fatura f
             join public.movimento d on d.fatura_id = f.id and d.tipo in ('saida', 'estorno')
             left join public.movimento m on m.fatura_id = f.id and m.tipo = 'pagamento_fatura'
            where f.id = pg_temp.fatura('2027-01-01') group by f.status),
          ('fechada', array['na_fatura']::public.status_movimento[], 0)::text,
          'desfazer apaga o movimento, as despesas voltam para a fatura e ela volta a fechada');
select throws_ok(format($$select public.desfazer_pagamento(%L)$$, pg_temp.fatura('2027-01-01')),
                 '22023', 'Esta fatura não está paga', 'só se desfaz o pagamento de fatura paga');


-- Total negativo ou zero -----------------------------------------------------------
select public.mover_despesa(pg_temp.id('c1'), 'proxima');
select throws_ok(format($$select public.pagar_fatura(%L, %L, '2027-01-05')$$, pg_temp.fatura('2027-01-01'), pg_temp.id('itau')),
                 '22023', 'O total da fatura está negativo em R$ 20,00: mova o estorno para a próxima fatura, como o banco faz com o saldo a favor',
                 'fatura com total negativo não se paga');
select public.mover_despesa(pg_temp.id('e1'), 'proxima');
select is(public.pagar_fatura(pg_temp.fatura('2027-01-01'), pg_temp.id('itau'), '2027-01-05'), null::uuid,
          'fatura com total zero se paga sem movimento');
select is((select status::text from public.fatura where id = pg_temp.fatura('2027-01-01')), 'paga', 'e fica paga');
select throws_ok($$select public.salvar_despesa(null, 10, '2026-12-11', 'credito', null, pg_temp.id('latam'))$$,
                 '22023', 'A fatura de 01/2027 do Latam foi quitada com total zero: desfaça o pagamento dela antes de mudar o total',
                 'fatura quitada com total zero não recebe compra');


-- Corrigir as datas reais ----------------------------------------------------------
select public.corrigir_datas_fatura(pg_temp.fatura('2027-02-01'), '2027-01-27', '2027-02-08');
select is((select (mes_referencia, data_fechamento, vencimento)::text from public.fatura where id = pg_temp.fatura('2027-02-01')),
          ('2027-02-01'::date, '2027-01-27'::date, '2027-02-08'::date)::text,
          'as datas reais mudam, e o mês da fatura fica');
select is((select count(*) from public.movimento where fatura_id = pg_temp.fatura('2027-02-01') and tipo in ('saida', 'estorno')), 3::bigint,
          'as compras que já estavam nela ficam');
insert into ids values ('c6', public.salvar_despesa(null, 15, '2027-01-26', 'credito', null, pg_temp.id('latam')));
select is(pg_temp.mes_da('c6'), '2027-02-01'::date, 'a compra lançada depois segue a data nova de fechamento');
select throws_ok(format($$select public.corrigir_datas_fatura(%L, '2027-01-27', '2027-01-27')$$, pg_temp.fatura('2027-02-01')),
                 '22023', 'O vencimento precisa ser depois do fechamento', 'o vencimento vem depois do fechamento');
select throws_ok(format($$select public.corrigir_datas_fatura(%L, '2026-12-20', '2027-02-05')$$, pg_temp.fatura('2027-02-01')),
                 '22023', 'O fechamento precisa ser depois do da fatura anterior (25/12/2026)',
                 'o fechamento não passa para antes do da fatura anterior');
select throws_ok(format($$select public.corrigir_datas_fatura(%L, '2027-02-25', '2027-03-05')$$, pg_temp.fatura('2027-02-01')),
                 '22023', 'O fechamento precisa ser antes do da próxima fatura (25/02/2027)',
                 'nem para depois do da próxima');
select throws_ok(format($$select public.corrigir_datas_fatura(%L, '2026-12-26', '2027-01-06')$$, pg_temp.fatura('2027-01-01')),
                 '22023', 'Esta fatura já foi paga: desfaça o pagamento para mudar as datas', 'fatura paga não muda de datas');


-- Cada um vê só o que é seu, e só com MFA ------------------------------------------
insert into ids values ('jan', pg_temp.fatura('2027-01-01')), ('fev', pg_temp.fatura('2027-02-01'));
select pg_temp.entrar('bbbbbbbb-0000-0000-0000-000000000002');
select throws_ok(format($$select public.pagar_fatura(%L, null, '2027-02-05')$$, pg_temp.id('fev')),
                 'P0002', 'Fatura não encontrada', 'outro usuário não paga a fatura');
select throws_ok(format($$select public.desfazer_pagamento(%L)$$, pg_temp.id('jan')),
                 'P0002', 'Fatura não encontrada', 'nem desfaz o pagamento');
select throws_ok(format($$select public.mover_despesa(%L, 'anterior')$$, pg_temp.id('c3')),
                 'P0002', 'Despesa não encontrada', 'nem move a compra');

select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001', 'aal1');
select throws_ok(format($$select public.fechar_fatura(%L)$$, pg_temp.id('fev')),
                 'P0002', 'Fatura não encontrada', 'sem MFA verificado, nem a fatura aparece');
reset role;

select ok(not has_function_privilege('anon', 'public.pagar_fatura(uuid, uuid, date)', 'execute'),
          'quem não está logado não paga fatura');

select * from finish();
rollback;
