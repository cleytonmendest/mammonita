import type { SupabaseClient } from "@supabase/supabase-js";
import { mesVizinho, nomeDoMes } from "@/lib/datas/mes";

// O gasto esperado do dia a dia (regra 48): a média de cada categoria nos
// últimos meses completos, sem o que a projeção já conta de outro jeito
// (contas fixas e parcelas). Vale para o Próximo mês, os Próximos meses e as
// Compras planejadas. Tudo em centavos, para não acumular erro de ponto
// flutuante.

// Quantos meses completos entram na média.
export const MESES_DA_MEDIA = 3;
// O primeiro mês com gasto só conta se os lançamentos já existem desde o
// começo dele: há gasto fora do cartão até este dia.
export const DIA_DO_MES_COMPLETO = 5;

// Uma linha de gasto_do_dia_a_dia(): o gasto de uma categoria num mês, pela
// conta do Orçamento. categoria_id vazio é "Sem categoria".
export type GastoDoDiaADia = { mes: string; categoria_id: string | null; gasto: number };
export type LimiteDaCategoria = { categoria_id: string; orcamento: number | null };

export const centavos = (valor: number) => Math.round(Number(valor) * 100);
const SEM_CATEGORIA = "";
const chave = (categoria: string | null) => categoria ?? SEM_CATEGORIA;

// De onde veio o gasto esperado: a média dos meses completos; os limites do
// Orçamento, enquanto não há mês completo; ou nada, sem os dois.
export type BaseDoDiaADia = { tipo: "media"; meses: string[] } | { tipo: "limites" } | { tipo: "nada" };
export type DiaADia = { porCategoria: Map<string, number>; base: BaseDoDiaADia };

// Os meses completos que entram na média, os 3 mais recentes. O primeiro mês
// com gasto quase sempre começa no meio, e só conta quando o primeiro gasto
// fora do cartão é do começo dele. No cartão não dá para saber: a compra conta
// no mês da fatura, não no dia em que foi feita.
export function mesesDaMedia(hoje: string, gastos: GastoDoDiaADia[], primeiroForaDoCartao: string | null): string[] {
  const atual = hoje.slice(0, 7);
  const comGasto = gastos.map((g) => g.mes.slice(0, 7)).filter((mes) => mes <= atual).sort();
  if (comGasto.length === 0) return [];
  const ateODia = `${comGasto[0]}-${String(DIA_DO_MES_COMPLETO).padStart(2, "0")}`;
  const primeiroCompleto = primeiroForaDoCartao !== null && primeiroForaDoCartao <= ateODia;
  const meses: string[] = [];
  for (let mes = primeiroCompleto ? comGasto[0] : mesVizinho(comGasto[0], 1); mes < atual; mes = mesVizinho(mes, 1)) {
    meses.push(mes);
  }
  return meses.slice(-MESES_DA_MEDIA);
}

export function estimarDiaADia(
  hoje: string,
  gastos: GastoDoDiaADia[],
  limites: LimiteDaCategoria[],
  primeiroForaDoCartao: string | null,
): DiaADia {
  const meses = mesesDaMedia(hoje, gastos, primeiroForaDoCartao);
  const porCategoria = new Map<string, number>();
  if (meses.length > 0) {
    for (const g of gastos) {
      if (!meses.includes(g.mes.slice(0, 7))) continue;
      porCategoria.set(chave(g.categoria_id), (porCategoria.get(chave(g.categoria_id)) ?? 0) + centavos(g.gasto));
    }
    // Mês sem gasto numa categoria conta como zero na média dela.
    for (const [categoria, soma] of porCategoria) porCategoria.set(categoria, Math.max(Math.round(soma / meses.length), 0));
    return { porCategoria, base: { tipo: "media", meses } };
  }
  for (const l of limites) {
    if (l.orcamento !== null && Number(l.orcamento) > 0) porCategoria.set(l.categoria_id, centavos(l.orcamento));
  }
  return { porCategoria, base: porCategoria.size > 0 ? { tipo: "limites" } : { tipo: "nada" } };
}

// O que ainda falta gastar no dia a dia do mês: em cada categoria, a média
// menos o que já foi lançado no mês (as compras no cartão que já estão na
// fatura dele, e que já contam nas faturas da projeção). Nunca menos que zero.
export function diaADiaDoMes(mes: string, diaADia: DiaADia, gastos: GastoDoDiaADia[]): number {
  const lancado = new Map<string, number>();
  for (const g of gastos) {
    if (g.mes.slice(0, 7) !== mes) continue;
    lancado.set(chave(g.categoria_id), (lancado.get(chave(g.categoria_id)) ?? 0) + centavos(g.gasto));
  }
  let total = 0;
  for (const [categoria, media] of diaADia.porCategoria) total += Math.max(media - (lancado.get(categoria) ?? 0), 0);
  return total;
}

export type LeituraDoDiaADia = { diaADia: DiaADia; gastos: GastoDoDiaADia[] };

// Lê o banco e faz a estimativa. Devolve null se alguma leitura falhar.
export async function lerDiaADia(supabase: SupabaseClient, hoje: string): Promise<LeituraDoDiaADia | null> {
  const [gastos, categorias, primeiro] = await Promise.all([
    supabase.rpc("gasto_do_dia_a_dia"),
    supabase.from("categoria").select("id, orcamento_mensal").eq("tipo", "gasto"),
    // O primeiro gasto que saiu direto de uma conta.
    supabase
      .from("movimento")
      .select("data")
      .eq("tipo", "saida")
      .neq("status", "prevista")
      .is("fatura_id", null)
      .order("data")
      .limit(1),
  ]);
  if (gastos.error || categorias.error || primeiro.error) return null;
  // O Supabase pode devolver numeric como texto: converte os valores.
  const lidos = (gastos.data as GastoDoDiaADia[]).map((g) => ({ ...g, gasto: Number(g.gasto) }));
  const limites = (categorias.data as { id: string; orcamento_mensal: number | null }[]).map((c) => ({
    categoria_id: c.id,
    orcamento: c.orcamento_mensal === null ? null : Number(c.orcamento_mensal),
  }));
  const primeiroForaDoCartao = (primeiro.data as { data: string }[])[0]?.data ?? null;
  return { diaADia: estimarDiaADia(hoje, lidos, limites, primeiroForaDoCartao), gastos: lidos };
}

const soOMes = (mes: string) => nomeDoMes(mes).split(" de ")[0];

// "de março a julho de 2027", ou "de dezembro de 2027 a março de 2028".
export function deAte(inicio: string, fim: string) {
  if (inicio === fim) return `em ${nomeDoMes(inicio)}`;
  return inicio.slice(0, 4) === fim.slice(0, 4)
    ? `de ${soOMes(inicio)} a ${nomeDoMes(fim)}`
    : `de ${nomeDoMes(inicio)} a ${nomeDoMes(fim)}`;
}

// De onde veio o gasto do dia a dia, para a tela dizer em que a conta se apoia.
export function textoDaBase(base: BaseDoDiaADia): string {
  if (base.tipo === "media") {
    const [primeiro] = base.meses;
    const ultimo = base.meses[base.meses.length - 1];
    return base.meses.length === 1
      ? `O dia a dia conta a média de ${nomeDoMes(primeiro)}.`
      : `O dia a dia conta a média de ${deAte(primeiro, ultimo).replace(/^de /, "")}.`;
  }
  if (base.tipo === "limites") {
    return "Ainda não há um mês completo de gastos: o dia a dia conta os limites das categorias no Orçamento.";
  }
  return "Ainda não há um mês completo de gastos nem limite nas categorias: a conta não inclui o dia a dia.";
}
