-- Testes do parser no banco: a leitura aplicada pela regra (filtros 1 a 3 e
-- duplicata do Google Wallet), a fila da rotina do pg_cron e a caixa de
-- entrada. Rodam com `pnpm test:db`. O texto lido vem pronto aqui; quem lê
-- o texto é a rota da Vercel, testada em lib/parser.
begin;

-- O Vault local pode já ter a URL e o segredo do ambiente de desenvolvimento:
-- o teste começa sem eles (tudo volta no rollback).
delete from vault.secrets where name in ('parser_url', 'parser_segredo');
create extension if not exists pgtap with schema extensions;

-- Cartão de crédito para os testes: tabela própria, sem saldo.
create function pg_temp.cartao(nome text, fecha int, vence int, pagadora uuid default null,
                                instituicao uuid default null) returns uuid
language sql as $$
  insert into public.cartao (nome, dia_fechamento, dia_vencimento, conta_pagadora_id, instituicao_id)
  values (nome, fecha, vence, pagadora, instituicao) returning id
$$;
select plan(100);

-- O dia de hoje fica fixo em 10/01/2027 (só nesta transação).
create or replace function public.hoje() returns date language sql stable set search_path = ''
as $$ select '2027-01-10'::date $$;

create function pg_temp.entrar(sub text, cliente text default null) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    (jsonb_build_object('sub', sub, 'role', 'authenticated', 'aal', 'aal2')
     || case when cliente is null then '{}'::jsonb else jsonb_build_object('client_id', cliente, 'session_id', 'dddddddd-0000-0000-0000-000000000001') end)::text,
    true);
  perform set_config('app.motivo', '', true);
end;
$$;

-- A rotina do pg_cron: sem usuário (autor `regra`).
create function pg_temp.sem_usuario() returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', true);
  perform set_config('app.motivo', '', true);
end;
$$;

-- O teste inteiro é uma transação só, e o histórico agrupa as operações pela
-- hora da transação. passo() dá às linhas gravadas até aqui uma hora só delas,
-- como se tivessem sido uma transação.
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

create temp table ids (nome text primary key, id uuid);
grant all on ids to authenticated;
create function pg_temp.id(n text) returns uuid language sql as $$ select id from ids where nome = n $$;
create function pg_temp.n(nome text) returns public.notificacao language sql as $$
  select x from public.notificacao x where x.id = pg_temp.id(nome)
$$;
-- A compra (movimento `saida`) que a notificação lançou.
create function pg_temp.d(nome text) returns public.movimento language sql as $$
  select d from public.movimento d where d.id = (pg_temp.n(nome)).movimento_id
$$;

-- Notificação recebida do celular, ainda não lida.
create function pg_temp.notif(nome text, dono uuid, pacote text, hora timestamptz, texto text default 'texto')
returns uuid language plpgsql as $$
declare
  v uuid;
begin
  insert into public.notificacao
    (dono_id, app_origem_id, pacote_android, texto_original, recebida_em, chave_idempotencia, classificacao)
  values (dono, (select a.id from public.app_origem a where a.dono_id = dono and a.pacote_android = pacote),
          pacote, texto, hora, nome, 'duvida')
  returning id into v;
  insert into ids values (nome, v);
  return v;
end;
$$;

-- Notificação de A lida pela regra.
create function pg_temp.ler(nome text, pacote text, hora timestamptz, leitura jsonb) returns void
language plpgsql as $$
begin
  perform pg_temp.notif(nome, 'aaaaaaaa-0000-0000-0000-000000000001', pacote, hora);
  perform public.aplicar_leitura(pg_temp.id(nome), leitura);
end;
$$;

insert into auth.users (id, email, raw_user_meta_data) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'dono@teste', '{"nome":"Dono"}'),
  ('bbbbbbbb-0000-0000-0000-000000000002', 'familia@teste', '{"nome":"Familiar"}');

-- O Claude do dono, com a sessão já liberada pelo app (claude.test.sql).
insert into public.conexao_ia (dono_id, cliente_id, autorizacao, sessao_id, liberada_em) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'cccccccc-0000-0000-0000-000000000001', 'teste', 'dddddddd-0000-0000-0000-000000000001', now());

-- Cadastros de A.
select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001');
set local role authenticated;
insert into public.instituicao (nome) values ('Nubank'), ('iFood'), ('Latam');
insert into ids select 'inst_' || lower(nome), id from public.instituicao;
insert into ids values
  ('nu_conta', public.criar_conta('Nubank conta', 'corrente', pg_temp.id('inst_nubank'))),  -- vira a principal
  ('nu_cartao', pg_temp.cartao('Nubank cartão', 25, 5, instituicao => pg_temp.id('inst_nubank'))),
  ('ifood_alim', public.criar_conta('iFood Alimentação', 'corrente', pg_temp.id('inst_ifood'))),  -- o saldo do benefício é uma corrente
  ('latam', pg_temp.cartao('Latam', 25, 5, instituicao => pg_temp.id('inst_latam')));
