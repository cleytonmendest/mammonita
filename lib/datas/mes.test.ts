import { describe, expect, it } from "vitest";
import { dataCompleta, dataEHora, diaEMes, hojeEmSaoPaulo, lerMes, limitesDoMes, mesCurto, mesVizinho, nomeDoMes } from "./mes";

describe("datas das despesas", () => {
  it("hoje é a data de São Paulo, não a do servidor em UTC", () => {
    // 02:30 em UTC do dia 19 ainda é dia 18 em São Paulo.
    expect(hojeEmSaoPaulo(new Date("2026-12-19T02:30:00Z"))).toBe("2026-12-18");
  });

  it("lê o mês da URL e cai no mês de hoje quando é inválido", () => {
    expect(lerMes("2027-01", "2026-12-18")).toBe("2027-01");
    expect(lerMes(undefined, "2026-12-18")).toBe("2026-12");
    expect(lerMes("2026-13", "2026-12-18")).toBe("2026-12");
    expect(lerMes("abc", "2026-12-18")).toBe("2026-12");
  });

  it("anda entre meses atravessando o ano", () => {
    expect(mesVizinho("2026-12", 1)).toBe("2027-01");
    expect(mesVizinho("2027-01", -1)).toBe("2026-12");
    expect(limitesDoMes("2026-12")).toEqual({ inicio: "2026-12-01", fim: "2027-01-01" });
  });

  it("escreve o mês e o dia em português", () => {
    expect(nomeDoMes("2026-03")).toBe("março de 2026");
    expect(mesCurto("2027-01-01")).toBe("jan/2027");
    expect(diaEMes("2026-12-05")).toBe("05/12");
    expect(dataCompleta("2026-12-25")).toBe("25/12/2026");
  });
});

describe("dataEHora", () => {
  it("a hora sai no horário de Brasília", () => {
    expect(dataEHora("2026-12-18T18:12:24.422732+00:00")).toBe("18/12/2026 às 15:12");
  });
});
