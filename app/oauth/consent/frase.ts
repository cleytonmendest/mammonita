import type { PostgrestError } from "@supabase/supabase-js";

export const VENCEU = "Esse pedido de conexão venceu ou já foi usado. Conecte de novo pela sua IA.";

// As recusas do autorizar_ia já vêm em português (acesso desligado, pedido vencido).
export function fraseDoRegistro(erro: PostgrestError): string {
  return ["22023", "P0002", "42501"].includes(erro.code) ? `${erro.message.replace(/\.$/, "")}.` : VENCEU;
}

/**
 * Para onde a autorização devolve o acesso: o domínio do endereço de retorno
 * do cliente OAuth. Um cliente pode ter qualquer nome; o domínio é o que diz
 * de quem ele é, então a tela de autorização mostra os dois.
 */
export function destinoDoAcesso(enderecoDeRetorno: string): string {
  try {
    const { protocol, host } = new URL(enderecoDeRetorno);
    return protocol === "https:" || protocol === "http:" ? host : enderecoDeRetorno;
  } catch {
    return enderecoDeRetorno;
  }
}
