import { describe, expect, it } from "vitest";
import { deAte, diaADiaDoMes, estimarDiaADia, mesesDaMedia, textoDaBase, type GastoDoDiaADia } from "./dia-a-dia";

const HOJE = "2026-12-21";

describe("meses da média do dia a dia", () => {
  const gastos = (primeiro: string): GastoDoDiaADia[] => [{ mes: primeiro, categoria_id: "mercado", gasto: 100 }];

  it("ignora o mês atual e o primeiro mês com gasto, quando ele começa no meio", () => {
    expect(mesesDaMedia("2026-12-21", gastos("2026-11-01"), "2026-11-12")).toEqual([]);
    expect(mesesDaMedia("2027-01-10", gastos("2026-11-01"), "2026-11-12")).toEqual(["2026-12"]);
    expect(mesesDaMedia("2027-03-02", gastos("2026-11-01"), "2026-11-12")).toEqual(["2026-12", "2027-01", "2027-02"]);
  });

  it("conta o primeiro mês quando há gasto fora do cartão até o dia 5 dele", () => {
    expect(mesesDaMedia("2026-12-21", gastos("2026-10-01"), "2026-10-01")).toEqual(["2026-10", "2026-11"]);
    expect(mesesDaMedia("2026-12-21", gastos("2026-10-01"), "2026-10-05")).toEqual(["2026-10", "2026-11"]);
    expect(mesesDaMedia("2026-12-21", gastos("2026-10-01"), "2026-10-06")).toEqual(["2026-11"]);
  });

  it("só com gasto no cartão, não dá para saber se o primeiro mês está completo", () => {
    expect(mesesDaMedia("2026-12-21", gastos("2026-10-01"), null)).toEqual(["2026-11"]);
  });

  it("usa só os 3 meses completos mais recentes", () => {
    expect(mesesDaMedia("2027-05-02", gastos("2026-11-01"), "2026-11-01")).toEqual(["2027-02", "2027-03", "2027-04"]);
  });

  it("sem gasto nenhum, não há mês", () => {
    expect(mesesDaMedia(HOJE, [], null)).toEqual([]);
  });

  it("o gasto que só aparece no futuro (a fatura que vem) não conta como começo", () => {
    expect(mesesDaMedia("2027-01-10", [{ mes: "2027-02-01", categoria_id: null, gasto: 10 }], null)).toEqual([]);
  });
});

describe("gasto esperado do dia a dia", () => {
  const gastos: GastoDoDiaADia[] = [
    { mes: "2026-11-01", categoria_id: "mercado", gasto: 300 },
    { mes: "2026-12-01", categoria_id: "mercado", gasto: 900 },
    { mes: "2027-01-01", categoria_id: "mercado", gasto: 600 },
    { mes: "2027-01-01", categoria_id: null, gasto: 120 },
    { mes: "2027-01-01", categoria_id: "lazer", gasto: -50 },
  ];

  it("é a média de cada categoria nos meses completos, e o mês sem gasto conta zero", () => {
    const { porCategoria, base } = estimarDiaADia("2027-02-05", gastos, [], "2026-11-12");
    expect(base).toEqual({ tipo: "media", meses: ["2026-12", "2027-01"] });
    expect(porCategoria.get("mercado")).toBe(75000);
    expect(porCategoria.get("")).toBe(6000);
  });

  it("estorno maior que o gasto não deixa a média negativa", () => {
    expect(estimarDiaADia("2027-02-05", gastos, [], "2026-11-12").porCategoria.get("lazer")).toBe(0);
  });

  it("sem mês completo, usa os limites do Orçamento", () => {
    const limites = [
      { categoria_id: "mercado", orcamento: 1000 },
      { categoria_id: "lazer", orcamento: null },
    ];
    const { porCategoria, base } = estimarDiaADia(HOJE, gastos, limites, "2026-11-12");
    expect(base).toEqual({ tipo: "limites" });
    expect([...porCategoria]).toEqual([["mercado", 100000]]);
  });

  it("sem mês completo nem limite, não há gasto esperado", () => {
    expect(estimarDiaADia(HOJE, [], [{ categoria_id: "mercado", orcamento: null }], null).base).toEqual({ tipo: "nada" });
  });

  it("no mês, tira da média o que já foi lançado nele, sem passar de zero", () => {
    const diaADia = { porCategoria: new Map([["mercado", 90000], ["", 10000]]), base: { tipo: "limites" as const } };
    const lancados: GastoDoDiaADia[] = [
      { mes: "2027-01-01", categoria_id: "mercado", gasto: 300 },
      { mes: "2027-01-01", categoria_id: null, gasto: 250 },
    ];
    expect(diaADiaDoMes("2027-01", diaADia, lancados)).toBe(60000);
    expect(diaADiaDoMes("2027-02", diaADia, lancados)).toBe(100000);
  });
});

describe("textos do dia a dia", () => {
  it("de um mês ao outro, no mesmo ano e virando o ano", () => {
    expect(deAte("2027-01", "2027-01")).toBe("em janeiro de 2027");
    expect(deAte("2027-01", "2027-02")).toBe("de janeiro a fevereiro de 2027");
    expect(deAte("2027-12", "2028-03")).toBe("de dezembro de 2027 a março de 2028");
  });

  it("a base do dia a dia", () => {
    expect(textoDaBase({ tipo: "media", meses: ["2026-12"] })).toBe("O dia a dia conta a média de dezembro de 2026.");
    expect(textoDaBase({ tipo: "media", meses: ["2026-12", "2027-01", "2027-02"] })).toBe(
      "O dia a dia conta a média de dezembro de 2026 a fevereiro de 2027.",
    );
    expect(textoDaBase({ tipo: "limites" })).toMatch(/limites das categorias/);
  });
});
