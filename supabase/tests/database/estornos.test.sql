-- Testes do estorno (regra 22, passo 3 do web). Rodam com `pnpm test:db`.
begin;
create extension if not exists pgtap with schema extensions;

-- Cartão de crédito para os testes: tabela própria, sem saldo.
create function pg_temp.cartao(nome text, fecha int, vence int, pagadora uuid default null,
                                instituicao uuid default null) returns uuid
language sql as $$
  insert into public.cartao (nome, dia_fechamento, dia_vencimento, conta_pagadora_id, instituicao_id)
  values (nome, fecha, vence, pagadora, instituicao) returning id
$$;
select plan(33);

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

select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001');
set local role authenticated;
insert into ids values
  ('nubank', public.criar_conta('Nubank conta', 'corrente')),   -- vira a principal
  ('itau', public.criar_conta('Itaú conta', 'corrente')),
  ('latam', pg_temp.cartao('Latam', 25, 5));
insert into public.categoria (nome, tipo) values ('Mercado', 'gasto'), ('Casa', 'gasto');
insert into ids select lower(nome), id from public.categoria;


-- Débito: o dinheiro volta para a conta -----------------------------------------
insert into ids values ('compra', public.salvar_despesa(null, 100, '2026-12-10', 'debito', pg_temp.id('itau'), null,
                                                        pg_temp.id('mercado'), null, 'Mercado da esquina'));
insert into ids values ('e1', public.salvar_estorno(null, pg_temp.id('compra'), 30, '2026-12-12', '  Item faltando  '));
select is((select (tipo, valor, data, forma, conta_id, categoria_id, estabelecimento, descricao, status, estorno_de)::text
             from public.movimento where id = pg_temp.id('e1')),
          ('estorno', 30.00, '2026-12-12'::date, 'debito', pg_temp.id('itau'), pg_temp.id('mercado'), 'Mercado da esquina',
           'Item faltando', 'realizada', pg_temp.id('compra'))::text,
          'o estorno é um movimento de estorno ligado à original, na forma, conta e categoria dela');
-- A compra tirou 100 da conta; o estorno devolve 30.
select is((select saldo from public.saldos() where conta_id = pg_temp.id('itau')), -70.00,
          'no débito, o dinheiro volta para a conta num movimento de estorno');

select throws_ok(format($$select public.salvar_estorno(null, %L, 80, '2026-12-12')$$, pg_temp.id('compra')),
                 '22023', 'O estorno passa do valor da despesa: dá para estornar até R$ 70,00',
                 'o total estornado não passa do valor da compra');
insert into ids values ('e2', public.salvar_estorno(null, pg_temp.id('compra'), 70, '2026-12-13'));
select is((select sum(case tipo when 'estorno' then -valor else valor end) from public.movimento
            where id = pg_temp.id('compra') or estorno_de = pg_temp.id('compra')),
          0.00, 'estornar o resto zera a compra');
select throws_ok(format($$select public.salvar_estorno(null, %L, 1, '2026-12-09')$$, pg_temp.id('compra')),
                 '22023', 'O estorno não pode ser antes da compra', 'estorno antes da compra é recusado');

select public.salvar_estorno(pg_temp.id('e2'), null, 50, '2026-12-14');
-- A compra tirou 100; os estornos devolvem 30 e agora 50.
select is((select (m.valor, m.data, s.saldo)::text from public.movimento m, public.saldos() s
            where m.id = pg_temp.id('e2') and s.conta_id = pg_temp.id('itau')),
          (50.00, '2026-12-14'::date, -20.00)::text, 'editar o estorno acompanha o dinheiro que volta');
select throws_ok(format($$select public.salvar_estorno(%L, null, 71, '2026-12-14')$$, pg_temp.id('e2')),
                 '22023', 'O estorno passa do valor da despesa: dá para estornar até R$ 70,00',
                 'na edição, o próprio estorno não conta duas vezes');
select throws_ok(format($$select public.salvar_estorno(null, %L, 1, '2026-12-14')$$, pg_temp.id('e1')),
                 '22023', 'Estorno não se estorna: edite o valor dele', 'estorno de estorno é recusado');


