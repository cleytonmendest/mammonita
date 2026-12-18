import { createHash, timingSafeEqual } from "node:crypto";
import { lerLote } from "@/lib/parser/lote";

// Leitura das notificações (pipeline, itens 2 a 4). Quem chama é a rotina do
// pg_cron, pelo pg_net, com o segredo do Vault no cabeçalho. A rota só lê o
// texto: não tem chave do banco nem acesso a ele. Sem o segredo certo, 401.
// Fica fora do proxy do login (proxy.ts), porque quem chama não tem sessão.

function autorizado(cabecalho: string | null) {
  const segredo = process.env.PARSER_SEGREDO;
  if (!segredo || segredo.length < 32 || !cabecalho?.startsWith("Bearer ")) return false;
  // Compara os hashes, que têm o mesmo tamanho, em tempo constante.
  const recebido = createHash("sha256").update(cabecalho.slice("Bearer ".length)).digest();
  const esperado = createHash("sha256").update(segredo).digest();
  return timingSafeEqual(recebido, esperado);
}

export async function POST(request: Request) {
  if (!autorizado(request.headers.get("authorization"))) {
    return Response.json({ erro: "Não autorizado." }, { status: 401 });
  }
  let corpo: unknown;
  try {
    corpo = await request.json();
  } catch {
    return Response.json({ erro: "Envie JSON." }, { status: 400 });
  }
  const resposta = lerLote(corpo);
  if (!resposta) {
    return Response.json({ erro: "Envie {notificacoes: [{id, pacote, texto}]}, com 1 a 100." }, { status: 400 });
  }
  return Response.json(resposta);
}
