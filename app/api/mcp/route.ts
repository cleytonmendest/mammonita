import { createMcpHandler } from "@modelcontextprotocol/server";
import { hojeEmSaoPaulo } from "@/lib/datas/mes";
import { clienteDoToken, type Contexto } from "@/lib/mcp/base";
import { criarServidor } from "@/lib/mcp/servidor";
import { conferirToken, lerBearer, origemDoPedido, pedirLogin } from "@/lib/mcp/token";

// O MCP do Mammonita, que a ferramenta de IA chama como conector. Sem token OAuth válido
// e liberado no app, 401 com o endereço do login (lib/mcp/token.ts). Fica fora
// do proxy do login (proxy.ts): quem chama não tem o cookie do app.

async function atender(request: Request): Promise<Response> {
  const origem = origemDoPedido(request);
  const token = lerBearer(request.headers.get("authorization"));
  if (!token) return pedirLogin(origem);
  const acesso = await conferirToken(token);
  if (!acesso) return pedirLogin(origem, "Conexao nao liberada: conecte de novo pela sua IA");

  const ctx: Contexto = {
    ler: clienteDoToken(token),
    escrever: (motivo) => clienteDoToken(token, motivo),
    hoje: hojeEmSaoPaulo(),
  };
  // Sem sessão no servidor: cada pedido é um servidor novo, com o token dele.
  const handler = createMcpHandler(() => criarServidor(ctx), { legacy: "stateless" });
  return handler.fetch(request, {
    authInfo: { token, clientId: acesso.clienteId, scopes: [], expiresAt: acesso.expiraEm },
  });
}

export { atender as GET, atender as POST, atender as DELETE };
