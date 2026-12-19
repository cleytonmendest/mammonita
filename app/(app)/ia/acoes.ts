"use server";

import { refresh } from "next/cache";
import { exigirLoginCompleto } from "@/lib/acesso/sessao";

export type EstadoDaIa = { erro: string | null };

export async function definirAcessoDaIa(_anterior: EstadoDaIa, dados: FormData): Promise<EstadoDaIa> {
  const ligado = dados.get("ligado") === "sim";
  const { supabase } = await exigirLoginCompleto();
  const { error } = await supabase.rpc("definir_acesso_ia", { ligado });
  if (error) return { erro: "Não deu para mudar o acesso agora. Atualize a página e tente de novo." };
  refresh();
  return { erro: null };
}

/**
 * Desconecta todas as IAs do usuário: o banco para de aceitar as sessões
 * delas na hora, e o Supabase esquece o consentimento, para a próxima conexão
 * pedir autorização de novo.
 */
export async function desconectarIas(): Promise<EstadoDaIa> {
  const { supabase } = await exigirLoginCompleto();
  const conexoes = await supabase.from("conexao_ia").select("cliente_id").is("desconectada_em", null);
  const { error } = await supabase.rpc("desconectar_ia");
  if (error || conexoes.error) return { erro: "Não deu para desconectar agora. Atualize a página e tente de novo." };
  // Sem o servidor OAuth ligado, não há consentimento a revogar: o banco já cortou o acesso.
  await Promise.all(
    [...new Set(conexoes.data.map((c) => c.cliente_id as string))].map((clientId) =>
      supabase.auth.oauth.revokeGrant({ clientId }),
    ),
  );
  refresh();
  return { erro: null };
}
