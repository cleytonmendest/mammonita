-- Testes das metas (issue #42): guardar, tirar, ajustar, concluir e o
-- progresso. Rodam com `pnpm test:db`. As datas saem de public.hoje() para o
-- teste não envelhecer.
begin;
create extension if not exists pgtap with schema extensions;
select plan(38);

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
create function pg_temp.dia(dias int) returns date language sql as $$ select public.hoje() - dias $$;
create function pg_temp.saldo(conta text) returns numeric language sql as $$
  select s.saldo from public.saldos() s where s.conta_id = pg_temp.id(conta)
$$;
create function pg_temp.progresso(meta text) returns record language sql as $$
  select (p.guardado, p.falta, p.ritmo, p.meses_ate_prazo, p.por_mes, p.mes_previsto, p.atingida_em)
    from public.metas_com_progresso() p where p.meta_id = pg_temp.id(meta)
$$;
grant execute on function pg_temp.id(text), pg_temp.dia(int), pg_temp.saldo(text), pg_temp.progresso(text) to authenticated;


-- Cadastros -------------------------------------------------------------------
select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001');
set local role authenticated;
insert into ids values
  ('nubank', public.criar_conta('Nubank conta', 'corrente')),
  ('itau', public.criar_conta('Itaú conta', 'corrente'));
insert into public.cartao (nome, dia_fechamento, dia_vencimento) values ('Latam', 25, 5);
insert into ids select 'latam', id from public.cartao;
select public.salvar_movimento(null, 'entrada', 5000, pg_temp.dia(60), pg_temp.id('nubank'));
insert into public.meta (nome, valor_alvo, prazo)
values ('Viagem de férias', 6000, (date_trunc('month', public.hoje()) + interval '7 months')::date),
       ('Reserva', 1000, null),
       ('Curso', 300, null);
insert into ids select lower(split_part(nome, ' ', 1)), id from public.meta;


-- Guardar e tirar -------------------------------------------------------------
insert into ids values ('guardar', public.salvar_movimento_da_meta(null, pg_temp.id('viagem'), 'guardar_meta', 500,
                                                                   pg_temp.dia(40), pg_temp.id('nubank')));
select is(pg_temp.saldo('nubank'), 4500.00, 'guardar tira do saldo da conta');
select is((select guardado from public.metas_com_progresso() where meta_id = pg_temp.id('viagem')), 500.00,
          'e põe na meta');
select is((select (tipo, status, conta_id, meta_id, categoria_id, forma)::text from public.movimento where id = pg_temp.id('guardar')),
          ('guardar_meta', 'realizada', pg_temp.id('nubank'), pg_temp.id('viagem'), null::uuid, null::text)::text,
          'guardar é realizado, com conta e meta, sem categoria nem forma');

insert into ids values ('tirar', public.salvar_movimento_da_meta(null, pg_temp.id('viagem'), 'tirar_meta', 200,
                                                                 pg_temp.dia(10), pg_temp.id('itau')));
select is(pg_temp.saldo('itau'), 200.00, 'tirar devolve para a conta escolhida, que pode ser outra');
select is((select guardado from public.metas_com_progresso() where meta_id = pg_temp.id('viagem')), 300.00,
          'e sai da meta');
select throws_ok(format($$select public.salvar_movimento_da_meta(null, %L, 'tirar_meta', 400, public.hoje(), %L)$$,
                        pg_temp.id('viagem'), pg_temp.id('itau')),
                 '22023', 'A meta Viagem de férias ficaria negativa, em −R$ 100,00',
                 'não tira mais do que a meta tem');
select throws_ok(format($$select public.salvar_movimento_da_meta(null, %L, 'guardar_meta', 10, public.hoje())$$,
                        pg_temp.id('viagem')),
                 '22023', 'Escolha a conta de onde sai o dinheiro', 'guardar pede a conta');
select throws_ok(format($$select public.salvar_movimento_da_meta(null, %L, 'tirar_meta', 10, public.hoje())$$,
                        pg_temp.id('viagem')),
                 '22023', 'Escolha a conta para onde volta o dinheiro', 'tirar pede a conta');
select throws_ok(format($$select public.salvar_movimento_da_meta(null, %L, 'guardar_meta', 10, public.hoje(), %L)$$,
                        pg_temp.id('viagem'), pg_temp.id('latam')),
                 'P0002', 'Conta não encontrada', 'cartão de crédito não guarda na meta: não é conta');
select throws_ok(format($$select public.salvar_movimento_da_meta(null, %L, 'guardar_meta', 0, public.hoje(), %L)$$,
                        pg_temp.id('viagem'), pg_temp.id('nubank')),
                 '22023', 'O valor precisa ser maior que zero', 'guardar zero é recusado');
select throws_ok(format($$select public.salvar_movimento_da_meta(null, %L, 'entrada', 10, public.hoje(), %L)$$,
                        pg_temp.id('viagem'), pg_temp.id('nubank')),
                 '22023', 'Na meta se guarda, se tira ou se ajusta', 'entrada não é lançamento de meta');


-- Ajuste da meta --------------------------------------------------------------
insert into ids values ('ajuste', public.salvar_movimento_da_meta(null, pg_temp.id('viagem'), 'ajuste', 50, public.hoje(),
                                                                  null, '  Rendimento da caixinha  '));
select is((select guardado from public.metas_com_progresso() where meta_id = pg_temp.id('viagem')), 350.00,
          'o ajuste corrige o que a meta tem');
select is((select (conta_id, motivo)::text from public.movimento where id = pg_temp.id('ajuste')),
          (null::uuid, 'Rendimento da caixinha')::text, 'sem conta e com o motivo limpo');
select is((select sum(saldo) from public.saldos()), 4700.00, 'e não mexe no saldo de conta nenhuma');
select throws_ok(format($$select public.salvar_movimento_da_meta(null, %L, 'ajuste', 5, public.hoje(), %L, 'x')$$,
                        pg_temp.id('viagem'), pg_temp.id('nubank')),
                 '22023', 'O ajuste da meta não mexe em conta', 'o ajuste da meta não leva conta');
select throws_ok(format($$select public.salvar_movimento_da_meta(null, %L, 'ajuste', 5, public.hoje(), null, '  ')$$,
                        pg_temp.id('viagem')),
                 '22023', 'Informe o motivo do ajuste', 'nem fica sem motivo');


-- Fora do fluxo e das outras telas --------------------------------------------
select ok((select entradas = case when date_trunc('month', pg_temp.dia(60)) = date_trunc('month', public.hoje()) then 5000 else 0 end
                  and saidas = 0 from public.fluxo_do_mes(public.hoje())),
          'guardar e tirar não são entrada nem saída do mês');
select throws_ok(format($$select public.salvar_movimento(%L, 'transferencia', 500, public.hoje(), %L, %L)$$,
                        pg_temp.id('guardar'), pg_temp.id('nubank'), pg_temp.id('itau')),
                 '22023', 'Este lançamento é de uma meta: edite pela meta', 'o lançamento da meta não vira outro movimento');
select throws_ok(format($$insert into public.movimento (tipo, status, valor, data, conta_id) values ('guardar_meta', 'realizada', 10, %L, %L)$$,
                        public.hoje(), pg_temp.id('nubank')),
                 '23514', null, 'guardar sem meta não passa pelo banco');
select throws_ok(format($$insert into public.movimento (tipo, status, valor, data, conta_id, meta_id) values ('entrada', 'realizada', 10, %L, %L, %L)$$,
                        public.hoje(), pg_temp.id('nubank'), pg_temp.id('viagem')),
                 '23514', null, 'nem entrada com meta');


-- Edição ----------------------------------------------------------------------
select public.salvar_movimento_da_meta(pg_temp.id('guardar'), pg_temp.id('viagem'), 'guardar_meta', 600, pg_temp.dia(40),
                                       pg_temp.id('nubank'));
select is(pg_temp.saldo('nubank'), 4400.00, 'editar o valor do guardar muda o saldo da conta');
select is((select guardado from public.metas_com_progresso() where meta_id = pg_temp.id('viagem')), 450.00, 'e o da meta');
select throws_ok(format($$select public.salvar_movimento_da_meta(%L, %L, 'tirar_meta', 600, public.hoje(), %L)$$,
                        pg_temp.id('guardar'), pg_temp.id('viagem'), pg_temp.id('nubank')),
                 '22023', 'O tipo do lançamento da meta não muda: exclua e lance de novo', 'guardar não vira tirar');
select throws_ok(format($$select public.excluir_movimento(%L)$$, pg_temp.id('guardar')),
                 '22023', 'A meta Viagem de férias ficaria negativa, em −R$ 150,00',
                 'excluir o guardar não deixa a meta negativa');


-- Progresso -------------------------------------------------------------------
-- 600 guardados, 200 tirados e 50 de ajuste nos últimos 3 meses: ritmo de 150
-- por mês. Faltam 5.550 em 8 meses (este e os 7 seguintes).
select is(pg_temp.progresso('viagem')::text,
          (450.00, 5550.00, 150.00, 8, 693.75,
           (date_trunc('month', public.hoje()) + interval '36 months')::date, null::date)::text,
          'falta, ritmo, meses até o prazo, quanto por mês e o mês previsto');
select public.salvar_movimento_da_meta(null, pg_temp.id('curso'), 'guardar_meta', 100, pg_temp.dia(20), pg_temp.id('nubank'));
select public.salvar_movimento_da_meta(null, pg_temp.id('curso'), 'guardar_meta', 200, pg_temp.dia(5), pg_temp.id('nubank'));
select is((select (falta, por_mes, mes_previsto, atingida_em)::text from public.metas_com_progresso() where meta_id = pg_temp.id('curso')),
          (0.00, null::numeric, null::date, pg_temp.dia(5))::text, 'a meta que chegou ao alvo diz quando');
select is(array(select nome from public.metas_com_progresso()), array['Curso', 'Viagem de férias', 'Reserva'],
          'a que atingiu primeiro, depois o prazo mais próximo, as sem prazo no fim');
update public.meta set valor_alvo = 600 where id = pg_temp.id('curso');
select is((select (falta, atingida_em)::text from public.metas_com_progresso() where meta_id = pg_temp.id('curso')),
          (300.00, null::date)::text, 'aumentar o alvo põe a meta em andamento de novo');


-- Concluir, reabrir e excluir -------------------------------------------------
update public.meta set concluida_em = public.hoje() where id = pg_temp.id('curso');
select throws_ok(format($$select public.salvar_movimento_da_meta(null, %L, 'guardar_meta', 10, public.hoje(), %L)$$,
                        pg_temp.id('curso'), pg_temp.id('nubank')),
                 '22023', 'A meta Curso está concluída: reabra para guardar de novo', 'meta concluída não recebe dinheiro novo');
select lives_ok(format($$select public.salvar_movimento_da_meta(null, %L, 'tirar_meta', 300, public.hoje(), %L)$$,
                       pg_temp.id('curso'), pg_temp.id('itau')),
                'mas dá para tirar o que ficou nela');
select is(array(select nome from public.metas_com_progresso()), array['Viagem de férias', 'Reserva', 'Curso'],
          'a concluída vai para o fim');
select is((select (guardado, maior_guardado)::text from public.metas_com_progresso() where meta_id = pg_temp.id('curso')),
          (0.00, 300.00)::text, 'a concluída lembra quanto juntou, mesmo depois de tirado');
update public.meta set concluida_em = null where id = pg_temp.id('curso');
select lives_ok(format($$select public.salvar_movimento_da_meta(null, %L, 'guardar_meta', 10, public.hoje(), %L)$$,
                       pg_temp.id('curso'), pg_temp.id('nubank')),
                'reaberta, volta a receber');
select throws_ok(format($$select public.excluir_meta(%L)$$, pg_temp.id('viagem')),
                 '22023', 'Esta meta já tem lançamentos, então não dá para excluir: conclua quando não precisar mais dela',
                 'meta com lançamento não se exclui');
select public.excluir_meta(pg_temp.id('reserva'));
select is((select count(*) from public.meta where id = pg_temp.id('reserva')), 0::bigint, 'a meta sem lançamento se exclui');
select is((select (autor, operacao)::text from public.historico where registro_id = pg_temp.id('tirar') order by id desc limit 1),
          ('voce', 'INSERT')::text, 'o lançamento da meta fica no histórico');


-- Outro usuário ---------------------------------------------------------------
select pg_temp.entrar('bbbbbbbb-0000-0000-0000-000000000002');
select is((select count(*) from public.metas_com_progresso()), 0::bigint, 'o familiar não vê as metas do dono');
select throws_ok(format($$select public.salvar_movimento_da_meta(null, %L, 'ajuste', 10, public.hoje(), null, 'x')$$,
                        pg_temp.id('viagem')),
                 'P0002', 'Meta não encontrada', 'nem lança nelas');
reset role;

select * from finish();
rollback;
