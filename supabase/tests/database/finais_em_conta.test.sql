-- Finais em conta (issue #40): o cadastro dos finais na conta corrente, a
-- leitura que acha a conta pelo final e a duplicata do Google Wallet ligada
-- pela instituição. Rodam com `pnpm test:db`.
begin;
create extension if not exists pgtap with schema extensions;
select plan(31);

create function pg_temp.entrar(sub text) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub', sub, 'role', 'authenticated', 'aal', 'aal2')::text, true);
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

create temp table ids (nome text primary key, id uuid);
grant all on ids to authenticated;
create function pg_temp.id(n text) returns uuid language sql as $$ select id from ids where nome = n $$;
create function pg_temp.n(nome text) returns public.notificacao language sql as $$
  select x from public.notificacao x where x.id = pg_temp.id(nome)
$$;
create function pg_temp.d(nome text) returns public.movimento language sql as $$
  select d from public.movimento d where d.id = (pg_temp.n(nome)).movimento_id
$$;
create function pg_temp.finais(conta text) returns text[] language sql as $$
  select c.finais from public.conta c where c.id = pg_temp.id(conta)
$$;

-- Notificação do dono, recebida e lida pela regra.
create function pg_temp.ler(nome text, pacote text, hora timestamptz, leitura jsonb) returns void
language plpgsql as $$
declare
  v uuid;
begin
  insert into public.notificacao
    (dono_id, app_origem_id, pacote_android, texto_original, recebida_em, chave_idempotencia, classificacao)
  values ('aaaaaaaa-0000-0000-0000-000000000001',
          (select a.id from public.app_origem a
            where a.dono_id = 'aaaaaaaa-0000-0000-0000-000000000001' and a.pacote_android = pacote),
          pacote, 'texto', hora, nome, 'duvida')
  returning id into v;
  insert into ids values (nome, v);
  perform public.aplicar_leitura(v, leitura);
end;
$$;

insert into auth.users (id, email, raw_user_meta_data) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'dono@teste', '{"nome":"Dono"}');

select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001');
set local role authenticated;
insert into public.instituicao (nome) values ('Nubank'), ('iFood');
insert into ids select 'inst_' || lower(nome), id from public.instituicao;
insert into ids values ('nu_conta', public.criar_conta('Nubank conta', 'corrente', pg_temp.id('inst_nubank')));
insert into ids values ('nu_cartao', public.salvar_cartao(null, 'Nubank cartão', 25, 5, pg_temp.id('inst_nubank'), finais => '{1234}'));
insert into public.app_origem (pacote_android, nome, instituicao_id) values
  ('com.nu.production', 'Nubank', pg_temp.id('inst_nubank')),
  ('br.com.ifood.benefits', 'iFood Benefícios', pg_temp.id('inst_ifood')),
  ('com.google.android.apps.walletnfcrel', 'Google Wallet', null);


-- Cadastro -------------------------------------------------------------------------
insert into ids values ('alim', public.criar_conta('iFood Alimentação', 'corrente', pg_temp.id('inst_ifood'),
                                                    finais => '{" 4821 ", "4821", ""}'));
select is(pg_temp.finais('alim'), '{4821}'::text[], 'a conta corrente guarda os finais, sem espaços e sem repetir');
select is((select c.finais from public.conta c where c.id = pg_temp.id('nu_conta')), '{}'::text[],
          'sem finais, a conta fica com a lista vazia');
select throws_ok($$select public.criar_conta('Benefício', 'corrente', finais => '{482}')$$, '22023',
                 'Cada final tem 4 dígitos, como aparece na notificação', 'final sem 4 dígitos não entra');
select throws_ok($$select public.criar_conta('Reserva', 'poupanca', finais => '{4821}')$$, '22023',
                 'Só a conta corrente tem finais: poupança e dinheiro não têm cartão', 'poupança não tem finais');

