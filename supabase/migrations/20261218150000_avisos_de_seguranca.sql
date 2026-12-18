-- =============================================================================
-- Avisos do Security Advisor do Supabase que ficaram da fase 0.
--
-- Ficam de propósito, e o advisor continua apontando:
--   - pode_acessar(): as regras de RLS a chamam com o papel de quem consulta,
--     então quem está logado precisa poder executá-la. Ela só diz se a própria
--     sessão pode ver os dados.
--   - sinal_de_vida() e receber_notificacoes(): são o webhook do celular, que
--     entra com a chave pública e se identifica pelo token do aparelho.
-- =============================================================================

-- Sem search_path fixo, a função usaria o do papel que a chama. O corpo já
-- escreve tudo com o schema (public.tipo_conta), então '' não muda o resultado.
alter function public.tipo_conta_da_forma(public.forma_pagamento) set search_path = '';

-- Funções de gatilho: quem as executa é o próprio banco, que não confere a
-- permissão de EXECUTE de quem escreveu na tabela. O Supabase dá EXECUTE a
-- authenticated em toda função nova do schema public, e com isso elas ficavam
-- expostas em /rest/v1/rpc/.
revoke execute on function public.criar_usuario(), public.registrar_historico() from authenticated;
