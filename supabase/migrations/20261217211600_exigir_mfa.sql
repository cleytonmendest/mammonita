-- =============================================================================
-- Fase 2: dado só com MFA verificado.
--
-- O Supabase marca no token o nível de verificação da sessão (claim `aal`):
--   aal1 = só senha; aal2 = senha + código do app autenticador.
-- Sem esta regra, quem descobrisse a senha leria os dados direto pela API,
-- sem passar pela tela do código. Token sem `aal` conta como aal1.
--
-- Vale também para o token OAuth do Claude (fase 5). A doc do servidor OAuth
-- mostra um token de exemplo com aal1; se o token do Claude vier sempre assim,
-- esta regra bloqueia o MCP e volta para revisão na fase 5. Liberar token OAuth
-- sem aal2 deixaria quem tem só a senha autorizar o conector pela API.
-- =============================================================================

create or replace function public.pode_acessar()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null
     and coalesce((auth.jwt() ->> 'aal') = 'aal2', false)  -- sem o claim, false e não nulo
     and (
       (auth.jwt() ->> 'client_id') is null
       or exists (select 1 from public.usuario u where u.id = auth.uid() and u.acesso_ia)
     )
$$;
