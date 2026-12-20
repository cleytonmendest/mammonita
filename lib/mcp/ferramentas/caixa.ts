import { z } from "zod";
import { hojeEmSaoPaulo } from "@/lib/datas/mes";
import { acertarDestino } from "./lancamentos";
import { dado, talvez, data, forma, id, motivo, Recusa, valor, type Contexto } from "../base";
import { ferramenta } from "../ferramenta";

// A auditoria da caixa de entrada: lançar a dúvida, descartar, marcar como
// duplicata, conferir o que a regra lançou e reabrir o que a regra decidiu.
// Cada decisão grava quem decidiu (a IA) e o motivo, e se desfaz no Histórico.

async function notificacao(ctx: Contexto, notificacaoId: string) {
  const linha = talvez(
    await ctx.ler
      .from("notificacao")
      .select("id, pacote_android, texto_original, recebida_em, status, classificacao, decidido_por, motivo, extraido, movimento_id, duplicata_de")
      .eq("id", notificacaoId)
      .maybeSingle(),
  );
  if (!linha) throw new Recusa("Notificação não encontrada. Confira o id com ver_caixa_de_entrada.");
  return linha;
}

export const caixa = [
  ferramenta({
    nome: "lancar_notificacao",
    titulo: "Lançar notificação em dúvida",
    descricao:
      "Lança a compra de uma notificação em dúvida, com os dados corrigidos. O extraido da notificação traz o que a " +
      "leitura achou (valor, forma, conta_id, cartao_id, estabelecimento). Sem data, o dia em que a notificação chegou. " +
      "Com prevista_id, confirma a conta fixa do mês em vez de criar compra nova.",
    entrada: z.object({
      notificacao_id: id(),
      valor: valor(),
      forma: forma(),
      data_compra: data().optional(),
      conta_id: id().nullable().optional(),
      cartao_id: id().nullable().optional(),
      categoria_id: id().nullable().optional(),
      descricao: z.string().trim().max(200).nullable().optional(),
      estabelecimento: z.string().trim().max(200).nullable().optional(),
      pago_em: data().nullable().optional().describe("Só no boleto já pago"),
      prevista_id: id().nullable().optional(),
      motivo: motivo(),
    }),
    escreve: true,
    rodar: async (ctx, a) => {
      const atual = await notificacao(ctx, a.notificacao_id);
      const c = acertarDestino({
        valor: a.valor,
        data_compra: a.data_compra ?? hojeEmSaoPaulo(new Date(atual.recebida_em as string)),
        forma: a.forma,
        conta_id: a.conta_id ?? null,
        cartao_id: a.cartao_id ?? null,
        categoria_id: a.categoria_id ?? null,
        descricao: a.descricao ?? null,
        estabelecimento: a.estabelecimento ?? null,
        pago_em: a.pago_em ?? null,
      });
      const movimentoId = dado(
        await ctx.escrever(a.motivo).rpc("lancar_da_notificacao", {
          notificacao_id: a.notificacao_id,
          ...c,
          prevista_id: a.prevista_id ?? null,
          motivo: a.motivo,
        }),
      );
      return { movimento_id: movimentoId, notificacao: await notificacao(ctx, a.notificacao_id) };
    },
  }),

  ferramenta({
    nome: "descartar_notificacao",
    titulo: "Descartar notificação",
    descricao: "Descarta uma notificação em dúvida que não é transação (oferta, aviso, propaganda). O motivo fica gravado nela.",
    entrada: z.object({ notificacao_id: id(), motivo: motivo() }),
    escreve: true,
    rodar: async (ctx, a) => {
      dado(await ctx.escrever(a.motivo).rpc("descartar_notificacao", { notificacao_id: a.notificacao_id, motivo: a.motivo }));
      return await notificacao(ctx, a.notificacao_id);
    },
  }),

  ferramenta({
    nome: "marcar_duplicata",
    titulo: "Marcar notificação como duplicata",
    descricao:
      "Marca uma notificação em dúvida como duplicata de outra da mesma compra (o Google Wallet e o banco avisam a mesma " +
      "compra). Ela fica ligada ao lançamento da outra e não é apagada.",
    entrada: z.object({ notificacao_id: id(), duplicata_de: id().describe("A notificação que vale"), motivo: motivo() }),
    escreve: true,
    rodar: async (ctx, a) => {
      dado(
        await ctx
          .escrever(a.motivo)
          .rpc("marcar_duplicata", { notificacao_id: a.notificacao_id, duplicata_de: a.duplicata_de, motivo: a.motivo }),
      );
      return await notificacao(ctx, a.notificacao_id);
    },
  }),

  ferramenta({
    nome: "conferir_notificacao",
    titulo: "Conferir compra lançada pela regra",
    descricao:
      "Dá como auditada uma compra que a regra lançou sozinha, com a categoria. Sem categoria_id, fica a categoria que a " +
      "compra já tem (a que a regra pôs pelo histórico do estabelecimento); com null, a compra fica sem categoria. Para " +
      "corrigir outros campos, edite a compra com salvar_despesa antes de conferir.",
    entrada: z.object({
      notificacao_id: id(),
      categoria_id: id().nullable().optional().describe("Omita para manter a categoria atual; null tira a categoria"),
      motivo: motivo(),
    }),
    escreve: true,
    rodar: async (ctx, a) => {
      let categoria = a.categoria_id;
      if (categoria === undefined) {
        const atual = await notificacao(ctx, a.notificacao_id);
        const compra = atual.movimento_id
          ? talvez(await ctx.ler.from("movimento").select("categoria_id").eq("id", atual.movimento_id as string).maybeSingle())
          : null;
        categoria = (compra?.categoria_id as string | null | undefined) ?? null;
      }
      dado(
        await ctx.escrever(a.motivo).rpc("conferir_notificacao", {
          notificacao_id: a.notificacao_id,
          categoria_id: categoria,
          motivo: a.motivo,
        }),
      );
      return await notificacao(ctx, a.notificacao_id);
    },
  }),

  ferramenta({
    nome: "reabrir_notificacao",
    titulo: "Reabrir decisão da regra",
    descricao:
      "Desfaz o que a regra decidiu numa notificação (lançou, descartou ou marcou como duplicata): ela volta para a dúvida, " +
      "e a compra que a regra criou é apagada. O que você ou a IA decidiram se desfaz com desfazer_operacao.",
    entrada: z.object({ notificacao_id: id(), motivo: motivo() }),
    escreve: true,
    destrutiva: true,
    rodar: async (ctx, a) => {
      dado(await ctx.escrever(a.motivo).rpc("reabrir_notificacao", { notificacao_id: a.notificacao_id, motivo: a.motivo }));
      return await notificacao(ctx, a.notificacao_id);
    },
  }),
];
