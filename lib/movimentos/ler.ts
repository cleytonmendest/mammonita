import { lerValor } from "@/lib/contas/valor";
import { lerFormaDaEntrada, type FormaDaEntrada } from "@/lib/despesas/formas";
import { MAXIMO, textoLongo } from "@/lib/formularios/tamanho";

// Movimentos que se lançam à mão. Saída e estorno nascem da despesa.
export type TipoManual = "entrada" | "transferencia" | "ajuste";

export const TIPOS: { tipo: TipoManual; rotulo: string }[] = [
  { tipo: "entrada", rotulo: "Entrada" },
  { tipo: "transferencia", rotulo: "Transferência ou saque" },
  { tipo: "ajuste", rotulo: "Ajuste de saldo" },
];

export type MovimentoLido = {
  tipo: TipoManual;
  valor: number;
  data: string;
  conta_id: string | null;
  conta_destino_id: string | null;
  categoria_id: string | null;
  descricao: string | null;
  motivo: string | null;
  forma: FormaDaEntrada | null; // só na entrada, e opcional
};

const DATA = /^\d{4}-\d{2}-\d{2}$/;

function campo(dados: FormData, nome: string) {
  return String(dados.get(nome) ?? "").trim();
}

// Lê o formulário do movimento. O valor é sempre digitado positivo; no ajuste,
// o sentido escolhido dá o sinal (regra 31: positivo aumenta o saldo).
export function lerMovimento(dados: FormData): { movimento: MovimentoLido } | { erro: string } {
  const tipo = TIPOS.find((t) => t.tipo === campo(dados, "tipo"))?.tipo;
  if (!tipo) return { erro: "Escolha o tipo do movimento." };
  const valor = lerValor(campo(dados, "valor"));
  if (valor === null || valor <= 0) return { erro: "Informe o valor, como 1.234,56." };
  const data = campo(dados, "data");
  if (!DATA.test(data)) return { erro: "Informe a data." };

  let sinal = 1;
  if (tipo === "ajuste") {
    const sentido = campo(dados, "sentido");
    if (sentido !== "aumenta" && sentido !== "diminui") return { erro: "Escolha se o ajuste aumenta ou diminui o saldo." };
    if (sentido === "diminui") sinal = -1;
  }

  // Vazio é "sem forma"; o que não é Pix, TED ou dinheiro não vem do formulário.
  let forma: FormaDaEntrada | null = null;
  if (tipo === "entrada" && campo(dados, "forma")) {
    forma = lerFormaDaEntrada(campo(dados, "forma"));
    if (!forma) return { erro: "Escolha a forma de recebimento." };
  }

  const descricao = campo(dados, "descricao") || null;
  const motivo = tipo === "ajuste" ? campo(dados, "motivo") || null : null;
  const longo = textoLongo(["Descrição", descricao, MAXIMO.lancamento], ["Motivo", motivo, MAXIMO.longo]);
  if (longo) return { erro: longo };

  return {
    movimento: {
      tipo,
      valor: valor * sinal,
      data,
      conta_id: campo(dados, "conta") || null,
      conta_destino_id: tipo === "transferencia" ? campo(dados, "destino") || null : null,
      categoria_id: tipo === "entrada" ? campo(dados, "categoria") || null : null,
      descricao,
      motivo,
      forma,
    },
  };
}
