import { describe, expect, it } from "vitest";
import {
  barraDaProjecao,
  colunasDaProjecao,
  maiorAlivio,
  mesesDaProjecao,
  parcelamentosQueTerminam,
  parteDaSobra,
  projetar,
  quantidadesDoMes,
  semNadaPrevisto,
  type MesDaProjecao,
} from "./projecao";

const mes = (dados: Partial<MesDaProjecao> & { mes: string }): MesDaProjecao => ({
  entradas: 0,
  faturas: 0,
  contasFixas: 0,
  diaADia: 0,
  certo: 0,
  sobra: 0,
  ...dados,
});

describe("mesesDaProjecao", () => {
  it("começa no mês que vem e atravessa o ano", () => {
    expect(mesesDaProjecao("2026-12-19")).toEqual(["2027-01", "2027-02", "2027-03", "2027-04", "2027-05", "2027-06"]);
    expect(mesesDaProjecao("2026-01-31", 2)).toEqual(["2026-02", "2026-03"]);
  });
});

describe("projetar", () => {
  const meses = ["2027-01", "2027-02"];

  it("soma por mês as entradas e as saídas previstas e as faturas, e tira as saídas da entrada", () => {
    const resultado = projetar(
      meses,
      [
        { tipo: "entrada", valor: 3000, mes_conta_fixa: "2027-01-01" },
        { tipo: "entrada", valor: 500.1, mes_conta_fixa: "2027-01-01" },
        { tipo: "saida", valor: 200.2, mes_conta_fixa: "2027-01-01" },
        { tipo: "entrada", valor: 3000, mes_conta_fixa: "2027-02-01" },
      ],
      [
        { mes_referencia: "2027-01-01", total: 0.1 },
        { mes_referencia: "2027-01-01", total: 0.2 },
        { mes_referencia: "2027-02-01", total: 1200 },
      ],
    );
    expect(resultado).toEqual([
      { mes: "2027-01", entradas: 3500.1, faturas: 0.3, contasFixas: 200.2, diaADia: 0, certo: 3299.6, sobra: 3299.6 },
      { mes: "2027-02", entradas: 3000, faturas: 1200, contasFixas: 0, diaADia: 0, certo: 1800, sobra: 1800 },
    ]);
  });

  it("deixa de fora o que cai fora dos meses e mostra a falta quando a saída passa da entrada", () => {
    const resultado = projetar(
      meses,
      [
        { tipo: "saida", valor: 999, mes_conta_fixa: "2026-12-01" },
        { tipo: "saida", valor: 300, mes_conta_fixa: "2027-02-01" },
      ],
      [{ mes_referencia: "2027-03-01", total: 999 }],
    );
    expect(resultado[0]).toEqual({ mes: "2027-01", entradas: 0, faturas: 0, contasFixas: 0, diaADia: 0, certo: 0, sobra: 0 });
    expect(resultado[1].sobra).toBe(-300);
  });

  it("tira o dia a dia de cada mês da sobra, e o certo fica sem ele", () => {
    const resultado = projetar(
      meses,
      [{ tipo: "entrada", valor: 3000, mes_conta_fixa: "2027-01-01" }],
      [{ mes_referencia: "2027-01-01", total: 1200.1 }],
      (mes) => (mes === "2027-01" ? 250005 : 100),
    );
    expect(resultado[0]).toMatchObject({ diaADia: 2500.05, certo: 1799.9, sobra: -700.15 });
    expect(resultado[1]).toMatchObject({ diaADia: 1, certo: 0, sobra: -1 });
  });
});

describe("semNadaPrevisto", () => {
  it("só é verdade quando nenhum mês tem entrada, fatura ou conta fixa", () => {
    expect(semNadaPrevisto([mes({ mes: "2027-01" })])).toBe(true);
    expect(semNadaPrevisto([mes({ mes: "2027-01" }), mes({ mes: "2027-02", faturas: 10 })])).toBe(false);
  });
});

