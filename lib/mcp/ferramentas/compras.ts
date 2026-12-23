import { z } from "zod";
import { sobraDepoisDaLista, type Encaixe } from "@/lib/compras/encaixe";
import { mesVizinho } from "@/lib/datas/mes";
import { COLUNAS_DO_ITEM, lerListaDeCompras, sugestao } from "@/lib/compras/lista";
import { textoDaBase } from "@/lib/painel/dia-a-dia";
import { centavos, dado, data, id, mes, motivo, Recusa } from "../base";
import { ferramenta } from "../ferramenta";

// Compras planejadas (issue #44): a lista do que comprar, com o mês em que
// cada item cabe, à vista ou parcelado.

const reais = (c: number) => c / 100;

// O encaixe em reais, sem o item, que vai à parte.
function encaixeEmReais(e: Encaixe) {
  switch (e.tipo) {
    case "meta":
      return { tipo: "meta_ja_paga" };
    case "a_vista":
      return { tipo: "a_vista", mes: e.mes, valor: reais(e.valor) };
    case "parcelado":
      return {
        tipo: "parcelado",
        compra_em: mesVizinho(e.inicio, -1), // a primeira parcela cai na fatura do mês seguinte
        primeira_parcela: e.inicio,
        ultima_parcela: e.fim,
        parcelas: e.parcelas,
        valor_da_parcela: reais(e.parcela),
        valor_da_primeira: reais(e.primeira),
        total: reais(e.total),
        cartao_id: e.cartao.id,
        cartao: e.cartao.nome,
      };
    case "nao_cabe":
      return { tipo: "nao_cabe", falta_pagar: reais(e.valor), prazo_passou: e.prazoPassou };
  }
}

