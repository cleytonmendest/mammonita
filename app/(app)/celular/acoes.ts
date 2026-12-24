"use server";

import { refresh } from "next/cache";
import { exigirLoginCompleto } from "@/lib/acesso/sessao";
import { linkDePareamento } from "@/lib/celular/link";
import { MAXIMO, textoLongo } from "@/lib/formularios/tamanho";
import { ambienteSupabase } from "@/lib/supabase/ambiente";

export type EstadoDoPareamento = { erro: string | null; pareado?: { nome: string; link: string } };
export type EstadoDaRevogacao = { erro: string | null };

export async function parearCelular(
  _anterior: EstadoDoPareamento,
  formData: FormData,
): Promise<EstadoDoPareamento> {
  const nome = String(formData.get("nome") ?? "").trim();
  if (!nome) return { erro: "Dê um nome ao celular." };
  const longo = textoLongo(["Nome", nome, MAXIMO.cadastro]);
  if (longo) return { erro: longo };

  const { supabase } = await exigirLoginCompleto();
  // O banco gera o token, guarda só o hash e devolve o token uma única vez.
  const { data: token, error } = await supabase.rpc("parear_celular", { nome });
  if (error || typeof token !== "string") {
    return { erro: "Não deu para parear agora. Tente de novo." };
  }

  const { url, chave } = ambienteSupabase();
  refresh();
  return { erro: null, pareado: { nome, link: linkDePareamento({ url, chave, token }) } };
}

export async function revogarCelular(
  _anterior: EstadoDaRevogacao,
  formData: FormData,
): Promise<EstadoDaRevogacao> {
  const id = String(formData.get("id") ?? "");
  const { supabase } = await exigirLoginCompleto();
  const { error } = await supabase.rpc("revogar_celular", { id });
  if (error) return { erro: "Não deu para revogar. Atualize a página e tente de novo." };
  refresh();
  return { erro: null };
}
