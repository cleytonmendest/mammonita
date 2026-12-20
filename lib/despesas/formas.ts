// Formas de pagamento de uma despesa (regra 2) e onde cada uma cai: no
// crédito, num cartão; nas outras, numa conta do tipo de
// public.tipo_conta_da_forma. TED ou depósito é só da entrada (issue #29).
// A poupança não é forma de pagamento: nenhuma despesa cai nela.
export type Forma = "debito" | "pix" | "ted" | "credito" | "boleto" | "dinheiro" | "nenhuma";
export type TipoDeConta = "corrente" | "poupanca" | "dinheiro";
export type Destino = TipoDeConta | "cartao";

export const FORMAS: { forma: Forma; rotulo: string }[] = [
  { forma: "debito", rotulo: "Débito" },
  { forma: "pix", rotulo: "Pix" },
  { forma: "credito", rotulo: "Crédito" },
  { forma: "boleto", rotulo: "Boleto" },
  { forma: "dinheiro", rotulo: "Dinheiro" },
  { forma: "nenhuma", rotulo: "Sem forma (sai da conta padrão)" },
];

export function lerForma(texto: string): Forma | null {
  return FORMAS.find((f) => f.forma === texto)?.forma ?? null;
}

export function destinoDaForma(forma: Forma): Destino {
  if (forma === "credito") return "cartao";
  if (forma === "dinheiro") return "dinheiro";
  return "corrente"; // débito, Pix, boleto e despesa sem forma
}

// Formas de recebimento da entrada (issue #29), opcionais: sem forma, a
// entrada vale em qualquer conta. Dinheiro entra na conta de dinheiro; Pix e
// TED, numa conta do banco (corrente ou poupança).
export type FormaDaEntrada = "pix" | "ted" | "dinheiro";

export const FORMAS_DA_ENTRADA: { forma: FormaDaEntrada; rotulo: string }[] = [
  { forma: "pix", rotulo: "Pix" },
  { forma: "ted", rotulo: "TED ou depósito" },
  { forma: "dinheiro", rotulo: "Dinheiro" },
];

export function lerFormaDaEntrada(texto: string): FormaDaEntrada | null {
  return FORMAS_DA_ENTRADA.find((f) => f.forma === texto)?.forma ?? null;
}

export function contaRecebe(forma: FormaDaEntrada | null, tipo: TipoDeConta): boolean {
  if (forma === null) return true;
  return forma === "dinheiro" ? tipo === "dinheiro" : tipo !== "dinheiro";
}

export function rotuloDaForma(forma: Forma): string {
  if (forma === "nenhuma") return "Sem forma";
  return [...FORMAS, ...FORMAS_DA_ENTRADA].find((f) => f.forma === forma)?.rotulo ?? forma;
}
