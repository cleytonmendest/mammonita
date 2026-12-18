import { describe, expect, it } from "vitest";
import { barraDoOrcamento, textoDoOrcamento, totaisDosSaldos } from "./contas";

// O formato de moeda usa espaço inseparável depois do R$.
const sem = (texto: string) => texto.replace(/\s/g, " ");

describe("barraDoOrcamento", () => {
  it("dentro do orçamento, a base é o orçamento", () => {
    expect(barraDoOrcamento({ gasto: 250, previsto: 500, orcamento: 1000 })).toEqual({
      gasto: 25,
      previsto: 50,
      limite: 100,
      passou: false,
    });
  });

  it("passando, a base é o total e o limite marca o orçamento", () => {
    expect(barraDoOrcamento({ gasto: 1500, previsto: 500, orcamento: 1000 })).toEqual({
      gasto: 75,
      previsto: 25,
      limite: 50,
      passou: true,
    });
  });

  it("sem orçamento não tem barra; estorno maior que o gasto não deixa a barra negativa", () => {
    expect(barraDoOrcamento({ gasto: 80, previsto: 0, orcamento: null })).toBeNull();
    expect(barraDoOrcamento({ gasto: -30, previsto: 0, orcamento: 100 })).toMatchObject({ gasto: 0, passou: false });
    expect(barraDoOrcamento({ gasto: 0, previsto: 0, orcamento: 0 })).toMatchObject({ gasto: 0, previsto: 0 });
  });
});

describe("textoDoOrcamento", () => {
  it("diz quanto falta, quanto passou ou que chegou no limite", () => {
    expect(sem(textoDoOrcamento({ gasto: 410, previsto: 0, orcamento: 1000 }))).toBe(
      "R$ 410,00 de R$ 1.000,00 · faltam R$ 590,00",
    );
    expect(sem(textoDoOrcamento({ gasto: 1200, previsto: 0, orcamento: 1000 }))).toBe(
      "R$ 1.200,00 de R$ 1.000,00 · passou R$ 200,00",
    );
    expect(sem(textoDoOrcamento({ gasto: 1000, previsto: 0, orcamento: 1000 }))).toBe(
      "R$ 1.000,00 de R$ 1.000,00 · no limite",
    );
  });

  it("mostra o previsto à parte, e só o gasto sem orçamento", () => {
    expect(sem(textoDoOrcamento({ gasto: 500, previsto: 2000, orcamento: 2000 }))).toBe(
      "R$ 500,00 de R$ 2.000,00 · faltam R$ 1.500,00 · R$ 2.000,00 previsto",
    );
    expect(sem(textoDoOrcamento({ gasto: 80, previsto: 0, orcamento: null }))).toBe("R$ 80,00 gastos");
  });
});

describe("totaisDosSaldos", () => {
  it("soma corrente e dinheiro em contas e deixa o benefício à parte", () => {
    expect(
      totaisDosSaldos([
        { tipo: "corrente", saldo: 5200 },
        { tipo: "dinheiro", saldo: 100.1 },
        { tipo: "corrente", saldo: 0.2 },
        { tipo: "beneficio", saldo: 560 },
      ]),
    ).toEqual({ emContas: 5300.3, beneficios: 560 });
  });
});
