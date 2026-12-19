import { z } from "zod";
import { dado, talvez, data, id, motivo, Recusa, type Contexto } from "../base";
import { ferramenta } from "../ferramenta";

// Faturas do cartão: fechar, pagar, desfazer o pagamento, corrigir as datas e
// mudar uma compra de fatura. As regras ficam nas funções do banco.

async function fatura(ctx: Contexto, faturaId: string) {
  const linha = talvez(
    await ctx.ler
      .from("fatura")
      .select("id, cartao_id, mes_referencia, data_fechamento, vencimento, status")
      .eq("id", faturaId)
      .maybeSingle(),
  );
  if (!linha) throw new Recusa("Fatura não encontrada. Confira o id com ver_faturas.");
  return linha;
}

export const faturas = [
  ferramenta({
    nome: "fechar_fatura",
    titulo: "Fechar fatura",
    descricao: "Fecha a fatura aberta de um cartão: as compras novas passam a cair na próxima.",
    entrada: z.object({ fatura_id: id(), motivo: motivo() }),
    escreve: true,
    rodar: async (ctx, a) => {
      dado(await ctx.escrever(a.motivo).rpc("fechar_fatura", { fatura_id: a.fatura_id }));
      return await fatura(ctx, a.fatura_id);
    },
  }),

  ferramenta({
    nome: "pagar_fatura",
    titulo: "Pagar fatura",
    descricao:
      "Registra o pagamento de uma fatura pelo total, saindo de uma conta. Sem conta, sai da conta pagadora do cartão " +
      "(ou da conta principal); sem data, hoje.",
    entrada: z.object({
      fatura_id: id(),
      conta_id: id().optional(),
      data: data().optional(),
      motivo: motivo(),
    }),
    escreve: true,
    rodar: async (ctx, a) => {
      const atual = await fatura(ctx, a.fatura_id);
      let contaId = a.conta_id;
      if (!contaId) {
        const [cartao, perfil] = await Promise.all([
          ctx.ler.from("cartao").select("conta_pagadora_id").eq("id", atual.cartao_id).maybeSingle(),
          ctx.ler.from("usuario").select("conta_principal_id").maybeSingle(),
        ]);
        contaId = talvez(cartao)?.conta_pagadora_id ?? talvez(perfil)?.conta_principal_id ?? undefined;
      }
      if (!contaId) throw new Recusa("Diga de qual conta sai o pagamento: o cartão não tem conta pagadora nem há conta principal.");
      const pagamentoId = dado(
        await ctx.escrever(a.motivo).rpc("pagar_fatura", { fatura_id: a.fatura_id, conta_id: contaId, data: a.data ?? ctx.hoje }),
      );
      return { pagamento_id: pagamentoId, fatura: await fatura(ctx, a.fatura_id) };
    },
  }),

  ferramenta({
    nome: "desfazer_pagamento",
    titulo: "Desfazer pagamento de fatura",
    descricao: "Apaga o pagamento de uma fatura paga, que volta a ficar fechada e a pagar.",
    entrada: z.object({ fatura_id: id(), motivo: motivo() }),
    escreve: true,
    destrutiva: true,
    rodar: async (ctx, a) => {
      dado(await ctx.escrever(a.motivo).rpc("desfazer_pagamento", { fatura_id: a.fatura_id }));
      return await fatura(ctx, a.fatura_id);
    },
  }),

  ferramenta({
    nome: "corrigir_datas_fatura",
    titulo: "Corrigir datas da fatura",
    descricao:
      "Corrige a data de fechamento e o vencimento de uma fatura quando o banco mudou o calendário naquele mês. " +
      "Sem uma das datas, ela fica como está.",
    entrada: z.object({
      fatura_id: id(),
      data_fechamento: data().optional(),
      vencimento: data().optional(),
      motivo: motivo(),
    }),
    escreve: true,
    rodar: async (ctx, a) => {
      const atual = await fatura(ctx, a.fatura_id);
      dado(
        await ctx.escrever(a.motivo).rpc("corrigir_datas_fatura", {
          fatura_id: a.fatura_id,
          data_fechamento: a.data_fechamento ?? atual.data_fechamento,
          vencimento: a.vencimento ?? atual.vencimento,
        }),
      );
      return await fatura(ctx, a.fatura_id);
    },
  }),

  ferramenta({
    nome: "mover_compra_de_fatura",
    titulo: "Mover compra para outra fatura",
    descricao:
      "Passa uma compra no crédito (ou um estorno) para a fatura anterior ou a próxima do mesmo cartão. Numa parcela, " +
      "ela e as parcelas seguintes andam juntas.",
    entrada: z.object({
      id: id().describe("A compra, a parcela ou o estorno"),
      sentido: z.enum(["anterior", "proxima"]),
      motivo: motivo(),
    }),
    escreve: true,
    rodar: async (ctx, a) => {
      const faturaId = dado(await ctx.escrever(a.motivo).rpc("mover_despesa", { despesa_id: a.id, sentido: a.sentido }));
      return { id: a.id, fatura: faturaId ? await fatura(ctx, faturaId as string) : null };
    },
  }),
];
