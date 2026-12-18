import { formatarValor } from "@/lib/contas/valor";
import type { TipoDeConta } from "@/lib/despesas/formas";

export type LinhaDoOrcamento = { gasto: number; previsto: number; orcamento: number | null };

// Larguras da barra do orçamento, em porcentagem. Quando o gasto mais o
// previsto passam do orçamento, a barra inteira é o total, e `limite` marca
// onde o orçamento termina. Categoria sem orçamento não tem barra.
export function barraDoOrcamento({ gasto, previsto, orcamento }: LinhaDoOrcamento) {
  if (orcamento === null) return null;
  const usado = Math.max(gasto, 0);
  const pendente = Math.max(previsto, 0);
  const base = Math.max(orcamento, usado + pendente);
  if (base <= 0) return { gasto: 0, previsto: 0, limite: 100, passou: false };
  return {
    gasto: (usado / base) * 100,
    previsto: (pendente / base) * 100,
    limite: (orcamento / base) * 100,
    passou: gasto > orcamento,
  };
}

// "R$ 410,00 de R$ 1.000,00 · faltam R$ 590,00 · R$ 2.000,00 previsto"
export function textoDoOrcamento({ gasto, previsto, orcamento }: LinhaDoOrcamento): string {
  const partes =
    orcamento === null
      ? [`${formatarValor(gasto)} gastos`]
      : [
          `${formatarValor(gasto)} de ${formatarValor(orcamento)}`,
          gasto > orcamento
            ? `passou ${formatarValor(gasto - orcamento)}`
            : gasto === orcamento
              ? "no limite"
              : `faltam ${formatarValor(orcamento - gasto)}`,
        ];
  if (previsto !== 0) partes.push(`${formatarValor(previsto)} previsto`);
  return partes.join(" · ");
}

// "Em contas" soma corrente e dinheiro; benefício fica à parte, porque só
// serve para o que cobre (regra 26).
export function totaisDosSaldos(saldos: { tipo: TipoDeConta; saldo: number }[]) {
  let emContas = 0;
  let beneficios = 0;
  for (const { tipo, saldo } of saldos) {
    if (tipo === "beneficio") beneficios += saldo;
    else if (tipo !== "cartao") emContas += saldo;
  }
  return { emContas: arredondar(emContas), beneficios: arredondar(beneficios) };
}

function arredondar(valor: number) {
  return Math.round(valor * 100) / 100;
}
