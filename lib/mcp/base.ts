import { createClient, type PostgrestError, type SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { ambienteSupabase } from "@/lib/supabase/ambiente";

// A base das ferramentas do MCP: o cliente do Supabase com o token da IA,
// o motivo de cada escrita, os erros em português e o formato das respostas.
// Quem protege os dados é o banco: o token entra pelo RLS e pela pode_acessar(),
// como o login do app. Nenhuma chave de serviço passa por aqui.

/** O motivo vai no cabeçalho x-motivo, em base64 por causa dos acentos. O banco o lê no histórico. */
export function motivoNoCabecalho(motivo: string): string {
  return Buffer.from(motivo.trim(), "utf8").toString("base64");
}

/** Cliente do Supabase que fala com o banco como o token da IA; com motivo, para escrever. */
export function clienteDoToken(token: string, motivo?: string): SupabaseClient {
  const { url, chave } = ambienteSupabase();
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  if (motivo) headers["x-motivo"] = motivoNoCabecalho(motivo);
  return createClient(url, chave, {
    global: { headers },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

export type Contexto = {
  /** Para ler: o cliente com o token. */
  ler: SupabaseClient;
  /** Para escrever: o cliente com o token e o motivo, que vai para o Histórico. */
  escrever: (motivo: string) => SupabaseClient;
  /** Hoje em São Paulo, AAAA-MM-DD. */
  hoje: string;
};

/** Falha que a ferramenta devolve à IA como erro, com a frase em português. */
export class Recusa extends Error {}

// As funções do banco já respondem em português quando dá para corrigir.
export function fraseDoBanco(erro: PostgrestError): string {
  if (["22023", "P0002", "P0001"].includes(erro.code)) return erro.message.replace(/\.?$/, ".");
  if (erro.code === "23503") {
    return "Algum id não existe ou não serve aqui (conta, cartão, categoria ou instituição). Confira com ver_cadastros.";
  }
  if (erro.code === "23505") return "Já existe um registro igual (mesmo nome ou mesma data). Confira com ver_cadastros.";
  if (erro.code === "42501") {
    return "Sem permissão: o acesso da IA está desligado ou esta conexão não está liberada no app.";
  }
  return `O banco recusou (${erro.code}): ${erro.message}`;
}

export type Resposta<T> = { data: T; error: PostgrestError | null };

/** Desembrulha a resposta do Supabase: o dado, ou a Recusa com a frase do banco. */
export function dado<T>(resposta: Resposta<T>): NonNullable<T> {
  if (resposta.error) throw new Recusa(fraseDoBanco(resposta.error));
  return resposta.data as NonNullable<T>;
}

/** Como dado, para maybeSingle: null quando a linha não existe (ou o RLS a esconde). */
export function talvez<T>(resposta: Resposta<T>): NonNullable<T> | null {
  if (resposta.error) throw new Recusa(fraseDoBanco(resposta.error));
  return resposta.data ?? null;
}

export type Resultado = { content: { type: "text"; text: string }[]; isError?: boolean };

export function resposta(conteudo: unknown): Resultado {
  return { content: [{ type: "text", text: typeof conteudo === "string" ? conteudo : JSON.stringify(conteudo) }] };
}

export function recusa(frase: string): Resultado {
  return { content: [{ type: "text", text: frase }], isError: true };
}

/** Roda a ferramenta e devolve a Recusa como erro de ferramenta, que a IA lê e corrige. */
export async function executar(corpo: () => Promise<unknown>): Promise<Resultado> {
  try {
    return resposta(await corpo());
  } catch (erro) {
    if (erro instanceof Recusa) return recusa(erro.message);
    throw erro;
  }
}

// -----------------------------------------------------------------------------
// Campos comuns
// -----------------------------------------------------------------------------
export const id = () => z.guid();
export const data = () => z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data no formato AAAA-MM-DD");
export const mes = () => z.string().regex(/^\d{4}-\d{2}$/, "Mês no formato AAAA-MM");
export const valor = () => z.number().positive().max(1e9);
export const forma = () => z.enum(["debito", "pix", "boleto", "credito", "dinheiro", "nenhuma"]);
/** Como a entrada chegou (issue #29): ted é TED ou depósito. Opcional: null é sem forma. */
export const formaDaEntrada = () => z.enum(["pix", "ted", "dinheiro"]);
export const motivo = () =>
  z
    .string()
    .trim()
    .min(3)
    .max(500)
    .describe(
      "Por que esta escrita, em uma frase: o pedido do dono (\"Você pediu: ...\") ou o que a auditoria achou. Vai para o Histórico, onde a escrita se desfaz.",
    );

/** Centavos: o banco guarda duas casas. */
export function centavos(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Edição: o que veio substitui, o que não veio fica como está. Null apaga o
 * campo. Assim a IA muda só a categoria sem precisar mandar o resto.
 */
export function mesclar<T extends Record<string, unknown>>(atual: T, novos: Partial<T>): T {
  const resultado = { ...atual };
  for (const [chave, valorNovo] of Object.entries(novos)) {
    if (valorNovo !== undefined) (resultado as Record<string, unknown>)[chave] = valorNovo;
  }
  return resultado;
}

/** Primeiro dia do mês AAAA-MM, como as funções do banco esperam. */
export function inicioDoMes(texto: string): string {
  return `${texto}-01`;
}
