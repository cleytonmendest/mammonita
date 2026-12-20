import { z } from "zod";
import { centavos, dado, talvez, id, inicioDoMes, mes, mesclar, motivo, Recusa, valor, type Contexto } from "../base";
import { ferramenta } from "../ferramenta";

// Contas fixas: o cadastro (que gera as previstas dos próximos 12 meses) e a
// prevista de um mês, com o alcance da mudança: só este mês, este e os
// próximos, ou todos.

const ALCANCE = z
  .enum(["so_este", "este_e_proximos", "todos"])
  .describe("so_este: só a prevista do mês; este_e_proximos: ela e as dos meses seguintes; todos: todas as pendentes");

// Na saída, de onde sai; na entrada, como o dinheiro chega (issue #29). O banco
// confere a forma com a direção e com a conta.
const FORMAS = ["debito", "pix", "ted", "boleto", "credito", "dinheiro"] as const;
type FormaDaContaFixa = (typeof FORMAS)[number];
const formaDaContaFixa = () =>
  z
    .enum(FORMAS)
    .nullable()
    .optional()
    .describe("Na saída: debito, pix, boleto, credito ou dinheiro. Na entrada, opcional: pix, ted (TED ou depósito) ou dinheiro; null é sem forma");

async function contaFixa(ctx: Contexto, contaFixaId: string) {
  const linha = talvez(
    await ctx.ler
      .from("conta_fixa")
      .select("id, nome, direcao, valor_estimado, dia_vencimento, categoria_id, forma, conta_id, cartao_id, ativa, termina_em, gerada_ate")
      .eq("id", contaFixaId)
      .maybeSingle(),
  );
  if (!linha) throw new Recusa("Conta fixa não encontrada. Confira o id com ver_cadastros.");
  return linha;
}

async function comPrevistas(ctx: Contexto, contaFixaId: string) {
  const [fixa, previstas] = await Promise.all([
    contaFixa(ctx, contaFixaId),
    ctx.ler
      .from("movimento")
      .select("id, mes_conta_fixa, data, valor, status, categoria_id, forma, conta_id, cartao_id")
      .eq("conta_fixa_id", contaFixaId)
      .order("mes_conta_fixa"),
  ]);
  return { ...fixa, lancamentos: dado(previstas) };
}

/**
 * O dia da prevista, como o banco compara em editar_prevista: o da conta fixa
 * quando a data cai no vencimento (o 31 vira 30 em abril); senão, o da data.
 */
export function diaDaPrevista(dataDaPrevista: string, diaDaContaFixa: number): number {
  const [ano, numero, dia] = dataDaPrevista.split("-").map(Number);
  const ultimoDia = new Date(Date.UTC(ano, numero, 0)).getUTCDate();
  return dia === Math.min(diaDaContaFixa, ultimoDia) ? diaDaContaFixa : dia;
}