select public.editar_conta(pg_temp.id('alim'), 'iFood Alimentação', 'corrente', pg_temp.id('inst_ifood'));
select is(pg_temp.finais('alim'), '{4821}'::text[], 'a edição sem os finais mantém os que estão');
select public.editar_conta(pg_temp.id('alim'), 'iFood Alimentação', 'corrente', pg_temp.id('inst_ifood'), finais => '{4821,7310}');
select is(pg_temp.finais('alim'), '{4821,7310}'::text[], 'a edição troca os finais');
select is((select h.depois -> 'finais' from public.historico h
            where h.tabela = 'conta' and h.registro_id = pg_temp.id('alim') order by h.id desc limit 1),
          '["4821", "7310"]'::jsonb, 'e o histórico registra os finais');
select throws_ok(format($$select public.editar_conta(%L, 'iFood Alimentação', 'poupanca', %L)$$,
                        pg_temp.id('alim'), pg_temp.id('inst_ifood')),
                 '22023', 'Só a conta corrente tem finais. Para mudar o tipo, apague os finais antes',
                 'mudar o tipo de uma conta com finais pede apagar os finais antes');
select throws_ok(format($$update public.conta set tipo = 'poupanca' where id = %L$$, pg_temp.id('alim')),
                 '23514', null, 'o banco não deixa uma poupança com finais');
select public.editar_conta(pg_temp.id('alim'), 'iFood Alimentação', 'corrente', pg_temp.id('inst_ifood'), finais => '{4821}');
select is(pg_temp.finais('alim'), '{4821}'::text[], 'a lista sem um final apaga só ele');
reset role;
select pg_temp.sem_usuario();


-- Leitura: o final da conta no débito -----------------------------------------------
-- O aviso do iFood não manda o final; com uma conta só na instituição, entra
-- nela. O Google Wallet com o final da conta vira duplicata dele.
select pg_temp.ler('ifood1', 'br.com.ifood.benefits', '2027-01-10 12:00+00',
  '{"tipo": "compra", "valor": "38.50", "estabelecimento": "PADARIA EXEMPLO", "forma": "debito"}');
select is((pg_temp.d('ifood1')).conta_id, pg_temp.id('alim'), 'o aviso do iFood sem final entra na conta da instituição');
select is((pg_temp.n('ifood1')).extraido ->> 'instituicao_id', pg_temp.id('inst_ifood')::text,
          'e guarda a instituição do app que avisou');
select pg_temp.ler('wallet1', 'com.google.android.apps.walletnfcrel', '2027-01-10 12:11+00',
  '{"tipo": "compra", "valor": "38.50", "estabelecimento": "PADARIA EXEMPLO", "final": "4821", "carteira": true}');
select is((select (x.status, x.decidido_por, x.duplicata_de, x.movimento_id, x.motivo)::text from pg_temp.n('wallet1') x),
          ('duplicata', 'regra', pg_temp.id('ifood1'), (pg_temp.n('ifood1')).movimento_id,
           'Mesma compra da notificação do banco: mesmo valor, mesmo cartão, até 30 min de diferença.')::text,
          'o Wallet com o final da conta vira duplicata do aviso do iFood, pela regra');
select is((pg_temp.n('wallet1')).extraido ->> 'conta_id', pg_temp.id('alim')::text, 'o Wallet acha a conta pelo final');

-- Um app que manda o final do cartão de benefício.
select pg_temp.ler('ifood2', 'br.com.ifood.benefits', '2027-01-10 13:00+00',
  '{"tipo": "compra", "valor": "12.00", "final": "4821", "forma": "debito"}');
select is((select (x.status, x.motivo)::text from pg_temp.n('ifood2') x),
          ('aprovada', 'Compra no débito em iFood Alimentação, a conta do final 4821 (filtro 2).')::text,
          'no débito, o final da conta leva a compra para ela, não auditada');
