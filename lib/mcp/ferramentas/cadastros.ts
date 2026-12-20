import { z } from "zod";
import { CORES } from "@/lib/cores";
import { centavos, dado, id, mesclar, motivo, Recusa, talvez, type Contexto, type Resposta } from "../base";
import { ferramenta } from "../ferramenta";

// Cadastros: categorias, contas, cartões, instituições e os apps que mandam
// notificação. As mesmas escritas que as telas fazem.

const nome = () => z.string().trim().min(1).max(80);

// A cor do marcador nas telas. Ao criar sem ela, o banco escolhe a do nome, ou a primeira
// livre na lista; na edição, sem ela, fica a que está.
const cor = () =>
  z
    .enum(CORES)
    .optional()
    .describe("Cor do marcador nas telas. Sem ela: ao criar, uma que nenhum outro da lista usa; ao editar, fica a atual.");

function linha<T>(resposta: Resposta<T>, faltou: string): NonNullable<T> {
  const valor = talvez(resposta);
  if (!valor) throw new Recusa(faltou);
  return valor;
}

// O nome repetido é a recusa mais comum dos cadastros: o banco só diz 23505.
function semRepetir<T>(resposta: Resposta<T>, frase: string): NonNullable<T> {
  if (resposta.error?.code === "23505") throw new Recusa(frase);
  return dado(resposta);
}

async function conta(ctx: Contexto, contaId: string) {
  const [resposta, saldo, perfil] = await Promise.all([
    ctx.ler.from("conta").select("id, nome, tipo, instituicao_id, cheque_especial, arquivada, cor, finais").eq("id", contaId).maybeSingle(),
    ctx.ler.from("movimento").select("valor").eq("conta_id", contaId).eq("saldo_inicial", true).maybeSingle(),
    ctx.ler.from("usuario").select("conta_principal_id").maybeSingle(),
  ]);
  const linhaDaConta = linha(resposta, "Conta não encontrada. Confira o id com ver_cadastros.");
  return {
    ...linhaDaConta,
    saldo_inicial: Number(talvez(saldo)?.valor ?? 0),
    principal: talvez(perfil)?.conta_principal_id === contaId,
  };
}

async function cartao(ctx: Contexto, cartaoId: string) {
  return linha(
    await ctx.ler
      .from("cartao")
      .select("id, nome, instituicao_id, bandeira, limite, dia_fechamento, dia_vencimento, conta_pagadora_id, finais, arquivado, cor")
      .eq("id", cartaoId)
      .maybeSingle(),
    "Cartão não encontrado. Confira o id com ver_cadastros.",
  );
}

