-- Testes das contas fixas e das previstas do mês (regras 17 a 20, passo 6 do
-- web). Rodam com `pnpm test:db`.
begin;
create extension if not exists pgtap with schema extensions;

-- Cartão de crédito para os testes: tabela própria, sem saldo.
create function pg_temp.cartao(nome text, fecha int, vence int, pagadora uuid default null,
                                instituicao uuid default null) returns uuid
language sql as $$
  insert into public.cartao (nome, dia_fechamento, dia_vencimento, conta_pagadora_id, instituicao_id)
  values (nome, fecha, vence, pagadora, instituicao) returning id
$$;
select plan(69);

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
-- Hoje é 10/01: vencimento no dia 15 ainda não passou, então a de janeiro nasce.
insert into ids values
  ('aluguel', public.salvar_conta_fixa(null, ' Aluguel ', 'saida', 2000, 15, pg_temp.id('casa'), 'boleto'));
select is((select (d.valor, d.data_compra, d.descricao, d.forma, d.conta_id, d.status)::text from pg_temp.despesa('aluguel', '2027-01-01') d),
          (2000.00, '2027-01-15'::date, 'Aluguel', 'boleto', null::uuid, 'prevista')::text,
          'a saída cadastrada antes do vencimento já tem a prevista do mês, com o valor estimado e a data do vencimento');
select is(pg_temp.gerada_ate('aluguel'), '2027-01-01'::date, 'a conta fixa guarda o mês já gerado');

-- Vencimento no dia 5 já passou: começa em fevereiro.
insert into ids values
  ('escola', public.salvar_conta_fixa(null, 'Escola', 'saida', 900, 5, pg_temp.id('casa'), 'pix', pg_temp.id('itau')));
select is(pg_temp.lancamentos('escola'), 0::bigint, 'cadastrada depois do vencimento, não tem prevista neste mês');
select is(pg_temp.gerada_ate('escola'), '2027-01-01'::date, 'e o mês conta como já passado');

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


-- Dispensar ---------------------------------------------------------------------------
insert into ids values
  ('academia', public.salvar_conta_fixa(null, 'Academia', 'saida', 120, 20, pg_temp.id('casa'), 'debito'));
select lives_ok($$select public.dispensar_prevista(pg_temp.id('academia'), '2027-01-01')$$, 'dispensa a prevista do mês');
select is(pg_temp.lancamentos('academia'), 0::bigint, 'a prevista dispensada some');
select throws_ok($$select public.dispensar_prevista(pg_temp.id('academia'), '2027-01-01')$$,
                 'P0002', 'Não há prevista pendente desta conta fixa neste mês', 'não há o que dispensar de novo');
select throws_ok($$select public.dispensar_prevista(pg_temp.id('aluguel'), '2027-01-01')$$,
                 'P0002', 'Não há prevista pendente desta conta fixa neste mês', 'o confirmado não se dispensa');

-- A prevista pendente não se exclui por Despesas nem por Movimentos.
insert into ids values
  ('bico', public.salvar_conta_fixa(null, 'Bico', 'entrada', 300, 25, pg_temp.id('salario'), null, pg_temp.id('vr')));
select throws_ok(format($$select public.excluir_movimento(%L)$$, (pg_temp.entrada('bico', '2027-01-01')).id),
                 '22023', 'Entrada prevista de conta fixa não se exclui por aqui: dispense em Contas fixas',
                 'a entrada prevista se dispensa em Contas fixas');
select is((select (m.conta_id, f.forma)::text from pg_temp.entrada('bico', '2027-01-01') m, public.conta_fixa f where f.id = pg_temp.id('bico')),
          (pg_temp.id('vr'), 'pix')::text, 'a entrada fixa pode cair na poupança');
reset role;
select is((select count(*) from public.despesa d where d.conta_fixa_id is not null and d.status = 'prevista'
             and d.dono_id in (select id from auth.users where email like '%@teste')), 0::bigint,
          'confirmadas e dispensadas, não sobra prevista de saída em janeiro');


-- A rotina do dia ---------------------------------------------------------------------
-- Ela roda sem usuário, como postgres. Mesmo dia: nada a gerar.
select set_config('request.jwt.claims', '', true);
select public.gerar_previstas_do_dia();
select is(pg_temp.lancamentos('academia'), 0::bigint, 'a rotina não traz de volta a prevista dispensada');
select is(pg_temp.lancamentos('escola'), 0::bigint, 'nem a de quem começa no mês seguinte');

-- Fevereiro: a rotina gera o mês de todo mundo.
create or replace function public.hoje() returns date language sql stable set search_path = ''
as $$ select '2027-02-02'::date $$;
select public.gerar_previstas_do_dia();
select is((select array_agg((c.nome, c.gerada_ate)::text order by c.nome) from public.conta_fixa c
             where c.dono_id in (select id from auth.users where email like '%@teste')),
          array[('Academia', '2027-02-01'::date)::text, ('Aluguel', '2027-02-01'::date)::text, ('Bico', '2027-02-01'::date)::text,
                ('Escola', '2027-02-01'::date)::text, ('Salário', '2027-02-01'::date)::text, ('Streaming', '2027-02-01'::date)::text],
          'no mês novo, a rotina gera a prevista de toda conta fixa ativa');