select is((select (d.forma, d.conta_id, d.cartao_id, d.status)::text from pg_temp.d('ifood2') d),
          ('debito', pg_temp.id('alim'), null::uuid, 'realizada')::text, 'saindo do saldo da conta');

select pg_temp.ler('ifood_credito', 'br.com.ifood.benefits', '2027-01-10 13:05+00',
  '{"tipo": "compra", "valor": "12.00", "final": "4821", "forma": "credito"}');
select is((select (x.status, x.motivo)::text from pg_temp.n('ifood_credito') x),
          ('nova', 'O final 4821 é de uma conta, e a compra foi no crédito. Cadastre o final no cartão de crédito.')::text,
          'no crédito, o final da conta não vale: fica em dúvida');

-- O cartão de crédito continua pelos finais dele (regra 33).
select pg_temp.ler('nu1', 'com.nu.production', '2027-01-10 13:10+00',
  '{"tipo": "compra", "valor": "20.00", "final": "1234", "forma": "debito"}');
select is((pg_temp.d('nu1')).conta_id, pg_temp.id('nu_conta'), 'débito com o final do cartão sai da corrente do mesmo banco');


-- O mesmo final em dois saldos (regra 26) ------------------------------------------
select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001');
set local role authenticated;
insert into ids values ('home', public.criar_conta('iFood Home office', 'corrente', pg_temp.id('inst_ifood'), finais => '{4821}'));
reset role;
select pg_temp.sem_usuario();

select pg_temp.ler('ifood3', 'br.com.ifood.benefits', '2027-01-10 14:00+00',
  '{"tipo": "compra", "valor": "15.00", "final": "4821", "forma": "debito"}');
select is((select (x.status, x.motivo)::text from pg_temp.n('ifood3') x),
          ('nova', 'O final 4821 está em mais de uma conta: escolha de qual saldo saiu.')::text,
          'o final em duas contas deixa a compra em dúvida');

-- Sem final, o aviso do iFood fica em dúvida entre os dois saldos, e o Wallet
-- se liga a ele pela instituição, em qualquer ordem.
select pg_temp.ler('ifood4', 'br.com.ifood.benefits', '2027-01-10 15:00+00',
  '{"tipo": "compra", "valor": "41.90", "estabelecimento": "MERCADO EXEMPLO", "forma": "debito"}');
select is((pg_temp.n('ifood4')).status::text, 'nova', 'o aviso do iFood sem final fica em dúvida entre os dois saldos');
select pg_temp.ler('wallet2', 'com.google.android.apps.walletnfcrel', '2027-01-10 15:11+00',
  '{"tipo": "compra", "valor": "41.90", "estabelecimento": "MERCADO EXEMPLO", "final": "4821", "carteira": true}');
select is((select (x.status, x.duplicata_de, x.motivo)::text from pg_temp.n('wallet2') x),
          ('duplicata', pg_temp.id('ifood4'),
           'Mesma compra da notificação do banco: mesmo valor, mesma instituição, até 30 min de diferença.')::text,
          'o Wallet vira duplicata do aviso do iFood pela instituição');
select is((pg_temp.n('wallet2')).extraido ->> 'instituicao_id', pg_temp.id('inst_ifood')::text,
          'o Wallet guarda a instituição das contas do final');

select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001');
set local role authenticated;
select public.lancar_da_notificacao(pg_temp.id('ifood4'), 41.90, '2027-01-10', 'debito', conta_id => pg_temp.id('home'));
reset role;
select pg_temp.sem_usuario();
select is((pg_temp.n('wallet2')).movimento_id, (pg_temp.n('ifood4')).movimento_id,
          'lançado o aviso do iFood no saldo escolhido, o Wallet aponta para a mesma compra');

select pg_temp.ler('wallet3', 'com.google.android.apps.walletnfcrel', '2027-01-10 16:00+00',
  '{"tipo": "compra", "valor": "9.90", "final": "4821", "carteira": true}');
