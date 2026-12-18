"use server";

import { refresh } from "next/cache";
import type { PostgrestError } from "@supabase/supabase-js";
import type { EstadoDoFormulario as Estado } from "@/app/_componentes/estado-do-formulario";
import { exigirLoginCompleto } from "@/lib/acesso/sessao";
import { lerDia, lerValor } from "@/lib/contas/valor";

const TIPOS = ["corrente", "cartao", "beneficio", "dinheiro"] as const;
const FALHOU = "Não deu para salvar agora. Atualize a página e tente de novo.";
const OK: Estado = { erro: null, ok: true };

function campo(dados: FormData, nome: string) {
  return String(dados.get(nome) ?? "").trim();
}

// Os erros que a pessoa consegue corrigir viram uma frase; o resto, a genérica.
function erroDoBanco(erro: PostgrestError, frases: Partial<Record<string, string>>): Estado {
  return { erro: frases[erro.code] ?? FALHOU };
}

export async function criarInstituicao(_anterior: Estado, dados: FormData): Promise<Estado> {
  const nome = campo(dados, "nome");
  if (!nome) return { erro: "Dê um nome à instituição." };

  const { supabase } = await exigirLoginCompleto();
  const { error } = await supabase.from("instituicao").insert({ nome });
  if (error) return erroDoBanco(error, { "23505": "Essa instituição já está cadastrada." });
  refresh();
  return OK;
}

export async function criarConta(_anterior: Estado, dados: FormData): Promise<Estado> {
  const nome = campo(dados, "nome");
  const tipo = TIPOS.find((t) => t === campo(dados, "tipo"));
  if (!nome) return { erro: "Dê um nome à conta." };
  if (!tipo) return { erro: "Escolha o tipo da conta." };

  // Dinheiro em espécie não tem banco.
  const instituicao = tipo === "dinheiro" ? null : campo(dados, "instituicao") || null;
  let fechamento: number | null = null;
  let vencimento: number | null = null;
  let pagadora: string | null = null;
  let saldo: number | null = null;

  if (tipo === "cartao") {
    fechamento = lerDia(campo(dados, "dia_fechamento"));
    vencimento = lerDia(campo(dados, "dia_vencimento"));
    if (fechamento === null || vencimento === null) {
      return { erro: "Informe os dias de fechamento e de vencimento, de 1 a 31." };
    }
    // Vazio: a fatura é paga pela conta principal do momento (regra 12).
    pagadora = campo(dados, "conta_pagadora") || null;
  } else {
    const texto = campo(dados, "saldo_inicial");
    if (texto) {
      saldo = lerValor(texto);
      if (saldo === null) return { erro: "Saldo inicial inválido. Escreva como 1.234,56." };
    }
  }

  const { supabase } = await exigirLoginCompleto();
  // O cartão de crédito fica em tabela própria: não tem saldo, tem faturas.
  if (tipo === "cartao") {
    const { error } = await supabase.from("cartao").insert({
      nome,
      instituicao_id: instituicao,
      dia_fechamento: fechamento,
      dia_vencimento: vencimento,
      conta_pagadora_id: pagadora,
    });
    if (error) {
      return erroDoBanco(error, {
        "23505": "Já existe um cartão com esse nome.",
        "23503": "A conta que paga a fatura precisa ser uma conta corrente sua. Atualize a página e confira.",
      });
    }
    refresh();
    return OK;
  }
  const { error } = await supabase.rpc("criar_conta", {
    nome,
    tipo,
    instituicao_id: instituicao,
    saldo_inicial: saldo,
  });
  if (error) {
    return erroDoBanco(error, {
      "23505": "Já existe uma conta com esse nome.",
      // Mensagens da própria função, já em português.
      "22023": error.message,
    });
  }
  refresh();
  return OK;
}

export async function tornarPrincipal(contaId: string): Promise<Estado> {
  const { id, supabase } = await exigirLoginCompleto();
  // A chave estrangeira só aceita uma conta corrente do próprio usuário.
  const { error } = await supabase.from("usuario").update({ conta_principal_id: contaId }).eq("id", id);
  if (error) return erroDoBanco(error, { "23503": "Só uma conta corrente sua pode ser a principal." });
  refresh();
  return OK;
}

// O final é de um cartão de crédito ou do cartão de débito de uma conta.
export async function adicionarFinal(
  onde: "conta" | "cartao",
  id: string,
  _anterior: Estado,
  dados: FormData,
): Promise<Estado> {
  const final = campo(dados, "final");
  if (!/^[0-9]{4}$/.test(final)) return { erro: "O final tem 4 dígitos, como aparece na notificação." };

  const { supabase } = await exigirLoginCompleto();
  const dono = onde === "cartao" ? { cartao_id: id } : { conta_id: id };
  const { error } = await supabase
    .from("cartao_final")
    .insert({ ...dono, final, descricao: campo(dados, "descricao") || null });
  if (error) {
    return erroDoBanco(error, { "23505": onde === "cartao" ? "Esse final já está neste cartão." : "Esse final já está nesta conta." });
  }
  refresh();
  return OK;
}

export async function removerFinal(finalId: string): Promise<Estado> {
  const { supabase } = await exigirLoginCompleto();
  const { data, error } = await supabase.from("cartao_final").delete().eq("id", finalId).select("id");
  if (error) return erroDoBanco(error, {});
  if (data.length === 0) return { erro: "Esse final já não existe. Atualize a página." };
  refresh();
  return OK;
}

export async function ligarApp(appId: string, _anterior: Estado, dados: FormData): Promise<Estado> {
  const instituicao = campo(dados, "instituicao") || null;
  const { supabase } = await exigirLoginCompleto();
  const { error } = await supabase.from("app_origem").update({ instituicao_id: instituicao }).eq("id", appId);
  if (error) return erroDoBanco(error, { "23503": "Essa instituição não existe mais. Atualize a página." });
  refresh();
  return OK;
}
