import type { SupabaseClient } from "@supabase/supabase-js";
import { destino, type EstadoDaSessao } from "./destino";

// Estado do login a partir da sessão. getClaims() confere a assinatura do token.
export async function estadoDaSessao(supabase: SupabaseClient): Promise<EstadoDaSessao> {
  const { data } = await supabase.auth.getClaims();
  const claims = data?.claims;
  if (!claims) return "sem_sessao";
  if (claims.aal === "aal2") return "completa";
  // Só com senha. listFactors() pergunta ao Auth (getUser); getAuthenticatorAssuranceLevel()
  // sem jwt leria os fatores do cookie, que não é verificado. totp lista só os ativos.
  const { data: fatores } = await supabase.auth.mfa.listFactors();
  return fatores && fatores.totp.length > 0 ? "falta_codigo" : "falta_cadastrar_mfa";
}

// Primeira tela permitida para o estado: o "/" do app ou a etapa de login que falta.
export function telaInicial(estado: EstadoDaSessao) {
  return destino(estado, "/") ?? "/";
}
