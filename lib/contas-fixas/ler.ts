import { lerDia, lerValor } from "@/lib/contas/valor";
import { lerForma, lerFormaDaEntrada, type Forma } from "@/lib/despesas/formas";
import { MAXIMO, textoLongo } from "@/lib/formularios/tamanho";

// Conta fixa de saída (aluguel, escola) ou de entrada (salário, benefícios).
export type Direcao = "saida" | "entrada";

export type ContaFixaLida = {
  nome: string;
  direcao: Direcao;
  valor_estimado: number;
  dia_vencimento: number;
  categoria_id: string;
  forma: Forma | null; // obrigatória na saída; na entrada, Pix, TED, dinheiro ou nenhuma
  conta_id: string | null; // vazio = conta principal
  cartao_id: string | null; // só no crédito, no lugar da conta
  ativa: boolean;
  termina_em: string | null; // o último mês, no dia 1º; vazio é sem fim
};

// Até onde vale mudar ou apagar a prevista de um mês, como no Google Agenda.
export type Alcance = "so_este" | "este_e_proximos" | "todos";
export const ALCANCES: { alcance: Alcance; rotulo: string }[] = [
  { alcance: "so_este", rotulo: "Só este mês" },
  { alcance: "este_e_proximos", rotulo: "Este e os próximos" },
  { alcance: "todos", rotulo: "Todos os meses" },
];

export function lerAlcance(dados: FormData): Alcance | null {
  const alcance = String(dados.get("alcance") ?? "");
  return ALCANCES.some((a) => a.alcance === alcance) ? (alcance as Alcance) : null;
}

// O campo de mês manda "2027-12"; digitado à mão, também vale "12/2027".
// Vazio é sem fim; undefined é um mês que não dá para ler.
export function lerUltimoMes(texto: string): string | null | undefined {
  if (!texto) return null;
  const iso = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(texto);
  if (iso) return `${iso[1]}-${iso[2]}-01`;
  const br = /^(0?[1-9]|1[0-2])\/(\d{4})$/.exec(texto);
  if (br) return `${br[2]}-${br[1].padStart(2, "0")}-01`;
  return undefined;
}

// A prevista do dia 31 cai no dia 30 em abril. No formulário, ela volta a ser
// do dia da conta fixa, para "todos os meses" não trocar 31 por 30.
export function diaDoVencimento(diaDaContaFixa: number, data: string): number {
  const [ano, mes, dia] = data.split("-").map(Number);
  const ultimo = new Date(Date.UTC(ano, mes, 0)).getUTCDate();
  return dia === Math.min(diaDaContaFixa, ultimo) ? diaDaContaFixa : dia;
}

// A data do vencimento da conta fixa num mês ("2027-01"): o dia 31 cai no
// último dia dos meses mais curtos, como no banco.
export function vencimentoNoMes(dia: number, mes: string): string {
  const [ano, numero] = mes.split("-").map(Number);
  const ultimo = new Date(Date.UTC(ano, numero, 0)).getUTCDate();
  return `${mes}-${String(Math.min(dia, ultimo)).padStart(2, "0")}`;
}

// Cadastrada depois do vencimento deste mês, a conta fixa pergunta se começa
// neste mês ou no próximo (issue #28). No dia do vencimento, ainda não venceu.
export function venceuEsteMes(dia: number | null, hoje: string): boolean {
  if (dia === null || !Number.isInteger(dia) || dia < 1 || dia > 31) return false;
  return vencimentoNoMes(dia, hoje.slice(0, 7)) < hoje;
}

function campo(dados: FormData, nome: string) {
  return String(dados.get(nome) ?? "").trim();
}

// Lê o formulário da conta fixa. O cadastro novo nasce ativo; a edição traz o
// seletor "ativa" (sim ou não). A prevista de um mês usa o mesmo formulário.
// Depois do vencimento, o cadastro diz se começa neste mês ("comeca": "este").
export function lerContaFixa(dados: FormData): { contaFixa: ContaFixaLida; comecaNesteMes: boolean } | { erro: string } {
  const nome = campo(dados, "nome");
  if (!nome) return { erro: "Informe o nome." };
  const longo = textoLongo(["Nome", nome, MAXIMO.nome]);
  if (longo) return { erro: longo };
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
  } else if (campo(dados, "forma")) {
    // Vazio é "sem forma".
    forma = lerFormaDaEntrada(campo(dados, "forma"));
    if (!forma) return { erro: "Escolha a forma de recebimento." };
  }

  const termina = lerUltimoMes(campo(dados, "termina"));
  if (termina === undefined) return { erro: "Informe o último mês como 2027-12, ou deixe vazio." };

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
      termina_em: termina,
    },
    comecaNesteMes: campo(dados, "comeca") === "este",
  };
}
