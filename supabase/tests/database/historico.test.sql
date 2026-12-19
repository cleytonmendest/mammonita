-- Testes do histórico com desfazer (regras 34 e 35, passo 8 do web).
-- Rodam com `pnpm test:db`.
begin;
create extension if not exists pgtap with schema extensions;

-- Cartão de crédito para os testes: tabela própria, sem saldo.
create function pg_temp.cartao(nome text, fecha int, vence int, pagadora uuid default null,
                                instituicao uuid default null) returns uuid
language sql as $$
  insert into public.cartao (nome, dia_fechamento, dia_vencimento, conta_pagadora_id, instituicao_id)
  values (nome, fecha, vence, pagadora, instituicao) returning id
$$;
select plan(31);

create or replace function public.hoje() returns date language sql stable set search_path = ''
as $$ select '2027-01-10'::date $$;

create function pg_temp.entrar(sub text, aal text default 'aal2', cliente text default null) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    jsonb_strip_nulls(jsonb_build_object('sub', sub, 'role', 'authenticated', 'aal', aal, 'client_id', cliente,
      'session_id', case when cliente is not null then 'dddddddd-0000-0000-0000-000000000001' end))::text,
    true);
  perform set_config('app.motivo', '', true);
end;
$$;

-- O teste inteiro é uma transação só, e o histórico agrupa as operações pela
-- hora da transação. Depois de cada operação, as linhas dela ganham uma hora
-- só delas, em ordem, como se cada uma tivesse sido uma transação.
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

-- A operação mais recente.
create function pg_temp.ultima() returns bigint language sql as $$
  select historico_id from public.operacoes_do_historico(null, 1)
$$;
create function pg_temp.bloqueio(op bigint) returns text language sql as $$
  select public.bloqueio_do_desfazer(op)
$$;

insert into auth.users (id, email, raw_user_meta_data) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'dono@teste', '{"nome":"Dono"}'),
  ('bbbbbbbb-0000-0000-0000-000000000002', 'familia@teste', '{"nome":"Familiar"}');

-- O Claude do dono, com a sessão já liberada pelo app (claude.test.sql).
insert into public.conexao_ia (dono_id, cliente_id, autorizacao, sessao_id, liberada_em) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'cccccccc-0000-0000-0000-000000000001', 'teste', 'dddddddd-0000-0000-0000-000000000001', now());

create temp table ids (nome text primary key, id uuid);
create temp table ops (nome text primary key, id bigint);
create temp table tokens (nome text primary key, token text);
grant all on ids, ops, tokens to authenticated, anon;
create function pg_temp.id(n text) returns uuid language sql as $$ select id from ids where nome = n $$;
create function pg_temp.op(n text) returns bigint language sql as $$ select id from ops where nome = n $$;

select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001');
set local role authenticated;
insert into ids values
  ('nubank', public.criar_conta('Nubank conta', 'corrente', saldo_inicial => 1000)),   -- vira a principal
  ('itau', public.criar_conta('Itaú conta', 'corrente')),
  ('latam', pg_temp.cartao('Latam', 25, 5));
insert into public.categoria (nome, tipo, orcamento_mensal) values ('Mercado', 'gasto', 1000);
insert into ids select 'mercado', id from public.categoria where nome = 'Mercado';
select pg_temp.passo();


-- Sinal de vida do celular --------------------------------------------------------------
insert into tokens values ('s25', public.parear_celular('S25+'));
insert into ids select 's25', id from public.dispositivo;
select pg_temp.passo();
reset role;
select set_config('request.jwt.claims', '', true);
set local role anon;
select public.sinal_de_vida((select token from tokens where nome = 's25'));
reset role;
select is((select count(*) from public.historico where tabela = 'dispositivo'), 1::bigint,
  'o sinal de vida não grava no histórico quando só muda a hora do último contato');
select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001');
set local role authenticated;
select public.revogar_celular(pg_temp.id('s25'));
select pg_temp.passo();
select is(pg_temp.bloqueio(pg_temp.ultima()), 'Pareamento ou revogação do celular não se desfaz por aqui.',
  'a revogação do celular não se desfaz por aqui');


-- Uma operação é tudo o que uma ação gravou junto -----------------------------------------
insert into ids values
  ('feira', public.salvar_despesa(null, 100, '2027-01-05', 'debito', pg_temp.id('nubank'), null, pg_temp.id('mercado'), 'Feira'));
