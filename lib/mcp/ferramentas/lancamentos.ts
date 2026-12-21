import { z } from "zod";
import { centavos, dado, talvez, data, forma, formaDaEntrada, id, mesclar, motivo, Recusa, valor, type Contexto } from "../base";
import { ferramenta } from "../ferramenta";

// Lançar, editar e excluir: compras (à vista ou parceladas), parcelas,
// entradas, transferências, ajustes e estornos. As regras (fatura, status,
// saldo) ficam nas funções do banco, as mesmas do app.

const NA_EDICAO = "Na edição, campo que não vier fica como está; null apaga.";

async function movimento(ctx: Contexto, movimentoId: string, colunas: string) {
  const linha = talvez(await ctx.ler.from("movimento").select(colunas).eq("id", movimentoId).maybeSingle());
  if (!linha) throw new Recusa("Lançamento não encontrado. Confira o id com buscar_movimentos.");
  return linha as unknown as Record<string, unknown>;
}

async function salvo(ctx: Contexto, movimentoId: string) {
  return talvez(
    await ctx.ler
      .from("movimento")
      .select("id, tipo, status, valor, data, data_pagamento, forma, conta_id, cartao_id, fatura_id, categoria_id, descricao, estabelecimento, parcelamento_id, numero_parcela, num_parcelas, estorno_de, meta_id")
      .eq("id", movimentoId)
      .maybeSingle(),
  );
}

async function parcelasSalvas(ctx: Contexto, parcelamentoId: string) {
  return dado(
    await ctx.ler
      .from("movimento")
      .select("id, numero_parcela, num_parcelas, valor, data, cartao_id, fatura_id, categoria_id, descricao, estabelecimento")
      .eq("parcelamento_id", parcelamentoId)
      .order("numero_parcela"),
  );
}

// Os campos da despesa como salvar_despesa recebe. Pura, testada em lancamentos.test.ts.
export type CamposDaDespesa = {
  valor: number;
  data_compra: string;
  forma: z.infer<ReturnType<typeof forma>>;
  conta_id: string | null;
  cartao_id: string | null;
  categoria_id: string | null;
  descricao: string | null;
  estabelecimento: string | null;
  pago_em: string | null;
};

/** No crédito o cartão vai no lugar da conta; sem forma, nenhum dos dois; boleto pago leva a data. */
export function acertarDestino(d: CamposDaDespesa): CamposDaDespesa {
  return {
    ...d,
    valor: centavos(d.valor),
    conta_id: d.forma === "credito" || d.forma === "nenhuma" ? null : d.conta_id,
    cartao_id: d.forma === "credito" ? d.cartao_id : null,
    pago_em: d.forma === "boleto" ? d.pago_em : null,
  };
}

const camposDaDespesa = {
  valor: valor().optional().describe("Na compra parcelada, o total"),
  data_compra: data().optional().describe("Sem ela, hoje"),
  forma: forma().optional(),
  conta_id: id().nullable().optional().describe("A conta de onde sai o dinheiro (não no crédito)"),
  cartao_id: id().nullable().optional().describe("O cartão, no crédito"),
  categoria_id: id().nullable().optional(),
  descricao: z.string().trim().max(200).nullable().optional(),
  estabelecimento: z.string().trim().max(200).nullable().optional(),
  pago_em: data().nullable().optional().describe("Só no boleto: a data em que foi pago. Vazio, fica a pagar"),
};

