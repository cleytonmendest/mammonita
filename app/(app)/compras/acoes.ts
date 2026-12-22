"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import type { PostgrestError } from "@supabase/supabase-js";
import type { EstadoDoFormulario as Estado } from "@/app/_componentes/estado-do-formulario";
import { exigirLoginCompleto } from "@/lib/acesso/sessao";
import { lerCompra } from "@/lib/compras/ler";

const FALHOU = "Não deu para salvar agora. Atualize a página e tente de novo.";
const SUMIU = "Esse item não está mais na lista. Atualize a página.";
const OK: Estado = { erro: null, ok: true };
const DATA = /^\d{4}-\d{2}-\d{2}$/;

function erroDoBanco(erro: PostgrestError): Estado {
  // O banco já responde em português quando a pessoa pode corrigir.
  if (erro.code === "22023" || erro.code === "P0002") return { erro: `${erro.message}.` };
  if (erro.code === "23505") return { erro: "Esse lançamento já está ligado a outro item da lista." };
  if (erro.code === "23503") return { erro: "A categoria, a meta ou o lançamento escolhido não vale mais. Atualize a página." };
  return { erro: FALHOU };
}

// Cria (sem `compraId`) ou edita um item da lista.
export async function salvarCompra(compraId: string | null, _anterior: Estado, dados: FormData): Promise<Estado> {
  const lido = lerCompra(dados);
  if ("erro" in lido) return { erro: lido.erro };

  const { supabase } = await exigirLoginCompleto();
  const { data, error } = compraId
    ? await supabase.from("compra_planejada").update(lido.compra).eq("id", compraId).select("id")
    : await supabase.from("compra_planejada").insert(lido.compra).select("id");
  if (error) return erroDoBanco(error);
  if (data.length === 0) return { erro: SUMIU };
  if (!compraId) redirect("/compras");
  refresh();
  return OK;
}

// Comprei: liga ao lançamento da compra (o dia vem dele) ou, sem lançamento,
// só marca o dia. O item sai da lista.
export async function marcarComprada(compraId: string, _anterior: Estado, dados: FormData): Promise<Estado> {
  const lancamento = String(dados.get("lancamento") ?? "");
  const dia = String(dados.get("dia") ?? "").trim();
  if (!lancamento) return { erro: "Escolha o lançamento da compra, ou marque que comprou sem lançar." };
  const semLancamento = lancamento === "nenhum";
  if (semLancamento && !DATA.test(dia)) return { erro: "Informe o dia da compra." };

  const { supabase } = await exigirLoginCompleto();
  const { data, error } = await supabase
    .from("compra_planejada")
    .update(semLancamento ? { movimento_id: null, comprada_em: dia } : { movimento_id: lancamento, comprada_em: null })
    .eq("id", compraId)
    .select("id");
  if (error) return erroDoBanco(error);
  if (data.length === 0) return { erro: SUMIU };
  refresh();
  return OK;
}

// Desfaz o "comprei": o item volta para a lista, e o lançamento continua onde está.
export async function voltarParaALista(compraId: string): Promise<Estado> {
  const { supabase } = await exigirLoginCompleto();
  const { data, error } = await supabase
    .from("compra_planejada")
    .update({ movimento_id: null, comprada_em: null })
    .eq("id", compraId)
    .select("id");
  if (error) return erroDoBanco(error);
  if (data.length === 0) return { erro: SUMIU };
  refresh();
  return OK;
}

// Cria a meta com o nome, o preço e o prazo do item, e liga os dois.
export async function juntarNumaMeta(compraId: string): Promise<Estado> {
  const { supabase } = await exigirLoginCompleto();
  const { error } = await supabase.rpc("juntar_numa_meta", { compra_id: compraId });
  if (error) return erroDoBanco(error);
  refresh();
  return OK;
}

export async function excluirCompra(compraId: string): Promise<Estado> {
  const { supabase } = await exigirLoginCompleto();
  const { data, error } = await supabase.from("compra_planejada").delete().eq("id", compraId).select("id");
  if (error) return erroDoBanco(error);
  if (data.length === 0) return { erro: SUMIU };
  refresh();
  return OK;
}
