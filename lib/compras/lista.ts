import type { SupabaseClient } from "@supabase/supabase-js";
import { formatarValor } from "@/lib/contas/valor";
import { dataCompleta, mesCurto, mesVizinho, nomeDoMes } from "@/lib/datas/mes";
import { mesesDaProjecao, projetar } from "@/lib/painel/projecao";
import {
  encaixar,
  estimarDiaADia,
  MESES_DA_LISTA,
  ordemDaLista,
  sobrasDosMeses,
  type BaseDoDiaADia,
  type CompraPlanejada,
  type Encaixe,
  type Prioridade,
  type SobraDoMes,
} from "./encaixe";

// Uma linha de public.compra_planejada.
export type ItemDaLista = CompraPlanejada & {
  categoria_id: string | null;
  descricao: string | null;
  comprada_em: string | null;
  movimento_id: string | null;
};

export const COLUNAS_DO_ITEM =
  "id, nome, preco, parcelas_max, preco_parcelado, prazo, prioridade, categoria_id, meta_id, descricao, comprada_em, movimento_id, criado_em";

export type ListaDeCompras = {
  encaixes: Encaixe<ItemDaLista>[]; // os que faltam comprar, na ordem da tela
  comprados: ItemDaLista[]; // do mais recente para o mais antigo
  base: BaseDoDiaADia;
  sobras: SobraDoMes[];
  metas: Map<string, { nome: string; guardado: number; concluida: boolean }>;
};

// O Supabase pode devolver numeric como texto: converte os valores.
export function lerItens(linhas: Record<string, unknown>[]): ItemDaLista[] {
  return linhas.map((l) => ({
    ...(l as ItemDaLista),
    preco: Number(l.preco),
    preco_parcelado: l.preco_parcelado === null ? null : Number(l.preco_parcelado),
    parcelas_max: l.parcelas_max === null ? null : Number(l.parcelas_max),
  }));
}

type Prevista = { tipo: "entrada" | "saida"; valor: number; mes_conta_fixa: string };

// Lê o banco e faz a conta. Devolve null se alguma leitura falhar.
export async function lerListaDeCompras(supabase: SupabaseClient, hoje: string): Promise<ListaDeCompras | null> {
  const meses = mesesDaProjecao(hoje, MESES_DA_LISTA);
  const [itens, gastos, categorias, faturas, previstas, limites, cartoes, metas] = await Promise.all([
    supabase.from("compra_planejada").select(COLUNAS_DO_ITEM),
    supabase.rpc("gasto_do_dia_a_dia"),
    supabase.from("categoria").select("id, orcamento_mensal").eq("tipo", "gasto"),
    supabase.rpc("faturas_a_pagar"),
    supabase
      .from("movimento")
      .select("tipo, valor, mes_conta_fixa")
      .eq("status", "prevista")
      .in("tipo", ["entrada", "saida"])
      .gte("mes_conta_fixa", `${meses[0]}-01`)
      .lte("mes_conta_fixa", `${meses[meses.length - 1]}-01`),
    supabase.rpc("limites_dos_cartoes"),
    supabase.from("cartao").select("id, arquivado"),
    supabase.rpc("metas_com_progresso").select("meta_id, nome, guardado, concluida_em"),
  ]);
  if ([itens, gastos, categorias, faturas, previstas, limites, cartoes, metas].some((r) => r.error)) return null;

  const todos = lerItens(itens.data as Record<string, unknown>[]);
  const doDiaADia = (gastos.data as { mes: string; categoria_id: string | null; gasto: number }[]).map((g) => ({
    ...g,
    gasto: Number(g.gasto),
  }));
  const diaADia = estimarDiaADia(
    hoje,
    doDiaADia,
    (categorias.data as { id: string; orcamento_mensal: number | null }[]).map((c) => ({
      categoria_id: c.id,
      orcamento: c.orcamento_mensal === null ? null : Number(c.orcamento_mensal),
    })),
  );
  const projecao = projetar(
    meses,
    (previstas.data as Prevista[]).map((p) => ({ ...p, valor: Number(p.valor) })),
    (faturas.data as { mes_referencia: string; total: number }[]).map((f) => ({ ...f, total: Number(f.total) })),
  );
  const sobras = sobrasDosMeses(projecao, diaADia, doDiaADia);

  const arquivados = new Set((cartoes.data as { id: string; arquivado: boolean }[]).filter((c) => c.arquivado).map((c) => c.id));
  const ativos = (limites.data as { cartao_id: string; nome: string; limite: number | null; disponivel: number | null }[])
    .filter((c) => !arquivados.has(c.cartao_id))
    .map((c) => ({
      ...c,
      limite: c.limite === null ? null : Number(c.limite),
      disponivel: c.disponivel === null ? null : Number(c.disponivel),
    }));

  const porMeta = new Map(
    (metas.data as { meta_id: string; nome: string; guardado: number; concluida_em: string | null }[]).map((m) => [
      m.meta_id,
      { nome: m.nome, guardado: Number(m.guardado), concluida: m.concluida_em !== null },
    ]),
  );
  const guardado = new Map([...porMeta].map(([id, m]) => [id, m.guardado]));

  const aComprar = todos.filter((i) => i.comprada_em === null);
  return {
    encaixes: ordemDaLista(encaixar(hoje, sobras, aComprar, guardado, ativos)),
    comprados: todos
      .filter((i) => i.comprada_em !== null)
      .sort((a, b) => (a.comprada_em! < b.comprada_em! ? 1 : a.comprada_em! > b.comprada_em! ? -1 : 0)),
    base: diaADia.base,
    sobras,
    metas: porMeta,
  };
}