export const contasFixas = [
  ferramenta({
    nome: "salvar_conta_fixa",
    titulo: "Criar ou editar conta fixa",
    descricao:
      "Cria (sem id) ou edita (com id) uma conta fixa: um gasto ou uma entrada que se repete todo mês (aluguel, salário, " +
      "assinatura). As previstas dos próximos 12 meses nascem sozinhas. A edição vale para todas as previstas pendentes; " +
      "para mudar um mês só, use editar_prevista. Desativar (ativa: false) para de gerar e apaga as pendentes; termina_em " +
      "encerra num mês. Na saída, a forma diz de onde sai. Na entrada, a forma (opcional) diz como o dinheiro chega, e a " +
      "conta, onde: dinheiro só na conta de dinheiro; pix e ted (TED ou depósito), numa conta do banco. Criada (ou " +
      "reativada) depois do vencimento deste mês, ela começa no mês seguinte; pergunte ao dono e mande comecar_neste_mes: " +
      "true para incluir este mês, com a prevista já atrasada. Na edição, campo que não vier fica como está.",
    entrada: z.object({
      id: id().optional(),
      nome: z.string().trim().min(1).max(120).optional(),
      direcao: z.enum(["saida", "entrada"]).optional(),
      valor_estimado: valor().optional(),
      dia_vencimento: z.number().int().min(1).max(31).optional(),
      categoria_id: id().optional().describe("De gasto na saída, de entrada na entrada"),
      forma: formaDaContaFixa(),
      conta_id: id().nullable().optional().describe("Sem ela, a conta principal (fora do crédito)"),
      cartao_id: id().nullable().optional().describe("No crédito"),
      ativa: z.boolean().optional(),
      termina_em: mes().nullable().optional().describe("AAAA-MM do último mês; null para não terminar"),
      comecar_neste_mes: z
        .boolean()
        .optional()
        .describe("Na criação ou reativação depois do vencimento deste mês: true gera a prevista deste mês, já atrasada"),
      motivo: motivo(),
    }),
    escreve: true,
    rodar: async (ctx, a) => {
      const novos = {
        nome: a.nome,
        direcao: a.direcao,
        valor_estimado: a.valor_estimado,
        dia_vencimento: a.dia_vencimento,
        categoria_id: a.categoria_id,
        forma: a.forma,
        conta_id: a.conta_id,
        cartao_id: a.cartao_id,
        ativa: a.ativa,
        termina_em: a.termina_em === undefined ? undefined : a.termina_em && inicioDoMes(a.termina_em),
      };
      let c;
      if (a.id) {
        const atual = await contaFixa(ctx, a.id);
        c = mesclar(
          {
            nome: atual.nome as string,
            direcao: atual.direcao as "saida" | "entrada",
            valor_estimado: Number(atual.valor_estimado),
            dia_vencimento: atual.dia_vencimento as number,
            categoria_id: atual.categoria_id as string,
            forma: atual.forma as FormaDaContaFixa | null,
            conta_id: atual.conta_id as string | null,
            cartao_id: atual.cartao_id as string | null,
            ativa: atual.ativa as boolean,
            termina_em: atual.termina_em as string | null,
          },
          novos,
        );
      } else {
        if (!a.nome || !a.direcao || a.valor_estimado === undefined || !a.dia_vencimento || !a.categoria_id) {
          throw new Recusa("Para criar, informe nome, direção, valor estimado, dia do vencimento e categoria.");
        }
        c = {
          nome: a.nome,
          direcao: a.direcao,
          valor_estimado: a.valor_estimado,
          dia_vencimento: a.dia_vencimento,
          categoria_id: a.categoria_id,
          forma: a.forma ?? null,
          conta_id: a.conta_id ?? null,
          cartao_id: a.cartao_id ?? null,
          ativa: a.ativa ?? true,
          termina_em: novos.termina_em ?? null,
        };
      }
      // Entrada não tem cartão; no crédito, o cartão vai no lugar da conta.
      if (c.direcao === "entrada") c = { ...c, cartao_id: null };
      else if (c.forma === "credito") c = { ...c, conta_id: null };
      else c = { ...c, cartao_id: null };
      const salvoId = dado(
        await ctx.escrever(a.motivo).rpc("salvar_conta_fixa", {
          conta_fixa_id: a.id ?? null,
          ...c,
          valor_estimado: centavos(c.valor_estimado),
          // Sem a escolha, começa no mês seguinte.
          ...(a.comecar_neste_mes ? { incluir_mes_atual: true } : {}),
        }),
      ) as string;
      return await comPrevistas(ctx, salvoId);
    },
  }),

  ferramenta({
    nome: "excluir_conta_fixa",
    titulo: "Excluir conta fixa",
    descricao:
      "Exclui uma conta fixa e as previstas pendentes dela. Se ela já tem lançamento confirmado, o banco recusa: desative " +
      "(salvar_conta_fixa com ativa: false) para parar de gerar.",
    entrada: z.object({ id: id(), motivo: motivo() }),
    escreve: true,
    destrutiva: true,
    rodar: async (ctx, a) => {
      dado(await ctx.escrever(a.motivo).rpc("excluir_conta_fixa", { conta_fixa_id: a.id }));
      return { excluida: a.id };
    },
  }),

  ferramenta({
    nome: "editar_prevista",
    titulo: "Editar a prevista de um mês",
    descricao:
      "Muda a prevista pendente de uma conta fixa num mês: valor, dia, nome, categoria, forma ou conta. O alcance diz se vale " +
      "só para esse mês, para ele e os seguintes, ou para todas; nos dois últimos a conta fixa muda junto. Só os campos " +
      "informados mudam. Para confirmar que a conta foi paga, use salvar_despesa (ou salvar_movimento, na entrada) com o id da " +
      "prevista; se ela já foi lançada solta, use ligar_a_prevista.",
    entrada: z.object({
      conta_fixa_id: id(),
      mes: mes(),
      alcance: ALCANCE,
      nome: z.string().trim().min(1).max(120).optional(),
      valor: valor().optional(),
      dia_vencimento: z.number().int().min(1).max(31).optional(),
      categoria_id: id().optional(),
      forma: formaDaContaFixa(),
      conta_id: id().nullable().optional(),
      cartao_id: id().nullable().optional(),
      motivo: motivo(),
    }),
    escreve: true,
    rodar: async (ctx, a) => {
      const fixa = await contaFixa(ctx, a.conta_fixa_id);
      const prevista = talvez(
        await ctx.ler
          .from("movimento")
          .select("data, valor, categoria_id, forma, conta_id, cartao_id")
          .eq("conta_fixa_id", a.conta_fixa_id)
          .eq("mes_conta_fixa", inicioDoMes(a.mes))
          .eq("status", "prevista")
          .maybeSingle(),
      );
      if (!prevista) throw new Recusa("Não há prevista pendente dessa conta fixa nesse mês.");
      let c = mesclar(
        {
          nome: fixa.nome as string,
          valor: Number(prevista.valor),
          dia_vencimento: diaDaPrevista(prevista.data as string, fixa.dia_vencimento as number),
          categoria_id: prevista.categoria_id as string,
          forma: prevista.forma as FormaDaContaFixa | null,
          conta_id: prevista.conta_id as string | null,
          cartao_id: prevista.cartao_id as string | null,
        },
        {
          nome: a.nome,
          valor: a.valor,
          dia_vencimento: a.dia_vencimento,
          categoria_id: a.categoria_id,
          forma: a.forma,
          conta_id: a.conta_id,
          cartao_id: a.cartao_id,
        },
      );
      if (fixa.direcao === "entrada") c = { ...c, cartao_id: null };
      else if (c.forma === "credito") c = { ...c, conta_id: null };
      else c = { ...c, cartao_id: null };
      dado(
        await ctx.escrever(a.motivo).rpc("editar_prevista", {
          conta_fixa_id: a.conta_fixa_id,
          mes: inicioDoMes(a.mes),
          alcance: a.alcance,
          ...c,
          valor: centavos(c.valor),
        }),
      );
      return await comPrevistas(ctx, a.conta_fixa_id);
    },
  }),

  ferramenta({
    nome: "apagar_prevista",
    titulo: "Apagar a prevista de um mês",
    descricao:
      "Apaga a prevista pendente de uma conta fixa num mês. so_este: só ela, e ela não volta; este_e_proximos: a conta fixa " +
      "termina no mês anterior; todos: a conta fixa é desativada, ou excluída se nunca teve lançamento.",
    entrada: z.object({ conta_fixa_id: id(), mes: mes(), alcance: ALCANCE, motivo: motivo() }),
    escreve: true,
    destrutiva: true,
    rodar: async (ctx, a) => {
      dado(
        await ctx
          .escrever(a.motivo)
          .rpc("apagar_prevista", { conta_fixa_id: a.conta_fixa_id, mes: inicioDoMes(a.mes), alcance: a.alcance }),
      );
      const ainda = talvez(await ctx.ler.from("conta_fixa").select("id").eq("id", a.conta_fixa_id).maybeSingle());
      return ainda ? await comPrevistas(ctx, a.conta_fixa_id) : { conta_fixa_excluida: a.conta_fixa_id };
    },
  }),

  ferramenta({
    nome: "ligar_a_prevista",
    titulo: "Ligar um lançamento já feito à prevista",
    descricao:
      "Quando a conta do mês já foi lançada solta (uma despesa ou entrada sem conta fixa), liga esse lançamento à prevista " +
      "pendente da conta fixa naquele mês: a prevista sai e o lançamento passa a ser o do mês, do jeito que está (valor, " +
      "data, conta e categoria não mudam). Ele tem que ser do mesmo mês, da mesma direção (despesa na saída, entrada na " +
      "entrada) e à vista: parcela não. Ache o id com buscar_movimentos. Desfaz com desfazer_operacao.",
    entrada: z.object({
      conta_fixa_id: id(),
      mes: mes().describe("AAAA-MM da prevista"),
      movimento_id: id().describe("O lançamento já feito"),
      motivo: motivo(),
    }),
    escreve: true,
    rodar: async (ctx, a) => {
      dado(
        await ctx.escrever(a.motivo).rpc("ligar_a_prevista", {
          conta_fixa_id: a.conta_fixa_id,
          mes: inicioDoMes(a.mes),
          movimento_id: a.movimento_id,
        }),
      );
      return await comPrevistas(ctx, a.conta_fixa_id);
    },
  }),
];
