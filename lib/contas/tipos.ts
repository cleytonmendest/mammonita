import type { TipoDeConta } from "@/lib/despesas/formas";

// Os tipos de conta, na ordem em que aparecem nas telas.
export const TIPOS_DE_CONTA: { tipo: TipoDeConta; rotulo: string; grupo: string; exemplo: string }[] = [
  { tipo: "corrente", rotulo: "Conta corrente", grupo: "Contas correntes", exemplo: "Ex.: Nubank conta" },
  { tipo: "poupanca", rotulo: "Poupança", grupo: "Poupanças", exemplo: "Ex.: Reserva" },
  { tipo: "dinheiro", rotulo: "Dinheiro em espécie", grupo: "Dinheiro", exemplo: "Ex.: Carteira" },
];

export function lerTipoDeConta(texto: string): TipoDeConta | null {
  return TIPOS_DE_CONTA.find((t) => t.tipo === texto)?.tipo ?? null;
}

export function rotuloDoTipo(tipo: TipoDeConta): string {
  return TIPOS_DE_CONTA.find((t) => t.tipo === tipo)?.rotulo ?? tipo;
}

// As bandeiras do cartão, como o banco guarda e como a tela mostra.
export const BANDEIRAS = [
  { bandeira: "visa", rotulo: "Visa" },
  { bandeira: "mastercard", rotulo: "Mastercard" },
  { bandeira: "elo", rotulo: "Elo" },
  { bandeira: "amex", rotulo: "American Express" },
  { bandeira: "hipercard", rotulo: "Hipercard" },
  { bandeira: "outra", rotulo: "Outra" },
] as const;

export type Bandeira = (typeof BANDEIRAS)[number]["bandeira"];

export function lerBandeira(texto: string): Bandeira | null {
  return BANDEIRAS.find((b) => b.bandeira === texto)?.bandeira ?? null;
}

export function rotuloDaBandeira(bandeira: Bandeira): string {
  return BANDEIRAS.find((b) => b.bandeira === bandeira)?.rotulo ?? bandeira;
}