const reais = (centavos: number) => formatarValor(centavos / 100);
const soOMes = (mes: string) => nomeDoMes(mes).split(" de ")[0];

// "de março a julho de 2027", ou "de dezembro de 2027 a março de 2028".
export function deAte(inicio: string, fim: string) {
  if (inicio === fim) return `em ${nomeDoMes(inicio)}`;
  return inicio.slice(0, 4) === fim.slice(0, 4)
    ? `de ${soOMes(inicio)} a ${nomeDoMes(fim)}`
    : `de ${nomeDoMes(inicio)} a ${nomeDoMes(fim)}`;
}

// A sugestão de cada item, numa frase.
export function sugestao(e: Encaixe, ultimoMes: string): string {
  switch (e.tipo) {
    case "meta":
      return "A meta já tem o dinheiro: dá para comprar à vista.";
    case "a_vista":
      return `Cabe em ${nomeDoMes(e.mes)}, à vista${e.guardado > 0 ? `, com o que a meta já tem` : ""}.`;
    case "parcelado":
      return `Dá para comprar em ${nomeDoMes(mesVizinho(e.inicio, -1))}, parcelado em ${e.parcelas}× de ${reais(e.parcela)} no ${e.cartao.nome} (parcelas ${deAte(e.inicio, e.fim)}).`;
    case "nao_cabe":
      if (e.prazoPassou) return `O prazo (${mesCurto(e.item.prazo!)}) já passou.`;
      if (e.item.prazo) return `Não cabe até ${nomeDoMes(e.item.prazo.slice(0, 7))}.`;
      return `Não cabe até ${nomeDoMes(ultimoMes)}.`;
  }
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

export const ROTULO_DA_PRIORIDADE: Record<Prioridade, string> = { alta: "alta", media: "média", baixa: "baixa" };

// A linha de baixo do nome: prioridade, prazo, categoria e parcelas.
export function detalheDoItem(item: ItemDaLista, categoria: string | null): string {
  const partes = [`Prioridade ${ROTULO_DA_PRIORIDADE[item.prioridade]}`];
  if (item.prazo) partes.push(`até ${mesCurto(item.prazo)}`);
  if (categoria) partes.push(categoria);
  if (item.parcelas_max) partes.push(`parcela em até ${item.parcelas_max}×`);
  return partes.join(" · ");
}

export type LinhaDaCompra = { texto: string; tom: "ok" | "alerta" | "suave" };

// A sugestão e o que pesa nela: a meta que desconta e o que o parcelado custa a mais.
export function linhasDoItem(e: Encaixe, ultimoMes: string, meta: { nome: string } | null): LinhaDaCompra[] {
  const linhas: LinhaDaCompra[] = [{ texto: sugestao(e, ultimoMes), tom: e.tipo === "nao_cabe" ? "alerta" : "ok" }];
  if (meta && e.tipo !== "meta") {
    linhas.push({
      texto:
        e.guardado > 0
          ? `${reais(e.guardado)} já guardados na meta ${meta.nome} descontam do preço.`
          : `Ligado à meta ${meta.nome}, ainda sem dinheiro guardado.`,
      tom: "suave",
    });
  }
  const { preco, preco_parcelado } = e.item;
  if (e.tipo === "parcelado" && preco_parcelado !== null && preco_parcelado > preco) {
    linhas.push({ texto: `Parcelado, custa ${formatarValor(preco_parcelado - preco)} a mais que à vista.`, tom: "suave" });
  }
  return linhas;
}

export function detalheDoComprado(item: ItemDaLista, lancamento: string | null): string {
  const dia = `Comprado em ${dataCompleta(item.comprada_em!)}`;
  return item.movimento_id ? `${dia} · ${lancamento ?? "lançamento ligado"}` : `${dia} · sem lançamento no app`;
}
