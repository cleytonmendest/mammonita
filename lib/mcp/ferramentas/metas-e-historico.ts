import { z } from "zod";
import { centavos, dado, data, id, motivo, Recusa } from "../base";
import { ferramenta } from "../ferramenta";

// Metas (reserva, quitar dívida, juntar para uma compra) e o desfazer do
// Histórico.

export const metasEHistorico = [
  ferramenta({
    nome: "salvar_meta",
    titulo: "Criar ou editar meta",
    descricao:
      "Cria (sem id) ou edita (com id) uma meta: reserva de emergência, quitar uma dívida, juntar para uma compra. " +
      "A meta não é de nenhuma conta: o dinheiro entra nela com salvar_movimento (guardar_meta) e sai com tirar_meta. " +
      "O alvo pode mudar a qualquer hora, inclusive numa meta já atingida. concluida: true conclui (guarda a data de hoje; " +
      "o dinheiro fica na meta até ser tirado); false reabre. " +
      "Na edição, campo que não vier fica como está; null apaga o prazo ou a descrição.",
    entrada: z.object({
      id: id().optional(),
      nome: z.string().trim().min(1).max(120).optional(),
      valor_alvo: z.number().positive().max(1e9).optional(),
      prazo: data().nullable().optional(),
      descricao: z.string().trim().max(500).nullable().optional(),
      concluida: z.boolean().optional().describe("true conclui a meta; false reabre"),
      motivo: motivo(),
    }),
    escreve: true,
    rodar: async (ctx, a) => {
      const banco = ctx.escrever(a.motivo);
      const campos = {
        ...(a.nome !== undefined && { nome: a.nome }),
        ...(a.valor_alvo !== undefined && { valor_alvo: centavos(a.valor_alvo) }),
        ...(a.prazo !== undefined && { prazo: a.prazo }),
        ...(a.descricao !== undefined && { descricao: a.descricao }),
        ...(a.concluida !== undefined && { concluida_em: a.concluida ? ctx.hoje : null }),
      };
      const COLUNAS = "id, nome, valor_alvo, prazo, descricao, concluida_em";
      if (a.id) {
        if (Object.keys(campos).length === 0) throw new Recusa("Diga o que muda na meta.");
        const linhas = dado(await banco.from("meta").update(campos).eq("id", a.id).select(COLUNAS));
        if (linhas.length === 0) throw new Recusa("Meta não encontrada. Confira o id com ver_cadastros.");
        return linhas[0];
      }
      if (!a.nome || a.valor_alvo === undefined) throw new Recusa("Para criar, informe o nome e o valor alvo.");
      return dado(await banco.from("meta").insert(campos).select(COLUNAS).single());
    },
  }),

  ferramenta({
    nome: "excluir_meta",
    titulo: "Excluir meta",
    descricao:
      "Exclui uma meta que ainda não tem lançamentos. Meta em que já se guardou ou tirou dinheiro não se exclui: " +
      "conclua com salvar_meta (concluida: true). Dá para desfazer no Histórico.",
    entrada: z.object({ id: id(), motivo: motivo() }),
    escreve: true,
    destrutiva: true,
    rodar: async (ctx, a) => {
      dado(await ctx.escrever(a.motivo).rpc("excluir_meta", { meta_id: a.id }));
      return { excluida: a.id };
    },
  }),

  ferramenta({
    nome: "desfazer_operacao",
    titulo: "Desfazer operação do Histórico",
    descricao:
      "Desfaz uma operação do Histórico (de você, da IA ou da regra), reaplicando o antes de cada registro. O desfazer " +
      "também fica no Histórico. O banco recusa quando algo feito depois depende dela: ver_historico mostra o bloqueio.",
    entrada: z.object({ historico_id: z.number().int().positive(), motivo: motivo() }),
    escreve: true,
    destrutiva: true,
    rodar: async (ctx, a) => {
      dado(await ctx.escrever(a.motivo).rpc("desfazer_operacao", { historico_id: a.historico_id, motivo: a.motivo }));
      return { desfeita: a.historico_id };
    },
  }),
];