update public.cartao set finais = '{1234}' where id = pg_temp.id('nu_cartao');
update public.cartao set finais = '{4321}' where id = pg_temp.id('latam');
insert into public.app_origem (pacote_android, nome, instituicao_id) values
  ('com.nu.production', 'Nubank', pg_temp.id('inst_nubank')),
  ('br.com.ifood.benefits', 'iFood Benefícios', pg_temp.id('inst_ifood')),
  ('com.google.android.apps.walletnfcrel', 'Google Wallet', null),
  ('com.itau', 'Itaú', null);
insert into public.categoria (nome, tipo) values ('Mercado', 'gasto');
insert into ids select 'mercado', id from public.categoria where nome = 'Mercado';

-- Cadastros de B: um cartão com o mesmo final 1234 e um final 8888.
select pg_temp.entrar('bbbbbbbb-0000-0000-0000-000000000002');
insert into public.instituicao (nome) values ('Nubank');
insert into ids select 'inst_b', id from public.instituicao where dono_id = 'bbbbbbbb-0000-0000-0000-000000000002';
insert into ids values
  ('b_cartao', pg_temp.cartao('Cartão do B', 10, 20, instituicao => pg_temp.id('inst_b')));
update public.cartao set finais = '{1234,8888}' where id = pg_temp.id('b_cartao');
insert into public.app_origem (pacote_android, nome, instituicao_id) values ('com.nu.production', 'Nubank', pg_temp.id('inst_b'));

reset role;
select pg_temp.sem_usuario();


-- Filtro 1 e filtro 3 ---------------------------------------------------------------
select pg_temp.ler('oferta', 'com.itau', '2027-01-10 14:00+00',
  '{"id": "x", "tipo": "descarte", "motivo": "Oferta, empréstimo ou propaganda."}');
select is((select (x.status, x.classificacao, x.decidido_por, x.motivo)::text from pg_temp.n('oferta') x),
          ('descartada', 'informativo', 'regra', 'Oferta, empréstimo ou propaganda.')::text,
          'o descarte do filtro 1 fica descartado pela regra, com o motivo do parser');
select ok((pg_temp.n('oferta')).lida_em is not null and (pg_temp.n('oferta')).decidido_em is not null,
          'e fica lido, com a hora da decisão');
select is((pg_temp.n('oferta')).extraido, '{"tipo": "descarte", "motivo": "Oferta, empréstimo ou propaganda."}'::jsonb,
          'o que o parser leu fica guardado, sem o id');

select pg_temp.ler('estranha', 'com.itau', '2027-01-10 14:01+00', '{"tipo": "desconhecido"}');
select is((select (x.status, x.classificacao, x.decidido_por, x.motivo)::text from pg_temp.n('estranha') x),
          ('nova', 'duvida', null, 'O texto não bate com nenhum modelo conhecido deste app.')::text,
          'o texto desconhecido fica em dúvida, com o motivo');
select ok((pg_temp.n('estranha')).lida_em is not null, 'a dúvida também fica lida: a rotina não manda de novo');

select pg_temp.ler('ruim', 'com.nu.production', '2027-01-10 14:02+00',
  '{"tipo": "compra", "valor": "abc", "forma": "credito", "final": "1234"}');
select is((pg_temp.n('ruim')).motivo, 'Não deu para ler o valor da compra.', 'compra sem valor legível fica em dúvida');
select is((pg_temp.n('ruim')).movimento_id, null, 'e não lança nada');


-- Filtro 2: iFood, sem final, pela instituição do app -------------------------------
select pg_temp.ler('ifood1', 'br.com.ifood.benefits', '2027-01-10 15:00+00',
  '{"tipo": "compra", "valor": "47.15", "estabelecimento": "FARMACIA EXEMPLO", "forma": "debito"}');
select is((select (x.status, x.classificacao, x.decidido_por, x.motivo)::text from pg_temp.n('ifood1') x),
          ('aprovada', 'transacao', 'regra', 'Compra no débito em iFood Alimentação, a única conta possível (filtro 2).')::text,
          'compra no cartão do benefício com uma única conta da instituição entra aprovada pela regra (não auditada)');
select is((select (d.tipo, d.dono_id, d.valor, d.data, d.forma, d.conta_id, d.status, d.categoria_id, d.estabelecimento)::text
             from pg_temp.d('ifood1') d),
          ('saida', 'aaaaaaaa-0000-0000-0000-000000000001'::uuid, 47.15, '2027-01-10'::date, 'debito', pg_temp.id('ifood_alim'),
           'realizada', null::uuid, 'FARMACIA EXEMPLO')::text,
          'a despesa nasce do dono da notificação, paga, no débito da conta do benefício, sem categoria, na data de Brasília');
-- A compra no débito é a própria saída: não há outro movimento, e o valor sai
-- do saldo do benefício.
select is((select s.saldo from public.saldos() s where s.conta_id = pg_temp.id('ifood_alim')), -47.15,
          'com a saída tirando o valor do saldo do benefício');
select is((pg_temp.n('ifood1')).extraido ->> 'conta_id', pg_temp.id('ifood_alim')::text,
          'a conta fica guardada, para cruzar com o Google Wallet');
