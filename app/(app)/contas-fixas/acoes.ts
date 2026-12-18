"use server";

import { refresh } from "next/cache";
import type { PostgrestError } from "@supabase/supabase-js";
import type { EstadoDoFormulario as Estado } from "@/app/_componentes/estado-do-formulario";
import { exigirLoginCompleto } from "@/lib/acesso/sessao";
import { lerContaFixa } from "@/lib/contas-fixas/ler";

const FALHOU = "Não deu para salvar agora. Atualize a página e tente de novo.";
const OK: Estado = { erro: null, ok: true };

function erroDoBanco(erro: PostgrestError): Estado {
  // As funções do banco já respondem em português quando a pessoa pode corrigir.
  if (erro.code === "22023" || erro.code === "P0002") return { erro: `${erro.message}.` };
  if (erro.code === "23503") {
    return { erro: "A conta ou a categoria escolhida não serve para esta conta fixa. Atualize a página e confira." };
  }
  return { erro: FALHOU };
}

// Cadastra (contaFixaId vazio) ou edita uma conta fixa. A prevista do mês
// nasce, acompanha a edição ou some ao desativar, pela função do banco.
export async function salvarContaFixa(contaFixaId: string | null, _anterior: Estado, dados: FormData): Promise<Estado> {
  const lido = lerContaFixa(dados);
  if ("erro" in lido) return { erro: lido.erro };

  const { supabase } = await exigirLoginCompleto();
  const { error } = await supabase.rpc("salvar_conta_fixa", { conta_fixa_id: contaFixaId, ...lido.contaFixa });
  if (error) return erroDoBanco(error);
  refresh();
  return OK;
}

export async function excluirContaFixa(contaFixaId: string): Promise<Estado> {
  const { supabase } = await exigirLoginCompleto();
  const { error } = await supabase.rpc("excluir_conta_fixa", { conta_fixa_id: contaFixaId });
  if (error) return erroDoBanco(error);
  refresh();
  return OK;
}

// "Não vai ter este mês": apaga a prevista, e ela não volta.
export async function dispensarPrevista(contaFixaId: string, mes: string): Promise<Estado> {
  const { supabase } = await exigirLoginCompleto();
  const { error } = await supabase.rpc("dispensar_prevista", { conta_fixa_id: contaFixaId, mes });
  if (error) return erroDoBanco(error);
  refresh();
  return OK;
}
