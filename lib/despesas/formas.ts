// Formas de pagamento de uma despesa (regra 2) e onde cada uma cai: no
// crédito, num cartão; nas outras, numa conta do tipo de
// public.tipo_conta_da_forma.
export type Forma = "debito" | "pix" | "credito" | "boleto" | "beneficio" | "dinheiro" | "nenhuma";
export type TipoDeConta = "corrente" | "beneficio" | "dinheiro";
export type Destino = TipoDeConta | "cartao";

export const FORMAS: { forma: Forma; rotulo: string }[] = [
  { forma: "debito", rotulo: "Débito" },
  { forma: "pix", rotulo: "Pix" },
  { forma: "credito", rotulo: "Crédito" },
  { forma: "boleto", rotulo: "Boleto" },
  { forma: "beneficio", rotulo: "Benefício" },
  { forma: "dinheiro", rotulo: "Dinheiro" },
  { forma: "nenhuma", rotulo: "Sem forma (sai da conta principal)" },
];

export function lerForma(texto: string): Forma | null {
  return FORMAS.find((f) => f.forma === texto)?.forma ?? null;
}

export function destinoDaForma(forma: Forma): Destino {
  if (forma === "credito") return "cartao";
  if (forma === "beneficio") return "beneficio";
  if (forma === "dinheiro") return "dinheiro";
  return "corrente"; // débito, Pix, boleto e despesa sem forma
}

export function rotuloDaForma(forma: Forma): string {
  return forma === "nenhuma" ? "Sem forma" : (FORMAS.find((f) => f.forma === forma)?.rotulo ?? forma);
}
