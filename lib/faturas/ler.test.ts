import { describe, expect, it } from "vitest";
import { lerDatas, lerPagamento } from "./ler";

function formulario(campos: Record<string, string>) {
  const dados = new FormData();
  for (const [nome, valor] of Object.entries(campos)) dados.set(nome, valor);
  return dados;
}

describe("lerPagamento", () => {
  it("lê a conta e a data", () => {
    expect(lerPagamento(formulario({ conta: "c1", data: "2027-01-05" }))).toEqual({
      pagamento: { conta_id: "c1", data: "2027-01-05" },
    });
  });

  it("pede a conta e a data", () => {
    expect(lerPagamento(formulario({ data: "2027-01-05" }))).toEqual({ erro: "Escolha a conta que pagou." });
    expect(lerPagamento(formulario({ conta: "c1", data: "05/01/2027" }))).toEqual({
      erro: "Informe a data do pagamento.",
    });
  });
});

describe("lerDatas", () => {
  it("lê o fechamento e o vencimento", () => {
    expect(lerDatas(formulario({ fechamento: "2026-12-26", vencimento: "2027-01-06" }))).toEqual({
      datas: { data_fechamento: "2026-12-26", vencimento: "2027-01-06" },
    });
  });

  it("o vencimento vem depois do fechamento", () => {
    expect(lerDatas(formulario({ fechamento: "2026-12-26", vencimento: "2026-12-26" }))).toEqual({
      erro: "O vencimento precisa ser depois do fechamento.",
    });
    expect(lerDatas(formulario({ vencimento: "2027-01-06" }))).toEqual({ erro: "Informe a data de fechamento." });
  });
});