select is((select (d.valor, d.data_compra, d.status)::text from pg_temp.despesa('escola', '2027-02-01') d),
          (900.00, '2027-02-05'::date, 'prevista')::text, 'a escola começa em fevereiro');
select is((select d.data_compra from pg_temp.despesa('streaming', '2027-02-01') d), '2027-02-28'::date,
          'o dia 31 vira o último dia de fevereiro');
select is((select (m.valor, m.status)::text from pg_temp.entrada('emprego', '2027-02-01') m),
          (5000.00, 'prevista')::text, 'a entrada de fevereiro volta ao valor estimado');
select is((select h.autor::text from public.historico h
            where h.tabela = 'despesa' and h.registro_id = (pg_temp.despesa('escola', '2027-02-01')).id),
          'regra', 'o histórico registra a rotina como regra');

select public.gerar_previstas_do_dia();
select is((select count(*) from public.despesa d where d.mes_conta_fixa = '2027-02-01'
             and d.dono_id in (select id from auth.users where email like '%@teste'))
          + (select count(*) from public.movimento m where m.mes_conta_fixa = '2027-02-01'
             and m.dono_id in (select id from auth.users where email like '%@teste')),
          6::bigint, 'rodar de novo no mesmo mês não duplica');

-- Um mês sem rodar: a rotina recupera só o mês atual.
create or replace function public.hoje() returns date language sql stable set search_path = ''
as $$ select '2027-04-12'::date $$;
select public.gerar_previstas_do_dia();
select is((select array_agg(distinct d.mes_conta_fixa) from public.despesa d where d.conta_fixa_id = pg_temp.id('escola')),
          array['2027-02-01'::date, '2027-04-01'::date], 'depois de dias sem rodar, gera o mês atual, mesmo com o vencimento já passado');
select is((select schedule from cron.job where jobname = 'gerar-previstas-das-contas-fixas'), '0 6 * * *',
          'a rotina roda todo dia às 6h UTC, 3h de Brasília');

create or replace function public.hoje() returns date language sql stable set search_path = ''
as $$ select '2027-02-02'::date $$;
delete from public.despesa where mes_conta_fixa = '2027-04-01';
delete from public.movimento where mes_conta_fixa = '2027-04-01';
update public.conta_fixa set gerada_ate = '2027-02-01';


-- Editar ------------------------------------------------------------------------------
select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001');
set local role authenticated;
select lives_ok($$select public.salvar_conta_fixa(pg_temp.id('aluguel'), 'Aluguel', 'saida', 2200, 16, pg_temp.id('casa'), 'boleto')$$,
                'edita a conta fixa');
select is((select (d.valor, d.data_compra)::text from pg_temp.despesa('aluguel', '2027-02-01') d),
          (2200.00, '2027-02-16'::date)::text, 'a prevista pendente acompanha a edição');
select is((select (d.valor, d.data_compra)::text from pg_temp.despesa('aluguel', '2027-01-01') d),
          (2100.00, '2027-01-12'::date)::text, 'o que já foi confirmado não muda');
select throws_ok($$select public.salvar_conta_fixa(pg_temp.id('aluguel'), 'Aluguel', 'entrada', 2200, 16, pg_temp.id('salario'))$$,
                 '22023', 'A direção não muda depois de criada: cadastre outra conta fixa', 'a direção não muda');
select lives_ok($$select public.salvar_conta_fixa(pg_temp.id('emprego'), 'Salário', 'entrada', 5200, 20, pg_temp.id('salario'), null, pg_temp.id('itau'))$$,
                'edita a entrada');
select is((select (m.valor, m.conta_id)::text from pg_temp.entrada('emprego', '2027-02-01') m),
          (5200.00, pg_temp.id('itau'))::text, 'a entrada prevista acompanha valor e conta');

-- Desativar e reativar.
select lives_ok($$select public.salvar_conta_fixa(pg_temp.id('academia'), 'Academia', 'saida', 120, 20, pg_temp.id('casa'), 'debito', null, null, false)$$,
                'desativa a conta fixa');
select is(pg_temp.lancamentos('academia'), 0::bigint, 'desativar apaga a prevista pendente');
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
select is(pg_temp.gerada_ate('academia'), '2027-02-01'::date, 'e o mês fica marcado como gerado');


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
select throws_ok($$select public.dispensar_prevista(pg_temp.id('escola'), '2027-02-01')$$,
                 'P0002', 'Não há prevista pendente desta conta fixa neste mês', 'nem dispensa a prevista de outro');
select throws_ok($$select public.excluir_conta_fixa(pg_temp.id('escola'))$$,
                 'P0002', 'Conta fixa não encontrada', 'nem exclui a conta fixa de outro');

select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001', 'aal1');
select throws_ok($$select public.excluir_conta_fixa(pg_temp.id('escola'))$$,
                 'P0002', 'Conta fixa não encontrada', 'sem MFA verificado, nem a conta fixa aparece');
reset role;

select ok(not has_function_privilege('anon', 'public.salvar_conta_fixa(uuid, text, public.direcao, numeric, integer, uuid, public.forma_pagamento, uuid, uuid, boolean)', 'execute'),
          'quem não está logado não cadastra conta fixa');
select ok(not has_function_privilege('authenticated', 'public.gerar_previstas_do_dia()', 'execute'),
          'só a rotina gera as previstas de todo mundo');

select * from finish();
rollback;
