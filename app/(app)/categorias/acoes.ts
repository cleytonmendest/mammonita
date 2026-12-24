"use server";

import { refresh } from "next/cache";
import type { EstadoDoFormulario as Estado } from "@/app/_componentes/estado-do-formulario";
import { exigirLoginCompleto } from "@/lib/acesso/sessao";
import { lerValor } from "@/lib/contas/valor";
import { lerCor, type Cor } from "@/lib/cores";
import { MAXIMO, textoLongo } from "@/lib/formularios/tamanho";

const FALHOU = "Não deu para salvar agora. Atualize a página e tente de novo.";
const OK: Estado = { erro: null, ok: true };
const NOME_REPETIDO = "Já existe uma categoria desse tipo com esse nome.";
const COR_INVALIDA = "Escolha uma das cores.";

function campo(dados: FormData, nome: string) {
  return String(dados.get(nome) ?? "").trim();
}

// Orçamento mensal: vazio é "sem orçamento".
function lerOrcamento(dados: FormData): { valor: number | null } | { erro: string } {
  const texto = campo(dados, "orcamento_mensal");
  if (!texto) return { valor: null };
  const valor = lerValor(texto);
  if (valor === null) return { erro: "Orçamento inválido. Escreva como 1.234,56." };
  if (valor < 0) return { erro: "O orçamento não pode ser negativo." };
  return { valor };
}

export async function criarCategoria(_anterior: Estado, dados: FormData): Promise<Estado> {
  const nome = campo(dados, "nome");
  const tipo = (["gasto", "entrada"] as const).find((t) => t === campo(dados, "tipo"));
  if (!tipo) return { erro: "Escolha se é categoria de gasto ou de entrada." };
  if (!nome) return { erro: "Dê um nome à categoria." };
  const longo = textoLongo(["Nome", nome, MAXIMO.cadastro]);
  if (longo) return { erro: longo };

  // Orçamento é só de gasto (regra 21: entradas têm categorias próprias).
  let orcamento: number | null = null;
  if (tipo === "gasto") {
    const lido = lerOrcamento(dados);
    if ("erro" in lido) return { erro: lido.erro };
    orcamento = lido.valor;
  }
  const cor = lerCor(campo(dados, "cor"));
  if (cor === undefined) return { erro: COR_INVALIDA };

  const { supabase } = await exigirLoginCompleto();
  const { error } = await supabase
    .from("categoria")
    .insert({ nome, tipo, orcamento_mensal: orcamento, ...(cor && { cor }) });
  if (error) return { erro: error.code === "23505" ? NOME_REPETIDO : FALHOU };
  refresh();
  return OK;
}

// O tipo não muda depois de criada: despesas e entradas já ligadas a ela
// dependem dele, e o banco recusaria a troca.
export async function editarCategoria(
  categoriaId: string,
  tipo: "gasto" | "entrada",
  _anterior: Estado,
  dados: FormData,
): Promise<Estado> {
  const nome = campo(dados, "nome");
  if (!nome) return { erro: "Dê um nome à categoria." };
  const longo = textoLongo(["Nome", nome, MAXIMO.cadastro]);
  if (longo) return { erro: longo };

  const cor = lerCor(campo(dados, "cor"));
  if (cor === undefined) return { erro: COR_INVALIDA };

  const mudancas: { nome: string; orcamento_mensal?: number | null; cor?: Cor } = { nome, ...(cor && { cor }) };
  if (tipo === "gasto") {
    const lido = lerOrcamento(dados);
    if ("erro" in lido) return { erro: lido.erro };
    mudancas.orcamento_mensal = lido.valor;
  }

  const { supabase } = await exigirLoginCompleto();
  const { data, error } = await supabase.from("categoria").update(mudancas).eq("id", categoriaId).select("id");
  if (error) return { erro: error.code === "23505" ? NOME_REPETIDO : FALHOU };
  if (data.length === 0) return { erro: "Essa categoria já não existe. Atualize a página." };
  refresh();
  return OK;
}

export async function excluirCategoria(categoriaId: string): Promise<Estado> {
  const { supabase } = await exigirLoginCompleto();
  const { data, error } = await supabase.from("categoria").delete().eq("id", categoriaId).select("id");
  if (error) {
    return {
      erro:
        error.code === "23503"
          ? "Essa categoria já está em lançamentos ou contas fixas e não pode ser excluída. Dá para renomear."
          : FALHOU,
    };
  }
  if (data.length === 0) return { erro: "Essa categoria já não existe. Atualize a página." };
  refresh();
  return OK;
}
