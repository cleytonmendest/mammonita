import { mesVizinho } from "@/lib/datas/mes";
import { centavos, diaADiaDoMes, type DiaADia, type GastoDoDiaADia } from "@/lib/painel/dia-a-dia";

// Compras planejadas (issue #44): em que mês cada item cabe, e se à vista ou
// parcelado. A conta parte dos Próximos meses (entradas fixas menos faturas e
// contas fixas) e tira deles o gasto esperado do dia a dia. Tudo em centavos,
// para não acumular erro de ponto flutuante.

// A lista olha os meses em que as contas fixas já têm previstas: do mês que
// vem até 11 meses à frente (regra 18). O mês atual fica de fora, como em
// Próximos meses.
export const MESES_DA_LISTA = 11;

export type Prioridade = "alta" | "media" | "baixa";

export type CompraPlanejada = {
  id: string;
  nome: string;
  preco: number;
  parcelas_max: number | null;
  preco_parcelado: number | null;
  prazo: string | null; // "2027-03-01": comprar até este mês
  prioridade: Prioridade;
  meta_id: string | null;
  criado_em: string;
};

export type CartaoDaLista = { cartao_id: string; nome: string; limite: number | null; disponivel: number | null };
// O mês da projeção, em reais, como sai de projetar().
export type MesDaLista = { mes: string; entradas: number; faturas: number; contasFixas: number };

// A sobra de cada mês, em centavos, já sem o dia a dia.
export type SobraDoMes = { mes: string; sobra: number; diaADia: number };
export function sobrasDosMeses(meses: MesDaLista[], diaADia: DiaADia, gastos: GastoDoDiaADia[]): SobraDoMes[] {
  return meses.map((m) => {
    const esperado = diaADiaDoMes(m.mes, diaADia, gastos);
    return {
      mes: m.mes,
      diaADia: esperado,
      sobra: centavos(m.entradas) - centavos(m.faturas) - centavos(m.contasFixas) - esperado,
    };
  });
}

export type Encaixe<T extends CompraPlanejada = CompraPlanejada> = { item: T; guardado: number } & (
  | { tipo: "meta" } // a meta já tem o preço inteiro
  | { tipo: "a_vista"; mes: string; valor: number }
  | {
      tipo: "parcelado";
      inicio: string; // o mês da primeira parcela
      fim: string;
      parcelas: number;
      primeira: number; // os centavos que sobram vão na primeira, como no app
      parcela: number;
      total: number;
      cartao: { id: string; nome: string };
    }
  | { tipo: "nao_cabe"; valor: number; prazoPassou: boolean }
);

const PESO: Record<Prioridade, number> = { alta: 0, media: 1, baixa: 2 };

// A ordem em que os itens pegam a sobra: os que têm prazo primeiro, pelo prazo;
// depois os outros, pela prioridade. O empate vai pela data de cadastro.
export function ordemDeEncaixe<T extends CompraPlanejada>(itens: T[]): T[] {
  return [...itens].sort((a, b) => {
    if ((a.prazo === null) !== (b.prazo === null)) return a.prazo === null ? 1 : -1;
    if (a.prazo && b.prazo && a.prazo !== b.prazo) return a.prazo < b.prazo ? -1 : 1;
    if (a.prioridade !== b.prioridade) return PESO[a.prioridade] - PESO[b.prioridade];
    return a.criado_em < b.criado_em ? -1 : a.criado_em > b.criado_em ? 1 : 0;
  });
}

// Partes iguais; os centavos que sobram vão na primeira parcela.
function dividir(total: number, parcelas: number) {
  const parcela = Math.floor(total / parcelas);
  return { primeira: total - parcela * (parcelas - 1), parcela };
}

