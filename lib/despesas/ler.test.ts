import { describe, expect, it } from "vitest";
import { lerDespesa } from "./ler";

function formulario(campos: Record<string, string>) {
  const dados = new FormData();
  for (const [nome, valor] of Object.entries(campos)) dados.set(nome, valor);
  return dados;
}

describe("lerDespesa", () => {
  it("lê os campos do formulário", () => {
    expect(
      lerDespesa(
        formulario({
          valor: "1.234,56",
          data_compra: "2026-12-18",
          forma: "debito",
          conta: "nubank",
          categoria: "mercado",
          descricao: " ",
          estabelecimento: " Padaria ",
        }),
      ),
    ).toEqual({
      despesa: {
        valor: 1234.56,
        data_compra: "2026-12-18",
        forma: "debito",
        conta_id: "nubank",
        cartao_id: null,
        categoria_id: "mercado",
        descricao: null,
        estabelecimento: "Padaria",
        pago_em: null,
      },
    });
  });

  it("recusa valor, data ou forma faltando", () => {
    expect(lerDespesa(formulario({ valor: "0", data_compra: "2026-12-18", forma: "pix" }))).toEqual({
      erro: "Informe o valor, como 1.234,56.",
    });
    expect(lerDespesa(formulario({ valor: "10", data_compra: "", forma: "pix" }))).toEqual({ erro: "Informe a data da compra." });
    expect(lerDespesa(formulario({ valor: "10", data_compra: "2026-12-18", forma: "x" }))).toEqual({
      erro: "Escolha a forma de pagamento.",
    });
  });

  it("boleto sem pagamento fica sem conta; pago, pede a data", () => {
    expect(lerDespesa(formulario({ valor: "10", data_compra: "2026-12-18", forma: "boleto", conta: "nubank" }))).toMatchObject({
      despesa: { conta_id: null, pago_em: null },
    });
    expect(lerDespesa(formulario({ valor: "10", data_compra: "2026-12-18", forma: "boleto", pago: "on" }))).toEqual({
      erro: "Informe a data em que o boleto foi pago.",
    });
    expect(
      lerDespesa(formulario({ valor: "10", data_compra: "2026-12-18", forma: "boleto", pago: "on", pago_em: "2026-12-19", conta: "nubank" })),
    ).toMatchObject({ despesa: { conta_id: "nubank", pago_em: "2026-12-19" } });
  });

  it("no crédito, o escolhido é o cartão, e a conta fica vazia", () => {
    expect(lerDespesa(formulario({ valor: "10", data_compra: "2026-12-18", forma: "credito", conta: "latam" }))).toMatchObject({
      despesa: { conta_id: null, cartao_id: "latam" },
    });
  });

  it("sem forma, a conta vem do banco (a principal)", () => {
    expect(lerDespesa(formulario({ valor: "10", data_compra: "2026-12-18", forma: "nenhuma", conta: "nubank" }))).toMatchObject({
      despesa: { conta_id: null },
    });
  });
});
