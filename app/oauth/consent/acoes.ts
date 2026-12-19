"use server";

import { redirect } from "next/navigation";
import { exigirLoginCompleto } from "@/lib/acesso/sessao";
import { fraseDoRegistro, VENCEU } from "./frase";

export type EstadoDoConsentimento = { erro: string | null };

/**
 * Autoriza a IA: primeiro registra o pedido no banco, com o login completo
 * (senha e código). Só a sessão OAuth que nascer deste pedido, nos minutos
 * seguintes, ganha acesso aos dados (liberar_conexao_ia).
 */
export async function autorizarIa(_anterior: EstadoDoConsentimento, dados: FormData): Promise<EstadoDoConsentimento> {
  const id = String(dados.get("id") ?? "");
  const { supabase } = await exigirLoginCompleto();
  const registro = await supabase.rpc("autorizar_ia", { autorizacao: id });
  if (registro.error) return { erro: fraseDoRegistro(registro.error) };
  const { data, error } = await supabase.auth.oauth.approveAuthorization(id, { skipBrowserRedirect: true });
  if (error || !data) return { erro: VENCEU };
  redirect(data.redirect_url);
}

export async function recusarIa(_anterior: EstadoDoConsentimento, dados: FormData): Promise<EstadoDoConsentimento> {
  const id = String(dados.get("id") ?? "");
  const { supabase } = await exigirLoginCompleto();
  const { data, error } = await supabase.auth.oauth.denyAuthorization(id, { skipBrowserRedirect: true });
  if (error || !data) return { erro: VENCEU };
  redirect(data.redirect_url);
}
