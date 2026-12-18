import { lerNotificacao, type Leitura } from "./ler";

// O pedido que a rotina do pg_cron manda para /api/parser e a resposta.
// Função pura, testada em lote.test.ts.

export const MAXIMO_POR_PEDIDO = 100;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Pedido = { id: string; pacote: string; texto: string };

function ehPedido(item: unknown): item is Pedido {
  if (typeof item !== "object" || item === null) return false;
  const { id, pacote, texto } = item as Record<string, unknown>;
  return (
    typeof id === "string" &&
    ID.test(id) &&
    typeof pacote === "string" &&
    pacote.length > 0 &&
    pacote.length <= 200 &&
    typeof texto === "string" &&
    texto.length <= 20000
  );
}

/** Lê o lote inteiro, ou devolve null se o pedido não tem a forma combinada. */
export function lerLote(corpo: unknown): { leituras: (Leitura & { id: string })[] } | null {
  if (typeof corpo !== "object" || corpo === null) return null;
  const notificacoes = (corpo as Record<string, unknown>).notificacoes;
  if (!Array.isArray(notificacoes) || notificacoes.length === 0 || notificacoes.length > MAXIMO_POR_PEDIDO) return null;
  if (!notificacoes.every(ehPedido)) return null;
  return { leituras: notificacoes.map((n) => ({ id: n.id, ...lerNotificacao(n.pacote, n.texto) })) };
}
