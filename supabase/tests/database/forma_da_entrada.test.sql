-- Testes da forma da entrada (issue #29): Pix, TED ou depósito ou dinheiro,
-- opcional e conferida com a conta que recebe, na entrada lançada e na conta
-- fixa de entrada. Rodam com `pnpm test:db`.
begin;
create extension if not exists pgtap with schema extensions;
select plan(28);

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
  ('aaaaaaaa-0000-0000-0000-000000000001', 'dono@teste', '{"nome":"Dono"}');

create temp table ids (nome text primary key, id uuid);
grant all on ids to authenticated;
create function pg_temp.id(n text) returns uuid language sql as $$ select id from ids where nome = n $$;
create function pg_temp.forma(n text) returns text language sql as $$
  select forma::text from public.movimento where id = pg_temp.id(n)
$$;
create function pg_temp.prevista(fixa text, mes text) returns public.movimento language sql as $$
  select m from public.movimento m where m.conta_fixa_id = pg_temp.id(fixa) and m.mes_conta_fixa = mes::date
$$;
create function pg_temp.fixa(n text) returns public.conta_fixa language sql as $$
  select c from public.conta_fixa c where c.id = pg_temp.id(n)
$$;

select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001');
set local role authenticated;
insert into ids values
  ('nubank', public.criar_conta('Nubank conta', 'corrente')),   -- vira a principal
  ('reserva', public.criar_conta('Reserva', 'poupanca')),
  ('carteira', public.criar_conta('Carteira', 'dinheiro'));
insert into public.categoria (nome, tipo) values ('Salário', 'entrada'), ('Casa', 'gasto');
insert into ids select 'salario', id from public.categoria where nome = 'Salário';
insert into ids select 'casa', id from public.categoria where nome = 'Casa';


-- Entrada lançada ---------------------------------------------------------------
insert into ids values
  ('pix', public.salvar_movimento(null, 'entrada', 100, '2027-01-05', pg_temp.id('nubank'), null,
                                  pg_temp.id('salario'), null, null, 'pix')),
  ('ted', public.salvar_movimento(null, 'entrada', 100, '2027-01-05', pg_temp.id('reserva'), forma => 'ted')),
  ('dinheiro', public.salvar_movimento(null, 'entrada', 100, '2027-01-05', pg_temp.id('carteira'),
                                       forma => 'dinheiro')),
  ('sem', public.salvar_movimento(null, 'entrada', 100, '2027-01-05', pg_temp.id('nubank')));
select is(pg_temp.forma('pix'), 'pix', 'a entrada guarda a forma escolhida');
select is(pg_temp.forma('ted'), 'ted', 'TED ou depósito entra na poupança');
select is(pg_temp.forma('dinheiro'), 'dinheiro', 'dinheiro entra na conta de dinheiro');
select is(pg_temp.forma('sem'), null, 'a forma é opcional');

select throws_ok(format($$select public.salvar_movimento(null, 'entrada', 10, '2027-01-05', %L, forma => 'dinheiro')$$,
                        pg_temp.id('nubank')),
                 '22023', 'A conta não combina com a forma de recebimento', 'dinheiro não entra em conta do banco');
select throws_ok(format($$select public.salvar_movimento(null, 'entrada', 10, '2027-01-05', %L, forma => 'pix')$$,
                        pg_temp.id('carteira')),
                 '22023', 'A conta não combina com a forma de recebimento', 'Pix não entra na conta de dinheiro');
select throws_ok(format($$select public.salvar_movimento(null, 'entrada', 10, '2027-01-05', %L, forma => 'debito')$$,
                        pg_temp.id('nubank')),
                 '22023', 'A entrada chega por Pix, TED ou depósito ou em dinheiro', 'débito não é forma de entrada');
select throws_ok(format($$select public.salvar_movimento(null, 'transferencia', 10, '2027-01-05', %L, %L, forma => 'pix')$$,
                        pg_temp.id('nubank'), pg_temp.id('reserva')),
                 '22023', 'Só a entrada tem forma por aqui', 'transferência não tem forma');
select throws_ok(format($$select public.salvar_movimento(null, 'ajuste', 10, '2027-01-05', %L, motivo => 'Acerto', forma => 'pix')$$,
                        pg_temp.id('nubank')),
                 '22023', 'Só a entrada tem forma por aqui', 'ajuste não tem forma');

select lives_ok(format($$select public.salvar_movimento(%L, 'entrada', 100, '2027-01-05', %L, forma => 'ted')$$,
                       pg_temp.id('pix'), pg_temp.id('nubank')),
                'edita a entrada');
select is(pg_temp.forma('pix'), 'ted', 'editar troca a forma');
select lives_ok(format($$select public.salvar_movimento(%L, 'entrada', 100, '2027-01-05', %L)$$,
                       pg_temp.id('pix'), pg_temp.id('nubank')),
                'edita a entrada sem forma');
select is(pg_temp.forma('pix'), null, 'editar sem forma deixa a entrada sem forma');

-- TED é só da entrada: a despesa não a aceita.
select throws_ok(format($$select public.salvar_despesa(null, 10, '2027-01-05', 'ted', %L)$$, pg_temp.id('nubank')),
                 '23514', null, 'a saída não aceita TED');


-- Conta fixa de entrada -----------------------------------------------------------
-- Hoje é 10/01 e o vencimento é no dia 20: a prevista de janeiro nasce.
insert into ids values
  ('salario_fixo', public.salvar_conta_fixa(null, 'Salário', 'entrada', 5000, 20, pg_temp.id('salario'), 'ted'));
select is((pg_temp.fixa('salario_fixo')).forma::text, 'ted', 'a conta fixa de entrada guarda a forma escolhida');
select is((select (m.forma, m.conta_id)::text from pg_temp.prevista('salario_fixo', '2027-01-01') m),
          ('ted', pg_temp.id('nubank'))::text, 'a prevista nasce com a forma da conta fixa, na conta padrão');

insert into ids values
  ('bico', public.salvar_conta_fixa(null, 'Bico', 'entrada', 300, 25, pg_temp.id('salario')));
select is((select ((pg_temp.fixa('bico')).forma, m.forma)::text from pg_temp.prevista('bico', '2027-01-01') m),
          (null::text, null::text)::text, 'a conta fixa de entrada pode ficar sem forma, e as previstas também');

select throws_ok(format($$select public.salvar_conta_fixa(null, 'Venda', 'entrada', 50, 20, %L, 'dinheiro')$$,
                        pg_temp.id('salario')),
                 '22023', 'Escolha a conta', 'dinheiro na conta fixa pede a conta');
select throws_ok(format($$select public.salvar_conta_fixa(null, 'Venda', 'entrada', 50, 20, %L, 'pix', %L)$$,
                        pg_temp.id('salario'), pg_temp.id('carteira')),
                 '22023', 'A conta não combina com a forma de recebimento', 'Pix não cai na conta de dinheiro');
select throws_ok(format($$select public.salvar_conta_fixa(null, 'Aluguel', 'saida', 2000, 15, %L, 'ted')$$,
                        pg_temp.id('casa')),
                 '22023', 'TED ou depósito é só na entrada', 'a conta fixa de saída não aceita TED');

-- Só este mês: muda a forma (e o valor) só da prevista de fevereiro.
select lives_ok(format($$select public.editar_prevista(%L, '2027-02-01', 'so_este', 'Salário', 5100, 20, %L, 'pix')$$,
                       pg_temp.id('salario_fixo'), pg_temp.id('salario')),
                'muda a forma só de fevereiro');
select is(((pg_temp.prevista('salario_fixo', '2027-02-01')).forma, (pg_temp.prevista('salario_fixo', '2027-03-01')).forma,
           (pg_temp.fixa('salario_fixo')).forma)::text,
          ('pix', 'ted', 'ted')::text, 'só este mês muda só a prevista do mês');

-- Este e os próximos, a partir de abril: dinheiro, na carteira.
select lives_ok(format($$select public.editar_prevista(%L, '2027-04-01', 'este_e_proximos', 'Salário', 5000, 20, %L,
                                                       'dinheiro', %L)$$,
                       pg_temp.id('salario_fixo'), pg_temp.id('salario'), pg_temp.id('carteira')),
                'muda a forma de abril em diante');
select is(((pg_temp.prevista('salario_fixo', '2027-03-01')).forma, (pg_temp.prevista('salario_fixo', '2027-04-01')).forma,
           (pg_temp.prevista('salario_fixo', '2027-12-01')).conta_id, (pg_temp.fixa('salario_fixo')).forma)::text,
          ('ted', 'dinheiro', pg_temp.id('carteira'), 'dinheiro')::text,
          'este e os próximos muda a conta fixa e as previstas dali em diante, com a conta');

-- Pelo cadastro (todos): mudar só a forma e a conta passa a forma para todas
-- as pendentes, inclusive a mudada só naquele mês, e o valor dela fica.
select lives_ok(format($$select public.salvar_conta_fixa(%L, 'Salário', 'entrada', 5000, 20, %L, 'ted', %L)$$,
                       pg_temp.id('salario_fixo'), pg_temp.id('salario'), pg_temp.id('reserva')),
                'muda a forma pelo cadastro');
select is(((pg_temp.prevista('salario_fixo', '2027-02-01')).valor, (pg_temp.prevista('salario_fixo', '2027-02-01')).forma,
           (pg_temp.prevista('salario_fixo', '2027-12-01')).forma, (pg_temp.prevista('salario_fixo', '2027-12-01')).conta_id)::text,
          (5100.00, 'ted', 'ted', pg_temp.id('reserva'))::text,
          'todas as pendentes ganham a forma e a conta; o valor de fevereiro fica');

-- Confirmar a prevista: a entrada realizada fica com a forma informada.
select lives_ok(format($$select public.salvar_movimento(%L, 'entrada', 5000, '2027-01-20', %L, null, %L, 'Salário', null, 'pix')$$,
                       (pg_temp.prevista('salario_fixo', '2027-01-01')).id, pg_temp.id('nubank'), pg_temp.id('salario')),
                'confirma a prevista de janeiro');
select is((select (m.status, m.forma)::text from pg_temp.prevista('salario_fixo', '2027-01-01') m),
          ('realizada', 'pix')::text, 'a entrada confirmada fica com a forma informada');

reset role;
select * from finish();
rollback;
