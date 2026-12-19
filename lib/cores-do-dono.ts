import type { SupabaseClient } from "@supabase/supabase-js";
import { corDoNome, coresSemRepetir, type Cor } from "@/lib/cores";

export type CoresDoDono = Record<"categoria" | "conta" | "cartao", (nome: string) => Cor>;

type Nomes = { data: { nome: string }[] | null };

// As cores de categorias, contas e cartões, sem repetir dentro de cada lista.
// Lê as listas inteiras, para a mesma coisa ter a mesma cor em toda tela. Se a
// leitura falhar, cai na cor do nome: a cor não vale derrubar a tela.
export async function coresDoDono(supabase: SupabaseClient): Promise<CoresDoDono> {
  const [categorias, contas, cartoes] = await Promise.all([
    supabase.from("categoria").select("nome").eq("tipo", "gasto"),
    supabase.from("conta").select("nome"),
    supabase.from("cartao").select("nome"),
  ]);
  const lista = ({ data }: Nomes, extras: string[] = []) => {
    const cores = coresSemRepetir([...(data ?? []).map((l) => l.nome), ...extras]);
    return (nome: string) => cores.get(nome) ?? corDoNome(nome);
  };
  return { categoria: lista(categorias, ["Sem categoria"]), conta: lista(contas), cartao: lista(cartoes) };
}
