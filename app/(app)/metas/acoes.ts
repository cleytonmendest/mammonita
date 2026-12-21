"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import type { PostgrestError } from "@supabase/supabase-js";
import type { EstadoDoFormulario as Estado } from "@/app/_componentes/estado-do-formulario";
import { exigirLoginCompleto } from "@/lib/acesso/sessao";
import { hojeEmSaoPaulo } from "@/lib/datas/mes";
import { lerLancamento, lerMeta, type TipoNaMeta } from "@/lib/metas/ler";

const FALHOU = "Não deu para salvar agora. Atualize a página e tente de novo.";
const OK: Estado = { erro: null, ok: true };

function erroDoBanco(erro: PostgrestError): Estado {
  // As funções do banco já respondem em português quando a pessoa pode corrigir.
  if (erro.code === "22023" || erro.code === "P0002") return { erro: `${erro.message}.` };
  if (erro.code === "23503") return { erro: "A conta escolhida não vale mais. Atualize a página e confira." };
  return { erro: FALHOU };
}

// Cria (sem `metaId`) ou edita a meta: nome, alvo, prazo e descrição.
export async function salvarMeta(metaId: string | null, _anterior: Estado, dados: FormData): Promise<Estado> {
  const lido = lerMeta(dados);
  if ("erro" in lido) return { erro: lido.erro };

  const { supabase } = await exigirLoginCompleto();
  const { data, error } = metaId
    ? await supabase.from("meta").update(lido.meta).eq("id", metaId).select("id")
    : await supabase.from("meta").insert(lido.meta).select("id");
  if (error) return { erro: FALHOU };
  if (data.length === 0) return { erro: "Essa meta não existe mais. Atualize a página." };
  if (!metaId) redirect("/metas");
  refresh();
  return OK;
}

// Guarda, tira ou ajusta (sem `movimentoId`), ou edita um desses lançamentos.
export async function lancarNaMeta(
  metaId: string,
  tipo: TipoNaMeta,
  movimentoId: string | null,
  _anterior: Estado,
  dados: FormData,
): Promise<Estado> {
  const lido = lerLancamento(tipo, dados);
  if ("erro" in lido) return { erro: lido.erro };

  const { supabase } = await exigirLoginCompleto();
  const { error } = await supabase.rpc("salvar_movimento_da_meta", {
    movimento_id: movimentoId,
    meta_id: metaId,
    ...lido.lancamento,
  });
  if (error) return erroDoBanco(error);
  refresh();
  return OK;
}

// Concluir só grava o dia: o dinheiro fica na meta até ser tirado. Reabrir apaga o dia.
export async function concluirMeta(metaId: string, concluir: boolean): Promise<Estado> {
  const { supabase } = await exigirLoginCompleto();
  const { data, error } = await supabase
    .from("meta")
    .update({ concluida_em: concluir ? hojeEmSaoPaulo() : null })
    .eq("id", metaId)
    .select("id");
  if (error) return { erro: FALHOU };
  if (data.length === 0) return { erro: "Essa meta não existe mais. Atualize a página." };
  refresh();
  return OK;
}

// Só a meta que nunca teve lançamento se exclui; a outra se conclui.
export async function excluirMeta(metaId: string): Promise<Estado> {
  const { supabase } = await exigirLoginCompleto();
  const { error } = await supabase.rpc("excluir_meta", { meta_id: metaId });
  if (error) return erroDoBanco(error);
  refresh();
  return OK;
}
