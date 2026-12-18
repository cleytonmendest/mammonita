-- Testes de entradas, transferências e ajustes (passo 3 do web). Rodam com `pnpm test:db`.
begin;
create extension if not exists pgtap with schema extensions;

-- Cartão de crédito para os testes: tabela própria, sem saldo.
create function pg_temp.cartao(nome text, fecha int, vence int, pagadora uuid default null,
                                instituicao uuid default null) returns uuid
language sql as $$
  insert into public.cartao (nome, dia_fechamento, dia_vencimento, conta_pagadora_id, instituicao_id)
  values (nome, fecha, vence, pagadora, instituicao) returning id
$$;
select plan(27);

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


-- Cadastros -------------------------------------------------------------------
select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001');
set local role authenticated;
insert into ids values
  ('nubank', public.criar_conta('Nubank conta', 'corrente')),
  ('itau', public.criar_conta('Itaú conta', 'corrente')),
  ('latam', pg_temp.cartao('Latam', 25, 5)),
  ('carteira', public.criar_conta('Carteira', 'dinheiro'));
insert into public.categoria (nome, tipo) values ('Salário', 'entrada'), ('Mercado', 'gasto');
insert into ids select lower(nome), id from public.categoria;

-- Sem MFA verificado, o banco esconde até a conta do próprio dono.
select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001', 'aal1');
select throws_ok(format($$select public.salvar_movimento(null, 'entrada', 10, '2026-12-10', %L)$$, pg_temp.id('nubank')),
                 'P0002', 'Conta não encontrada', 'sem MFA verificado, não lança movimento');
select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001');


-- Entrada (regra 21) ----------------------------------------------------------
insert into ids values ('salario', public.salvar_movimento(null, 'entrada', 5000, '2026-12-05', pg_temp.id('nubank'),
                                                           pg_temp.id('itau'), pg_temp.id('salário'), '  Empresa  ', 'ignorado'));
select is((select (tipo, valor, data, conta_id, conta_destino_id, categoria_id, descricao, motivo, status)::text
             from public.movimento where id = pg_temp.id('salario')),
          ('entrada', 5000.00, '2026-12-05'::date, pg_temp.id('nubank'), null::uuid, pg_temp.id('salário'),
           'Empresa', null::text, 'realizada')::text,
          'entrada guarda a categoria, ignora destino e motivo e limpa a descrição');
select lives_ok(format($$select public.salvar_movimento(null, 'entrada', 10, '2026-12-05', %L)$$, pg_temp.id('carteira')),
                'categoria é opcional na entrada');
select throws_ok(format($$select public.salvar_movimento(null, 'entrada', 10, '2026-12-05', %L, null, %L)$$,
                        pg_temp.id('nubank'), pg_temp.id('mercado')),
                 '23503', null, 'entrada não aceita categoria de gasto');
select throws_ok(format($$select public.salvar_movimento(null, 'entrada', 10, '2026-12-05', %L)$$, pg_temp.id('latam')),
                 'P0002', 'Conta não encontrada', 'cartão de crédito não recebe entrada: não é conta');
select throws_ok(format($$select public.salvar_movimento(null, 'entrada', 0, '2026-12-05', %L)$$, pg_temp.id('nubank')),
                 '22023', 'O valor precisa ser maior que zero', 'entrada de valor zero é recusada');
select throws_ok(format($$select public.salvar_movimento(null, 'saida', 10, '2026-12-05', %L)$$, pg_temp.id('nubank')),
                 '22023', 'Saída e estorno se lançam pela despesa', 'saída avulsa não se lança por aqui');


-- Transferência e saque (regras 5 e 23) ---------------------------------------
insert into ids values ('saque', public.salvar_movimento(null, 'transferencia', 200, '2026-12-06', pg_temp.id('nubank'),
                                                         pg_temp.id('carteira'), pg_temp.id('salário')));
select is((select (tipo, valor, conta_id, conta_destino_id, categoria_id)::text from public.movimento where id = pg_temp.id('saque')),
          ('transferencia', 200.00, pg_temp.id('nubank'), pg_temp.id('carteira'), null::uuid)::text,
          'saque é transferência da corrente para o dinheiro, sem categoria');
select throws_ok(format($$select public.salvar_movimento(null, 'transferencia', 10, '2026-12-06', %L)$$, pg_temp.id('nubank')),
                 '22023', 'Escolha a conta de destino', 'transferência pede o destino');
select throws_ok(format($$select public.salvar_movimento(null, 'transferencia', 10, '2026-12-06', %L, %L)$$,
                        pg_temp.id('nubank'), pg_temp.id('nubank')),
                 '22023', 'A conta de destino precisa ser outra', 'transferência para a mesma conta é recusada');
select throws_ok(format($$select public.salvar_movimento(null, 'transferencia', 10, '2026-12-06', %L, %L)$$,
                        pg_temp.id('nubank'), pg_temp.id('latam')),
                 'P0002', 'Conta não encontrada', 'transferência para o cartão não é pagamento de fatura');


