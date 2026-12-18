import { lerDia, lerValor } from "@/lib/contas/valor";
import { lerForma, type Forma } from "@/lib/despesas/formas";

// Conta fixa de saída (aluguel, escola) ou de entrada (salário, benefícios).
export type Direcao = "saida" | "entrada";

export type ContaFixaLida = {
  nome: string;
  direcao: Direcao;
  valor_estimado: number;
  dia_vencimento: number;
  categoria_id: string;
  forma: Forma | null; // só na saída; na entrada, o banco tira do tipo da conta
  conta_id: string | null; // vazio = conta principal
  cartao_id: string | null; // só no crédito, no lugar da conta
  ativa: boolean;
};

function campo(dados: FormData, nome: string) {
  return String(dados.get(nome) ?? "").trim();
}

// Lê o formulário da conta fixa. O cadastro novo nasce ativo; a edição traz o
// seletor "ativa" (sim ou não).
export function lerContaFixa(dados: FormData): { contaFixa: ContaFixaLida } | { erro: string } {
  const nome = campo(dados, "nome");
  if (!nome) return { erro: "Informe o nome." };
  const direcao = campo(dados, "direcao");
  if (direcao !== "saida" && direcao !== "entrada") return { erro: "Escolha se é saída ou entrada." };
  const valor = lerValor(campo(dados, "valor"));
  if (valor === null || valor <= 0) return { erro: "Informe o valor estimado, como 1.234,56." };
  const dia = lerDia(campo(dados, "dia"));
  if (dia === null) return { erro: "Informe o dia do vencimento, de 1 a 31." };
  const categoria = campo(dados, "categoria");
  if (!categoria) return { erro: "Escolha a categoria." };

  let forma: Forma | null = null;
  if (direcao === "saida") {
    forma = lerForma(campo(dados, "forma"));
    if (!forma || forma === "nenhuma") return { erro: "Escolha a forma de pagamento." };
  }

  // O mesmo campo escolhe a conta ou, no crédito, o cartão.
  const escolhida = campo(dados, "conta") || null;
  return {
    contaFixa: {
      nome,
      direcao,
      valor_estimado: valor,
      dia_vencimento: dia,
      categoria_id: categoria,
      forma,
      conta_id: forma === "credito" ? null : escolhida,
      cartao_id: forma === "credito" ? escolhida : null,
      ativa: campo(dados, "ativa") !== "nao",
    },
  };
}