select is((select h.autor::text from public.historico h
            where h.tabela = 'movimento' and h.registro_id = (pg_temp.n('ifood1')).movimento_id),
          'regra', 'o histórico registra a regra como autora');

-- Compra às 23h30 de Brasília (02h30 UTC do dia seguinte) fica no dia de Brasília.
select pg_temp.ler('ifood_noite', 'br.com.ifood.benefits', '2027-01-11 02:30+00',
  '{"tipo": "compra", "valor": "9.90", "forma": "debito"}');
select is((pg_temp.d('ifood_noite')).data, '2027-01-10'::date, 'a data da compra é a de Brasília');

-- Lida de novo, nada muda.
select public.aplicar_leitura(pg_temp.id('ifood1'), '{"tipo": "descarte", "motivo": "x"}');
select is((pg_temp.n('ifood1')).status::text, 'aprovada', 'notificação já lida não é lida de novo');


-- Google Wallet ---------------------------------------------------------------------
-- 11 minutos depois do iFood, com o final do cartão do benefício, que só tem
-- débito: sem um cartão com esse final, o Wallet não acha a compra do banco.
select pg_temp.ler('wallet1', 'com.google.android.apps.walletnfcrel', '2027-01-10 15:11+00',
  '{"tipo": "compra", "valor": "47.15", "estabelecimento": "FARMACIA EXEMPLO", "final": "5678", "carteira": true}');
select is((select (x.status, x.motivo, x.movimento_id)::text from pg_temp.n('wallet1') x),
          ('nova', 'Nenhum cartão ou conta com final 5678. Cadastre o final no cartão ou na conta.', null::uuid)::text,
          'o Wallet com o final de um cartão só de débito fica em dúvida, sem lançar');
select is((select count(*) from public.movimento d where d.tipo = 'saida' and d.valor = 47.15), 1::bigint,
          'e a compra conta uma vez só');

-- Antes do banco: fica em dúvida e vira duplicata quando o Nubank chega.
select pg_temp.ler('wallet2', 'com.google.android.apps.walletnfcrel', '2027-01-10 16:00+00',
  '{"tipo": "compra", "valor": "21.90", "estabelecimento": "LOJA ONLINE", "final": "1234", "carteira": true}');
select is((select (x.status, x.motivo)::text from pg_temp.n('wallet2') x),
          ('nova', 'O Google Wallet não diz se foi débito ou crédito: fica em dúvida até a notificação do banco chegar.')::text,
          'o Wallet sozinho fica em dúvida');
select is((pg_temp.n('wallet2')).movimento_id, null, 'e não lança nada');

select pg_temp.ler('nu1', 'com.nu.production', '2027-01-10 16:00:03+00',
  '{"tipo": "compra", "valor": "21.90", "estabelecimento": "LOJA ONLINE", "final": "1234", "forma": "credito"}');
select is((select (d.forma, d.conta_id, d.cartao_id, d.status, d.data)::text from pg_temp.d('nu1') d),
          ('credito', null::uuid, pg_temp.id('nu_cartao'), 'na_fatura', '2027-01-10'::date)::text,
          'a compra no crédito pelo final entra na fatura do cartão');
select is((select (f.dono_id, f.mes_referencia, f.data_fechamento, f.vencimento)::text
             from public.fatura f where f.id = (pg_temp.d('nu1')).fatura_id),
          ('aaaaaaaa-0000-0000-0000-000000000001'::uuid, '2027-02-01'::date, '2027-01-25'::date, '2027-02-05'::date)::text,
          'a fatura nasce sem usuário, com o dono do cartão e os dias dele');
-- A compra no crédito não sai de conta nenhuma: só o pagamento da fatura sai.
select is((select s.saldo from public.saldos() s where s.conta_id = pg_temp.id('nu_conta')), 0::numeric,
          'crédito não tira da conta: a corrente do mesmo banco fica com o saldo de antes');
select is((select (x.status, x.duplicata_de, x.movimento_id)::text from pg_temp.n('wallet2') x),
          ('duplicata', pg_temp.id('nu1'), (pg_temp.n('nu1')).movimento_id)::text,
          'o Wallet que chegou antes vira duplicata do banco');

select pg_temp.ler('wallet3', 'com.google.android.apps.walletnfcrel', '2027-01-10 16:30+00',
  '{"tipo": "compra", "valor": "15.00", "final": "0000", "carteira": true}');
select is((pg_temp.n('wallet3')).motivo, 'Nenhum cartão ou conta com final 0000. Cadastre o final no cartão ou na conta.',
          'Wallet com final que não está cadastrado fica em dúvida');

-- Duas compras iguais em poucos minutos: a primeira entra, a segunda espera a
-- auditoria, que pergunta se foram duas compras.
select pg_temp.ler('nu2', 'com.nu.production', '2027-01-10 17:00+00',
  '{"tipo": "compra", "valor": "10.00", "final": "1234", "forma": "credito"}');
select pg_temp.ler('nu3', 'com.nu.production', '2027-01-10 17:05+00',
  '{"tipo": "compra", "valor": "10.00", "final": "1234", "forma": "credito"}');