select pg_temp.passo();
insert into ops values ('lancar', pg_temp.ultima());
select set_eq(
  $$select r ->> 'tabela' as tabela, r ->> 'operacao' as operacao, (r ->> 'registro_id')::uuid as registro_id,
           (r -> 'depois' ->> 'conta_id')::uuid as conta_id
      from public.operacoes_do_historico(null, 1), jsonb_array_elements(registros) r$$,
  format($$values ('movimento', 'INSERT', %L::uuid, %L::uuid)$$, pg_temp.id('feira'), pg_temp.id('nubank')),
  'lançar no débito é uma operação só, com uma linha só: a compra, saindo da conta');
select results_eq(
  $$select autor::text, bloqueio from public.operacoes_do_historico(null, 1)$$,
  $$values ('voce', null::text)$$,
  'quem fez foi você, e dá para desfazer');


-- Desfazer e refazer uma edição -------------------------------------------------------------
select public.salvar_despesa(pg_temp.id('feira'), 120, '2027-01-05', 'debito', pg_temp.id('nubank'), null,
                             pg_temp.id('mercado'), 'Feira');
select pg_temp.passo();
insert into ops values ('editar', pg_temp.ultima());
select is(pg_temp.bloqueio(pg_temp.op('lancar')), 'A despesa mudou depois. Desfaça antes a mudança mais recente.',
  'o lançamento não se desfaz depois de a despesa ser editada');
select throws_ok(
  format('select public.desfazer_operacao(%s)', pg_temp.op('lancar')), 'P0001',
  'Não dá para desfazer: A despesa mudou depois. Desfaça antes a mudança mais recente.',
  'e a função recusa o desfazer');

select public.desfazer_operacao(pg_temp.op('editar'));
select pg_temp.passo();
insert into ops values ('desfazer_edicao', pg_temp.ultima());
-- A compra no débito é a própria saída: o saldo da conta acompanha o valor.
select results_eq(
  format($$select m.valor, s.saldo from public.movimento m join public.saldos() s on s.conta_id = m.conta_id
            where m.id = %L$$, pg_temp.id('feira')),
  $$values (100.00, 900.00)$$,
  'desfazer a edição volta a despesa ao valor de antes, e o saldo da conta junto');
select results_eq(
  format($$select desfaz_id, jsonb_array_length(desfeitos) from public.operacoes_do_historico(null, 1)$$),
  format($$values (%s::bigint, 1)$$, pg_temp.op('editar')),
  'o desfazer aponta para a operação desfeita e traz os registros dela');
select is(
  (select count(*) from public.historico
    where desfaz in (select (r ->> 'id')::bigint from public.operacoes_do_historico(null, 100) o,
                     jsonb_array_elements(o.registros) r where o.historico_id = pg_temp.op('editar'))),
  1::bigint, 'cada registro desfeito fica no histórico apontando para a linha que desfez');
select results_eq(
  format($$select desfeita_em is not null, bloqueio from public.operacoes_do_historico(null, 100)
            where historico_id = %s$$, pg_temp.op('editar')),
  $$values (true, 'Já foi desfeita.')$$,
  'a edição aparece como desfeita e não se desfaz de novo');

select public.desfazer_operacao(pg_temp.op('desfazer_edicao'));
select pg_temp.passo();
insert into ops values ('refazer', pg_temp.ultima());
select is((select valor from public.movimento where id = pg_temp.id('feira')), 120.00,
  'desfazer o desfazer refaz a edição');


-- Algo feito depois se apoia na operação ------------------------------------------------------
select public.salvar_estorno(null, pg_temp.id('feira'), 110, '2027-01-08');
select pg_temp.passo();
select is(pg_temp.bloqueio(pg_temp.op('refazer')),
  'Um estorno feito depois se apoia nesta compra. Desfaça antes o que veio depois.',
  'não volta a compra para R$ 100 depois de um estorno de R$ 110 sobre ela');


-- Desfazer uma exclusão --------------------------------------------------------------------
insert into ids values
  ('padaria', public.salvar_despesa(null, 50, '2027-01-06', 'debito', pg_temp.id('itau'), null, null, 'Padaria'));
select pg_temp.passo();
select public.excluir_despesa(pg_temp.id('padaria'));
select pg_temp.passo();
select public.desfazer_operacao(pg_temp.ultima());
select pg_temp.passo();
select results_eq(
  format($$select m.valor, m.descricao, m.conta_id, s.saldo
             from public.movimento m join public.saldos() s on s.conta_id = m.conta_id
            where m.id = %L$$, pg_temp.id('padaria')),
  format($$values (50.00, 'Padaria', %L::uuid, -50.00)$$, pg_temp.id('itau')),
  'desfazer a exclusão traz de volta a despesa, com o mesmo id, saindo da conta de novo');