export const lancamentos = [
  ferramenta({
    nome: "salvar_despesa",
    titulo: "Lançar ou editar uma compra",
    descricao:
      "Lança uma compra (sem id) ou edita uma (com id). No crédito com parcelas > 1, lança a compra parcelada: o valor é o total e " +
      "as parcelas nascem nas faturas seguintes. Com parcelamento_id, edita a compra parcelada inteira (total, parcelas, data, " +
      "cartão refazem todas). Com o id de uma despesa prevista de conta fixa, confirma a conta do mês com o valor real. " +
      "O banco decide a fatura e o status pela forma de pagamento. " +
      NA_EDICAO,
    entrada: z.object({
      id: id().optional().describe("Para editar ou confirmar uma prevista"),
      parcelamento_id: id().optional().describe("Para editar uma compra parcelada inteira"),
      ...camposDaDespesa,
      parcelas: z.number().int().min(1).max(99).optional().describe("Compra nova no crédito, ou a parcelada em edição"),
      motivo: motivo(),
    }),
    escreve: true,
    rodar: async (ctx, a) => {
      const banco = ctx.escrever(a.motivo);
      const novos = {
        valor: a.valor,
        data_compra: a.data_compra,
        forma: a.forma,
        conta_id: a.conta_id,
        cartao_id: a.cartao_id,
        categoria_id: a.categoria_id,
        descricao: a.descricao,
        estabelecimento: a.estabelecimento,
        pago_em: a.pago_em,
      };

      if (a.parcelamento_id) {
        const parcelas = await parcelasSalvas(ctx, a.parcelamento_id);
        if (parcelas.length === 0) throw new Recusa("Compra parcelada não encontrada. Confira o parcelamento_id.");
        const primeira = parcelas[0];
        const atual = {
          valor: centavos(parcelas.reduce((s, p) => s + Number(p.valor), 0)),
          parcelas: primeira.num_parcelas as number,
          data_compra: primeira.data as string,
          cartao_id: primeira.cartao_id as string | null,
          categoria_id: primeira.categoria_id as string | null,
          descricao: primeira.descricao as string | null,
          estabelecimento: primeira.estabelecimento as string | null,
        };
        const c = mesclar(atual, { ...novos, parcelas: a.parcelas });
        dado(
          await banco.rpc("salvar_parcelamento", {
            parcelamento_id: a.parcelamento_id,
            valor_total: centavos(c.valor),
            num_parcelas: c.parcelas,
            data_compra: c.data_compra,
            cartao_id: c.cartao_id,
            categoria_id: c.categoria_id,
            descricao: c.descricao,
            estabelecimento: c.estabelecimento,
          }),
        );
        return { parcelamento_id: a.parcelamento_id, parcelas: await parcelasSalvas(ctx, a.parcelamento_id) };
      }

      if (a.id) {
        const atual = await movimento(ctx, a.id, "tipo, parcelamento_id, valor, data, forma, conta_id, cartao_id, categoria_id, descricao, estabelecimento, data_pagamento");
        if (atual.tipo !== "saida") throw new Recusa("Esse lançamento não é uma compra. Use a ferramenta do tipo dele.");
        if (atual.parcelamento_id) {
          throw new Recusa(
            "É uma parcela: use salvar_parcela para mudar só ela, ou salvar_despesa com o parcelamento_id para a compra inteira.",
          );
        }
        const c = acertarDestino(
          mesclar(
            {
              valor: Number(atual.valor),
              data_compra: atual.data as string,
              forma: atual.forma as CamposDaDespesa["forma"],
              conta_id: atual.conta_id as string | null,
              cartao_id: atual.cartao_id as string | null,
              categoria_id: atual.categoria_id as string | null,
              descricao: atual.descricao as string | null,
              estabelecimento: atual.estabelecimento as string | null,
              pago_em: atual.data_pagamento as string | null,
            },
            novos,
          ),
        );
        dado(await banco.rpc("salvar_despesa", { despesa_id: a.id, ...c }));
        return await salvo(ctx, a.id);
      }

      if (a.valor === undefined || a.forma === undefined) {
        throw new Recusa("Para lançar, informe pelo menos o valor e a forma de pagamento.");
      }
      const c = acertarDestino({
        valor: a.valor,
        data_compra: a.data_compra ?? ctx.hoje,
        forma: a.forma,
        conta_id: a.conta_id ?? null,
        cartao_id: a.cartao_id ?? null,
        categoria_id: a.categoria_id ?? null,
        descricao: a.descricao ?? null,
        estabelecimento: a.estabelecimento ?? null,
        pago_em: a.pago_em ?? null,
      });
      if (c.forma === "credito" && (a.parcelas ?? 1) > 1) {
        const parcelamentoId = dado(
          await banco.rpc("salvar_parcelamento", {
            parcelamento_id: null,
            valor_total: c.valor,
            num_parcelas: a.parcelas,
            data_compra: c.data_compra,
            cartao_id: c.cartao_id,
            categoria_id: c.categoria_id,
            descricao: c.descricao,
            estabelecimento: c.estabelecimento,
          }),
        ) as string;
        return { parcelamento_id: parcelamentoId, parcelas: await parcelasSalvas(ctx, parcelamentoId) };
      }
      const novoId = dado(await banco.rpc("salvar_despesa", { despesa_id: null, ...c })) as string;
      return await salvo(ctx, novoId);
    },
  }),

  ferramenta({
    nome: "salvar_parcela",
    titulo: "Editar uma parcela",
    descricao:
      "Muda uma parcela sozinha de uma compra parcelada: valor, categoria, descrição ou estabelecimento. O total da compra " +
      "vira a soma das parcelas. " +
      NA_EDICAO,
    entrada: z.object({
      id: id().describe("O id da parcela (um movimento com parcelamento_id)"),
      valor: valor().optional(),
      categoria_id: id().nullable().optional(),
      descricao: z.string().trim().max(200).nullable().optional(),
      estabelecimento: z.string().trim().max(200).nullable().optional(),
      motivo: motivo(),
    }),
    escreve: true,
    rodar: async (ctx, a) => {
      const atual = await movimento(ctx, a.id, "parcelamento_id, valor, categoria_id, descricao, estabelecimento");
      if (!atual.parcelamento_id) throw new Recusa("Esse lançamento não é parcela. Use salvar_despesa.");
      const c = mesclar(
        {
          valor: Number(atual.valor),
          categoria_id: atual.categoria_id as string | null,
          descricao: atual.descricao as string | null,
          estabelecimento: atual.estabelecimento as string | null,
        },
        { valor: a.valor, categoria_id: a.categoria_id, descricao: a.descricao, estabelecimento: a.estabelecimento },
      );
      dado(await ctx.escrever(a.motivo).rpc("salvar_parcela", { despesa_id: a.id, ...c, valor: centavos(c.valor) }));
      return await salvo(ctx, a.id);
    },
  }),

  ferramenta({
    nome: "salvar_movimento",
    titulo: "Lançar ou editar entrada, transferência, ajuste ou dinheiro de meta",
    descricao:
      "Lança (sem id) ou edita (com id) uma entrada de dinheiro, uma transferência entre contas, um ajuste de saldo, " +
      "ou o dinheiro de uma meta: guardar_meta tira o valor do saldo da conta e põe na meta; tirar_meta devolve da meta " +
      "para a conta. O dinheiro guardado em metas fica fora do saldo das contas, não conta no orçamento e não é entrada " +
      "nem saída do mês. No ajuste o valor pode ser negativo e o motivo vira a explicação dele; com meta_id e sem conta, " +
      "o ajuste corrige o valor da meta. Na entrada, a forma (opcional) diz como o " +
      "dinheiro chegou: dinheiro só na conta de dinheiro; pix e ted (TED ou depósito), numa conta do banco. Com o id de uma " +
      "entrada prevista de conta fixa, confirma a entrada do mês. Compras e estornos não passam por aqui. " +
      NA_EDICAO,
    entrada: z.object({
      id: id().optional(),
      tipo: z.enum(["entrada", "transferencia", "ajuste", "guardar_meta", "tirar_meta"]).optional(),
      valor: z.number().min(-1e9).max(1e9).refine((v) => v !== 0, "O valor não pode ser zero").optional(),
      data: data().optional().describe("Sem ela, hoje"),
      conta_id: id()
        .optional()
        .describe("A conta que recebe, ou de onde sai na transferência; na meta, de onde sai ou para onde volta o dinheiro"),
      conta_destino_id: id().nullable().optional().describe("Só na transferência: a conta que recebe"),
      meta_id: id().optional().describe("Só no guardar_meta, no tirar_meta e no ajuste de uma meta"),
      categoria_id: id().nullable().optional().describe("Categoria de entrada, na entrada"),
      forma: formaDaEntrada().nullable().optional().describe("Só na entrada: pix, ted ou dinheiro; null é sem forma"),
      descricao: z.string().trim().max(200).nullable().optional(),
      motivo: motivo(),
    }),
    escreve: true,
    rodar: async (ctx, a) => {
      const atual = a.id
        ? await movimento(ctx, a.id, "tipo, valor, data, conta_id, conta_destino_id, categoria_id, forma, descricao, meta_id")
        : null;
      const daMeta = atual ? Boolean(atual.meta_id) : a.tipo === "guardar_meta" || a.tipo === "tirar_meta" || Boolean(a.meta_id);

      // O dinheiro de uma meta vai pela função própria, que confere o tipo, a conta e o saldo da meta.
      if (daMeta) {
        if (!atual && a.tipo !== "guardar_meta" && a.tipo !== "tirar_meta" && a.tipo !== "ajuste") {
          throw new Recusa("meta_id só vale no guardar_meta, no tirar_meta e no ajuste de uma meta.");
        }
        if (atual && a.tipo && a.tipo !== atual.tipo) {
          throw new Recusa("O tipo do lançamento da meta não muda: exclua e lance de novo.");
        }
        const tipo = (atual?.tipo ?? a.tipo) as "guardar_meta" | "tirar_meta" | "ajuste";
        const metaId = a.meta_id ?? (atual?.meta_id as string | undefined);
        const valor = a.valor ?? (atual ? Number(atual.valor) : undefined);
        if (!metaId || valor === undefined) throw new Recusa("Para lançar na meta, informe o tipo, o valor e a meta.");
        const salvoId = dado(
          await ctx.escrever(a.motivo).rpc("salvar_movimento_da_meta", {
            movimento_id: a.id ?? null,
            meta_id: metaId,
            tipo,
            valor: centavos(valor),
            data: a.data ?? (atual?.data as string | undefined) ?? ctx.hoje,
            conta_id: tipo === "ajuste" ? null : (a.conta_id ?? (atual?.conta_id as string | null | undefined) ?? null),
            motivo: tipo === "ajuste" ? a.motivo : null,
            descricao: a.descricao === undefined ? ((atual?.descricao as string | null | undefined) ?? null) : a.descricao,
          }),
        ) as string;
        return await salvo(ctx, salvoId);
      }
      if (atual && (a.tipo === "guardar_meta" || a.tipo === "tirar_meta" || a.meta_id)) {
        throw new Recusa("Um lançamento sem meta não vira lançamento de meta: exclua e lance de novo.");
      }

      const novos = {
        tipo: a.tipo as "entrada" | "transferencia" | "ajuste" | undefined,
        valor: a.valor,
        data: a.data,
        conta_id: a.conta_id,
        conta_destino_id: a.conta_destino_id,
        categoria_id: a.categoria_id,
        forma: a.forma,
        descricao: a.descricao,
      };
      let c;
      if (atual) {
        c = mesclar(
          {
            tipo: atual.tipo as "entrada" | "transferencia" | "ajuste",
            valor: Number(atual.valor),
            data: atual.data as string,
            conta_id: atual.conta_id as string,
            conta_destino_id: atual.conta_destino_id as string | null,
            categoria_id: atual.categoria_id as string | null,
            forma: atual.forma as "pix" | "ted" | "dinheiro" | null,
            descricao: atual.descricao as string | null,
          },
          novos,
        );
      } else {
        if (!novos.tipo || a.valor === undefined || !a.conta_id) {
          throw new Recusa("Para lançar, informe o tipo, o valor e a conta.");
        }
        c = {
          tipo: novos.tipo,
          valor: a.valor,
          data: a.data ?? ctx.hoje,
          conta_id: a.conta_id,
          conta_destino_id: a.conta_destino_id ?? null,
          categoria_id: a.categoria_id ?? null,
          forma: a.forma ?? null,
          descricao: a.descricao ?? null,
        };
      }
      const salvoId = dado(
        await ctx.escrever(a.motivo).rpc("salvar_movimento", {
          movimento_id: a.id ?? null,
          ...c,
          valor: centavos(c.valor),
          conta_destino_id: c.tipo === "transferencia" ? c.conta_destino_id : null,
          forma: c.tipo === "entrada" ? c.forma : null,
          motivo: a.motivo,
        }),
      ) as string;
      return await salvo(ctx, salvoId);
    },
  }),

  ferramenta({
    nome: "salvar_estorno",
    titulo: "Lançar ou editar um estorno",
    descricao:
      "Lança (sem id, com despesa_id) ou edita (com id) o estorno de uma compra: dinheiro que voltou. No crédito ele entra na " +
      "fatura; nas outras formas, volta para a conta. " +
      NA_EDICAO,
    entrada: z.object({
      id: id().optional().describe("O estorno, para editar"),
      despesa_id: id().optional().describe("A compra estornada, para lançar"),
      valor: valor().optional(),
      data: data().optional().describe("Sem ela, hoje"),
      descricao: z.string().trim().max(200).nullable().optional(),
      motivo: motivo(),
    }),
    escreve: true,
    rodar: async (ctx, a) => {
      let c;
      if (a.id) {
        const atual = await movimento(ctx, a.id, "tipo, estorno_de, valor, data, descricao");
        if (atual.tipo !== "estorno") throw new Recusa("Esse lançamento não é um estorno.");
        c = mesclar(
          {
            despesa_id: atual.estorno_de as string,
            valor: Number(atual.valor),
            data: atual.data as string,
            descricao: atual.descricao as string | null,
          },
          { despesa_id: a.despesa_id, valor: a.valor, data: a.data, descricao: a.descricao },
        );
      } else {
        if (!a.despesa_id || a.valor === undefined) throw new Recusa("Para lançar, informe a compra estornada e o valor.");
        c = { despesa_id: a.despesa_id, valor: a.valor, data: a.data ?? ctx.hoje, descricao: a.descricao ?? null };
      }
      const salvoId = dado(
        await ctx.escrever(a.motivo).rpc("salvar_estorno", { estorno_id: a.id ?? null, ...c, valor: centavos(c.valor) }),
      ) as string;
      return await salvo(ctx, salvoId);
    },
  }),

  ferramenta({
    nome: "excluir_lancamento",
    titulo: "Excluir um lançamento",
    descricao:
      "Exclui uma compra, um estorno, uma entrada, uma transferência, um ajuste ou o dinheiro guardado numa meta ou tirado dela " +
      "(o banco recusa se a meta ficar negativa). Uma parcela só se exclui com a compra " +
      "parcelada inteira: confirme com compra_parcelada_inteira. Previstas de conta fixa se apagam com apagar_prevista; " +
      "compras que vieram de notificação, com reabrir_notificacao ou desfazer_operacao. Dá para desfazer no Histórico.",
    entrada: z.object({
      id: id(),
      compra_parcelada_inteira: z.boolean().optional().describe("true para excluir todas as parcelas da compra"),
      motivo: motivo(),
    }),
    escreve: true,
    destrutiva: true,
    rodar: async (ctx, a) => {
      const atual = await movimento(ctx, a.id, "tipo, parcelamento_id, num_parcelas");
      const banco = ctx.escrever(a.motivo);
      if (atual.parcelamento_id) {
        if (!a.compra_parcelada_inteira) {
          throw new Recusa(
            `É a parcela de uma compra em ${atual.num_parcelas} vezes: excluir apaga a compra inteira, com todas as parcelas. ` +
              "Confirme com compra_parcelada_inteira: true.",
          );
        }
        dado(await banco.rpc("excluir_parcelamento", { parcelamento_id: atual.parcelamento_id }));
        return { excluida_a_compra_parcelada: atual.parcelamento_id };
      }
      if (atual.tipo === "saida" || atual.tipo === "estorno") {
        dado(await banco.rpc("excluir_despesa", { despesa_id: a.id }));
      } else {
        dado(await banco.rpc("excluir_movimento", { movimento_id: a.id }));
      }
      return { excluido: a.id };
    },
  }),
];