export const cadastros = [
  ferramenta({
    nome: "salvar_categoria",
    titulo: "Criar ou editar categoria",
    descricao:
      "Cria (sem id) ou edita (com id) uma categoria. O tipo (gasto ou entrada) não muda depois de criada. Orçamento mensal " +
      "só na de gasto; null tira o orçamento. Na edição, campo que não vier fica como está.",
    entrada: z.object({
      id: id().optional(),
      nome: nome().optional(),
      tipo: z.enum(["gasto", "entrada"]).optional().describe("Só ao criar"),
      orcamento_mensal: z.number().min(0).max(1e9).nullable().optional(),
      cor: cor(),
      motivo: motivo(),
    }),
    escreve: true,
    rodar: async (ctx, a) => {
      const banco = ctx.escrever(a.motivo);
      const repetido = "Já existe uma categoria desse tipo com esse nome.";
      let categoriaId = a.id;
      if (categoriaId) {
        const atual = await linha(
          await ctx.ler.from("categoria").select("tipo").eq("id", categoriaId).maybeSingle(),
          "Categoria não encontrada. Confira o id com ver_cadastros.",
        );
        if (a.tipo && a.tipo !== atual.tipo) {
          throw new Recusa("O tipo da categoria não muda depois de criada: crie outra e passe os lançamentos para ela.");
        }
        const mudancas: { nome?: string; orcamento_mensal?: number | null; cor?: string } = {};
        if (a.nome !== undefined) mudancas.nome = a.nome;
        if (a.cor !== undefined) mudancas.cor = a.cor;
        if (a.orcamento_mensal !== undefined) {
          if (atual.tipo !== "gasto" && a.orcamento_mensal !== null) throw new Recusa("Orçamento é só de categoria de gasto.");
          mudancas.orcamento_mensal = a.orcamento_mensal === null ? null : centavos(a.orcamento_mensal);
        }
        if (Object.keys(mudancas).length > 0) {
          semRepetir(await banco.from("categoria").update(mudancas).eq("id", categoriaId).select("id"), repetido);
        }
      } else {
        if (!a.nome || !a.tipo) throw new Recusa("Para criar, informe o nome e o tipo (gasto ou entrada).");
        if (a.tipo === "entrada" && a.orcamento_mensal != null) throw new Recusa("Orçamento é só de categoria de gasto.");
        const criada = semRepetir(
          await banco
            .from("categoria")
            .insert({
              nome: a.nome,
              tipo: a.tipo,
              orcamento_mensal: a.orcamento_mensal == null ? null : centavos(a.orcamento_mensal),
              ...(a.cor && { cor: a.cor }),
            })
            .select("id")
            .single(),
          repetido,
        );
        categoriaId = criada.id as string;
      }
      return dado(await ctx.ler.from("categoria").select("id, nome, tipo, orcamento_mensal, cor").eq("id", categoriaId).single());
    },
  }),

  ferramenta({
    nome: "excluir_categoria",
    titulo: "Excluir categoria",
    descricao:
      "Exclui uma categoria sem uso. Se ela já está em lançamentos ou contas fixas, o banco recusa: renomeie, ou passe os " +
      "lançamentos para outra antes.",
    entrada: z.object({ id: id(), motivo: motivo() }),
    escreve: true,
    destrutiva: true,
    rodar: async (ctx, a) => {
      const resposta = await ctx.escrever(a.motivo).from("categoria").delete().eq("id", a.id).select("id");
      if (resposta.error?.code === "23503") {
        throw new Recusa("Essa categoria já está em lançamentos ou contas fixas e não pode ser excluída. Dá para renomear.");
      }
      if (dado(resposta).length === 0) throw new Recusa("Categoria não encontrada. Confira o id com ver_cadastros.");
      return { excluida: a.id };
    },
  }),

  ferramenta({
    nome: "salvar_conta",
    titulo: "Criar ou editar conta",
    descricao:
      "Cria (sem id) ou edita (com id) uma conta: corrente, poupança ou dinheiro. Saldo inicial vira um ajuste no dia da " +
      "criação (0 apaga). Cheque especial só na corrente. principal: true torna a conta a principal (só corrente). " +
      "arquivada: true tira a conta das listas de escolha; o que já foi lançado continua. finais (só na corrente): os 4 últimos dígitos " +
      "do cartão de débito ou de benefício da conta, como o do iFood, nunca o número inteiro; a lista substitui a atual, e [] apaga. " +
      "Com eles, a compra no débito com esse final entra na conta. O cartão de crédito guarda os finais em salvar_cartao. " +
      "Na edição, campo que não vier fica como está.",
    entrada: z.object({
      id: id().optional(),
      nome: nome().optional(),
      tipo: z.enum(["corrente", "poupanca", "dinheiro"]).optional(),
      instituicao_id: id().nullable().optional(),
      saldo_inicial: z.number().min(-1e9).max(1e9).optional(),
      cheque_especial: z.number().min(0).max(1e9).optional(),
      principal: z.literal(true).optional(),
      arquivada: z.boolean().optional(),
      finais: z.array(z.string().regex(/^\d{4}$/, "Cada final tem 4 dígitos")).max(10).optional(),
      cor: cor(),
      motivo: motivo(),
    }),
    escreve: true,
    rodar: async (ctx, a) => {
      const banco = ctx.escrever(a.motivo);
      const repetido = "Já existe uma conta com esse nome.";
      let contaId = a.id;
      if (contaId) {
        const atual = await conta(ctx, contaId);
        const mudouCadastro = [a.nome, a.tipo, a.instituicao_id, a.saldo_inicial, a.cheque_especial, a.principal, a.cor, a.finais].some(
          (v) => v !== undefined,
        );
        // Arquivar primeiro ao reativar, para a conta poder virar a principal.
        if (a.arquivada === false && atual.arquivada) {
          dado(await banco.from("conta").update({ arquivada: false }).eq("id", contaId).select("id"));
        }
        if (mudouCadastro) {
          const c = mesclar(
            {
              nome: atual.nome as string,
              tipo: atual.tipo as "corrente" | "poupanca" | "dinheiro",
              instituicao_id: atual.instituicao_id as string | null,
              cheque_especial: Number(atual.cheque_especial),
            },
            { nome: a.nome, tipo: a.tipo, instituicao_id: a.instituicao_id, cheque_especial: a.cheque_especial },
          );
          semRepetir(
            await banco.rpc("editar_conta", {
              conta_id: contaId,
              ...c,
              cheque_especial: centavos(c.cheque_especial),
              saldo_inicial: a.saldo_inicial === undefined ? null : centavos(a.saldo_inicial),
              padrao: a.principal ?? false,
              cor: a.cor ?? null,
              finais: a.finais ?? null,
            }),
            repetido,
          );
        }
        if (a.arquivada === true && !atual.arquivada) {
          dado(await banco.from("conta").update({ arquivada: true }).eq("id", contaId).select("id"));
        }
      } else {
        if (!a.nome || !a.tipo) throw new Recusa("Para criar, informe o nome e o tipo (corrente, poupanca ou dinheiro).");
        contaId = semRepetir(
          await banco.rpc("criar_conta", {
            nome: a.nome,
            tipo: a.tipo,
            instituicao_id: a.instituicao_id ?? null,
            saldo_inicial: a.saldo_inicial === undefined ? null : centavos(a.saldo_inicial),
            cheque_especial: centavos(a.cheque_especial ?? 0),
            padrao: a.principal ?? false,
            cor: a.cor ?? null,
            finais: a.finais ?? [],
          }),
          repetido,
        ) as string;
      }
      return await conta(ctx, contaId);
    },
  }),

  ferramenta({
    nome: "salvar_cartao",
    titulo: "Criar ou editar cartão",
    descricao:
      "Cria (sem id) ou edita (com id) um cartão de crédito: dias de fechamento e vencimento, limite, bandeira, a conta " +
      "corrente que paga a fatura (sem ela, a principal do momento) e os finais (4 últimos dígitos, nunca o número inteiro), " +
      "que ligam as notificações ao cartão. Mudar os dias vale para as faturas que ainda não fecharam. arquivado: true tira " +
      "o cartão das listas; as faturas continuam. Na edição, campo que não vier fica como está.",
    entrada: z.object({
      id: id().optional(),
      nome: nome().optional(),
      dia_fechamento: z.number().int().min(1).max(31).optional(),
      dia_vencimento: z.number().int().min(1).max(31).optional(),
      instituicao_id: id().nullable().optional(),
      bandeira: z.enum(["visa", "mastercard", "elo", "amex", "hipercard", "outra"]).nullable().optional(),
      limite: z.number().positive().max(1e9).nullable().optional(),
      conta_pagadora_id: id().nullable().optional(),
      finais: z.array(z.string().regex(/^\d{4}$/, "Cada final tem 4 dígitos")).max(10).optional(),
      arquivado: z.boolean().optional(),
      cor: cor(),
      motivo: motivo(),
    }),
    escreve: true,
    rodar: async (ctx, a) => {
      const banco = ctx.escrever(a.motivo);
      const novos = {
        nome: a.nome,
        dia_fechamento: a.dia_fechamento,
        dia_vencimento: a.dia_vencimento,
        instituicao_id: a.instituicao_id,
        bandeira: a.bandeira,
        limite: a.limite,
        conta_pagadora_id: a.conta_pagadora_id,
        finais: a.finais,
        cor: a.cor,
      };
      let cartaoId = a.id;
      if (cartaoId) {
        const atual = await cartao(ctx, cartaoId);
        if (Object.values(novos).some((v) => v !== undefined)) {
          const c = mesclar(
            {
              nome: atual.nome as string,
              dia_fechamento: atual.dia_fechamento as number,
              dia_vencimento: atual.dia_vencimento as number,
              instituicao_id: atual.instituicao_id as string | null,
              bandeira: atual.bandeira as typeof a.bandeira,
              limite: atual.limite === null ? null : Number(atual.limite),
              conta_pagadora_id: atual.conta_pagadora_id as string | null,
              finais: (atual.finais as string[] | null) ?? [],
              cor: atual.cor as typeof a.cor,
            },
            novos,
          );
          semRepetir(
            await banco.rpc("salvar_cartao", {
              cartao_id: cartaoId,
              ...c,
              limite: c.limite === null || c.limite === undefined ? null : centavos(c.limite),
            }),
            "Já existe um cartão com esse nome.",
          );
        }
        if (a.arquivado !== undefined && a.arquivado !== atual.arquivado) {
          dado(await banco.from("cartao").update({ arquivado: a.arquivado }).eq("id", cartaoId).select("id"));
        }
      } else {
        if (!a.nome || !a.dia_fechamento || !a.dia_vencimento) {
          throw new Recusa("Para criar, informe o nome e os dias de fechamento e de vencimento.");
        }
        cartaoId = semRepetir(
          await banco.rpc("salvar_cartao", {
            cartao_id: null,
            nome: a.nome,
            dia_fechamento: a.dia_fechamento,
            dia_vencimento: a.dia_vencimento,
            instituicao_id: a.instituicao_id ?? null,
            bandeira: a.bandeira ?? null,
            limite: a.limite == null ? null : centavos(a.limite),
            conta_pagadora_id: a.conta_pagadora_id ?? null,
            finais: a.finais ?? [],
            cor: a.cor ?? null,
          }),
          "Já existe um cartão com esse nome.",
        ) as string;
      }
      return await cartao(ctx, cartaoId);
    },
  }),

  ferramenta({
    nome: "criar_instituicao",
    titulo: "Criar instituição",
    descricao: "Cadastra um banco ou instituição financeira, para ligar a contas, cartões e apps de notificação.",
    entrada: z.object({ nome: nome(), motivo: motivo() }),
    escreve: true,
    rodar: async (ctx, a) =>
      semRepetir(
        await ctx.escrever(a.motivo).from("instituicao").insert({ nome: a.nome }).select("id, nome").single(),
        "Essa instituição já está cadastrada.",
      ),
  }),

  ferramenta({
    nome: "ligar_app_de_origem",
    titulo: "Ligar app de notificação a uma instituição",
    descricao:
      "Liga um app que manda notificação (o pacote Android, como aparece em ver_cadastros) a uma instituição, para a " +
      "leitura saber de qual banco é. null desliga.",
    entrada: z.object({ app_origem_id: id(), instituicao_id: id().nullable(), motivo: motivo() }),
    escreve: true,
    rodar: async (ctx, a) => {
      const linhas = dado(
        await ctx
          .escrever(a.motivo)
          .from("app_origem")
          .update({ instituicao_id: a.instituicao_id })
          .eq("id", a.app_origem_id)
          .select("id, nome, pacote_android, instituicao_id"),
      );
      if (linhas.length === 0) throw new Recusa("App não encontrado. Confira o id com ver_cadastros.");
      return linhas[0];
    },
  }),
];
