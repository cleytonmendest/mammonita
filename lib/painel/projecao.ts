import { mesVizinho } from "@/lib/datas/mes";

// Próximos meses: quanto sobra das entradas fixas depois das faturas, das
// contas fixas de saída e do gasto esperado do dia a dia (dia-a-dia.ts). O que
// já é certo, sem a estimativa, fica à parte.

export const MESES_DA_PROJECAO = 6;

export type PrevistaDaProjecao = { tipo: "entrada" | "saida"; valor: number; mes_conta_fixa: string };
// A fatura conta no mês dela, o do vencimento previsto (regra 13).
export type FaturaDaProjecao = { mes_referencia: string; total: number };
export type MesDaProjecao = {
  mes: string;
  entradas: number;
  faturas: number;
  contasFixas: number;
  diaADia: number; // estimado: o que ainda falta gastar no dia a dia do mês
  certo: number; // entradas menos faturas e contas fixas
  sobra: number; // o certo menos o dia a dia
};

// Do mês que vem em diante: o mês atual já está em Previstos e no Fluxo de caixa.
export function mesesDaProjecao(hoje: string, quantos = MESES_DA_PROJECAO): string[] {
  const atual = hoje.slice(0, 7);
  return Array.from({ length: quantos }, (_, i) => mesVizinho(atual, i + 1));
}

// Soma em centavos, para não acumular erro de ponto flutuante.
const centavos = (valor: number) => Math.round(Number(valor) * 100);

export function projetar(
  meses: string[],
  previstas: PrevistaDaProjecao[],
  faturas: FaturaDaProjecao[],
  diaADiaDe: (mes: string) => number = () => 0, // em centavos
): MesDaProjecao[] {
  const somas = new Map(meses.map((mes) => [mes, { entradas: 0, faturas: 0, contasFixas: 0 }]));
  for (const p of previstas) {
    const soma = somas.get(p.mes_conta_fixa.slice(0, 7));
    if (!soma) continue;
    if (p.tipo === "entrada") soma.entradas += centavos(p.valor);
    else soma.contasFixas += centavos(p.valor);
  }
  for (const f of faturas) {
    const soma = somas.get(f.mes_referencia.slice(0, 7));
    if (soma) soma.faturas += centavos(f.total);
  }
  return meses.map((mes) => {
    const { entradas, faturas: emFaturas, contasFixas } = somas.get(mes)!;
    const diaADia = diaADiaDe(mes);
    const certo = entradas - emFaturas - contasFixas;
    return {
      mes,
      entradas: entradas / 100,
      faturas: emFaturas / 100,
      contasFixas: contasFixas / 100,
      diaADia: diaADia / 100,
      certo: certo / 100,
      sobra: (certo - diaADia) / 100,
    };
  });
}

// Quantas entradas fixas, faturas e contas fixas de saída caem no mês.
export function quantidadesDoMes(mes: string, previstas: PrevistaDaProjecao[], faturas: FaturaDaProjecao[]) {
  const doMes = previstas.filter((p) => p.mes_conta_fixa.slice(0, 7) === mes);
  return {
    entradas: doMes.filter((p) => p.tipo === "entrada").length,
    faturas: faturas.filter((f) => f.mes_referencia.slice(0, 7) === mes).length,
    contasFixas: doMes.filter((p) => p.tipo === "saida").length,
  };
}

// A sobra como parte das entradas fixas, em porcentagem inteira; sem entrada, não há parte.
export function parteDaSobra({ entradas, sobra }: MesDaProjecao): number | null {
  if (entradas <= 0) return null;
  return Math.round((sobra / entradas) * 100);
}

export function semNadaPrevisto(meses: MesDaProjecao[]) {
  return meses.every((m) => m.entradas === 0 && m.faturas === 0 && m.contasFixas === 0);
}

// Tudo o que sai no mês, com o dia a dia estimado. A fatura negativa não conta.
const saidasDoMes = ({ faturas, contasFixas, diaADia }: MesDaProjecao) =>
  Math.max(faturas, 0) + Math.max(contasFixas, 0) + Math.max(diaADia, 0);

// Partes da barra do mês, em porcentagem. A base é a entrada; quando as saídas
// passam dela, a base é a saída, e não sobra nada.
export function barraDaProjecao(m: MesDaProjecao) {
  const { entradas, faturas, contasFixas, diaADia } = m;
  const saidas = saidasDoMes(m);
  const base = Math.max(entradas, saidas);
  if (base <= 0) return { faturas: 0, contasFixas: 0, diaADia: 0, sobra: 0 };
  return {
    faturas: (Math.max(faturas, 0) / base) * 100,
    contasFixas: (Math.max(contasFixas, 0) / base) * 100,
    diaADia: (Math.max(diaADia, 0) / base) * 100,
    sobra: (Math.max(entradas - saidas, 0) / base) * 100,
  };
}

// Alturas das colunas do gráfico, em porcentagem da maior coluna dos meses.
export function colunasDaProjecao(meses: MesDaProjecao[]) {
  const altura = (m: MesDaProjecao) => Math.max(m.entradas, saidasDoMes(m));
  const maior = Math.max(0, ...meses.map(altura));
  return meses.map((m) => {
    const barra = barraDaProjecao(m);
    const escala = maior > 0 ? altura(m) / maior : 0;
    return {
      mes: m.mes,
      faturas: barra.faturas * escala,
      contasFixas: barra.contasFixas * escala,
      diaADia: barra.diaADia * escala,
      sobra: barra.sobra * escala,
    };
  });
}

// O mês em que as faturas mais caem em relação ao anterior, dentro da projeção.
export function maiorAlivio(meses: MesDaProjecao[]) {
  let melhor: { mes: string; anterior: string; queda: number } | null = null;
  for (let i = 1; i < meses.length; i++) {
    const queda = (centavos(meses[i - 1].faturas) - centavos(meses[i].faturas)) / 100;
    if (queda > 0 && (melhor === null || queda > melhor.queda)) {
      melhor = { mes: meses[i].mes, anterior: meses[i - 1].mes, queda };
    }
  }
  return melhor;
}

export type ParcelaDaProjecao = {
  parcelamento_id: string;
  numero_parcela: number;
  num_parcelas: number;
  nome: string;
  mes: string; // o mês da fatura da parcela
};

// As compras parceladas cuja última parcela cai no mês dado: no mês seguinte,
// elas saem das faturas.
export function parcelamentosQueTerminam(parcelas: ParcelaDaProjecao[], mes: string): string[] {
  const nomes = new Map<string, string>();
  for (const p of parcelas) {
    if (p.mes.slice(0, 7) === mes && p.numero_parcela === p.num_parcelas) nomes.set(p.parcelamento_id, p.nome);
  }
  return [...nomes.values()];
}
