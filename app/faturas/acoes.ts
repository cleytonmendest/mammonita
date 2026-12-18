"use server";

import { refresh } from "next/cache";
import type { PostgrestError } from "@supabase/supabase-js";
import type { EstadoDoFormulario as Estado } from "@/app/_componentes/estado-do-formulario";
import { exigirLoginCompleto } from "@/lib/acesso/sessao";
import { lerDatas, lerPagamento } from "@/lib/faturas/ler";

const FALHOU = "Não deu para salvar agora. Atualize a página e tente de novo.";
const OK: Estado = { erro: null, ok: true };

function erroDoBanco(erro: PostgrestError): Estado {
  // As funções do banco já respondem em português quando a pessoa pode corrigir.
  if (erro.code === "22023" || erro.code === "P0002") return { erro: `${erro.message}.` };
  if (erro.code === "23505") return { erro: "Já existe outra fatura deste cartão fechando nessa data." };
  return { erro: FALHOU };
}

async function chamar(funcao: string, parametros: Record<string, unknown>): Promise<Estado> {
  const { supabase } = await exigirLoginCompleto();
  const { error } = await supabase.rpc(funcao, parametros);
  if (error) return erroDoBanco(error);
  refresh();
  return OK;
}

export async function fecharFatura(faturaId: string): Promise<Estado> {
  return chamar("fechar_fatura", { fatura_id: faturaId });
}

export async function pagarFatura(faturaId: string, _anterior: Estado, dados: FormData): Promise<Estado> {
  const lido = lerPagamento(dados);
  if ("erro" in lido) return { erro: lido.erro };
  return chamar("pagar_fatura", { fatura_id: faturaId, ...lido.pagamento });
}

export async function desfazerPagamento(faturaId: string): Promise<Estado> {
  return chamar("desfazer_pagamento", { fatura_id: faturaId });
}

export async function corrigirDatas(faturaId: string, _anterior: Estado, dados: FormData): Promise<Estado> {
  const lido = lerDatas(dados);
  if ("erro" in lido) return { erro: lido.erro };
  return chamar("corrigir_datas_fatura", { fatura_id: faturaId, ...lido.datas });
}

export async function moverDespesa(despesaId: string, sentido: "anterior" | "proxima"): Promise<Estado> {
  return chamar("mover_despesa", { despesa_id: despesaId, sentido });
}
