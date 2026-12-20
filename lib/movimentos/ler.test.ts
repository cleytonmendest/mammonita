import { describe, expect, it } from "vitest";
import { lerMovimento } from "./ler";

function formulario(campos: Record<string, string>) {
  const dados = new FormData();
  for (const [nome, valor] of Object.entries(campos)) dados.set(nome, valor);
  return dados;
}

const base = { valor: "1.234,56", data: "2026-12-18", conta: "nubank", destino: "carteira", categoria: "salario" };

describe("lerMovimento", () => {
  it("entrada leva a categoria e a forma e deixa o destino de fora", () => {
    expect(lerMovimento(formulario({ ...base, tipo: "entrada", forma: "ted", descricao: " Empresa " }))).toEqual({
      movimento: {
        tipo: "entrada",
        valor: 1234.56,
        data: "2026-12-18",
        conta_id: "nubank",
        conta_destino_id: null,
        categoria_id: "salario",
        descricao: "Empresa",
        motivo: null,
        forma: "ted",
      },
    });
  });

  it("na entrada, a forma vazia é sem forma; nos outros tipos, a forma fica de fora", () => {
    expect(lerMovimento(formulario({ ...base, tipo: "entrada", forma: "" }))).toMatchObject({ movimento: { forma: null } });
    expect(lerMovimento(formulario({ ...base, tipo: "transferencia", forma: "pix" }))).toMatchObject({
      movimento: { forma: null },
    });
    expect(lerMovimento(formulario({ ...base, tipo: "entrada", forma: "debito" }))).toEqual({
      erro: "Escolha a forma de recebimento.",
    });
  });

  it("transferência leva o destino e deixa a categoria de fora", () => {
    const lido = lerMovimento(formulario({ ...base, tipo: "transferencia" }));
    expect(lido).toMatchObject({ movimento: { conta_destino_id: "carteira", categoria_id: null } });
  });

  it("ajuste que diminui o saldo vai negativo, com o motivo", () => {
    const lido = lerMovimento(formulario({ ...base, tipo: "ajuste", sentido: "diminui", motivo: "Tarifa" }));
    expect(lido).toMatchObject({ movimento: { valor: -1234.56, motivo: "Tarifa", categoria_id: null } });
    expect(lerMovimento(formulario({ ...base, tipo: "ajuste", sentido: "aumenta" }))).toMatchObject({
      movimento: { valor: 1234.56 },
    });
  });

  it("recusa valor negativo ou vazio, data inválida e tipo que não se lança à mão", () => {
    expect(lerMovimento(formulario({ ...base, tipo: "entrada", valor: "-10" }))).toEqual({
      erro: "Informe o valor, como 1.234,56.",
    });
    expect(lerMovimento(formulario({ ...base, tipo: "entrada", data: "18/12/2026" }))).toEqual({ erro: "Informe a data." });
    expect(lerMovimento(formulario({ ...base, tipo: "saida" }))).toEqual({ erro: "Escolha o tipo do movimento." });
    expect(lerMovimento(formulario({ ...base, tipo: "ajuste" }))).toEqual({
      erro: "Escolha se o ajuste aumenta ou diminui o saldo.",
    });
  });
});
