-- Testes do schema inicial: integridade, isolamento entre usuários, acesso da
-- IA e histórico. Rodam com `pnpm test:db` (pgTAP), numa transação desfeita
-- no fim.
begin;
create extension if not exists pgtap with schema extensions;
select plan(55);

-- "Loga" como um usuário: os mesmos claims que o Supabase põe no JWT. Com
-- cliente, simula o token que o Claude recebe do servidor OAuth. Por padrão a
-- sessão já passou pelo MFA (aal2); os casos sem MFA estão em mfa.test.sql.
create function pg_temp.entrar(sub text, cliente text default null, aal text default 'aal2') returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    (jsonb_build_object('sub', sub, 'role', 'authenticated', 'aal', aal)
     || case when cliente is null then '{}'::jsonb
             else jsonb_build_object('client_id', cliente, 'session_id', 'dddddddd-0000-0000-0000-000000000001') end)::text,
    true);
  perform set_config('app.motivo', '', true);
end;
$$;

-- Dono (A) e familiar (B). O perfil nasce pelo trigger do cadastro.
insert into auth.users (id, email, raw_user_meta_data) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'dono@teste', '{"nome":"Dono"}'),
  ('bbbbbbbb-0000-0000-0000-000000000002', 'familia@teste', '{"nome":"Familiar"}');

-- O Claude do dono, com a sessão já liberada pelo app (claude.test.sql).
insert into public.conexao_ia (dono_id, cliente_id, autorizacao, sessao_id, liberada_em) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'cccccccc-0000-0000-0000-000000000001', 'teste', 'dddddddd-0000-0000-0000-000000000001', now());
update public.usuario set acesso_ia = true where id = 'aaaaaaaa-0000-0000-0000-000000000001';


-- Dono pelo app: lançamentos válidos ------------------------------------------
select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001');
set local role authenticated;

select lives_ok($$insert into public.instituicao (id, nome) values
  ('10000000-0000-0000-0000-000000000001', 'Nubank'),
  ('10000000-0000-0000-0000-000000000002', 'Itaú')$$,
  'cadastra instituições');
select lives_ok($$insert into public.conta (id, nome, tipo, instituicao_id) values
  ('20000000-0000-0000-0000-000000000001', 'Nubank conta', 'corrente', '10000000-0000-0000-0000-000000000001'),
  ('20000000-0000-0000-0000-000000000004', 'Carteira', 'dinheiro', null)$$,
  'cadastra corrente e carteira');
select lives_ok($$insert into public.cartao (id, nome, instituicao_id, dia_fechamento, dia_vencimento) values
  ('20000000-0000-0000-0000-000000000002', 'Nubank cartão', '10000000-0000-0000-0000-000000000001', 25, 5),
  ('20000000-0000-0000-0000-000000000003', 'Latam Pass', '10000000-0000-0000-0000-000000000002', 3, 10)$$,
  'cadastra dois cartões');
select lives_ok($$update public.usuario set conta_principal_id = '20000000-0000-0000-0000-000000000001' where id = auth.uid()$$,
  'conta corrente vira a principal');
select lives_ok($$insert into public.categoria (id, nome, tipo, orcamento_mensal) values
  ('30000000-0000-0000-0000-000000000001', 'Mercado', 'gasto', 1500),
  ('30000000-0000-0000-0000-000000000002', 'Salário', 'entrada', null)$$,
  'cadastra categorias de gasto e de entrada');
select lives_ok($$insert into public.fatura (id, cartao_id, mes_referencia, data_fechamento, vencimento) values
  ('40000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002', '2027-01-01', '2026-12-25', '2027-01-05')$$,
  'cria fatura do cartão (mês do vencimento)');
select lives_ok($$insert into public.movimento (id, tipo, valor, data, categoria_id, forma, cartao_id, status, fatura_id) values
  ('50000000-0000-0000-0000-000000000001', 'saida', 300, '2026-12-20', '30000000-0000-0000-0000-000000000001', 'credito', '20000000-0000-0000-0000-000000000002', 'na_fatura', '40000000-0000-0000-0000-000000000001')$$,
  'compra no crédito, na fatura');
