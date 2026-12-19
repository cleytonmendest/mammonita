import { origemDoPedido } from "@/lib/mcp/token";
import { ambienteSupabase } from "@/lib/supabase/ambiente";

// Metadados do recurso protegido (RFC 9728): dizem à ferramenta de IA que o MCP em
// /api/mcp aceita o token do servidor OAuth do Supabase. Públicos, sem dado.

export function GET(request: Request) {
  const origem = origemDoPedido(request);
  const { url } = ambienteSupabase();
  return Response.json(
    {
      resource: `${origem}/api/mcp`,
      authorization_servers: [`${url}/auth/v1`],
      bearer_methods_supported: ["header"],
      resource_name: "Mammonita",
    },
    { headers: { "access-control-allow-origin": "*", "cache-control": "public, max-age=3600" } },
  );
}
