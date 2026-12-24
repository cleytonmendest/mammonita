"use server";

import { refresh } from "next/cache";
import type { PostgrestError } from "@supabase/supabase-js";
import type { EstadoDoFormulario as Estado } from "@/app/_componentes/estado-do-formulario";
import { exigirLoginCompleto } from "@/lib/acesso/sessao";
import { lerDespesa } from "@/lib/despesas/ler";
import { MAXIMO, textoLongo } from "@/lib/formularios/tamanho";

// As decisões da caixa de entrada. Quem decide aqui é você: o histórico grava
// cada uma, e ela se desfaz por lá. O que a regra decidiu se desfaz aqui, com
// reabrirNotificacao.

const FALHOU = "Não deu para salvar agora. Atualize a página e tente de novo.";
const OK: Estado = { erro: null, ok: true };

function erroDoBanco(erro: PostgrestError): Estado {
  // As funções do banco já respondem em português quando a pessoa pode corrigir.
  if (erro.code === "22023" || erro.code === "P0002") return { erro: `${erro.message}.` };
  if (erro.code === "23503") return { erro: "A conta ou a categoria escolhida não serve aqui. Atualize a página e confira." };
  return { erro: FALHOU };
}

function campo(dados: FormData, nome: string) {
  return String(dados.get(nome) ?? "").trim();
}

// Lança a despesa com o que está no formulário. Com a prevista marcada, a
// compra confirma a conta fixa do mês, em vez de virar outra despesa.
export async function lancarDaNotificacao(notificacaoId: string, _anterior: Estado, dados: FormData): Promise<Estado> {
  const lido = lerDespesa(dados);
  if ("erro" in lido) return { erro: lido.erro };
  const { supabase } = await exigirLoginCompleto();
  const { error } = await supabase.rpc("lancar_da_notificacao", {
    notificacao_id: notificacaoId,
    ...lido.despesa,
    prevista_id: campo(dados, "prevista") || null,
  });
  if (error) return erroDoBanco(error);
  refresh();
  return OK;
}

export async function descartarNotificacao(notificacaoId: string, _anterior: Estado, dados: FormData): Promise<Estado> {
  const motivo = campo(dados, "motivo");
  if (!motivo) return { erro: "Diga por que descartar." };
  const longo = textoLongo(["Motivo", motivo, MAXIMO.longo]);
  if (longo) return { erro: longo };
  const { supabase } = await exigirLoginCompleto();
  const { error } = await supabase.rpc("descartar_notificacao", { notificacao_id: notificacaoId, motivo });
  if (error) return erroDoBanco(error);
  refresh();
  return OK;
}

export async function marcarDuplicata(notificacaoId: string, _anterior: Estado, dados: FormData): Promise<Estado> {
  const outra = campo(dados, "duplicata_de");
  if (!outra) return { erro: "Escolha a notificação da mesma compra." };
  const { supabase } = await exigirLoginCompleto();
  const { error } = await supabase.rpc("marcar_duplicata", { notificacao_id: notificacaoId, duplicata_de: outra });
  if (error) return erroDoBanco(error);
  refresh();
  return OK;
}

// Confere a compra que a regra lançou, com a categoria escolhida.
export async function conferirNotificacao(notificacaoId: string, _anterior: Estado, dados: FormData): Promise<Estado> {
  const { supabase } = await exigirLoginCompleto();
  const { error } = await supabase.rpc("conferir_notificacao", {
    notificacao_id: notificacaoId,
    categoria_id: campo(dados, "categoria") || null,
  });
  if (error) return erroDoBanco(error);
  refresh();
  return OK;
}

// Desfaz o que a regra decidiu: a notificação volta para a dúvida, e a
// despesa que a regra lançou é apagada.
export async function reabrirNotificacao(notificacaoId: string): Promise<Estado> {
  const { supabase } = await exigirLoginCompleto();
  const { error } = await supabase.rpc("reabrir_notificacao", { notificacao_id: notificacaoId });
  if (error) return erroDoBanco(error);
  refresh();
  return OK;
}