select lives_ok($$insert into public.movimento (tipo, valor, data, forma, cartao_id, status, fatura_id, estorno_de) values
  ('estorno', 100, '2026-12-22', 'credito', '20000000-0000-0000-0000-000000000002', 'na_fatura', '40000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000001')$$,
  'estorno no crédito: positivo, com tipo próprio e ligado à original');
select lives_ok($$insert into public.movimento (tipo, valor, data, forma, conta_id, status) values
  ('saida', 45.9, '2026-12-18', 'debito', '20000000-0000-0000-0000-000000000001', 'realizada')$$,
  'compra no débito é um movimento só, já realizado');
select lives_ok($$insert into public.movimento (tipo, valor, data, forma, conta_id, status) values
  ('saida', 80, '2026-12-10', 'nenhuma', '20000000-0000-0000-0000-000000000001', 'realizada')$$,
  'despesa livre na conta principal');
select lives_ok($$insert into public.movimento (tipo, valor, data, forma, status) values ('saida', 500, '2026-12-15', 'boleto', 'a_pagar')$$,
  'boleto a pagar ainda sem conta');
select lives_ok($$insert into public.movimento (tipo, valor, data, conta_id, motivo) values
  ('ajuste', 2500, '2026-12-01', '20000000-0000-0000-0000-000000000001', 'saldo inicial')$$,
  'saldo inicial como ajuste');
select lives_ok($$insert into public.movimento (tipo, valor, data, conta_id, conta_destino_id) values
  ('transferencia', 200, '2026-12-05', '20000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000004')$$,
  'saque é transferência para a carteira');
select lives_ok($$update public.cartao set finais = '{1234}' where id = '20000000-0000-0000-0000-000000000002'$$,
  'cadastra final do cartão');
select lives_ok($$insert into public.notificacao (pacote_android, texto_original, recebida_em, chave_idempotencia, classificacao) values
  ('com.nu.production', 'Compra de R$ 30,00 aprovada', '2026-12-17 10:00-03', 'k1', 'duvida')$$,
  'notificação nova entra em dúvida');


-- Dono pelo app: o que o banco recusa ------------------------------------------
select throws_ok($$insert into public.fatura (cartao_id, mes_referencia, data_fechamento, vencimento) values
  ('20000000-0000-0000-0000-000000000001', '2027-02-01', '2027-01-25', '2027-02-05')$$,
  '23503', null, 'recusa fatura numa conta corrente');
select throws_ok($$insert into public.movimento (tipo, valor, data, forma, conta_id, status, fatura_id) values
  ('saida', 10, '2026-12-20', 'credito', '20000000-0000-0000-0000-000000000001', 'na_fatura', '40000000-0000-0000-0000-000000000001')$$,
  '23514', null, 'recusa crédito numa conta');
select throws_ok($$insert into public.movimento (tipo, valor, data, forma, cartao_id, status, fatura_id) values
  ('saida', 10, '2026-12-20', 'credito', '20000000-0000-0000-0000-000000000001', 'na_fatura', '40000000-0000-0000-0000-000000000001')$$,
  '23503', null, 'recusa crédito com uma conta corrente no lugar do cartão');
select throws_ok($$insert into public.movimento (tipo, valor, data, forma, cartao_id, status) values
  ('saida', 10, '2026-12-20', 'debito', '20000000-0000-0000-0000-000000000002', 'realizada')$$,
  '23514', null, 'recusa débito num cartão de crédito');
select throws_ok($$insert into public.movimento (tipo, valor, data, forma, cartao_id, status, fatura_id) values
  ('saida', 10, '2026-12-20', 'credito', '20000000-0000-0000-0000-000000000003', 'na_fatura', '40000000-0000-0000-0000-000000000001')$$,
  '23503', null, 'recusa crédito na fatura de outro cartão');
select throws_ok($$insert into public.movimento (tipo, valor, data, forma, cartao_id, status) values
  ('saida', 10, '2026-12-20', 'credito', '20000000-0000-0000-0000-000000000002', 'na_fatura')$$,
  '23514', null, 'recusa crédito sem fatura');
select throws_ok($$insert into public.movimento (tipo, valor, data, forma, conta_id, status) values
  ('saida', 10, '2026-12-20', 'debito', '20000000-0000-0000-0000-000000000001', 'na_fatura')$$,
  '23514', null, 'recusa débito com status na_fatura');
