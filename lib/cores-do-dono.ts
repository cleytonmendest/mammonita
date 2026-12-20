import type { SupabaseClient } from "@supabase/supabase-js";
import { corDoNome, ehCor, type Cor, type Tom } from "@/lib/cores";

export type CoresDoDono = {
  // Pelo id: o mesmo nome pode existir em gasto e em entrada. Sem categoria é cinza.
  categoria: (id: string | null | undefined) => Tom;
  conta: (nome: string) => Cor;
  cartao: (nome: string) => Cor;
};

type Linha = { id?: string; nome: string; cor: string };

function porChave(linhas: Linha[] | null, chave: "id" | "nome") {
  const cores = new Map<string, Cor>();
  for (const linha of linhas ?? []) {
    const valor = linha[chave];
    if (valor && ehCor(linha.cor)) cores.set(valor, linha.cor);
  }
  return cores;
}

// A cor que cada categoria, conta e cartão guarda. Se a leitura falhar, cai
// na cor do nome: a cor não vale derrubar a tela.
export async function coresDoDono(supabase: SupabaseClient): Promise<CoresDoDono> {
  const [categorias, contas, cartoes] = await Promise.all([
    supabase.from("categoria").select("id, nome, cor").returns<Linha[]>(),
    supabase.from("conta").select("nome, cor").returns<Linha[]>(),
    supabase.from("cartao").select("nome, cor").returns<Linha[]>(),
  ]);
  const daCategoria = porChave(categorias.data, "id");
  const daConta = porChave(contas.data, "nome");
  const doCartao = porChave(cartoes.data, "nome");

  return {
    categoria: (id) => (id ? (daCategoria.get(id) ?? corDoNome(id)) : "neutro"),
    conta: (nome) => daConta.get(nome) ?? corDoNome(nome),
    cartao: (nome) => doCartao.get(nome) ?? corDoNome(nome),
  };
}