describe("barraDaProjecao", () => {
  it("divide a entrada em faturas, contas fixas, dia a dia e sobra", () => {
    expect(barraDaProjecao(mes({ mes: "2027-01", entradas: 1000, faturas: 300, contasFixas: 200, diaADia: 100 }))).toEqual({
      faturas: 30,
      contasFixas: 20,
      diaADia: 10,
      sobra: 40,
    });
  });

  it("quando a saída passa da entrada, a base é a saída e não sobra nada", () => {
    expect(barraDaProjecao(mes({ mes: "2027-01", entradas: 100, faturas: 100, contasFixas: 50, diaADia: 50 }))).toEqual({
      faturas: 50,
      contasFixas: 25,
      diaADia: 25,
      sobra: 0,
    });
  });

  it("mês vazio e fatura negativa não quebram a barra", () => {
    expect(barraDaProjecao(mes({ mes: "2027-01" }))).toEqual({ faturas: 0, contasFixas: 0, diaADia: 0, sobra: 0 });
    expect(barraDaProjecao(mes({ mes: "2027-01", entradas: 100, faturas: -20 }))).toEqual({
      faturas: 0,
      contasFixas: 0,
      diaADia: 0,
      sobra: 100,
    });
  });
});

describe("colunasDaProjecao", () => {
  it("a maior coluna ocupa a altura toda e as outras ficam na mesma escala", () => {
    const colunas = colunasDaProjecao([
      mes({ mes: "2027-01", entradas: 1000, faturas: 500, contasFixas: 100, diaADia: 200 }),
      mes({ mes: "2027-02", entradas: 500, faturas: 100 }),
    ]);
    expect(colunas[0]).toEqual({ mes: "2027-01", faturas: 50, contasFixas: 10, diaADia: 20, sobra: 20 });
    expect(colunas[1]).toEqual({ mes: "2027-02", faturas: 10, contasFixas: 0, diaADia: 0, sobra: 40 });
  });
});

describe("maiorAlivio", () => {
  it("acha a maior queda das faturas de um mês para o seguinte", () => {
    expect(
      maiorAlivio([
        mes({ mes: "2027-01", faturas: 2000 }),
        mes({ mes: "2027-02", faturas: 1900.1 }),
        mes({ mes: "2027-03", faturas: 800 }),
        mes({ mes: "2027-04", faturas: 900 }),
      ]),
    ).toEqual({ mes: "2027-03", anterior: "2027-02", queda: 1100.1 });
  });

  it("sem queda, não há alívio", () => {
    expect(maiorAlivio([mes({ mes: "2027-01", faturas: 100 }), mes({ mes: "2027-02", faturas: 100 })])).toBeNull();
  });
});

describe("parcelamentosQueTerminam", () => {
  it("lista uma vez cada compra cuja última parcela cai no mês", () => {
    const parcelas = [
      { parcelamento_id: "a", numero_parcela: 3, num_parcelas: 3, nome: "Loja A", mes: "2027-02-01" },
      { parcelamento_id: "a", numero_parcela: 3, num_parcelas: 3, nome: "Loja A", mes: "2027-02-01" },
      { parcelamento_id: "b", numero_parcela: 2, num_parcelas: 5, nome: "Loja B", mes: "2027-02-01" },
      { parcelamento_id: "c", numero_parcela: 4, num_parcelas: 4, nome: "Loja C", mes: "2027-03-01" },
    ];
    expect(parcelamentosQueTerminam(parcelas, "2027-02")).toEqual(["Loja A"]);
  });
});

describe("quantidadesDoMes", () => {
  it("conta as entradas fixas, as faturas e as contas fixas do mês", () => {
    const previstas = [
      { tipo: "entrada" as const, valor: 3000, mes_conta_fixa: "2027-01-01" },
      { tipo: "saida" as const, valor: 100, mes_conta_fixa: "2027-01-01" },
      { tipo: "saida" as const, valor: 50, mes_conta_fixa: "2027-01-01" },
      { tipo: "saida" as const, valor: 70, mes_conta_fixa: "2027-02-01" },
    ];
    const faturas = [
      { mes_referencia: "2027-01-01", total: 400 },
      { mes_referencia: "2027-02-01", total: 200 },
    ];
    expect(quantidadesDoMes("2027-01", previstas, faturas)).toEqual({ entradas: 1, faturas: 1, contasFixas: 2 });
  });
});

describe("parteDaSobra", () => {
  const mes = (entradas: number, sobra: number) => ({ mes: "2027-01", entradas, faturas: 0, contasFixas: 0, diaADia: 0, certo: sobra, sobra });

  it("dá a sobra em porcentagem das entradas fixas", () => {
    expect(parteDaSobra(mes(7000, 4000))).toBe(57);
    expect(parteDaSobra(mes(1000, -250))).toBe(-25);
  });

  it("sem entrada fixa, não há parte", () => {
    expect(parteDaSobra(mes(0, -300))).toBeNull();
  });
});
