-- Auditoria automática (feature 7), a parte da regra: a categoria pelo
-- histórico do estabelecimento e a compra repetida que vai para a dúvida.
-- Rodam com `pnpm test:db`.
begin;
create extension if not exists pgtap with schema extensions;
select plan(19);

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

-- Compra antiga, lançada à mão, com categoria.
create function pg_temp.compra(estabelecimento text, categoria text, valor numeric default 20) returns void
language sql as $$
  insert into public.movimento (tipo, valor, data, forma, conta_id, estabelecimento, categoria_id)
  values ('saida', valor, '2027-01-02', 'debito', pg_temp.id('nu_conta'), estabelecimento, pg_temp.id(categoria))
$$;

insert into auth.users (id, email, raw_user_meta_data) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'dono@teste', '{"nome":"Dono"}'),
  ('bbbbbbbb-0000-0000-0000-000000000002', 'outro@teste', '{"nome":"Outro"}');

select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001');
set local role authenticated;
insert into public.instituicao (nome) values ('Nubank');
insert into ids select 'inst_nubank', id from public.instituicao where nome = 'Nubank';
insert into ids values ('nu_conta', public.criar_conta('Nubank conta', 'corrente', pg_temp.id('inst_nubank')));
insert into ids values ('nu_cartao', public.salvar_cartao(null, 'Nubank cartão', 25, 5, pg_temp.id('inst_nubank'), finais => '{1234}'));
insert into public.app_origem (pacote_android, nome, instituicao_id) values
  ('com.nu.production', 'Nubank', pg_temp.id('inst_nubank')),
  ('com.google.android.apps.walletnfcrel', 'Google Wallet', null);
insert into public.categoria (nome, tipo) values ('Alimentação', 'gasto'), ('Saúde', 'gasto'), ('Mercado', 'gasto');
insert into ids select 'alim', id from public.categoria where nome = 'Alimentação';
insert into ids select 'saude', id from public.categoria where nome = 'Saúde';
insert into ids select 'mercado', id from public.categoria where nome = 'Mercado';

-- O histórico: a padaria sempre em Alimentação; o mercado em duas categorias.
select pg_temp.compra('Padaria Pão Quente', 'alim');
select pg_temp.compra('PADARIA  PAO QUENTE ', 'alim');
select pg_temp.compra('Padaria Pão Quente', null);  -- sem categoria não conta
select pg_temp.compra('Mercado Bom Preço', 'mercado');
select pg_temp.compra('Mercado Bom Preço', 'alim');
reset role;


-- O nome do estabelecimento -------------------------------------------------------
select is(public.nome_do_estabelecimento('  PADARIA  Pão   Quente '), 'padaria pao quente',
          'o nome compara sem acento, sem maiúscula e sem espaço a mais');
select is(public.nome_do_estabelecimento('   '), null, 'nome em branco não é estabelecimento');


-- A categoria pelo histórico --------------------------------------------------------
select pg_temp.sem_usuario();
select pg_temp.ler('padaria1', 'com.nu.production', '2027-01-10 12:00+00',
  '{"tipo": "compra", "valor": "18.50", "estabelecimento": "Padaria Pao Quente", "final": "1234", "forma": "credito"}');
select is((pg_temp.d('padaria1')).categoria_id, pg_temp.id('alim'),
          'a compra lançada pela regra ganha a categoria das compras anteriores no mesmo lugar');
select is((pg_temp.n('padaria1')).motivo,
          'Compra no crédito em Nubank cartão, a única conta possível (filtro 2). Categoria Alimentação, a das 2 compras anteriores aqui.',
          'e o motivo diz de onde veio a categoria');
select is((select (x.extraido ->> 'categoria_id', x.extraido ->> 'compras_no_estabelecimento', x.extraido ->> 'categorias_no_estabelecimento')::text
             from pg_temp.n('padaria1') x),
          (pg_temp.id('alim')::text, '2', '1')::text,
          'o que foi lido guarda a categoria e quantas compras a sustentam');
select is(((pg_temp.n('padaria1')).status, (pg_temp.n('padaria1')).decidido_por)::text, ('aprovada', 'regra')::text,
          'e a compra continua não auditada');

select pg_temp.ler('mercado1', 'com.nu.production', '2027-01-10 12:10+00',
  '{"tipo": "compra", "valor": "60.00", "estabelecimento": "MERCADO BOM PRECO", "final": "1234", "forma": "credito"}');
select is((pg_temp.d('mercado1')).categoria_id, null, 'compras anteriores em categorias diferentes: fica sem categoria');
select is((select (x.extraido ? 'categoria_id', x.extraido ->> 'categorias_no_estabelecimento')::text from pg_temp.n('mercado1') x),
          (false, '2')::text, 'e o que foi lido diz que eram duas categorias');

select pg_temp.ler('farmacia1', 'com.nu.production', '2027-01-10 12:20+00',
  '{"tipo": "compra", "valor": "37.80", "estabelecimento": "Farmácia Bem-Estar", "final": "1234", "forma": "credito"}');