-- Ajuste (regra 31) -----------------------------------------------------------
insert into ids values ('ajuste', public.salvar_movimento(null, 'ajuste', -35.5, '2026-12-07', pg_temp.id('itau'),
                                                          null, null, null, '  Tarifa que o banco não avisou  '));
select is((select (valor, motivo)::text from public.movimento where id = pg_temp.id('ajuste')),
          (-35.50, 'Tarifa que o banco não avisou')::text, 'ajuste negativo diminui o saldo e guarda o motivo');
select throws_ok(format($$select public.salvar_movimento(null, 'ajuste', 10, '2026-12-07', %L, null, null, null, '  ')$$,
                        pg_temp.id('itau')),
                 '22023', 'Informe o motivo do ajuste', 'ajuste sem motivo é recusado');
select throws_ok(format($$select public.salvar_movimento(null, 'ajuste', 0, '2026-12-07', %L, null, null, null, 'x')$$,
                        pg_temp.id('itau')),
                 '22023', 'O ajuste precisa de um valor diferente de zero', 'ajuste zero é recusado');


-- Edição ----------------------------------------------------------------------
select public.salvar_movimento(pg_temp.id('salario'), 'entrada', 5100, '2026-12-06', pg_temp.id('itau'), null, pg_temp.id('salário'));
select is((select (valor, data, conta_id)::text from public.movimento where id = pg_temp.id('salario')),
          (5100.00, '2026-12-06'::date, pg_temp.id('itau'))::text, 'edita valor, data e conta da entrada');
select public.salvar_movimento(pg_temp.id('salario'), 'transferencia', 5100, '2026-12-06', pg_temp.id('itau'),
                               pg_temp.id('nubank'), pg_temp.id('salário'));
select is((select (tipo, conta_destino_id, categoria_id)::text from public.movimento where id = pg_temp.id('salario')),
          ('transferencia', pg_temp.id('nubank'), null::uuid)::text, 'virar transferência tira a categoria');

-- A saída de uma despesa se edita pela despesa.
insert into ids values ('pix', public.salvar_despesa(null, 30, '2026-12-08', 'pix', pg_temp.id('nubank')));
insert into ids select 'saida_pix', id from public.movimento where despesa_id = pg_temp.id('pix');
select throws_ok(format($$select public.salvar_movimento(%L, 'entrada', 30, '2026-12-08', %L)$$,
                        pg_temp.id('saida_pix'), pg_temp.id('nubank')),
                 '22023', 'Este movimento é de uma despesa ou de um estorno: edite por lá',
                 'a saída de uma despesa não se edita como movimento');
select throws_ok(format($$select public.excluir_movimento(%L)$$, pg_temp.id('saida_pix')),
                 '22023', 'Este movimento é de uma despesa ou de um estorno: exclua por lá',
                 'nem se exclui como movimento');


-- Exclusão --------------------------------------------------------------------
select public.excluir_movimento(pg_temp.id('ajuste'));
select is((select count(*) from public.movimento where id = pg_temp.id('ajuste')), 0::bigint, 'exclui o ajuste');
select is((select (autor, operacao)::text from public.historico where registro_id = pg_temp.id('ajuste') order by id desc limit 1),
          ('voce', 'DELETE')::text, 'a exclusão fica no histórico como sua');


-- Outro usuário ---------------------------------------------------------------
select pg_temp.entrar('bbbbbbbb-0000-0000-0000-000000000002');
select is((select count(*) from public.movimento), 0::bigint, 'o familiar não vê os movimentos do dono');
select throws_ok(format($$select public.salvar_movimento(null, 'entrada', 1, '2026-12-06', %L)$$, pg_temp.id('nubank')),
                 'P0002', 'Conta não encontrada', 'o familiar não lança na conta do dono');
select throws_ok(format($$select public.salvar_movimento(%L, 'entrada', 1, '2026-12-06', %L)$$,
                        pg_temp.id('saque'), pg_temp.id('nubank')),
                 'P0002', null, 'o familiar não edita movimento do dono');
select throws_ok(format($$select public.excluir_movimento(%L)$$, pg_temp.id('saque')),
                 'P0002', 'Movimento não encontrado', 'o familiar não exclui movimento do dono');
reset role;
select is((select count(*) from public.movimento where id = pg_temp.id('saque')), 1::bigint, 'e o saque do dono continua lá');

select is(has_function_privilege('anon', 'public.salvar_movimento(uuid, public.tipo_movimento, numeric, date, uuid, uuid, uuid, text, text)', 'execute'),
          false, 'a chave pública não lança movimento');
select is(has_function_privilege('anon', 'public.excluir_movimento(uuid)', 'execute'),
          false, 'nem exclui');

select * from finish();
rollback;
