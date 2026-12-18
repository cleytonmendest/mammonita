"use server";

import { refresh } from "next/cache";
import type { EstadoDoFormulario as Estado } from "@/app/_componentes/estado-do-formulario";
import { exigirLoginCompleto } from "@/lib/acesso/sessao";

const FALHOU = "Não deu para desfazer agora. Atualize a página e tente de novo.";

// Desfaz a operação: cada registro volta ao "antes" (regra 34). O banco
// confere se é seguro e explica o que bloqueou.
export async function desfazerOperacao(historicoId: number): Promise<Estado> {
  const { supabase } = await exigirLoginCompleto();
  const { error } = await supabase.rpc("desfazer_operacao", { historico_id: historicoId });
  if (error) {
    return { erro: error.message.startsWith("Não dá para desfazer") ? error.message : FALHOU };
  }
  refresh();
  return { erro: null, ok: true };
}