-- O lugar para onde algo voltaria mudou depois -------------------------------------------------
-- Fecha dia 25 e vence dia 5: as duas compras de dezembro são da fatura de janeiro.
insert into ids values
  ('presente', public.salvar_despesa(null, 200, '2026-12-20', 'credito', null, pg_temp.id('latam'), pg_temp.id('mercado'))),
  ('livro', public.salvar_despesa(null, 80, '2026-12-21', 'credito', null, pg_temp.id('latam'), pg_temp.id('mercado')));
select pg_temp.passo();
insert into ids select 'janeiro', fatura_id from public.movimento where id = pg_temp.id('presente');
select public.mover_despesa(pg_temp.id('livro'), 'proxima');
select pg_temp.passo();
insert into ops values ('mover', pg_temp.ultima());
select is(pg_temp.bloqueio(pg_temp.op('mover')), null, 'mover a compra de fatura se desfaz');
select public.pagar_fatura(pg_temp.id('janeiro'), pg_temp.id('nubank'), '2027-01-05');
select pg_temp.passo();
select is(pg_temp.bloqueio(pg_temp.op('mover')),
  'A fatura para onde isto voltaria mudou depois. Desfaça antes a mudança mais recente.',
  'mas não depois de a fatura de janeiro, para onde ela voltaria, ser paga');
-- E o pagamento se desfaz: a fatura volta a aberta, como estava antes de pagar
-- (pagar também fecha), e as compras, a na_fatura.
select public.desfazer_operacao(pg_temp.ultima());
select pg_temp.passo();
select results_eq(
  format($$select f.status::text, d.status::text,
                  (select count(*) from public.movimento m where m.fatura_id = f.id and m.tipo = 'pagamento_fatura')
             from public.fatura f join public.movimento d on d.fatura_id = f.id and d.tipo = 'saida' where f.id = %L$$,
         pg_temp.id('janeiro')),
  $$values ('aberta', 'na_fatura', 0::bigint)$$,
  'desfazer o pagamento devolve a fatura e as compras ao que eram e apaga o pagamento');


-- Compra parcelada: as parcelas andam juntas ---------------------------------------------------
insert into ids values
  ('fone', public.salvar_parcelamento(null, 300, 3, '2026-12-22', pg_temp.id('latam'), pg_temp.id('mercado'), null, 'Loja do fone'));
select pg_temp.passo();
insert into ids select 'fone_' || numero_parcela, id from public.movimento where parcelamento_id = pg_temp.id('fone');
select public.salvar_parcela(pg_temp.id('fone_1'), 100, pg_temp.id('mercado'), 'Fone com estojo', 'Loja do fone');
select pg_temp.passo();
insert into ops values ('parcela_1', pg_temp.ultima());
select is(pg_temp.bloqueio(pg_temp.op('parcela_1')), null, 'mudar uma parcela se desfaz');
select public.salvar_parcela(pg_temp.id('fone_2'), 100, pg_temp.id('mercado'), 'Segunda parcela', 'Loja do fone');
select pg_temp.passo();
select is(pg_temp.bloqueio(pg_temp.op('parcela_1')),
  'Uma parcela desta compra mudou depois. Desfaça antes o que veio depois.',
  'mas não depois de outra parcela da mesma compra mudar');


-- Perfil: só as colunas que mudaram ---------------------------------------------------------
update public.usuario set conta_principal_id = pg_temp.id('itau') where id = 'aaaaaaaa-0000-0000-0000-000000000001';
select pg_temp.passo();
select public.desfazer_operacao(pg_temp.ultima());
select pg_temp.passo();
select is((select conta_principal_id from public.usuario), pg_temp.id('nubank'),
  'desfazer a troca da conta principal volta a anterior');


-- O banco ainda recusa o que quebraria uma ligação ----------------------------------------------
insert into public.categoria (nome, tipo) values ('Lazer', 'gasto');
select pg_temp.passo();
insert into ops values ('lazer', pg_temp.ultima());
select public.salvar_despesa(null, 30, '2027-01-07', 'debito', pg_temp.id('nubank'), null,
                             (select id from public.categoria where nome = 'Lazer'));
