import { describe, expect, it } from "vitest";
import { dividir, lerParcelas, resumoDasParcelas } from "./parcelas";

describe("lerParcelas", () => {
  it("vazio é à vista", () => {
    expect(lerParcelas("")).toBe(1);
    expect(lerParcelas("  ")).toBe(1);
  });

  it("aceita de 1 a 99, com ou sem o x", () => {
    expect(lerParcelas("1")).toBe(1);
    expect(lerParcelas("12")).toBe(12);
    expect(lerParcelas("10x")).toBe(10);
    expect(lerParcelas("99")).toBe(99);
  });

  it("recusa zero, mais de 99 e o que não é número inteiro", () => {
    expect(lerParcelas("0")).toBeNull();
    expect(lerParcelas("100")).toBeNull();
    expect(lerParcelas("2,5")).toBeNull();
    expect(lerParcelas("-3")).toBeNull();
    expect(lerParcelas("seis")).toBeNull();
  });
});

describe("dividir", () => {
  it("divide em partes iguais", () => {
    expect(dividir(600, 6)).toEqual([100, 100, 100, 100, 100, 100]);
  });

  it("põe os centavos que sobram na 1ª parcela", () => {
    expect(dividir(100, 3)).toEqual([33.34, 33.33, 33.33]);
    expect(dividir(10.01, 2)).toEqual([5.01, 5]);
  });

  it("soma sempre o total", () => {
    const parcelas = dividir(1234.57, 7);
    expect(Math.round(parcelas.reduce((s, v) => s + v, 0) * 100)).toBe(123457);
  });
});

describe("resumoDasParcelas", () => {
  it("parcelas iguais", () => {
    expect(resumoDasParcelas([100, 100, 100])).toMatch(/^em 3x de R\$\s100,00$/);
  });

  it("1ª com os centavos que sobraram", () => {
    expect(resumoDasParcelas([33.34, 33.33, 33.33])).toMatch(/^em 3x de R\$\s33,33 \(a 1ª de R\$\s33,34\)$/);
  });

  it("parcelas ajustadas uma a uma", () => {
    expect(resumoDasParcelas([105, 110, 100])).toBe("em 3x");
  });
});