select is((select (x.status, x.motivo)::text from pg_temp.n('wallet3') x),
          ('nova', 'O Google Wallet não diz se foi débito ou crédito: fica em dúvida até a notificação do banco chegar.')::text,
          'o Wallet com o final de uma conta fica em dúvida sozinho');
select pg_temp.ler('ifood5', 'br.com.ifood.benefits', '2027-01-10 16:11+00',
  '{"tipo": "compra", "valor": "9.90", "forma": "debito"}');
select is((select (x.status, x.duplicata_de)::text from pg_temp.n('wallet3') x),
          ('duplicata', pg_temp.id('ifood5'))::text, 'e vira duplicata quando o aviso do iFood chega depois');


-- Onde a instituição não liga ---------------------------------------------------------
-- O Wallet do iFood não acha o aviso de outro banco com o mesmo valor.
select pg_temp.ler('nu2', 'com.nu.production', '2027-01-10 17:00+00',
  '{"tipo": "compra", "valor": "27.00", "final": "1234", "forma": "debito"}');
select pg_temp.ler('wallet4', 'com.google.android.apps.walletnfcrel', '2027-01-10 17:05+00',
  '{"tipo": "compra", "valor": "27.00", "final": "4821", "carteira": true}');
select is((pg_temp.n('wallet4')).status::text, 'nova', 'o Wallet não liga com o aviso de outra instituição');

-- Os dois avisos com final, finais diferentes, no mesmo banco: são dois cartões.
select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001');
set local role authenticated;
select public.editar_conta(pg_temp.id('nu_conta'), 'Nubank conta', 'corrente', pg_temp.id('inst_nubank'), finais => '{9999}');
reset role;
select pg_temp.sem_usuario();
select pg_temp.ler('nu3', 'com.nu.production', '2027-01-10 18:00+00',
  '{"tipo": "compra", "valor": "33.00", "final": "1234", "forma": "debito"}');
select pg_temp.ler('wallet5', 'com.google.android.apps.walletnfcrel', '2027-01-10 18:05+00',
  '{"tipo": "compra", "valor": "33.00", "final": "9999", "carteira": true}');
select is((pg_temp.n('wallet5')).status::text, 'nova',
          'com o final nos dois avisos, finais diferentes no mesmo banco não viram duplicata');
select is((pg_temp.n('wallet5')).extraido ->> 'conta_id', pg_temp.id('nu_conta')::text,
          'o Wallet com o final da corrente do banco acha a conta');

-- O Wallet sem final cadastrado continua pedindo o cadastro.
select pg_temp.ler('wallet6', 'com.google.android.apps.walletnfcrel', '2027-01-10 18:30+00',
  '{"tipo": "compra", "valor": "5.00", "final": "0000", "carteira": true}');
select is((pg_temp.n('wallet6')).motivo, 'Nenhum cartão ou conta com final 0000. Cadastre o final no cartão ou na conta.',
          'o Wallet com um final sem cadastro fica em dúvida, pedindo o cadastro');


-- Conta arquivada não conta ---------------------------------------------------------
update public.conta set arquivada = true where id = pg_temp.id('home');
select pg_temp.ler('ifood6', 'br.com.ifood.benefits', '2027-01-10 19:00+00',
  '{"tipo": "compra", "valor": "8.00", "final": "4821", "forma": "debito"}');
select is((pg_temp.d('ifood6')).conta_id, pg_temp.id('alim'), 'o final de uma conta arquivada fica fora da escolha');

-- A outra pessoa não vê os finais do dono.
insert into auth.users (id, email, raw_user_meta_data) values
  ('bbbbbbbb-0000-0000-0000-000000000002', 'familia@teste', '{"nome":"Familiar"}');
select pg_temp.entrar('bbbbbbbb-0000-0000-0000-000000000002');
set local role authenticated;
select is((select count(*) from public.conta c where '4821' = any (c.finais)), 0::bigint, 'o familiar não vê as contas do dono');
reset role;

select * from finish();
rollback;