select is((select array_agg(x.status::text order by x.recebida_em) from public.notificacao x
            where x.id in (pg_temp.id('nu2'), pg_temp.id('nu3'))),
          array['aprovada', 'nova'],
          'de duas compras iguais do banco, a segunda fica em dúvida');
select pg_temp.ler('wallet4', 'com.google.android.apps.walletnfcrel', '2027-01-10 17:06+00',
  '{"tipo": "compra", "valor": "10.00", "final": "1234", "carteira": true}');
select is((pg_temp.n('wallet4')).status::text, 'nova', 'e o Wallet da mesma hora fica em dúvida, para a auditoria');

-- Fora dos 30 minutos não cruza.
select pg_temp.ler('wallet5', 'com.google.android.apps.walletnfcrel', '2027-01-10 18:00+00',
  '{"tipo": "compra", "valor": "33.00", "final": "1234", "carteira": true}');
select pg_temp.ler('nu_longe', 'com.nu.production', '2027-01-10 18:31+00',
  '{"tipo": "compra", "valor": "33.00", "final": "1234", "forma": "credito"}');
select is((pg_temp.n('wallet5')).status::text, 'nova', 'Wallet a mais de 30 minutos do banco não vira duplicata');


-- Conta da compra ---------------------------------------------------------------------
select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001');
set local role authenticated;
update public.cartao set finais = finais || '7777'::text where id in (pg_temp.id('nu_cartao'), pg_temp.id('latam'));
reset role;
select pg_temp.sem_usuario();
select pg_temp.ler('nu4', 'com.nu.production', '2027-01-10 19:00+00',
  '{"tipo": "compra", "valor": "5.00", "final": "7777", "forma": "credito"}');
select is((pg_temp.n('nu4')).motivo, 'O final 7777 está em mais de um cartão.', 'final em dois cartões fica em dúvida');

select pg_temp.ler('itau1', 'com.itau', '2027-01-10 19:01+00', '{"tipo": "compra", "valor": "5.00", "forma": "debito"}');
select is((pg_temp.n('itau1')).motivo, 'Ligue o app Itaú a uma instituição em Contas.',
          'sem final e com o app sem instituição, fica em dúvida');

select pg_temp.ler('nu5', 'com.nu.production', '2027-01-10 19:02+00',
  '{"tipo": "compra", "valor": "30.00", "final": "1234", "forma": "debito"}');
select is((select (d.forma, d.conta_id, d.status)::text from pg_temp.d('nu5') d),
          ('debito', pg_temp.id('nu_conta'), 'realizada')::text,
          'débito com o final do cartão de crédito sai da corrente do mesmo banco (regra 33)');
select is((select s.saldo from public.saldos() s where s.conta_id = pg_temp.id('nu_conta')), -30.00,
          'com a saída tirando o valor do saldo da corrente');
select is((pg_temp.n('nu5')).extraido ->> 'cartao_id', pg_temp.id('nu_cartao')::text,
          'e o cartão continua sendo o do final');

-- O cartão só de débito não está em Cartões: o final dele não acha cartão, e
-- vale a instituição do app. A poupança do mesmo banco não paga compra.
select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001');
set local role authenticated;
insert into ids values ('nu_reserva', public.criar_conta('Nubank reserva', 'poupanca', pg_temp.id('inst_nubank')));
reset role;
select pg_temp.sem_usuario();
select pg_temp.ler('nu6', 'com.nu.production', '2027-01-10 19:03+00',
  '{"tipo": "compra", "valor": "30.00", "final": "9012", "forma": "debito"}');
select is((select (d.forma, d.conta_id, d.cartao_id)::text from pg_temp.d('nu6') d),
          ('debito', pg_temp.id('nu_conta'), null::uuid)::text,
          'débito com um final que não está em nenhum cartão sai da corrente do banco do app');

select pg_temp.ler('nu_sem_forma', 'com.nu.production', '2027-01-10 19:04+00',
  '{"tipo": "compra", "valor": "30.00", "final": "1234", "forma": "pix"}');
select is((pg_temp.n('nu_sem_forma')).motivo, 'Não deu para saber a forma de pagamento.',
          'forma fora de crédito e débito fica em dúvida');

-- Duas correntes na mesma instituição (regra 26).
select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001');
set local role authenticated;
insert into ids values ('ifood_ref', public.criar_conta('iFood Refeição', 'corrente', pg_temp.id('inst_ifood')));
reset role;
select pg_temp.sem_usuario();
select pg_temp.ler('ifood2', 'br.com.ifood.benefits', '2027-01-10 19:05+00',
  '{"tipo": "compra", "valor": "12.00", "forma": "debito"}');
select is((pg_temp.n('ifood2')).motivo,
          'Mais de uma conta para compra no débito na instituição do app iFood Benefícios: escolha qual.',
          'com duas correntes na instituição, fica em dúvida');

-- Conta arquivada não conta.
update public.conta set arquivada = true where id = pg_temp.id('ifood_ref');
select pg_temp.ler('ifood3', 'br.com.ifood.benefits', '2027-01-10 19:06+00',
  '{"tipo": "compra", "valor": "12.00", "forma": "debito"}');