select is((select (d.categoria_id, n.extraido ->> 'compras_no_estabelecimento')::text from pg_temp.d('farmacia1') d, pg_temp.n('farmacia1') n),
          (null::uuid, '0')::text, 'primeira compra num lugar fica sem categoria');

-- A categoria que a regra pôs e ninguém conferiu não conta.
select pg_temp.ler('padaria2', 'com.nu.production', '2027-01-11 12:00+00',
  '{"tipo": "compra", "valor": "9.00", "estabelecimento": "Padaria Pão Quente", "final": "1234", "forma": "credito"}');
select is((pg_temp.n('padaria2')).extraido ->> 'compras_no_estabelecimento', '2',
          'a compra que a regra categorizou e ninguém auditou fica fora do histórico');
select pg_temp.entrar('aaaaaaaa-0000-0000-0000-000000000001');
set local role authenticated;
select public.conferir_notificacao(pg_temp.id('padaria1'), pg_temp.id('alim'));
select is((select c.compras from public.categorias_do_estabelecimento('{"padaria pão quente"}') c), 3::bigint,
          'depois de conferida, ela entra no histórico');
select is((select count(*) from public.categorias_do_estabelecimento('{"Mercado Bom Preço"}')), 2::bigint,
          'o histórico do mercado traz as duas categorias');
reset role;
select pg_temp.entrar('bbbbbbbb-0000-0000-0000-000000000002');
set local role authenticated;
select is((select count(*) from public.categorias_do_estabelecimento('{"Padaria Pão Quente"}')), 0::bigint,
          'outra pessoa não vê o histórico do dono');
reset role;


-- Compra repetida -------------------------------------------------------------------
select pg_temp.sem_usuario();
select pg_temp.ler('rep1', 'com.nu.production', '2027-01-12 17:00+00',
  '{"tipo": "compra", "valor": "10.00", "final": "1234", "forma": "credito"}');
select pg_temp.ler('rep2', 'com.nu.production', '2027-01-12 17:04+00',
  '{"tipo": "compra", "valor": "10.00", "final": "1234", "forma": "credito"}');
select is((select (x.status, x.motivo, x.movimento_id)::text from pg_temp.n('rep2') x),
          ('nova', 'Outra compra igual há 4 minutos, no mesmo valor e no mesmo cartão. Confira se foram duas compras ou se o banco avisou duas vezes.',
           null::uuid)::text,
          'o segundo aviso igual, no mesmo cartão, fica em dúvida sem lançar');
select is((pg_temp.n('rep2')).extraido ->> 'cartao_id', pg_temp.id('nu_cartao')::text,
          'e guarda o cartão, para a auditoria lançar se foram duas compras');

-- Lida fora de ordem: a que chegou antes é a segunda a ser lida.
select pg_temp.ler('rep4', 'com.nu.production', '2027-01-12 18:10:40+00',
  '{"tipo": "compra", "valor": "15.00", "final": "1234", "forma": "credito"}');
select pg_temp.ler('rep3', 'com.nu.production', '2027-01-12 18:10:00+00',
  '{"tipo": "compra", "valor": "15.00", "final": "1234", "forma": "credito"}');
select is((pg_temp.n('rep3')).motivo,
          'Outra compra igual chegou menos de 1 minuto depois, no mesmo valor e no mesmo cartão. Confira se foram duas compras ou se o banco avisou duas vezes.',
          'lida fora de ordem, a dúvida fica com a segunda lida');

-- Mesmo valor em outra conta, ou a mais de 30 minutos, entra normal.
select pg_temp.ler('debito1', 'com.nu.production', '2027-01-12 17:06+00',
  '{"tipo": "compra", "valor": "10.00", "forma": "debito"}');
select is((pg_temp.n('debito1')).status::text, 'aprovada', 'o mesmo valor no débito, em outra conta, não é compra repetida');
select pg_temp.ler('rep5', 'com.nu.production', '2027-01-12 17:35+00',
  '{"tipo": "compra", "valor": "10.00", "final": "1234", "forma": "credito"}');
select is((pg_temp.n('rep5')).status::text, 'aprovada', 'a mais de 30 minutos, a compra igual entra');

-- O Google Wallet da mesma compra não conta como outra compra.
select pg_temp.ler('wallet1', 'com.google.android.apps.walletnfcrel', '2027-01-12 20:00+00',
  '{"tipo": "compra", "valor": "42.90", "final": "1234", "carteira": true}');
select pg_temp.ler('nu_w', 'com.nu.production', '2027-01-12 20:00:05+00',
  '{"tipo": "compra", "valor": "42.90", "final": "1234", "forma": "credito"}');
select is(((pg_temp.n('nu_w')).status, (pg_temp.n('wallet1')).status)::text, ('aprovada', 'duplicata')::text,
          'o aviso do banco depois do Wallet entra, e o Wallet vira duplicata');

select * from finish();
rollback;
