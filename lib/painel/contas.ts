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

// Situação da categoria no mês, só pelo que já foi gasto: o previsto aparece
// na barra, mas não dispara o aviso (decidido na issue #41).
export const PERTO_DO_LIMITE = 0.8;
export type SituacaoDoOrcamento = "passou" | "perto" | "dentro";

export function situacaoDoOrcamento(gasto: number, orcamento: number): SituacaoDoOrcamento {
  if (gasto > orcamento) return "passou";
  if (orcamento > 0 && gasto >= orcamento * PERTO_DO_LIMITE) return "perto";
  return "dentro";
}

// Quanto do limite já foi gasto, arredondado. Sem porcentagem quando o limite é zero.
export function porcentagemDoOrcamento(gasto: number, orcamento: number): number | null {
  return orcamento > 0 ? Math.round((gasto / orcamento) * 100) : null;
}

type ComLimite<T> = T & { nome: string; orcamento: number };
const PESO: Record<SituacaoDoOrcamento, number> = { passou: 0, perto: 1, dentro: 2 };

// As categorias com limite, das mais apertadas para as mais folgadas: as que
// passaram, depois as perto do limite, depois as outras, cada grupo da maior
// porcentagem para a menor.
export function categoriasComLimite<T extends { nome: string; gasto: number; orcamento: number | null }>(
  linhas: T[],
): ComLimite<T>[] {
  const comLimite = linhas.filter((l): l is ComLimite<T> => l.orcamento !== null);
  const uso = (l: ComLimite<T>) => (l.orcamento > 0 ? l.gasto / l.orcamento : l.gasto > 0 ? Infinity : 0);
  return comLimite.sort(
    (a, b) =>
      PESO[situacaoDoOrcamento(a.gasto, a.orcamento)] - PESO[situacaoDoOrcamento(b.gasto, b.orcamento)] ||
      uso(b) - uso(a) ||
      a.nome.localeCompare(b.nome, "pt-BR"),
  );
}

// O destaque soma só as categorias com limite.
export function totalComLimite(linhas: { gasto: number; orcamento: number | null }[]) {
  let gasto = 0;
  let orcamento = 0;
  let quantas = 0;
  for (const l of linhas) {
    if (l.orcamento === null) continue;
    gasto += l.gasto;
    orcamento += l.orcamento;
    quantas += 1;
  }
  return { quantas, gasto: arredondar(gasto), orcamento: arredondar(orcamento) };
}

// "Perto do limite: 94% de R$ 1.600,00 · faltam R$ 89,46"
export function textoDaBarra({ gasto, previsto, orcamento }: { gasto: number; previsto: number; orcamento: number }) {
  const situacao = situacaoDoOrcamento(gasto, orcamento);
  const pct = porcentagemDoOrcamento(gasto, orcamento);
  const deLimite = pct === null ? `limite de ${formatarValor(orcamento)}` : `${pct}% de ${formatarValor(orcamento)}`;
  const partes =
    situacao === "passou"
      ? [`Passou do limite: ${deLimite}`, `${formatarValor(arredondar(gasto - orcamento))} a mais`]
      : gasto === orcamento
        ? [`No limite: ${deLimite}`]
        : [
            situacao === "perto" ? `Perto do limite: ${deLimite}` : deLimite,
            `faltam ${formatarValor(arredondar(orcamento - gasto))}`,
          ];
  if (previsto !== 0) partes.push(`${formatarValor(previsto)} previsto`);
  return { situacao, texto: partes.join(" · ") };
}

function emLista(nomes: string[]) {
  return nomes.length <= 1 ? (nomes[0] ?? "") : `${nomes.slice(0, -1).join(", ")} e ${nomes[nomes.length - 1]}`;
}

// O aviso do topo do painel, sobre o mês de hoje. `destaque` vai em negrito.
export function avisoDoOrcamento(
  linhas: { nome: string; gasto: number; orcamento: number | null }[],
): { destaque: string; resto: string } | null {
  const ordem = categoriasComLimite(linhas);
  const passou = ordem.filter((l) => situacaoDoOrcamento(l.gasto, l.orcamento) === "passou");
  const perto = ordem.filter((l) => situacaoDoOrcamento(l.gasto, l.orcamento) === "perto");
  const usou = (n: number) => (n === 1 ? "usou" : "usaram");
  if (passou.length === 0) {
    if (perto.length === 0) return null;
    return { destaque: `${emLista(perto.map((l) => l.nome))} já ${usou(perto.length)} mais de 80% do orçamento`, resto: "." };
  }
  const destaque =
    passou.length === 1
      ? `${passou[0].nome} passou do orçamento`
      : `${emLista(passou.map((l) => l.nome))} passaram do orçamento`;
  const quanto = passou.length === 1 ? ` em ${formatarValor(arredondar(passou[0].gasto - passou[0].orcamento))}` : "";
  const depois = perto.length > 0 ? ` ${emLista(perto.map((l) => l.nome))} já ${usou(perto.length)} mais de 80%.` : "";
  return { destaque, resto: `${quanto}.${depois}` };
}

// "Em contas" soma corrente e dinheiro; a poupança fica num total à parte,
// porque é o dinheiro guardado para não ser gasto.
export function totaisDosSaldos(saldos: { tipo: TipoDeConta; saldo: number }[]) {
  let emContas = 0;
  let poupanca = 0;
  for (const { tipo, saldo } of saldos) {
    if (tipo === "poupanca") poupanca += saldo;
    else emContas += saldo;
  }
  return { emContas: arredondar(emContas), poupanca: arredondar(poupanca) };
}

function arredondar(valor: number) {
  return Math.round(valor * 100) / 100;
}