-- A original com estorno ------------------------------------------------------
select throws_ok(format($$select public.salvar_despesa(%L, 100, '2026-12-10', 'pix', %L)$$,
                        pg_temp.id('compra'), pg_temp.id('itau')),
                 '22023', 'Esta despesa tem estorno: para trocar a forma, a conta ou o pagamento, exclua o estorno antes',
                 'a original não troca de forma enquanto tiver estorno');
select throws_ok(format($$select public.salvar_despesa(%L, 100, '2026-12-10', 'debito', %L)$$,
                        pg_temp.id('compra'), pg_temp.id('nubank')),
                 '22023', 'Esta despesa tem estorno: para trocar a forma, a conta ou o pagamento, exclua o estorno antes',
                 'nem de conta');
select throws_ok(format($$select public.salvar_despesa(%L, 79, '2026-12-10', 'debito', %L)$$,
                        pg_temp.id('compra'), pg_temp.id('itau')),
                 '22023', 'O valor não pode ficar abaixo do que já foi estornado (R$ 80,00)',
                 'nem fica abaixo do que já foi estornado');
select throws_ok(format($$select public.salvar_despesa(%L, 100, '2026-12-13', 'debito', %L)$$,
                        pg_temp.id('compra'), pg_temp.id('itau')),
                 '22023', 'A compra não pode ficar depois do estorno dela', 'nem fica depois do estorno');
select public.salvar_despesa(pg_temp.id('compra'), 120, '2026-12-11', 'debito', pg_temp.id('itau'), null, pg_temp.id('casa'),
                             null, 'Loja de casa');
select is((select array_agg(distinct (categoria_id, estabelecimento)::text) from public.movimento where estorno_de = pg_temp.id('compra')),
          array[(pg_temp.id('casa'), 'Loja de casa')::text],
          'a categoria e o estabelecimento novos valem para os estornos');
select throws_ok(format($$select public.salvar_despesa(%L, 5, '2026-12-12', 'debito', %L)$$, pg_temp.id('e1'), pg_temp.id('itau')),
                 '22023', 'Estorno não se edita por aqui', 'o estorno não se edita como despesa comum');


-- Crédito: entra na fatura da data do estorno ----------------------------------
-- Latam fecha dia 25 e vence dia 5.
insert into ids values ('cred', public.salvar_despesa(null, 300, '2026-12-20', 'credito', null, pg_temp.id('latam')));
insert into ids values ('ec', public.salvar_estorno(null, pg_temp.id('cred'), 100, '2026-12-22'));
select is((select (d.status, d.fatura_id = c.fatura_id)::text from public.movimento d, public.movimento c
            where d.id = pg_temp.id('ec') and c.id = pg_temp.id('cred')),
          ('na_fatura', true)::text, 'estorno antes do fechamento abate a mesma fatura');
-- O dinheiro só se move no movimento realizado e com conta.
select is((select count(*) from public.movimento
            where id = pg_temp.id('ec') and status = 'realizada' and conta_id is not null), 0::bigint,
          'no crédito, o estorno não devolve dinheiro em conta');
select is((select sum(case d.tipo when 'estorno' then -d.valor else d.valor end)
             from public.movimento d join public.movimento c on c.fatura_id = d.fatura_id
            where c.id = pg_temp.id('cred') and d.tipo in ('saida', 'estorno')),
          200.00, 'a fatura passa a somar a compra menos o estorno');

-- A fatura de janeiro foi paga. Fatura paga continua editável, e o pagamento
-- dela acompanha o novo total (regra 8).
reset role;
create or replace function public.hoje() returns date language sql stable set search_path = ''
as $$ select '2027-01-05'::date $$;
set local role authenticated;
select public.pagar_fatura((select fatura_id from public.movimento where id = pg_temp.id('cred')), pg_temp.id('itau'),
                           '2027-01-05');
insert into ids values ('ec3', public.salvar_estorno(null, pg_temp.id('cred'), 10, '2026-12-23'));
select is((select (d.status, m.valor)::text from public.movimento d
              join public.movimento m on m.fatura_id = d.fatura_id and m.tipo = 'pagamento_fatura'
            where d.id = pg_temp.id('ec3')),
          ('realizada', 190.00)::text, 'estorno com data numa fatura paga nasce pago e abate o pagamento dela');