select is((pg_temp.d('ifood3')).conta_id, pg_temp.id('ifood_alim'), 'conta arquivada fica fora da escolha');

-- Conta fixa prevista no mesmo cartão e mês (regra 19).
select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001');
set local role authenticated;
insert into ids values ('streaming',
  public.salvar_conta_fixa(null, 'Streaming', 'saida', 55.90, 20, pg_temp.id('mercado'), 'credito', null, pg_temp.id('latam')));
insert into ids select 'prevista', d.id from public.movimento d
  where d.conta_fixa_id = pg_temp.id('streaming') and d.mes_conta_fixa = '2027-01-01';
reset role;
select pg_temp.sem_usuario();
select pg_temp.ler('latam1', 'com.nu.production', '2027-01-10 19:07+00',
  '{"tipo": "compra", "valor": "55.90", "estabelecimento": "STREAMING", "final": "4321", "forma": "credito"}');
select is((pg_temp.n('latam1')).motivo,
          'Pode ser a conta fixa Streaming, prevista para este mês em Latam. Confirme a prevista ou lance como compra nova.',
          'compra no cartão de uma conta fixa ainda prevista fica em dúvida');
select is((pg_temp.n('latam1')).extraido ->> 'prevista_id', pg_temp.id('prevista')::text, 'com a prevista sugerida');

-- Fatura já fechada.
update public.fatura set status = 'fechada' where id = (pg_temp.d('nu1')).fatura_id;
select pg_temp.ler('nu7', 'com.nu.production', '2027-01-10 19:08+00',
  '{"tipo": "compra", "valor": "12.00", "final": "1234", "forma": "credito"}');
select is((pg_temp.n('nu7')).motivo, 'A fatura de Nubank cartão em que esta compra cai já fechou. Confira antes de lançar.',
          'compra numa fatura que já fechou fica em dúvida');
update public.fatura set status = 'aberta' where id = (pg_temp.d('nu1')).fatura_id;

-- Cada dono com os seus cartões.
select pg_temp.notif('b1', 'bbbbbbbb-0000-0000-0000-000000000002', 'com.nu.production', '2027-01-10 19:09+00');
select public.aplicar_leitura(pg_temp.id('b1'), '{"tipo": "compra", "valor": "8.00", "final": "1234", "forma": "credito"}');
select is((select (d.dono_id, d.cartao_id)::text from pg_temp.d('b1') d),
          ('bbbbbbbb-0000-0000-0000-000000000002'::uuid, pg_temp.id('b_cartao'))::text,
          'o mesmo final em donos diferentes cai no cartão do dono da notificação');
select is((select f.dono_id from public.fatura f where f.id = (pg_temp.d('b1')).fatura_id),
          'bbbbbbbb-0000-0000-0000-000000000002'::uuid, 'e a fatura também é dele');
select pg_temp.ler('nu8', 'com.nu.production', '2027-01-10 19:10+00',
  '{"tipo": "compra", "valor": "8.00", "final": "8888", "forma": "credito"}');
select is((pg_temp.n('nu8')).motivo, 'Nenhum cartão com final 8888. Cadastre o final em Cartões.',
          'o final de outro dono não serve');


-- Rotina do pg_cron -------------------------------------------------------------------
select pg_temp.notif('fila1', 'aaaaaaaa-0000-0000-0000-000000000001', 'com.itau', '2027-01-10 20:00+00', 'Aviso da agência');
select pg_temp.notif('fila2', 'aaaaaaaa-0000-0000-0000-000000000001', 'com.itau', '2027-01-10 20:01+00', 'Outro aviso');
select public.ler_notificacoes();
select is((pg_temp.n('fila1')).leitura_pedido_id, null, 'sem a URL e o segredo no Vault, a rotina não manda nada');

select vault.create_secret('http://parser.teste/api/parser', 'parser_url');
select vault.create_secret('segredo-de-teste', 'parser_segredo');
select public.ler_notificacoes();
select ok((pg_temp.n('fila1')).leitura_pedido_id is not null
          and (pg_temp.n('fila1')).leitura_pedido_id = (pg_temp.n('fila2')).leitura_pedido_id,
          'com o Vault, as não lidas vão num pedido só');
select is((select (q.method, q.url, q.headers ->> 'Authorization')::text
             from net.http_request_queue q where q.id = (pg_temp.n('fila1')).leitura_pedido_id),
          ('POST', 'http://parser.teste/api/parser', 'Bearer segredo-de-teste')::text,
          'o pedido vai por POST para a URL do Vault, com o segredo no cabeçalho');
select is((select jsonb_array_length(convert_from(q.body, 'utf8')::jsonb -> 'notificacoes')
             from net.http_request_queue q where q.id = (pg_temp.n('fila1')).leitura_pedido_id),
          2, 'com as duas notificações');
select is((select convert_from(q.body, 'utf8')::jsonb -> 'notificacoes' -> 0
             from net.http_request_queue q where q.id = (pg_temp.n('fila1')).leitura_pedido_id),
          jsonb_build_object('id', pg_temp.id('fila1'), 'pacote', 'com.itau', 'texto', 'Aviso da agência'),
          'cada uma com o id, o pacote e o texto');