export function encaixar<T extends CompraPlanejada>(
  hoje: string,
  sobras: SobraDoMes[],
  itens: T[],
  guardadoPorMeta: Map<string, number>, // em reais, como vem de metas_com_progresso
  cartoes: CartaoDaLista[],
): Encaixe<T>[] {
  const atual = hoje.slice(0, 7);
  const sobra = new Map(sobras.map((s) => [s.mes, s.sobra]));
  const meses = sobras.map((s) => s.mes);
  // O guardado de cada meta desconta uma vez só: dois itens ligados à mesma
  // meta dividem o dinheiro dela, na ordem de encaixe.
  const naMeta = new Map([...guardadoPorMeta].map(([meta, reais]) => [meta, centavos(reais)]));
  const disponivel = new Map(
    cartoes.map((c) => [c.cartao_id, c.limite === null || c.disponivel === null ? null : centavos(c.disponivel)]),
  );

  // O cartão do parcelado: o de maior limite disponível que comporta o total;
  // sem nenhum assim, um cartão sem limite cadastrado.
  const cartaoPara = (total: number) => {
    const comLimite = cartoes
      .filter((c) => (disponivel.get(c.cartao_id) ?? -1) >= total)
      .sort((a, b) => disponivel.get(b.cartao_id)! - disponivel.get(a.cartao_id)!);
    return comLimite[0] ?? cartoes.find((c) => disponivel.get(c.cartao_id) === null) ?? null;
  };

  return ordemDeEncaixe(itens).map((item): Encaixe<T> => {
    const guardado = item.meta_id ? Math.min(Math.max(naMeta.get(item.meta_id) ?? 0, 0), centavos(item.preco)) : 0;
    if (item.meta_id && guardado > 0) naMeta.set(item.meta_id, naMeta.get(item.meta_id)! - guardado);
    const valor = centavos(item.preco) - guardado;
    if (valor === 0) return { item, guardado, tipo: "meta" };
    const prazo = item.prazo?.slice(0, 7) ?? null;

    // À vista: o primeiro mês, até o prazo, em que a sobra paga a compra.
    const mes = meses.find((m) => (prazo === null || m <= prazo) && (sobra.get(m) ?? 0) >= valor);
    if (mes) {
      sobra.set(mes, sobra.get(mes)! - valor);
      return { item, guardado, tipo: "a_vista", mes, valor };
    }

    // Parcelado: comprado num mês, a primeira parcela cai no seguinte. Vale o
    // primeiro mês de compra possível e, nele, o menor número de parcelas.
    if (item.parcelas_max) {
      const total = Math.max(centavos(item.preco_parcelado ?? item.preco) - guardado, 0);
      const cartao = cartaoPara(total);
      for (let i = 0; cartao && i < meses.length; i++) {
        const compraEm = mesVizinho(meses[i], -1);
        if (prazo !== null && compraEm > prazo) break;
        for (let parcelas = 2; parcelas <= item.parcelas_max && i + parcelas <= meses.length; parcelas++) {
          const { primeira, parcela } = dividir(total, parcelas);
          const dos = meses.slice(i, i + parcelas);
          if (!dos.every((m, k) => sobra.get(m)! >= (k === 0 ? primeira : parcela))) continue;
          dos.forEach((m, k) => sobra.set(m, sobra.get(m)! - (k === 0 ? primeira : parcela)));
          const livre = disponivel.get(cartao.cartao_id);
          if (livre !== null && livre !== undefined) disponivel.set(cartao.cartao_id, livre - total);
          return {
            item,
            guardado,
            tipo: "parcelado",
            inicio: dos[0],
            fim: dos[dos.length - 1],
            parcelas,
            primeira,
            parcela,
            total,
            cartao: { id: cartao.cartao_id, nome: cartao.nome },
          };
        }
      }
    }
    return { item, guardado, tipo: "nao_cabe", valor, prazoPassou: prazo !== null && prazo < atual };
  });
}

// A ordem da tela: o que cabe primeiro vem primeiro; o que a meta já paga, no
// topo; o que não cabe, no fim, na ordem de encaixe.
export function ordemDaLista<T extends CompraPlanejada>(encaixes: Encaixe<T>[]): Encaixe<T>[] {
  const quando = (e: Encaixe<T>) =>
    e.tipo === "meta" ? "" : e.tipo === "a_vista" ? e.mes : e.tipo === "parcelado" ? mesVizinho(e.inicio, -1) : "9999-99";
  return encaixes
    .map((e, i) => ({ e, i }))
    .sort((a, b) => (quando(a.e) < quando(b.e) ? -1 : quando(a.e) > quando(b.e) ? 1 : a.i - b.i))
    .map(({ e }) => e);
}

// O que sobra em cada mês depois dos itens que cabem: a sobra menos o à vista
// do mês e as parcelas que caem nele.
export function sobraDepoisDaLista(sobras: SobraDoMes[], encaixes: Encaixe[]): Map<string, number> {
  const resta = new Map(sobras.map((s) => [s.mes, s.sobra]));
  const tirar = (mes: string, valor: number) => {
    if (resta.has(mes)) resta.set(mes, resta.get(mes)! - valor);
  };
  for (const e of encaixes) {
    if (e.tipo === "a_vista") tirar(e.mes, e.valor);
    if (e.tipo === "parcelado") {
      for (let k = 0, mes = e.inicio; k < e.parcelas; k++, mes = mesVizinho(mes, 1)) tirar(mes, k === 0 ? e.primeira : e.parcela);
    }
  }
  return resta;
}
