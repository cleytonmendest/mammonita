import { lerValor } from "@/lib/contas/valor";
import { lerForma, type Forma } from "@/lib/despesas/formas";
import { MAXIMO, textoLongo } from "@/lib/formularios/tamanho";

// Os campos do formulário de despesa, conferidos antes de ir ao banco. Usado
// em Despesas e na caixa de entrada. Função pura, testada em ler.test.ts.

export type DespesaLida = {
  valor: number;
  data_compra: string;
  forma: Forma;
  conta_id: string | null;
  cartao_id: string | null; // no crédito, o cartão vai aqui e a conta fica vazia
  categoria_id: string | null;
  descricao: string | null;
  estabelecimento: string | null;
  pago_em: string | null;
};

const DATA = /^\d{4}-\d{2}-\d{2}$/;

function campo(dados: FormData, nome: string) {
  return String(dados.get(nome) ?? "").trim();
}

export function lerDespesa(dados: FormData): { erro: string } | { despesa: DespesaLida } {
  const valor = lerValor(campo(dados, "valor"));
  if (valor === null || valor <= 0) return { erro: "Informe o valor, como 1.234,56." };
  const dataCompra = campo(dados, "data_compra");
  if (!DATA.test(dataCompra)) return { erro: "Informe a data da compra." };
  const forma = lerForma(campo(dados, "forma"));
  if (!forma) return { erro: "Escolha a forma de pagamento." };

  const descricao = campo(dados, "descricao") || null;
  const estabelecimento = campo(dados, "estabelecimento") || null;
  const longo = textoLongo(
    ["Descrição", descricao, MAXIMO.lancamento],
    ["Estabelecimento", estabelecimento, MAXIMO.lancamento],
  );
  if (longo) return { erro: longo };

  // Boleto: vazio fica a pagar; marcado como pago, o dinheiro sai na data do pagamento.
  let pagoEm: string | null = null;
  if (forma === "boleto" && dados.get("pago") === "on") {
    pagoEm = campo(dados, "pago_em");
    if (!DATA.test(pagoEm)) return { erro: "Informe a data em que o boleto foi pago." };
  }
  const usaConta = forma !== "nenhuma" && (forma !== "boleto" || pagoEm !== null);
  // O mesmo campo escolhe a conta ou, no crédito, o cartão.
  const escolhida = usaConta ? campo(dados, "conta") || null : null;

  return {
    despesa: {
      valor,
      data_compra: dataCompra,
      forma,
      conta_id: forma === "credito" ? null : escolhida,
      cartao_id: forma === "credito" ? escolhida : null,
      categoria_id: campo(dados, "categoria") || null,
      descricao,
      estabelecimento,
      pago_em: pagoEm,
    },
  };
}