export const compras = [
  ferramenta({
    nome: "ver_compras_planejadas",
    titulo: "Ver compras planejadas",
    descricao:
      "A lista de compras planejadas e em que mês cada item cabe, do mês que vem até 11 meses à frente. A sobra de cada mês é " +
      "entradas fixas menos faturas, contas fixas e o gasto esperado do dia a dia (a média de cada categoria nos últimos 3 meses " +
      "completos, sem contas fixas, parcelados e compras da lista; sem mês completo, os limites do Orçamento). " +
      "Os itens pegam a sobra em ordem: os que têm prazo primeiro, depois pela prioridade. À vista quando o preço inteiro cabe num mês; " +
      "parcelado no cartão só quando à vista não cabe, cada parcela cabe no mês dela e o cartão tem limite. O que a meta ligada já " +
      "guardou desconta do preço. A lista não muda o painel nem os Próximos meses. Traz também os comprados.",
    entrada: z.object({}),
    escreve: false,
    rodar: async (ctx) => {
      const lista = await lerListaDeCompras(ctx.ler, ctx.hoje);
      if (!lista) throw new Recusa("Não deu para ler a lista de compras agora. Tente de novo.");
      const ultimo = lista.sobras[lista.sobras.length - 1].mes;
      const depois = sobraDepoisDaLista(lista.sobras, lista.encaixes);
      return {
        base_do_dia_a_dia: textoDaBase(lista.base),
        a_comprar: lista.encaixes.map((e) => ({
          id: e.item.id,
          nome: e.item.nome,
          preco: e.item.preco,
          parcelas_max: e.item.parcelas_max,
          preco_parcelado: e.item.preco_parcelado,
          prazo: e.item.prazo?.slice(0, 7) ?? null,
          prioridade: e.item.prioridade,
          categoria_id: e.item.categoria_id,
          meta_id: e.item.meta_id,
          guardado_na_meta: reais(e.guardado),
          descricao: e.item.descricao,
          sugestao: sugestao(e, ultimo),
          encaixe: encaixeEmReais(e),
        })),
        sobra_por_mes: lista.sobras.map((s) => ({
          mes: s.mes,
          dia_a_dia: reais(s.diaADia),
          sobra: reais(s.sobra),
          depois_da_lista: reais(depois.get(s.mes) ?? 0),
        })),
        comprados: lista.comprados.map((c) => ({
          id: c.id,
          nome: c.nome,
          preco: c.preco,
          comprada_em: c.comprada_em,
          movimento_id: c.movimento_id,
        })),
      };
    },
  }),

  ferramenta({
    nome: "salvar_compra_planejada",
    titulo: "Criar, editar ou marcar compra planejada",
    descricao:
      "Cria (sem id) ou edita (com id) um item da lista de compras. preco é o à vista; parcelas_max é em até quantas vezes dá para " +
      "parcelar no cartão (sem ele, só à vista) e preco_parcelado, o total parcelado quando custa mais. prazo (AAAA-MM) é comprar até " +
      "esse mês. meta_id liga a uma meta, cujo guardado desconta do preço; para juntar dinheiro para o item, crie a meta com " +
      "salvar_meta e ligue. Comprei: movimento_id é o lançamento da compra (despesa já lançada; no parcelado, a parcela 1), e o dia " +
      "vem dele; sem lançamento, só comprada_em. Se o lançamento for excluído, o item volta para a lista. Para voltar à lista: " +
      "movimento_id null e comprada_em null. Comprar não tira dinheiro da meta. Na edição, campo que não vier fica como está; " +
      "null apaga.",
    entrada: z.object({
      id: id().optional(),
      nome: z.string().trim().min(1).max(120).optional(),
      preco: z.number().positive().max(1e9).optional(),
      parcelas_max: z.number().int().min(2).max(24).nullable().optional(),
      preco_parcelado: z.number().positive().max(1e9).nullable().optional(),
      prazo: mes().nullable().optional(),
      prioridade: z.enum(["alta", "media", "baixa"]).optional(),
      categoria_id: id().nullable().optional().describe("Categoria de gasto"),
      meta_id: id().nullable().optional(),
      descricao: z.string().trim().max(500).nullable().optional(),
      movimento_id: id().nullable().optional().describe("O lançamento da compra, para marcar como comprado"),
      comprada_em: data().nullable().optional().describe("O dia da compra, quando não há lançamento"),
      motivo: motivo(),
    }),
    escreve: true,
    rodar: async (ctx, a) => {
      const banco = ctx.escrever(a.motivo);
      const campos = {
        ...(a.nome !== undefined && { nome: a.nome }),
        ...(a.preco !== undefined && { preco: centavos(a.preco) }),
        ...(a.parcelas_max !== undefined && { parcelas_max: a.parcelas_max }),
        ...(a.preco_parcelado !== undefined && { preco_parcelado: a.preco_parcelado === null ? null : centavos(a.preco_parcelado) }),
        ...(a.prazo !== undefined && { prazo: a.prazo === null ? null : `${a.prazo}-01` }),
        ...(a.prioridade !== undefined && { prioridade: a.prioridade }),
        ...(a.categoria_id !== undefined && { categoria_id: a.categoria_id }),
        ...(a.meta_id !== undefined && { meta_id: a.meta_id }),
        ...(a.descricao !== undefined && { descricao: a.descricao }),
        // Com lançamento, o dia vem dele (o banco preenche).
        ...(a.movimento_id !== undefined && { movimento_id: a.movimento_id }),
        ...(a.movimento_id ? { comprada_em: null } : a.comprada_em !== undefined && { comprada_em: a.comprada_em }),
      };
      if (a.id) {
        if (Object.keys(campos).length === 0) throw new Recusa("Diga o que muda no item.");
        const linhas = dado(await banco.from("compra_planejada").update(campos).eq("id", a.id).select(COLUNAS_DO_ITEM));
        if (linhas.length === 0) throw new Recusa("Item não encontrado. Confira o id com ver_compras_planejadas.");
        return linhas[0];
      }
      if (!a.nome || a.preco === undefined) throw new Recusa("Para criar, informe o nome e o preço à vista.");
      return dado(await banco.from("compra_planejada").insert(campos).select(COLUNAS_DO_ITEM).single());
    },
  }),

  ferramenta({
    nome: "excluir_compra_planejada",
    titulo: "Excluir compra planejada",
    descricao:
      "Tira um item da lista de compras, comprado ou não. O lançamento e a meta ligados continuam como estão. Dá para desfazer no Histórico.",
    entrada: z.object({ id: id(), motivo: motivo() }),
    escreve: true,
    destrutiva: true,
    rodar: async (ctx, a) => {
      const linhas = dado(await ctx.escrever(a.motivo).from("compra_planejada").delete().eq("id", a.id).select("id"));
      if (linhas.length === 0) throw new Recusa("Item não encontrado. Confira o id com ver_compras_planejadas.");
      return { excluida: a.id };
    },
  }),
];
