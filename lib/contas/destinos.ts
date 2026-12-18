import type { Destino, TipoDeConta } from "@/lib/despesas/formas";

// Contas e cartões numa lista só, para os formulários que escolhem onde a
// despesa cai: no crédito, um cartão; nas outras formas, uma conta. Conta e
// cartão ficam em tabelas separadas, e os ids não se repetem entre elas.
export type OpcaoDeDestino = { id: string; nome: string; tipo: Destino };

export function juntarDestinos(
  contas: { id: string; nome: string; tipo: TipoDeConta }[],
  cartoes: { id: string; nome: string }[],
): OpcaoDeDestino[] {
  return [
    ...contas.map(({ id, nome, tipo }) => ({ id, nome, tipo })),
    ...cartoes.map(({ id, nome }) => ({ id, nome, tipo: "cartao" as const })),
  ].sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
}
