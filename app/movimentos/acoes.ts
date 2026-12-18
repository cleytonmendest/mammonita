"use server";

import { refresh } from "next/cache";
import type { PostgrestError } from "@supabase/supabase-js";
import type { EstadoDoFormulario as Estado } from "@/app/_componentes/estado-do-formulario";
import { exigirLoginCompleto } from "@/lib/acesso/sessao";
import { lerMovimento } from "@/lib/movimentos/ler";

const FALHOU = "Não deu para salvar agora. Atualize a página e tente de novo.";
const OK: Estado = { erro: null, ok: true };

function erroDoBanco(erro: PostgrestError): Estado {
  // As funções do banco já respondem em português quando a pessoa pode corrigir.
  if (erro.code === "22023" || erro.code === "P0002") return { erro: `${erro.message}.` };
  if (erro.code === "23503") return { erro: "A conta ou a categoria escolhida não vale mais. Atualize a página e confira." };
  return { erro: FALHOU };
}

// Lança (movimentoId vazio) ou edita uma entrada, transferência ou ajuste.
export async function salvarMovimento(movimentoId: string | null, _anterior: Estado, dados: FormData): Promise<Estado> {
  const lido = lerMovimento(dados);
  if ("erro" in lido) return { erro: lido.erro };

  const { supabase } = await exigirLoginCompleto();
  const { error } = await supabase.rpc("salvar_movimento", { movimento_id: movimentoId, ...lido.movimento });
  if (error) return erroDoBanco(error);
  refresh();
  return OK;
}

export async function excluirMovimento(movimentoId: string): Promise<Estado> {
  const { supabase } = await exigirLoginCompleto();
  const { error } = await supabase.rpc("excluir_movimento", { movimento_id: movimentoId });
  if (error) return erroDoBanco(error);
  refresh();
  return OK;
}