select pg_temp.passo();
select throws_ok(format('select public.desfazer_operacao(%s)', pg_temp.op('lazer')), 'P0001',
  'Não dá para desfazer: outro registro depende desta operação.',
  'não apaga uma categoria que uma despesa usa');
select is((select count(*) from public.categoria where nome = 'Lazer'), 1::bigint,
  'e nada muda quando o desfazer é recusado');


-- O que a rotina automática gravou --------------------------------------------------------
reset role;
select set_config('request.jwt.claims', '', true);
update public.categoria set orcamento_mensal = 900 where id = pg_temp.id('mercado');
select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001');
set local role authenticated;
select pg_temp.passo();
select results_eq(
  $$select autor::text, bloqueio from public.operacoes_do_historico(null, 1)$$,
  $$values ('regra', 'Gravada pela rotina automática. Não se desfaz por aqui.')$$,
  'o que a rotina gravou aparece, mas não se desfaz por aqui');


-- A IA desfaz só com motivo ------------------------------------------------------------------
insert into public.categoria (nome, tipo) values ('Viagem', 'gasto');
select pg_temp.passo();
insert into ops values ('viagem', pg_temp.ultima());
reset role;
update public.usuario set acesso_ia = true where id = 'aaaaaaaa-0000-0000-0000-000000000001';
select pg_temp.passo();
select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001', cliente => 'cccccccc-0000-0000-0000-000000000001');
set local role authenticated;
select throws_ok(format('select public.desfazer_operacao(%s)', pg_temp.op('viagem')), 'P0001',
  'Escrita da IA sem motivo (tabela categoria)', 'a IA não desfaz sem motivo');
select public.desfazer_operacao(pg_temp.op('viagem'), 'Categoria criada por engano');
select pg_temp.passo();
select results_eq(
  $$select autor::text, motivo from public.operacoes_do_historico(null, 1)$$,
  $$values ('ia', 'Categoria criada por engano')$$,
  'com motivo, o desfazer da IA fica no histórico com o motivo');
select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001');


-- Operação de antes da tabela única ----------------------------------------------------------
-- Uma compra lançada antes da mudança, gravada na tabela despesa, que saiu.
reset role;
insert into public.historico (id, dono_id, tabela, registro_id, operacao, depois, autor, feito_em) overriding system value
values (-2, 'aaaaaaaa-0000-0000-0000-000000000001', 'despesa', gen_random_uuid(), 'INSERT',
        '{"valor": 40.00, "data_compra": "2026-12-15", "forma": "debito", "status": "paga"}', 'voce',
        now() - interval '2 days');
set local role authenticated;
select throws_ok('select public.desfazer_operacao(-2)', 'P0001',
  'Não dá para desfazer: Despesas, parcelados e movimentos agora ficam numa tabela só: esta operação, de antes da mudança, não se desfaz por aqui.',
  'a operação antiga com despesa avisa que não se desfaz mais');


-- Leitura: ordem, páginas e quem vê ------------------------------------------------------------
select ok(
  (select bool_and(feito_em < (select feito_em from public.historico where id = pg_temp.op('lancar')))
          and count(*) > 0
     from public.operacoes_do_historico((select feito_em from public.historico where id = pg_temp.op('lancar')), 100)),
  'antes_de traz só as operações mais antigas');
select is((select count(*) from public.operacoes_do_historico(null, 2)), 2::bigint, 'limite corta a página');
select ok(
  (select bool_and(a.feito_em > b.feito_em)
     from (select feito_em, lead(feito_em) over (order by feito_em desc) as seguinte
             from public.operacoes_do_historico(null, 100)) a
     cross join lateral (select a.seguinte as feito_em) b
    where a.seguinte is not null),
  'as operações vêm da mais recente para a mais antiga');

select pg_temp.entrar('bbbbbbbb-0000-0000-0000-000000000002');
select is(
  (select count(*) from public.operacoes_do_historico(null, 100) where historico_id = pg_temp.op('lancar')),
  0::bigint, 'o familiar não vê as operações do dono');
select throws_ok(format('select public.desfazer_operacao(%s)', pg_temp.op('lancar')), 'P0001',
  'Não dá para desfazer: operação não encontrada.', 'nem as desfaz');

select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001', 'aal1');
select is((select count(*) from public.operacoes_do_historico(null, 100)), 0::bigint,
  'sem o MFA verificado, o histórico vem vazio');

select * from finish();
rollback;
