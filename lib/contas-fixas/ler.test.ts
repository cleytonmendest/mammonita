import { describe, expect, it } from "vitest";
import { lerContaFixa } from "./ler";

function formulario(campos: Record<string, string>) {
  const dados = new FormData();
  for (const [nome, valor] of Object.entries(campos)) dados.set(nome, valor);
  return dados;
}

const aluguel = { nome: " Aluguel ", direcao: "saida", valor: "2.000,00", dia: "15", categoria: "casa", forma: "boleto" };

describe("lerContaFixa", () => {
  it("lê a saída, com a conta vazia sendo a principal", () => {
    expect(lerContaFixa(formulario(aluguel))).toEqual({
      contaFixa: {
        nome: "Aluguel",
        direcao: "saida",
        valor_estimado: 2000,
        dia_vencimento: 15,
        categoria_id: "casa",
        forma: "boleto",
        conta_id: null,
        cartao_id: null,
        ativa: true,
      },
    });
  });

  it("na entrada, não manda forma: o banco tira do tipo da conta", () => {
    const lido = lerContaFixa(
      formulario({ nome: "Salário", direcao: "entrada", valor: "5000", dia: "5", categoria: "sal", forma: "credito", conta: "itau" }),
    );
    expect(lido).toMatchObject({ contaFixa: { direcao: "entrada", forma: null, conta_id: "itau" } });
  });

  it("no crédito, o escolhido é o cartão, e a conta fica vazia", () => {
    expect(lerContaFixa(formulario({ ...aluguel, forma: "credito", conta: "latam" }))).toMatchObject({
      contaFixa: { forma: "credito", conta_id: null, cartao_id: "latam" },
    });
  });

  it("desativa só quando o seletor diz não", () => {
    expect(lerContaFixa(formulario({ ...aluguel, ativa: "nao" }))).toMatchObject({ contaFixa: { ativa: false } });
    expect(lerContaFixa(formulario({ ...aluguel, ativa: "sim" }))).toMatchObject({ contaFixa: { ativa: true } });
  });

  it("recusa o que falta ou não serve", () => {
    expect(lerContaFixa(formulario({ ...aluguel, nome: "  " }))).toEqual({ erro: "Informe o nome." });
    expect(lerContaFixa(formulario({ ...aluguel, direcao: "" }))).toEqual({ erro: "Escolha se é saída ou entrada." });
    expect(lerContaFixa(formulario({ ...aluguel, valor: "0" }))).toEqual({ erro: "Informe o valor estimado, como 1.234,56." });
    expect(lerContaFixa(formulario({ ...aluguel, dia: "32" }))).toEqual({ erro: "Informe o dia do vencimento, de 1 a 31." });
    expect(lerContaFixa(formulario({ ...aluguel, categoria: "" }))).toEqual({ erro: "Escolha a categoria." });
    expect(lerContaFixa(formulario({ ...aluguel, forma: "nenhuma" }))).toEqual({ erro: "Escolha a forma de pagamento." });
  });
});
