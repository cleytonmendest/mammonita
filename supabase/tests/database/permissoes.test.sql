-- Testes das permissões das funções: o que quem está logado executa e o que
-- continua funcionando sem a permissão. Rodam com `pnpm test:db`.
begin;
create extension if not exists pgtap with schema extensions;
select plan(5);

-- Trava para migrações futuras: o Supabase dá EXECUTE a authenticated em toda
-- função nova do schema public. Cada uma que o app chama entra aqui de propósito.
select is(
  array(select p.proname::text from pg_proc p
         where p.pronamespace = 'public'::regnamespace
           and has_function_privilege('authenticated', p.oid, 'execute')
         order by 1),
  array['acertar_pagamento', 'apagar_prevista', 'autorizar_ia', 'bloqueio_do_desfazer', 'categorias_do_estabelecimento', 'conferir_destino_da_conta_fixa', 'conferir_forma_da_entrada', 'conferir_notificacao', 'conta_com_saldo', 'corrigir_datas_fatura', 'criar_conta',
        'definir_acesso_ia', 'definir_saldo_inicial', 'descartar_notificacao', 'desconectar_ia', 'desfazer_operacao', 'desfazer_pagamento', 'dispensar_prevista', 'editar_conta', 'editar_prevista', 'excluir_conta_fixa', 'excluir_despesa', 'excluir_meta', 'excluir_movimento', 'excluir_parcelamento',
        'fatura_da_compra', 'fatura_do_mes', 'faturas_a_pagar', 'fechar_fatura', 'finais_validos', 'fluxo_do_mes', 'gasto_do_dia_a_dia', 'gerar_prevista', 'gerar_previstas_da_conta_fixa',
        'hash_do_token', 'hoje', 'juntar_numa_meta', 'lancar_da_notificacao', 'liberar_conexao_ia', 'ligar_a_prevista', 'limites_dos_cartoes', 'limpar_finais', 'marcar_duplicata', 'metas_com_progresso', 'mover_despesa', 'mudar_previstas_da_conta_fixa', 'nome_do_estabelecimento', 'operacoes_do_historico', 'orcamento_do_mes', 'pagar_fatura',
        'parear_celular',
        'pode_acessar', 'reabrir_notificacao', 'revogar_celular', 'saldos', 'salvar_cartao', 'salvar_conta_fixa', 'salvar_despesa', 'salvar_estorno',
        'salvar_movimento', 'salvar_movimento_da_meta', 'salvar_parcela', 'salvar_parcelamento', 'tipo_conta_da_forma', 'vencimento_no_mes'],
  'quem está logado executa só as funções que o app chama');

select is(
  array(select p.proname::text from pg_proc p
         where p.pronamespace = 'public'::regnamespace
           and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')
         order by 1),
  '{}'::text[],
  'toda função do schema public tem search_path fixo');

-- O gatilho cria o perfil. Na nuvem, o Auth (supabase_auth_admin) nunca teve
-- EXECUTE em criar_usuario e criou o perfil do dono assim mesmo.
insert into auth.users (id, email, raw_user_meta_data)
values ('cccccccc-0000-0000-0000-000000000003', 'novo@teste', '{"nome":"Novo"}');
select is((select nome from public.usuario where id = 'cccccccc-0000-0000-0000-000000000003'), 'Novo',
  'o gatilho criou o perfil do usuário');

-- O gatilho do histórico dispara para quem está logado, que agora não tem
-- EXECUTE nele: a permissão não é conferida quando o gatilho roda.
select set_config('request.jwt.claims',
  '{"sub":"cccccccc-0000-0000-0000-000000000003","role":"authenticated","aal":"aal2"}', true);
select set_config('app.motivo', '', true);
set local role authenticated;
select lives_ok($$insert into public.instituicao (nome) values ('Inter')$$,
  'quem está logado escreve sem EXECUTE em registrar_historico');
select results_eq(
  $$select tabela, operacao, autor::text from public.historico where tabela = 'instituicao'$$,
  $$values ('instituicao', 'INSERT', 'voce')$$,
  'o gatilho registrou a escrita no histórico');
reset role;

select * from finish();
rollback;