select is((select count(*) from public.historico h
            where h.registro_id = pg_temp.id('fila1') and h.operacao = 'UPDATE'),
          0::bigint, 'o pedido de leitura não entra no histórico');

-- Ainda sem resposta: espera.
select public.ler_notificacoes();
select is((pg_temp.n('fila1')).tentativas_leitura, 0::smallint, 'sem resposta ainda, a rotina espera');

-- A resposta traz só a fila1.
insert into net._http_response (id, status_code, content, timed_out, created)
select (pg_temp.n('fila1')).leitura_pedido_id, 200,
       jsonb_build_object('leituras', jsonb_build_array(
         jsonb_build_object('id', pg_temp.id('fila1'), 'tipo', 'descarte', 'motivo', 'Sem valor em R$.')))::text,
       false, now();
create temp table pedido_antigo as select (pg_temp.n('fila2')).leitura_pedido_id as id;
select public.ler_notificacoes();
select is((select (x.status, x.motivo)::text from pg_temp.n('fila1') x), ('descartada', 'Sem valor em R$.')::text,
          'a rotina aplica a leitura que voltou');
select is((pg_temp.n('fila2')).tentativas_leitura, 1::smallint, 'a que não voltou conta uma falha');
select ok((pg_temp.n('fila2')).leitura_pedido_id is not null
          and (pg_temp.n('fila2')).leitura_pedido_id <> (select id from pedido_antigo),
          'e vai de novo num pedido novo');

-- Sem resposta em 2 minutos: falha.
update public.notificacao set leitura_pedida_em = now() - interval '3 minutes' where id = pg_temp.id('fila2');
select public.ler_notificacoes();
select is((pg_temp.n('fila2')).tentativas_leitura, 2::smallint, 'sem resposta em 2 minutos, conta outra falha');

-- Resposta com erro: falha.
insert into net._http_response (id, status_code, content, timed_out, created)
select (pg_temp.n('fila2')).leitura_pedido_id, 500, 'erro', false, now();
select public.ler_notificacoes();
select is((pg_temp.n('fila2')).tentativas_leitura, 3::smallint, 'resposta com erro conta uma falha');

-- Resposta que não é JSON: falha.
insert into net._http_response (id, status_code, content, timed_out, created)
select (pg_temp.n('fila2')).leitura_pedido_id, 200, '<html>', false, now();
select public.ler_notificacoes();
select is((pg_temp.n('fila2')).tentativas_leitura, 4::smallint, 'resposta que não é JSON conta uma falha');

-- A 5ª falha deixa em dúvida.
insert into net._http_response (id, status_code, content, timed_out, created)
select (pg_temp.n('fila2')).leitura_pedido_id, 200, '{"leituras": []}', false, now();
select public.ler_notificacoes();
select is((select (x.status, x.classificacao, x.tentativas_leitura, x.motivo)::text from pg_temp.n('fila2') x),
          ('nova', 'duvida', 5, 'A leitura automática falhou 5 vezes. Decida pelo texto original.')::text,
          'na 5ª falha, a notificação fica em dúvida');
select ok((pg_temp.n('fila2')).lida_em is not null and (pg_temp.n('fila2')).leitura_pedido_id is null,
          'e sai da fila');

-- Notificação já decidida na caixa de entrada não vai para o parser.
select pg_temp.notif('fila3', 'aaaaaaaa-0000-0000-0000-000000000001', 'com.itau', '2027-01-10 20:02+00');
update public.notificacao set status = 'descartada', decidido_por = 'voce', motivo = 'x', decidido_em = now()
 where id = pg_temp.id('fila3');
select public.ler_notificacoes();
select is((pg_temp.n('fila3')).leitura_pedido_id, null, 'notificação já decidida não vai para o parser');


-- Caixa de entrada --------------------------------------------------------------------
select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001');
set local role authenticated;

-- Descartar.
select throws_ok($$select public.descartar_notificacao(pg_temp.id('estranha'), '  ')$$, '22023',
  'Diga por que descartar', 'descartar pede o motivo');
select lives_ok($$select public.descartar_notificacao(pg_temp.id('estranha'), 'Aviso do banco')$$, 'descarta com motivo');
select is((select (x.status, x.classificacao, x.decidido_por, x.motivo)::text from pg_temp.n('estranha') x),
          ('descartada', 'informativo', 'voce', 'Aviso do banco')::text,
          'a notificação fica descartada por você, com o motivo');
select is((select (h.autor, h.motivo)::text from public.historico h
            where h.registro_id = pg_temp.id('estranha') order by h.id desc limit 1),
          ('voce', 'Aviso do banco')::text, 'o histórico guarda você e o motivo');
select throws_ok($$select public.descartar_notificacao(pg_temp.id('oferta'), 'De novo')$$, '22023',
  'Esta notificação já foi decidida', 'o que já foi decidido não se descarta de novo');

-- Lançar.
select pg_temp.passo();
insert into ids values ('desp_wallet3',
  public.lancar_da_notificacao(pg_temp.id('wallet3'), 15, '2027-01-10', 'debito', pg_temp.id('nu_conta'), null,
                               pg_temp.id('mercado'), null, 'PADARIA'));
