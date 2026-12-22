import type { Forma } from "@/lib/despesas/formas";

// As páginas de detalhe do painel: o que entrou numa categoria no mês e o que
// compõe a fatura de um cartão. Funções puras, testadas em detalhes.test.ts.

// Soma em centavos, para não acumular erro de ponto flutuante.
const centavos = (valor: number) => Math.round(valor * 100);
const somar = (valores: number[]) => valores.reduce((soma, v) => soma + centavos(v), 0) / 100;

export type Status = "prevista" | "a_pagar" | "na_fatura" | "realizada";
export type Parcela = { numero: number; de: number };

// O estorno vem positivo do banco: o tipo diz que ele devolve.
const valorComSinal = (l: { tipo: "saida" | "estorno"; valor: number }) =>
  l.tipo === "estorno" ? -Number(l.valor) : Number(l.valor);

// A página do gasto sem categoria, como a linha dele no Orçamento: /orcamento/sem-categoria.
export const SEM_CATEGORIA = "sem-categoria";

// Um lançamento que conta no orçamento de uma categoria num mês (regra 13): a
// compra pela data dela; no crédito, pelo mês da fatura; a prevista pelo mês
// da conta fixa. Quem busca no banco já trouxe só os do mês.
export type LancamentoDaCategoria = {
  id: string;
  tipo: "saida" | "estorno";
  status: Status;
  valor: number;
  data: string; // a da compra
  forma: Forma;
  nome: string;
  // No crédito, a fatura em que a compra entrou: o mês do vencimento e o cartão.
  fatura: { mes: string; cartao: string } | null;
  // Fora do crédito, a conta de onde o dinheiro sai.
  conta: string | null;
  parcela: Parcela | null;
};

export type ItemDaCategoria = LancamentoDaCategoria & { noMes: number };

// O gasto da categoria no mês, item a item, do maior para o menor; o estorno
// desconta e vem no fim. A prevista fica à parte, fora do total, como no painel.
export function detalheDaCategoria(lancamentos: LancamentoDaCategoria[]) {
  const contam = lancamentos
    .filter((l) => l.status !== "prevista")
    .map((l) => ({ ...l, noMes: valorComSinal(l) }))
    .sort((a, b) => b.noMes - a.noMes || b.data.localeCompare(a.data) || a.nome.localeCompare(b.nome, "pt-BR"));
  const previstas = lancamentos
    .filter((l) => l.status === "prevista")
    .sort((a, b) => a.data.localeCompare(b.data) || a.nome.localeCompare(b.nome, "pt-BR"));
  const pelaFatura = contam.filter((l) => l.fatura !== null);
  const daConta = contam.filter((l) => l.fatura === null);
  return {
    total: somar(contam.map((l) => l.noMes)),
    itens: contam,
    pelaFatura: { total: somar(pelaFatura.map((l) => l.noMes)), quantidade: pelaFatura.length },
    daConta: { total: somar(daConta.map((l) => l.noMes)), quantidade: daConta.length },
    previstas,
    previsto: somar(previstas.map((l) => Number(l.valor))),
  };
}

// Uma compra ou um estorno da fatura de um cartão.
export type LancamentoDaFatura = {
  id: string;
  tipo: "saida" | "estorno";
  valor: number;
  data: string; // a da compra
  nome: string;
  categoria_id: string | null;
  categoria: string;
  parcela: Parcela | null;
};

export type ItemDaFatura = LancamentoDaFatura & { naFatura: number };

// A fatura de um cartão por dentro: o total, quanto é compra à vista, quanto é
// parcela e quanto voltou em estorno, e o quanto de cada categoria.
export function detalheDaFatura(lancamentos: LancamentoDaFatura[]) {
  const itens: ItemDaFatura[] = lancamentos
    .map((l) => ({ ...l, naFatura: valorComSinal(l) }))
    .sort((a, b) => a.data.localeCompare(b.data) || a.nome.localeCompare(b.nome, "pt-BR"));
  const compras = itens.filter((i) => i.tipo === "saida");
  const parceladas = compras.filter((i) => i.parcela !== null);
  const aVista = compras.filter((i) => i.parcela === null);
  const estornos = itens.filter((i) => i.tipo === "estorno");

  const porCategoria = new Map<string, { chave: string; nome: string; centavos: number }>();
  for (const i of itens) {
    const chave = i.categoria_id ?? "sem-categoria";
    const atual = porCategoria.get(chave) ?? { chave, nome: i.categoria, centavos: 0 };
    atual.centavos += centavos(i.naFatura);
    porCategoria.set(chave, atual);
  }

  return {
    total: somar(itens.map((i) => i.naFatura)),
    itens,
    aVista: { total: somar(aVista.map((i) => i.naFatura)), quantidade: aVista.length },
    parceladas: { total: somar(parceladas.map((i) => i.naFatura)), quantidade: parceladas.length },
    estornos: { total: somar(estornos.map((i) => i.naFatura)), quantidade: estornos.length },
    categorias: [...porCategoria.values()].map((c) => ({ chave: c.chave, nome: c.nome, gasto: c.centavos / 100 })),
  };
}

// O filtro de Movimentos que o Fluxo de caixa do painel abre: as entradas, as
// saídas (com o pagamento de fatura, regra 14) ou os estornos do mês.
export type FiltroDoFluxo = "entrada" | "saida" | "estorno";

export function lerFiltroDoFluxo(texto: string | undefined): FiltroDoFluxo | null {
  return texto === "entrada" || texto === "saida" || texto === "estorno" ? texto : null;
}

export function entraNoFiltro(filtro: FiltroDoFluxo | null, tipo: string): boolean {
  if (filtro === null) return true;
  if (filtro === "saida") return tipo === "saida" || tipo === "pagamento_fatura";
  return tipo === filtro;
}
