import { describe, expect, it } from "vitest";
import { diaDoVencimento, lerAlcance, lerContaFixa, lerUltimoMes, venceuEsteMes, vencimentoNoMes } from "./ler";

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
        termina_em: null,
      },
      comecaNesteMes: false,
    });
  });

  it("lê a escolha de começar neste mês, que só vale quando é este", () => {
    expect(lerContaFixa(formulario({ ...aluguel, comeca: "este" }))).toMatchObject({ comecaNesteMes: true });
    expect(lerContaFixa(formulario({ ...aluguel, comeca: "proximo" }))).toMatchObject({ comecaNesteMes: false });
  });

  it("lê o último mês do campo de mês ou digitado", () => {
    expect(lerContaFixa(formulario({ ...aluguel, termina: "2027-12" }))).toMatchObject({ contaFixa: { termina_em: "2027-12-01" } });
    expect(lerUltimoMes("3/2028")).toBe("2028-03-01");
    expect(lerUltimoMes("")).toBeNull();
    expect(lerContaFixa(formulario({ ...aluguel, termina: "dezembro" }))).toEqual({
      erro: "Informe o último mês como 2027-12, ou deixe vazio.",
    });
  });

  it("na entrada, a forma é Pix, TED ou dinheiro, ou nenhuma", () => {
    const salario = { nome: "Salário", direcao: "entrada", valor: "5000", dia: "5", categoria: "sal", conta: "itau" };
    expect(lerContaFixa(formulario({ ...salario, forma: "ted" }))).toMatchObject({
      contaFixa: { direcao: "entrada", forma: "ted", conta_id: "itau" },
    });
    expect(lerContaFixa(formulario({ ...salario, forma: "" }))).toMatchObject({ contaFixa: { forma: null } });
    expect(lerContaFixa(formulario({ ...salario, forma: "credito" }))).toEqual({ erro: "Escolha a forma de recebimento." });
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

describe("lerAlcance", () => {
  it("aceita só os três alcances", () => {
    expect(lerAlcance(formulario({ alcance: "este_e_proximos" }))).toBe("este_e_proximos");
    expect(lerAlcance(formulario({ alcance: "sempre" }))).toBeNull();
    expect(lerAlcance(formulario({}))).toBeNull();
  });
});

describe("diaDoVencimento", () => {
  it("a prevista do dia 31 que caiu no último dia do mês volta a ser do dia 31", () => {
    expect(diaDoVencimento(31, "2027-04-30")).toBe(31);
    expect(diaDoVencimento(31, "2027-02-28")).toBe(31);
  });

  it("o dia mudado só naquele mês fica como está", () => {
    expect(diaDoVencimento(15, "2027-03-20")).toBe(20);
    expect(diaDoVencimento(31, "2027-04-29")).toBe(29);
  });
});

describe("venceuEsteMes", () => {
  it("diz se o vencimento deste mês já passou, e no dia ainda não", () => {
    expect(venceuEsteMes(5, "2027-01-10")).toBe(true);
    expect(venceuEsteMes(10, "2027-01-10")).toBe(false);
    expect(venceuEsteMes(15, "2027-01-10")).toBe(false);
  });

  it("o dia 31 vence no último dia dos meses curtos", () => {
    expect(vencimentoNoMes(31, "2027-02")).toBe("2027-02-28");
    expect(venceuEsteMes(31, "2027-02-28")).toBe(false);
    expect(venceuEsteMes(30, "2027-04-30")).toBe(false);
  });

  it("sem dia válido, não pergunta", () => {
    expect(venceuEsteMes(null, "2027-01-10")).toBe(false);
    expect(venceuEsteMes(0, "2027-01-10")).toBe(false);
    expect(venceuEsteMes(32, "2027-01-10")).toBe(false);
  });
});