select pg_temp.passo();
select is((select (d.tipo, d.valor, d.forma, d.conta_id, d.categoria_id, d.estabelecimento, d.status)::text
             from public.movimento d where d.id = pg_temp.id('desp_wallet3')),
          ('saida', 15.00, 'debito', pg_temp.id('nu_conta'), pg_temp.id('mercado'), 'PADARIA', 'realizada')::text,
          'lançar cria a despesa pela regra da forma, com o que foi conferido');
select is((select (x.status, x.classificacao, x.decidido_por, x.motivo, x.movimento_id)::text from pg_temp.n('wallet3') x),
          ('aprovada', 'transacao', 'voce', 'Lançada da caixa de entrada.', pg_temp.id('desp_wallet3'))::text,
          'e a notificação fica aprovada por você, ligada a ela');
select throws_ok($$select public.lancar_da_notificacao(pg_temp.id('wallet3'), 15, '2027-01-10', 'debito', pg_temp.id('nu_conta'))$$,
  '22023', 'Esta notificação já foi decidida', 'não se lança duas vezes');

-- Confirmar a prevista da conta fixa.
select is(public.lancar_da_notificacao(pg_temp.id('latam1'), 55.90, '2027-01-10', 'credito', null, pg_temp.id('latam'),
                                       pg_temp.id('mercado'), 'Streaming', 'STREAMING', null, pg_temp.id('prevista')),
          pg_temp.id('prevista'), 'com a prevista, lançar confirma a própria prevista');
select is((select (d.status, d.conta_fixa_id)::text from public.movimento d where d.id = pg_temp.id('prevista')),
          ('na_fatura', pg_temp.id('streaming'))::text, 'que vira a compra real, ainda ligada à conta fixa');
select is((pg_temp.n('latam1')).motivo, 'Confirmada como a conta fixa prevista.', 'com o motivo da confirmação');
select throws_ok($$select public.lancar_da_notificacao(pg_temp.id('nu7'), 12, '2027-01-10', 'credito', null, pg_temp.id('latam'),
                                                       null, null, null, null, pg_temp.id('prevista'))$$,
  '22023', 'A conta fixa prevista não está mais pendente', 'prevista já confirmada não se confirma de novo');

-- Marcar duplicata.
select lives_ok($$select public.marcar_duplicata(pg_temp.id('wallet4'), pg_temp.id('nu3'))$$, 'marca como duplicata');
select is((select (x.status, x.decidido_por, x.duplicata_de, x.movimento_id, x.motivo)::text from pg_temp.n('wallet4') x),
          ('duplicata', 'voce', pg_temp.id('nu3'), (pg_temp.n('nu3')).movimento_id, 'Mesma compra de outra notificação.')::text,
          'a duplicata aponta para a outra notificação e para a despesa dela');
select throws_ok($$select public.marcar_duplicata(pg_temp.id('nu4'), pg_temp.id('oferta'))$$, '22023',
  'A outra notificação foi descartada ou já é duplicata: escolha a que vale', 'não se marca duplicata de uma descartada');
select throws_ok($$select public.marcar_duplicata(pg_temp.id('nu4'), pg_temp.id('nu4'))$$, '22023',
  'Escolha outra notificação', 'nem dela mesma');

-- Conferir.
select lives_ok($$select public.conferir_notificacao(pg_temp.id('ifood1'), pg_temp.id('mercado'))$$, 'confere a não auditada');
select is((pg_temp.d('ifood1')).categoria_id, pg_temp.id('mercado'), 'conferir põe a categoria na despesa');
select is((select (x.status, x.decidido_por, x.motivo)::text from pg_temp.n('ifood1') x),
          ('aprovada', 'voce', 'Conferida.')::text, 'e ela deixa de ser não auditada');
select throws_ok($$select public.conferir_notificacao(pg_temp.id('wallet3'), null)$$, '22023',
  'Só se confere a compra que a regra lançou', 'o que você lançou não se confere');

-- Excluir a despesa direto.
select throws_ok($$select public.excluir_despesa((pg_temp.n('nu2')).movimento_id)$$, '22023',
  'Esta compra foi lançada pela regra a partir de uma notificação: para apagá-la, reabra a notificação na Caixa de entrada',
  'a despesa da regra não se exclui em Despesas');
select throws_ok($$select public.excluir_despesa(pg_temp.id('desp_wallet3'))$$, '22023',
  'Esta compra veio de uma notificação: para apagá-la, desfaça o lançamento no Histórico',
  'nem a que você lançou da caixa de entrada');

-- Reabrir o que a regra decidiu.
insert into ids select 'desp_nu1', (pg_temp.n('nu1')).movimento_id;
select lives_ok($$select public.reabrir_notificacao(pg_temp.id('nu1'))$$, 'reabre a compra lançada pela regra');
select is((select (x.status, x.classificacao, x.decidido_por, x.movimento_id, x.motivo)::text from pg_temp.n('nu1') x),
          ('nova', 'duvida', null, null,
           'Reaberta. A regra tinha decidido: Compra no crédito em Nubank cartão, a única conta possível (filtro 2).')::text,
          'a notificação volta para a dúvida');
