"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import type { EstadoDoFormulario as Estado } from "@/app/_componentes/estado-do-formulario";
import { exigirLoginCompleto } from "@/lib/acesso/sessao";
import { lerBandeira } from "@/lib/contas/tipos";
import { lerCor } from "@/lib/cores";
import { lerDia, lerFinais, lerValor } from "@/lib/contas/valor";
import { MAXIMO, textoLongo } from "@/lib/formularios/tamanho";

const FALHOU = "Não deu para salvar agora. Atualize a página e tente de novo.";
const OK: Estado = { erro: null, ok: true };

function campo(dados: FormData, nome: string) {
  return String(dados.get(nome) ?? "").trim();
}

// Cria (sem `cartaoId`) ou edita o cartão, com os finais dele, numa operação só.
export async function salvarCartao(cartaoId: string | null, _anterior: Estado, dados: FormData): Promise<Estado> {
  const nome = campo(dados, "nome");
  if (!nome) return { erro: "Dê um nome ao cartão." };
  const longo = textoLongo(["Nome", nome, MAXIMO.cadastro]);
  if (longo) return { erro: longo };
  const fechamento = lerDia(campo(dados, "dia_fechamento"));
  const vencimento = lerDia(campo(dados, "dia_vencimento"));
  if (fechamento === null || vencimento === null) {
    return { erro: "Informe os dias de fechamento e de vencimento, de 1 a 31." };
  }
  const finais = lerFinais(campo(dados, "finais"));
  if (finais === null) {
    return { erro: "Cada final tem 4 dígitos, como aparece na notificação. Separe um do outro por vírgula." };
  }
  const textoDoLimite = campo(dados, "limite");
  const limite = textoDoLimite ? lerValor(textoDoLimite) : null;
  if (textoDoLimite && (limite === null || limite <= 0)) {
    return { erro: "Limite inválido. Escreva como 5.000,00, ou deixe vazio." };
  }
  const cor = lerCor(campo(dados, "cor"));
  if (cor === undefined) return { erro: "Escolha uma das cores." };

  const { supabase } = await exigirLoginCompleto();
  const { error } = await supabase.rpc("salvar_cartao", {
    cartao_id: cartaoId,
    nome,
    dia_fechamento: fechamento,
    dia_vencimento: vencimento,
    instituicao_id: campo(dados, "instituicao") || null,
    bandeira: lerBandeira(campo(dados, "bandeira")),
    limite,
    // Vazio: a fatura é paga pela conta padrão do momento (regra 12).
    conta_pagadora_id: campo(dados, "conta_pagadora") || null,
    finais,
    cor,
  });
  if (error) {
    if (error.code === "22023") return { erro: error.message };
    const frases: Partial<Record<string, string>> = {
      "23505": "Já existe um cartão com esse nome.",
      "23503": "A conta que paga a fatura precisa ser uma conta corrente sua. Atualize a página e confira.",
      P0002: "Esse cartão não existe mais. Atualize a página.",
    };
    return { erro: frases[error.code] ?? FALHOU };
  }
  if (!cartaoId) redirect("/cartoes");
  refresh();
  return OK;
}

// Arquivar tira o cartão das listas de escolha; as faturas dele continuam.
export async function arquivarCartao(cartaoId: string, arquivar: boolean): Promise<Estado> {
  const { supabase } = await exigirLoginCompleto();
  const { data, error } = await supabase.from("cartao").update({ arquivado: arquivar }).eq("id", cartaoId).select("id");
  if (error) return { erro: FALHOU };
  if (data.length === 0) return { erro: "Esse cartão não existe mais. Atualize a página." };
  refresh();
  return OK;
}