select public.salvar_estorno(pg_temp.id('ec'), null, 90, '2026-12-22');
select is((select m.valor from public.movimento m join public.movimento d on d.fatura_id = m.fatura_id
            where d.id = pg_temp.id('ec') and m.tipo = 'pagamento_fatura'),
          200.00, 'editar estorno de fatura paga acompanha o pagamento');
insert into ids values ('ec2', public.salvar_estorno(null, pg_temp.id('cred'), 50, '2026-12-27'));
select is((select f.mes_referencia from public.movimento d join public.fatura f on f.id = d.fatura_id where d.id = pg_temp.id('ec2')),
          '2027-02-01'::date, 'mesmo com a fatura da compra paga, o estorno entra na fatura aberta na data dele');
select public.excluir_despesa(pg_temp.id('ec'));
select is((select m.valor from public.movimento m join public.movimento d on d.fatura_id = m.fatura_id
            where d.id = pg_temp.id('cred') and m.tipo = 'pagamento_fatura'),
          290.00, 'excluir estorno de fatura paga devolve o valor ao pagamento');


-- Boleto, sem forma e outras despesas -------------------------------------------
insert into ids values ('boleto', public.salvar_despesa(null, 80, '2026-12-05', 'boleto'));
select throws_ok(format($$select public.salvar_estorno(null, %L, 10, '2026-12-06')$$, pg_temp.id('boleto')),
                 '22023', 'Boleto a pagar não se estorna: corrija o valor da despesa', 'boleto a pagar não se estorna');

insert into ids values ('livre', public.salvar_despesa(null, 40, '2026-12-08', 'nenhuma'));
update public.usuario set conta_principal_id = pg_temp.id('itau') where id = 'aaaaaaaa-0000-0000-0000-000000000001';
select public.salvar_despesa(pg_temp.id('livre'), 45, '2026-12-08', 'nenhuma');
select is((select conta_id from public.movimento where id = pg_temp.id('livre')), pg_temp.id('nubank'),
          'editar a despesa sem forma mantém a conta principal de quando ela foi lançada (regra 3)');
insert into ids values ('el', public.salvar_estorno(null, pg_temp.id('livre'), 5, '2026-12-09'));
select is((select conta_id from public.movimento where id = pg_temp.id('el')), pg_temp.id('nubank'),
          'o estorno da despesa sem forma volta para a conta de onde o dinheiro saiu');


-- Exclusão --------------------------------------------------------------------
select throws_ok(format($$select public.excluir_despesa(%L)$$, pg_temp.id('livre')), '23503', null,
                 'a original com estorno não é excluída');
select public.excluir_despesa(pg_temp.id('el'));
select is((select count(*) from public.movimento where id = pg_temp.id('el')), 0::bigint, 'exclui o estorno');
-- Na Nubank fica só a despesa sem forma, de 45.
select is((select saldo from public.saldos() where conta_id = pg_temp.id('nubank')), -45.00,
          'e o dinheiro que tinha voltado sai da conta de novo');
select lives_ok(format($$select public.excluir_despesa(%L)$$, pg_temp.id('livre')),
                'sem estorno, a original sai');
select is((select (autor, operacao)::text from public.historico where registro_id = pg_temp.id('el') order by id desc limit 1),
          ('voce', 'DELETE')::text, 'a exclusão do estorno fica no histórico como sua');


-- Outro usuário ---------------------------------------------------------------
select pg_temp.entrar('bbbbbbbb-0000-0000-0000-000000000002');
select throws_ok(format($$select public.salvar_estorno(null, %L, 1, '2026-12-14')$$, pg_temp.id('compra')),
                 'P0002', 'Despesa não encontrada', 'o familiar não estorna despesa do dono');
select throws_ok(format($$select public.salvar_estorno(%L, null, 1, '2026-12-14')$$, pg_temp.id('e1')),
                 'P0002', 'Estorno não encontrado', 'nem edita estorno do dono');
reset role;

select is(has_function_privilege('anon', 'public.salvar_estorno(uuid, uuid, numeric, date, text)', 'execute'),
          false, 'a chave pública não estorna');

-- Sem MFA verificado, nem a despesa aparece.
select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001', 'aal1');
set local role authenticated;
select throws_ok(format($$select public.salvar_estorno(null, %L, 1, '2026-12-14')$$, pg_temp.id('cred')),
                 'P0002', 'Despesa não encontrada', 'sem MFA verificado, não estorna');
reset role;

select * from finish();
rollback;