select is((select count(*) from public.movimento d where d.id = pg_temp.id('desp_nu1')), 0::bigint,
          'e a despesa que a regra criou é apagada');
select is((select (x.status, x.duplicata_de, x.movimento_id)::text from pg_temp.n('wallet2') x),
          ('duplicata', pg_temp.id('nu1'), null)::text,
          'o Wallet continua duplicata dela, sem despesa');
select lives_ok($$select public.reabrir_notificacao(pg_temp.id('oferta'))$$, 'reabre o descarte da regra');
select is((select (x.status, x.classificacao)::text from pg_temp.n('oferta') x), ('nova', 'duvida')::text,
          'que volta para a dúvida');
select throws_ok($$select public.reabrir_notificacao(pg_temp.id('wallet3'))$$, '22023',
  'Só se reabre aqui o que a regra decidiu. O que você decidiu se desfaz pelo histórico',
  'o que você decidiu não se reabre aqui');

-- Lançar de novo a reaberta leva a duplicata junto.
insert into ids values ('desp_nu1_nova',
  public.lancar_da_notificacao(pg_temp.id('nu1'), 21.90, '2027-01-10', 'credito', null, pg_temp.id('nu_cartao')));
select is((pg_temp.n('wallet2')).movimento_id, pg_temp.id('desp_nu1_nova'), 'as duplicatas apontam para a despesa lançada');

-- Desfazer o lançamento pelo histórico.
select lives_ok($$select public.desfazer_operacao(
  (select min(h.id) from public.historico h
    where h.feito_em = (select h2.feito_em from public.historico h2
                         where h2.tabela = 'movimento' and h2.registro_id = pg_temp.id('desp_wallet3') and h2.operacao = 'INSERT')))$$,
  'o lançamento da caixa de entrada se desfaz pelo histórico');
select is((select (x.status, x.movimento_id)::text from pg_temp.n('wallet3') x), ('nova', null)::text,
          'a notificação volta para a dúvida');
select is((select count(*) from public.movimento d where d.id = pg_temp.id('desp_wallet3')), 0::bigint,
          'e a despesa some');

-- A IA decide com motivo, e o autor vem da autenticação.
reset role;
update public.usuario set acesso_ia = true where id = 'aaaaaaaa-0000-0000-0000-000000000001';
select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001', 'cccccccc-0000-0000-0000-000000000001');
set local role authenticated;
select throws_ok($$select public.marcar_duplicata(pg_temp.id('nu_sem_forma'), pg_temp.id('nu5'))$$, 'P0001', null,
  'a IA não decide sem motivo');
select lives_ok($$select public.descartar_notificacao(pg_temp.id('nu_sem_forma'), 'Texto repetido do débito')$$, 'a IA descarta com motivo');
select is((pg_temp.n('nu_sem_forma')).decidido_por::text, 'ia', 'e fica registrada como autora');

-- Cada um só vê as suas.
select pg_temp.entrar('bbbbbbbb-0000-0000-0000-000000000002');
select throws_ok($$select public.descartar_notificacao(pg_temp.id('nu4'), 'Não é meu')$$, 'P0002',
  'Notificação não encontrada', 'o familiar não decide as notificações do dono');
select is((select count(*) from public.notificacao x where x.dono_id = 'aaaaaaaa-0000-0000-0000-000000000001'), 0::bigint,
          'nem as vê');

-- A leitura e a rotina só rodam no pg_cron.
select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001');
select throws_ok($$select public.aplicar_leitura(pg_temp.id('nu4'), '{"tipo": "descarte"}')$$, '42501', null,
  'quem está logado não aplica leitura');
select throws_ok($$select public.ler_notificacoes()$$, '42501', null, 'nem roda a rotina');
select throws_ok($$select public.ligar_duplicata(pg_temp.id('nu4'))$$, '42501', null, 'nem liga duplicata');


-- Erro ao aplicar uma leitura não trava a fila -------------------------------------
reset role;
select pg_temp.sem_usuario();
create or replace function public.aplicar_leitura(notificacao_id uuid, leitura jsonb) returns void
language plpgsql set search_path = '' as $$ begin raise exception 'falha de teste'; end; $$;
select pg_temp.notif('fila4', 'aaaaaaaa-0000-0000-0000-000000000001', 'com.itau', '2027-01-10 21:00+00');
select public.ler_notificacoes();
insert into net._http_response (id, status_code, content, timed_out, created)
select (pg_temp.n('fila4')).leitura_pedido_id, 200,
       jsonb_build_object('leituras', jsonb_build_array(jsonb_build_object('id', pg_temp.id('fila4'), 'tipo', 'desconhecido')))::text,
       false, now();
select lives_ok($$select public.ler_notificacoes()$$, 'um erro numa leitura não derruba a rotina');
select is((select (x.status, x.motivo)::text from pg_temp.n('fila4') x),
          ('nova', 'Erro ao aplicar a leitura: falha de teste')::text, 'a notificação fica em dúvida, com o erro');

select * from finish();
rollback;