select throws_ok($$insert into public.movimento (tipo, valor, data, forma, status) values ('saida', 10, '2026-12-20', 'pix', 'realizada')$$,
  '23514', null, 'recusa compra paga sem conta');
select throws_ok($$insert into public.movimento (tipo, valor, data, forma, conta_id, status) values
  ('saida', -10, '2026-12-20', 'pix', '20000000-0000-0000-0000-000000000001', 'realizada')$$,
  '23514', null, 'recusa valor negativo fora do ajuste');
select throws_ok($$insert into public.movimento (tipo, valor, data, categoria_id, forma, conta_id, status) values
  ('saida', 10, '2026-12-20', '30000000-0000-0000-0000-000000000002', 'pix', '20000000-0000-0000-0000-000000000001', 'realizada')$$,
  '23503', null, 'recusa compra com categoria de entrada');
select throws_ok($$insert into public.movimento (tipo, valor, data, conta_id) values
  ('ajuste', -50, '2026-12-01', '20000000-0000-0000-0000-000000000001')$$,
  '23514', null, 'recusa ajuste sem motivo');
select throws_ok($$insert into public.movimento (tipo, valor, data, conta_id, cartao_id, fatura_id) values
  ('pagamento_fatura', 200, '2027-01-05', '20000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002', '40000000-0000-0000-0000-000000000001'),
  ('pagamento_fatura', 100, '2027-01-05', '20000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002', '40000000-0000-0000-0000-000000000001')$$,
  '23505', null, 'recusa segundo pagamento da mesma fatura');
select throws_ok($$insert into public.movimento (tipo, valor, data, conta_id) values
  ('pagamento_fatura', 200, '2027-01-05', '20000000-0000-0000-0000-000000000001')$$,
  '23514', null, 'recusa pagamento de fatura sem fatura');
select throws_ok($$insert into public.movimento (tipo, valor, data, forma, conta_id, status) values
  ('estorno', 10, '2026-12-22', 'pix', '20000000-0000-0000-0000-000000000001', 'realizada')$$,
  '23514', null, 'recusa estorno sem a compra original');
select throws_ok($$insert into public.movimento (tipo, valor, data, conta_id, status) values
  ('saida', 10, '2026-12-20', '20000000-0000-0000-0000-000000000001', 'realizada')$$,
  '23514', null, 'recusa compra sem forma de pagamento');
select throws_ok($$insert into public.movimento (tipo, valor, data, forma, conta_id, status) values
  ('saida', 500, '2026-12-15', 'boleto', '20000000-0000-0000-0000-000000000001', 'realizada')$$,
  '23514', null, 'recusa boleto pago sem a data do pagamento');
select throws_ok($$insert into public.movimento (tipo, valor, data, forma, cartao_id, status, fatura_id, parcelamento_id, numero_parcela, num_parcelas) values
  ('saida', 10, '2026-12-20', 'credito', '20000000-0000-0000-0000-000000000002', 'na_fatura', '40000000-0000-0000-0000-000000000001', gen_random_uuid(), 3, 2)$$,
  '23514', null, 'recusa parcela além do número de parcelas');
select throws_ok($$update public.cartao set finais = '{12345}' where id = '20000000-0000-0000-0000-000000000002'$$,
  '23514', null, 'recusa final com mais de 4 dígitos');
select throws_ok($$insert into public.conta (nome, tipo) values ('X', 'cartao')$$,
  '22P02', null, 'recusa cartão como tipo de conta');
select throws_ok($$update public.usuario set conta_principal_id = '20000000-0000-0000-0000-000000000002' where id = auth.uid()$$,
  '23503', null, 'recusa cartão como conta principal');
select throws_ok($$update public.usuario set acesso_ia = true where id = auth.uid()$$,
  '42501', null, 'ninguém se dá acesso à IA pelo app');
select throws_ok($$insert into public.historico (dono_id, tabela, registro_id, operacao, autor) values
  (auth.uid(), 'x', gen_random_uuid(), 'INSERT', 'voce')$$,
  '42501', null, 'ninguém escreve direto no histórico');
