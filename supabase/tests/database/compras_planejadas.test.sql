-- Testes da lista de compras planejadas (issue #44): o cadastro, a ligação
-- com a compra lançada e o gasto do dia a dia que entra na média. Rodam com
-- `pnpm test:db`.
begin;
create extension if not exists pgtap with schema extensions;
select plan(34);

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
create function pg_temp.item(n text) returns public.compra_planejada language sql as $$
  select * from public.compra_planejada where id = pg_temp.id(n)
$$;
create function pg_temp.gasto(date, text) returns numeric language sql as $$
  select g.gasto from public.gasto_do_dia_a_dia() g
   where g.mes = $1 and g.categoria_id is not distinct from pg_temp.id($2)
$$;
-- O teste é uma transação só, e o histórico agrupa as operações pela hora da
-- transação: o passo dá às linhas da operação uma hora só delas, como em
-- historico.test.sql, para dar para desfazer uma operação sozinha.
create temp sequence passos;
grant usage on sequence passos to authenticated;
create function pg_temp.passo() returns void
language plpgsql security definer set search_path = '' as $$
declare
  k bigint := nextval('pg_temp.passos');
begin
  update public.historico set feito_em = now() - interval '1 day' + k * interval '1 second'
   where feito_em = now();
end;
$$;
create function pg_temp.ultima() returns bigint language sql as $$
  select historico_id from public.operacoes_do_historico(null, 1)
$$;
grant execute on function pg_temp.id(text), pg_temp.item(text), pg_temp.gasto(date, text), pg_temp.passo(),
  pg_temp.ultima() to authenticated;


-- Cadastros -------------------------------------------------------------------
select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001');
set local role authenticated;
insert into ids values ('nubank', public.criar_conta('Nubank conta', 'corrente'));
insert into public.cartao (nome, dia_fechamento, dia_vencimento) values ('Latam', 25, 5);
insert into ids select 'latam', id from public.cartao;
insert into public.categoria (nome, tipo) values ('Mercado', 'gasto'), ('Casa', 'gasto'), ('Salário', 'entrada');
insert into ids select lower(nome), id from public.categoria;
insert into public.meta (nome, valor_alvo) values ('Geladeira nova', 4000);
insert into ids select 'meta', id from public.meta;


-- O item ------------------------------------------------------------------------
insert into public.compra_planejada (nome, preco, descricao) values ('  Geladeira  ', 4000, '   ');
insert into ids select 'geladeira', id from public.compra_planejada;
select is((select (nome, prioridade, descricao, comprada_em)::text from public.compra_planejada where id = pg_temp.id('geladeira')),
          ('Geladeira', 'media', null::text, null::date)::text,
          'o nome perde os espaços, a prioridade é média e a descrição em branco fica vazia');

select throws_ok($$insert into public.compra_planejada (nome, preco) values ('Nada', 0)$$,
                 '23514', null, 'o preço precisa ser maior que zero');
select throws_ok($$insert into public.compra_planejada (nome, preco) values ('   ', 10)$$,
                 '23514', null, 'o nome não fica em branco');
select throws_ok(format($$insert into public.compra_planejada (nome, preco, prazo) values ('Passagem', 900, %L)$$,
                        (date_trunc('month', public.hoje()) + interval '3 months 4 days')::date),
                 '23514', null, 'o prazo é um mês: o dia 1');
select throws_ok($$insert into public.compra_planejada (nome, preco, preco_parcelado) values ('Sofá', 2000, 2200)$$,
                 '23514', null, 'o preço parcelado pede em quantas vezes');
select throws_ok($$insert into public.compra_planejada (nome, preco, parcelas_max) values ('Sofá', 2000, 30)$$,
                 '23514', null, 'parcela em até 24 vezes');
select throws_ok(format($$insert into public.compra_planejada (nome, preco, categoria_id) values ('Sofá', 2000, %L)$$,
                        pg_temp.id('salário')),
                 '22023', 'Escolha uma categoria de gasto', 'a categoria é de gasto');

insert into public.compra_planejada (nome, preco, parcelas_max, preco_parcelado, prazo, prioridade, categoria_id, meta_id)
values ('Notebook', 5000, 10, 5500, (date_trunc('month', public.hoje()) + interval '4 months')::date, 'alta',
        pg_temp.id('casa'), pg_temp.id('meta'));
insert into ids select 'notebook', id from public.compra_planejada where nome = 'Notebook';
select is((select (parcelas_max, preco_parcelado, prioridade)::text from public.compra_planejada where id = pg_temp.id('notebook')),
          (10, 5500.00, 'alta')::text, 'guarda o parcelado, o prazo e a prioridade');


-- Ligar à compra ----------------------------------------------------------------
insert into ids values ('compra', public.salvar_despesa(null, 3800, '2026-10-12', 'debito', pg_temp.id('nubank'),
                                                       null, pg_temp.id('casa'), 'Geladeira'));
update public.compra_planejada set movimento_id = pg_temp.id('compra') where id = pg_temp.id('geladeira');
select is((pg_temp.item('geladeira')).comprada_em, '2026-10-12'::date,
          'ligar ao lançamento marca a compra no dia dele');

insert into ids values ('entrada', public.salvar_movimento(null, 'entrada', 100, '2026-10-01', pg_temp.id('nubank')));
select throws_ok(format($$update public.compra_planejada set movimento_id = %L where id = %L$$,
                        pg_temp.id('entrada'), pg_temp.id('notebook')),
                 '22023', 'Ligue a uma despesa já lançada; no parcelado, à parcela 1', 'só liga a uma despesa');

insert into ids values ('parcelado', public.salvar_parcelamento(null, 5500, 10, '2026-10-15', pg_temp.id('latam'),
                                                                pg_temp.id('casa'), 'Notebook'));
insert into ids select 'parcela2', id from public.movimento where parcelamento_id = pg_temp.id('parcelado') and numero_parcela = 2;
insert into ids select 'parcela1', id from public.movimento where parcelamento_id = pg_temp.id('parcelado') and numero_parcela = 1;
select throws_ok(format($$update public.compra_planejada set movimento_id = %L where id = %L$$,
                        pg_temp.id('parcela2'), pg_temp.id('notebook')),
                 '22023', 'Ligue a uma despesa já lançada; no parcelado, à parcela 1', 'no parcelado, não liga a outra parcela');
update public.compra_planejada set movimento_id = pg_temp.id('parcela1') where id = pg_temp.id('notebook');
select is((pg_temp.item('notebook')).movimento_id, pg_temp.id('parcela1'), 'no parcelado, liga à parcela 1');

select public.salvar_parcelamento(pg_temp.id('parcelado'), 6000, 12, '2026-10-15', pg_temp.id('latam'), pg_temp.id('casa'), 'Notebook');
select is((pg_temp.item('notebook')).movimento_id, pg_temp.id('parcela1'), 'mudar o parcelado mantém a ligação com a parcela 1');

insert into public.compra_planejada (nome, preco) values ('Outra geladeira', 4000);
select throws_ok(format($$update public.compra_planejada set movimento_id = %L where nome = 'Outra geladeira'$$,
                        pg_temp.id('compra')),
                 '23505', null, 'uma compra lançada liga a um item só');

select pg_temp.passo();
select public.excluir_despesa(pg_temp.id('compra'));
select is((select (movimento_id, comprada_em)::text from public.compra_planejada where id = pg_temp.id('geladeira')),
          (null::uuid, null::date)::text, 'excluído o lançamento, o item volta para a lista');
select pg_temp.passo();
select public.desfazer_operacao(pg_temp.ultima());
select is((select (movimento_id, comprada_em)::text from public.compra_planejada where id = pg_temp.id('geladeira')),
          (pg_temp.id('compra'), '2026-10-12'::date)::text, 'desfazer a exclusão devolve o lançamento e a ligação');
select pg_temp.passo();

update public.compra_planejada set comprada_em = '2026-11-20' where id = pg_temp.id('geladeira');
select is((pg_temp.item('geladeira')).comprada_em, '2026-11-20'::date, 'dá para marcar comprada sem lançamento');
select throws_ok(format($$update public.compra_planejada set comprada_em = null, movimento_id = %L where id = %L$$,
                        pg_temp.id('parcela1'), pg_temp.id('geladeira')),
                 '23505', null, 'e o lançamento continua sendo de um item só');


-- Juntar numa meta ------------------------------------------------------------
select public.juntar_numa_meta((select id from public.compra_planejada where nome = 'Outra geladeira'));
select is((select (m.nome, m.valor_alvo, m.prazo)::text from public.compra_planejada c join public.meta m on m.id = c.meta_id
            where c.nome = 'Outra geladeira'),
          ('Outra geladeira', 4000.00, null::date)::text, 'juntar numa meta cria a meta com o nome e o preço do item, e liga os dois');
select throws_ok(format($$select public.juntar_numa_meta(%L)$$, (select id from public.compra_planejada where nome = 'Outra geladeira')),
                 '22023', 'Este item já tem uma meta', 'o item com meta não ganha outra');


-- Excluir o que o item aponta ---------------------------------------------------
insert into public.categoria (nome, tipo) values ('Presentes', 'gasto');
insert into ids select 'presentes', id from public.categoria where nome = 'Presentes';
insert into public.meta (nome, valor_alvo) values ('Natal', 500);
insert into ids select 'natal', id from public.meta where nome = 'Natal';
insert into public.compra_planejada (nome, preco, categoria_id, meta_id)
values ('Presente da mãe', 300, pg_temp.id('presentes'), pg_temp.id('natal'));
insert into ids select 'presente', id from public.compra_planejada where nome = 'Presente da mãe';
delete from public.categoria where id = pg_temp.id('presentes');
select is((pg_temp.item('presente')).categoria_id, null::uuid, 'excluir a categoria só tira ela do item');
select pg_temp.passo();
select public.excluir_meta(pg_temp.id('natal'));
select is((pg_temp.item('presente')).meta_id, null::uuid, 'excluir a meta só tira ela do item');
select pg_temp.passo();
select public.desfazer_operacao(pg_temp.ultima());
select is((pg_temp.item('presente')).meta_id, pg_temp.id('natal'), 'e desfazer devolve a meta ao item');
select pg_temp.passo();


-- Gasto do dia a dia --------------------------------------------------------------
-- Outubro: mercado no débito e no crédito (fatura de novembro), a geladeira da
-- lista, o notebook parcelado e uma conta fixa confirmada.
insert into ids values ('mercado1', public.salvar_despesa(null, 400, '2026-10-05', 'debito', pg_temp.id('nubank'), null, pg_temp.id('mercado')));
select public.salvar_despesa(null, 250, '2026-10-10', 'credito', null, pg_temp.id('latam'), pg_temp.id('mercado'));
select public.salvar_despesa(null, 60, '2026-10-20', 'pix', pg_temp.id('nubank'));
insert into ids values ('tv', public.salvar_despesa(null, 3000, '2026-10-22', 'debito', pg_temp.id('nubank'), null, pg_temp.id('casa'), 'TV'));
insert into public.compra_planejada (nome, preco, movimento_id) values ('TV', 3000, pg_temp.id('tv'));
select public.salvar_estorno(null, pg_temp.id('mercado1'), 50, '2026-10-25');
select public.salvar_estorno(null, pg_temp.id('tv'), 100, '2026-10-26');

select is(pg_temp.gasto('2026-10-01', 'mercado'), 350.00, 'o débito conta no mês da compra, e o estorno desconta');
select is(pg_temp.gasto('2026-11-01', 'mercado'), 250.00, 'o crédito conta no mês da fatura');
select is(pg_temp.gasto('2026-10-01', null), 60.00, 'o que não tem categoria vem numa linha sem categoria');
select is(pg_temp.gasto('2026-10-01', 'casa'), null, 'o comprado pela lista e o parcelado ficam de fora');
select is((select count(*)::int from public.gasto_do_dia_a_dia() g where g.categoria_id = pg_temp.id('casa')), 0,
          'nem as parcelas nem o estorno do que foi comprado pela lista entram em mês nenhum');

insert into ids values ('luz', public.salvar_conta_fixa(null, 'Luz', 'saida', 200, 10, pg_temp.id('casa'), 'pix', pg_temp.id('nubank')));
insert into ids select 'prevista', id from public.movimento
 where conta_fixa_id = pg_temp.id('luz') order by mes_conta_fixa limit 1;
select public.salvar_despesa(pg_temp.id('prevista'), 210, public.hoje(), 'pix', pg_temp.id('nubank'), null, pg_temp.id('casa'));
select is((select status from public.movimento where id = pg_temp.id('prevista')), 'realizada'::public.status_movimento,
          'a conta fixa foi confirmada');
select is((select count(*)::int from public.gasto_do_dia_a_dia() g where g.categoria_id = pg_temp.id('casa')), 0,
          'e a conta fixa, prevista ou confirmada, fica de fora');


-- Histórico e acesso ------------------------------------------------------------
select is((select count(*)::int from public.historico where tabela = 'compra_planejada' and registro_id = pg_temp.id('notebook')), 2,
          'o item entra no histórico: criado e ligado');

reset role;
select pg_temp.entrar('bbbbbbbb-0000-0000-0000-000000000002');
set local role authenticated;
select is((select count(*)::int from public.compra_planejada), 0, 'outra pessoa não vê a lista');
select is((select count(*)::int from public.gasto_do_dia_a_dia()), 0, 'nem o gasto do dia a dia');
reset role;
select ok(not has_table_privilege('anon', 'public.compra_planejada', 'select'), 'sem login, nada');

select * from finish();
rollback;
