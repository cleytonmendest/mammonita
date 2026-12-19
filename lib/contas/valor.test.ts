import { describe, expect, it } from "vitest";
import { formatarValor, lerDia, lerFinais, lerValor, valorParaDigitar } from "./valor";

describe("lerValor", () => {
  it("lê o formato brasileiro, com milhar e centavos", () => {
    expect(lerValor("1.234,56")).toBe(1234.56);
    expect(lerValor("1.234.567,8")).toBe(1234567.8);
    expect(lerValor("10,5")).toBe(10.5);
  });

  it("aceita R$, espaços e valor negativo", () => {
    expect(lerValor("R$ 1.500,00")).toBe(1500);
    expect(lerValor(" -50 ")).toBe(-50);
    expect(lerValor("R$ -10,90")).toBe(-10.9);
  });

  it("sem vírgula, ponto a cada três dígitos é milhar", () => {
    expect(lerValor("1.234")).toBe(1234);
    expect(lerValor("12.50")).toBe(12.5);
    expect(lerValor("0")).toBe(0);
  });

  it("recusa o que não é valor em reais", () => {
    expect(lerValor("")).toBeNull();
    expect(lerValor("abc")).toBeNull();
    expect(lerValor("1,234")).toBeNull();
    expect(lerValor("1,2,3")).toBeNull();
    expect(lerValor("10,")).toBeNull();
  });
});

describe("lerDia", () => {
  it("aceita de 1 a 31", () => {
    expect(lerDia("1")).toBe(1);
    expect(lerDia("31")).toBe(31);
  });

  it("recusa vazio, zero, 32 e fração", () => {
    expect(lerDia("")).toBeNull();
    expect(lerDia("0")).toBeNull();
    expect(lerDia("32")).toBeNull();
    expect(lerDia("5.5")).toBeNull();
  });
});

describe("formatarValor", () => {
  // O Intl separa "R$" do número com espaço não separável.
  const texto = (valor: number) => formatarValor(valor).replace(/\u00a0/g, " ");

  it("mostra em reais, com milhar e duas casas", () => {
    expect(texto(1234.5)).toBe("R$ 1.234,50");
    expect(texto(0)).toBe("R$ 0,00");
    expect(texto(1200)).toBe("R$ 1.200,00");
  });

  it("lê de volta o que mostra", () => {
    expect(lerValor(formatarValor(98765.43))).toBe(98765.43);
  });
});

describe("lerFinais", () => {
  it("lê os finais separados por vírgula, espaço ou ponto e vírgula, sem repetir", () => {
    expect(lerFinais("1234, 5678")).toEqual(["1234", "5678"]);
    expect(lerFinais(" 1234 5678;9012 ")).toEqual(["1234", "5678", "9012"]);
    expect(lerFinais("1234,1234")).toEqual(["1234"]);
  });

  it("campo vazio é um cartão sem finais", () => {
    expect(lerFinais("")).toEqual([]);
    expect(lerFinais("  ")).toEqual([]);
  });

  it("recusa final que não tem 4 dígitos", () => {
    expect(lerFinais("123")).toBeNull();
    expect(lerFinais("12345")).toBeNull();
    expect(lerFinais("1234, 12a4")).toBeNull();
    expect(lerFinais("1234-5678")).toBeNull();
  });
});

describe("valorParaDigitar", () => {
  it("volta o valor guardado para o formato digitado, que lerValor entende", () => {
    expect(valorParaDigitar(1234.5)).toBe("1.234,50");
    expect(valorParaDigitar(30)).toBe("30,00");
    expect(lerValor(valorParaDigitar(98765.43))).toBe(98765.43);
  });
});
