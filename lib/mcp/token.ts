import { clienteDoToken } from "./base";

// O token da IA no MCP. Ele vem do servidor OAuth do Supabase, com o
// client_id da ferramenta e a sessão OAuth. Vale só a sessão que o app liberou: a
// do pedido que o usuário autorizou na tela de consentimento, com o MFA
// verificado (liberar_conexao_ia e pode_acessar, no banco).

export type Acesso = { token: string; dono: string; clienteId: string; expiraEm?: number };

/** O caminho do documento que diz à ferramenta de IA onde fazer o login (RFC 9728). */
export const METADADOS = "/.well-known/oauth-protected-resource/api/mcp";

/**
 * O endereço público do app, como a ferramenta o chamou. Na Vercel vem nos
 * cabeçalhos x-forwarded-*; o request.url do Next pode trazer outro nome.
 */
export function origemDoPedido(request: Request): string {
  const url = new URL(request.url);
  const host = request.headers.get("x-forwarded-host")?.split(",")[0].trim() || request.headers.get("host") || url.host;
  const protocolo = request.headers.get("x-forwarded-proto")?.split(",")[0].trim() || url.protocol.replace(":", "");
  return `${protocolo}://${host}`;
}

export function lerBearer(cabecalho: string | null): string | null {
  const achado = cabecalho?.match(/^Bearer\s+([A-Za-z0-9._~+/-]+=*)$/i);
  return achado ? achado[1] : null;
}

/** Confere a assinatura do token e libera a sessão no banco; null se não vale. */
export async function conferirToken(token: string): Promise<Acesso | null> {
  const supabase = clienteDoToken(token);
  const { data, error } = await supabase.auth.getClaims(token);
  const claims = data?.claims;
  if (error || !claims?.sub || typeof claims.client_id !== "string" || typeof claims.session_id !== "string") return null;
  const liberada = await supabase.rpc("liberar_conexao_ia");
  if (liberada.error || liberada.data !== true) return null;
  return { token, dono: claims.sub, clienteId: claims.client_id, expiraEm: claims.exp };
}

/**
 * 401 com o desafio Bearer, que leva a ferramenta a fazer o login de novo. A
 * descrição vai no cabeçalho, então sem acento.
 */
export function pedirLogin(origem: string, descricao?: string): Response {
  const partes = [
    ...(descricao ? [`error="invalid_token"`, `error_description="${descricao}"`] : []),
    `resource_metadata="${origem}${METADADOS}"`,
  ];
  return new Response(JSON.stringify(descricao ? { error: "invalid_token", error_description: descricao } : { error: "unauthorized" }), {
    status: 401,
    headers: { "content-type": "application/json", "www-authenticate": `Bearer ${partes.join(", ")}` },
  });
}
