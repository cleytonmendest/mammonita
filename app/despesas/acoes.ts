"use server";

import { refresh } from "next/cache";
import type { PostgrestError } from "@supabase/supabase-js";
import type { EstadoDoFormulario as Estado } from "@/app/_componentes/estado-do-formulario";
import { exigirLoginCompleto } from "@/lib/acesso/sessao";
import { lerValor } from "@/lib/contas/valor";
import { lerForma } from "@/lib/despesas/formas";

const FALHOU = "Não deu para salvar agora. Atualize a página e tente de novo.";
const OK: Estado = { erro: null, ok: true };
const DATA = /^\d{4}-\d{2}-\d{2}$/;

function campo(dados: FormData, nome: string) {
  return String(dados.get(nome) ?? "").trim();
}

function erroDoBanco(erro: PostgrestError, frases: Partial<Record<string, string>> = {}): Estado {
  // As funções do banco já respondem em português quando a pessoa pode corrigir.
  if (erro.code === "22023" || erro.code === "P0002") return { erro: `${erro.message}.` };
  return { erro: frases[erro.code] ?? FALHOU };
}

// Lança (despesaId vazio) ou edita uma despesa. Status, fatura e movimento
// saem da função salvar_despesa no banco, a partir da forma de pagamento.
export async function salvarDespesa(despesaId: string | null, _anterior: Estado, dados: FormData): Promise<Estado> {
  const valor = lerValor(campo(dados, "valor"));
  if (valor === null || valor <= 0) return { erro: "Informe o valor, como 1.234,56." };
  const dataCompra = campo(dados, "data_compra");
  if (!DATA.test(dataCompra)) return { erro: "Informe a data da compra." };
  const forma = lerForma(campo(dados, "forma"));
  if (!forma) return { erro: "Escolha a forma de pagamento." };

  // Boleto: vazio fica a pagar; marcado como pago, o dinheiro sai na data do pagamento.
  let pagoEm: string | null = null;
  if (forma === "boleto" && dados.get("pago") === "on") {
    pagoEm = campo(dados, "pago_em");
    if (!DATA.test(pagoEm)) return { erro: "Informe a data em que o boleto foi pago." };
  }
  const usaConta = forma !== "nenhuma" && (forma !== "boleto" || pagoEm !== null);

  const { supabase } = await exigirLoginCompleto();
  const { error } = await supabase.rpc("salvar_despesa", {
    despesa_id: despesaId,
    valor,
    data_compra: dataCompra,
    forma,
    conta_id: usaConta ? campo(dados, "conta") || null : null,
    categoria_id: campo(dados, "categoria") || null,
    descricao: campo(dados, "descricao") || null,
    estabelecimento: campo(dados, "estabelecimento") || null,
    pago_em: pagoEm,
  });
  if (error) {
    return erroDoBanco(error, {
      "23503": "A conta ou a categoria escolhida não serve para essa forma de pagamento. Atualize a página e confira.",
    });
  }
  refresh();
  return OK;
}

export async function excluirDespesa(despesaId: string): Promise<Estado> {
  const { supabase } = await exigirLoginCompleto();
  const { error } = await supabase.rpc("excluir_despesa", { despesa_id: despesaId });
  if (error) return erroDoBanco(error, { "23503": "Essa despesa tem um estorno ligado e não pode ser excluída." });
  refresh();
  return OK;
}

// Lança (estornoId vazio) ou edita o estorno de uma despesa (regra 22). O
// banco decide para onde ele vai: fatura no crédito, a conta nas outras formas.
export async function salvarEstorno(
  estornoId: string | null,
  despesaId: string | null,
  _anterior: Estado,
  dados: FormData,
): Promise<Estado> {
  const valor = lerValor(campo(dados, "valor"));
  if (valor === null || valor <= 0) return { erro: "Informe o valor do estorno, como 1.234,56." };
  const data = campo(dados, "data");
  if (!DATA.test(data)) return { erro: "Informe a data do estorno." };

  const { supabase } = await exigirLoginCompleto();
  const { error } = await supabase.rpc("salvar_estorno", {
    estorno_id: estornoId,
    despesa_id: despesaId,
    valor,
    data,
    descricao: campo(dados, "descricao") || null,
  });
  if (error) return erroDoBanco(error);
  refresh();
  return OK;
}