select throws_ok($$insert into public.notificacao (pacote_android, texto_original, recebida_em, chave_idempotencia, classificacao, status, decidido_por, motivo, decidido_em) values
  ('com.nu.production', 'x', '2026-12-17 10:00-03', 'k2', 'transacao', 'aprovada', 'voce', 'teste', now())$$,
  '23514', null, 'recusa notificação aprovada sem movimento');
select throws_ok($$insert into public.notificacao (pacote_android, texto_original, recebida_em, chave_idempotencia, classificacao) values
  ('com.nu.production', 'Compra de R$ 30,00 aprovada', '2026-12-17 10:00-03', 'k1', 'duvida')$$,
  '23505', null, 'mesma notificação reenviada não cria linha nova');


-- Familiar (B): isolamento -----------------------------------------------------
select pg_temp.entrar('bbbbbbbb-0000-0000-0000-000000000002');

select is((select count(*) from public.conta), 0::bigint, 'familiar não vê as contas do dono');
select is((select count(*) from public.historico where dono_id <> auth.uid()), 0::bigint, 'familiar não vê o histórico do dono');
select is((select count(*) from public.usuario), 1::bigint, 'familiar vê só o próprio perfil');
select throws_ok($$insert into public.movimento (tipo, valor, data, forma, conta_id, status) values
  ('saida', 10, '2026-12-20', 'pix', '20000000-0000-0000-0000-000000000001', 'realizada')$$,
  '23503', null, 'familiar não aponta para a conta do dono');
select throws_ok($$insert into public.instituicao (dono_id, nome) values ('aaaaaaaa-0000-0000-0000-000000000001', 'Invasão')$$,
  '42501', null, 'familiar não grava em nome do dono');
select lives_ok($$update public.movimento set valor = 1 where id = '50000000-0000-0000-0000-000000000001'$$,
  'update do familiar na compra do dono não acha a linha (conferido no fim)');


-- Familiar pelo Claude, sem acesso_ia -------------------------------------------
select pg_temp.entrar('bbbbbbbb-0000-0000-0000-000000000002', 'cccccccc-0000-0000-0000-000000000001');

select is((select count(*) from public.usuario), 0::bigint, 'sem acesso_ia, a IA não vê nem os dados do familiar');
select throws_ok($$insert into public.instituicao (nome) values ('Banco do familiar')$$,
  '42501', null, 'sem acesso_ia, a IA não grava nada');


-- Dono pelo Claude, com acesso_ia ----------------------------------------------
select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001', 'cccccccc-0000-0000-0000-000000000001');

select is((select count(*) from public.conta) + (select count(*) from public.cartao), 4::bigint,
  'com acesso_ia, a IA vê as contas e os cartões do dono');
select throws_ok($$update public.movimento set descricao = 'mercado' where id = '50000000-0000-0000-0000-000000000001'$$,
  'P0001', null, 'IA não escreve sem motivo');
select set_config('app.motivo', 'categorizada pela auditoria', true);
select lives_ok($$update public.movimento set descricao = 'mercado' where id = '50000000-0000-0000-0000-000000000001'$$,
  'IA escreve com motivo');
select is(
  (select autor || ' | ' || motivo || ' | ' || cliente_oauth || ' | ' || (depois ->> 'descricao')
     from public.historico where tabela = 'movimento' and autor = 'ia'),
  'ia | categorizada pela auditoria | cccccccc-0000-0000-0000-000000000001 | mercado',
  'histórico registra autor ia, motivo, cliente e o novo valor');


-- Conferência final, como administrador ----------------------------------------
reset role;

-- Só os dois perfis deste teste: o banco local pode ter usuários de outros testes.
select is((select count(*) from public.historico where tabela = 'usuario' and operacao = 'INSERT' and autor = 'regra'
             and registro_id in ('aaaaaaaa-0000-0000-0000-000000000001', 'bbbbbbbb-0000-0000-0000-000000000002')),
  2::bigint, 'perfis criados no cadastro ficam como regra');
select ok((select count(*) from public.historico where autor = 'voce') > 10, 'escritas do dono pelo app ficam como voce');
select is((select count(*) from public.instituicao where nome in ('Invasão', 'Banco do familiar')),
  0::bigint, 'escritas recusadas não deixam rastro');
select is((select valor from public.movimento where id = '50000000-0000-0000-0000-000000000001'),
  300.00::numeric, 'compra do dono continua com o valor original');

select * from finish();
rollback;
