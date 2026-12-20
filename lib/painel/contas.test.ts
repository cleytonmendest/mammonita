import { describe, expect, it } from "vitest";
import {
  avisoDoOrcamento,
  barraDoOrcamento,
  categoriasComLimite,
  porcentagemDoOrcamento,
  situacaoDoOrcamento,
  textoDaBarra,
  textoDoOrcamento,
  totaisDosSaldos,
  totalComLimite,
} from "./contas";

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
  it("soma corrente e dinheiro em contas e deixa a poupança à parte", () => {
    expect(
      totaisDosSaldos([
        { tipo: "corrente", saldo: 5200 },
        { tipo: "dinheiro", saldo: 100.1 },
        { tipo: "corrente", saldo: 0.2 },
        { tipo: "poupanca", saldo: 560 },
      ]),
    ).toEqual({ emContas: 5300.3, poupanca: 560 });
  });
});

describe("situacaoDoOrcamento", () => {
  it("perto a partir de 80% do gasto e passou acima do limite", () => {
    expect(situacaoDoOrcamento(799.99, 1000)).toBe("dentro");
    expect(situacaoDoOrcamento(800, 1000)).toBe("perto");
    expect(situacaoDoOrcamento(1000, 1000)).toBe("perto");
    expect(situacaoDoOrcamento(1000.01, 1000)).toBe("passou");
  });

  it("limite zero: qualquer gasto passou", () => {
    expect(situacaoDoOrcamento(0, 0)).toBe("dentro");
    expect(situacaoDoOrcamento(5, 0)).toBe("passou");
    expect(porcentagemDoOrcamento(5, 0)).toBeNull();
    expect(porcentagemDoOrcamento(1510.54, 1600)).toBe(94);
  });
});

const linhas = [
  { nome: "Casa", gasto: 824.49, previsto: 250, orcamento: 1200 },
  { nome: "Família", gasto: 1452.91, previsto: 0, orcamento: 2000 },
  { nome: "Lazer", gasto: 300, previsto: 0, orcamento: null },
  { nome: "Compras", gasto: 1387.42, previsto: 0, orcamento: 1700 },
  { nome: "Transporte", gasto: 2079.28, previsto: 0, orcamento: 1800 },
  { nome: "Assinaturas", gasto: 1510.54, previsto: 0, orcamento: 1600 },
];

describe("categoriasComLimite", () => {
  it("passou, depois perto, depois as outras, da maior porcentagem para a menor; sem limite fica de fora", () => {
    expect(categoriasComLimite(linhas).map((l) => l.nome)).toEqual([
      "Transporte",
      "Assinaturas",
      "Compras",
      "Família",
      "Casa",
    ]);
  });

  it("o previsto não muda a ordem", () => {
    const comPrevisto = [
      { nome: "A", gasto: 100, previsto: 5000, orcamento: 1000 },
      { nome: "B", gasto: 200, previsto: 0, orcamento: 1000 },
    ];
    expect(categoriasComLimite(comPrevisto).map((l) => l.nome)).toEqual(["B", "A"]);
  });
});

describe("totalComLimite", () => {
  it("soma só as categorias com limite", () => {
    expect(totalComLimite(linhas)).toEqual({ quantas: 5, gasto: 7254.64, orcamento: 8300 });
    expect(totalComLimite([{ gasto: 50, orcamento: null }])).toEqual({ quantas: 0, gasto: 0, orcamento: 0 });
  });
});

describe("textoDaBarra", () => {
  const texto = (l: { gasto: number; previsto: number; orcamento: number }) => sem(textoDaBarra(l).texto);

  it("passou, perto, dentro e no limite", () => {
    expect(textoDaBarra({ gasto: 2079.28, previsto: 0, orcamento: 1800 }).situacao).toBe("passou");
    expect(texto({ gasto: 2079.28, previsto: 0, orcamento: 1800 })).toBe(
      "Passou do limite: 116% de R$ 1.800,00 · R$ 279,28 a mais",
    );
    expect(texto({ gasto: 1510.54, previsto: 0, orcamento: 1600 })).toBe(
      "Perto do limite: 94% de R$ 1.600,00 · faltam R$ 89,46",
    );
    expect(texto({ gasto: 1452.91, previsto: 0, orcamento: 2000 })).toBe("73% de R$ 2.000,00 · faltam R$ 547,09");
    expect(texto({ gasto: 500, previsto: 0, orcamento: 500 })).toBe("No limite: 100% de R$ 500,00");
  });

  it("com previsto e com limite zero", () => {
    expect(texto({ gasto: 824.49, previsto: 250, orcamento: 1200 })).toBe(
      "69% de R$ 1.200,00 · faltam R$ 375,51 · R$ 250,00 previsto",
    );
    expect(texto({ gasto: 30, previsto: 0, orcamento: 0 })).toBe("Passou do limite: limite de R$ 0,00 · R$ 30,00 a mais");
  });
});

describe("avisoDoOrcamento", () => {
  const aviso = (l: Parameters<typeof avisoDoOrcamento>[0]) => {
    const a = avisoDoOrcamento(l);
    return a && sem(`${a.destaque}|${a.resto}`);
  };

  it("cita a que passou com o valor e as que estão perto", () => {
    expect(aviso(linhas)).toBe("Transporte passou do orçamento| em R$ 279,28. Assinaturas e Compras já usaram mais de 80%.");
  });

  it("várias que passaram, sem valor", () => {
    expect(
      aviso([
        { nome: "A", gasto: 120, orcamento: 100 },
        { nome: "B", gasto: 300, orcamento: 100 },
        { nome: "C", gasto: 85, orcamento: 100 },
      ]),
    ).toBe("B e A passaram do orçamento|. C já usou mais de 80%.");
  });

  it("só perto, e nada quando todas estão folgadas ou sem limite", () => {
    expect(
      aviso([
        { nome: "A", gasto: 90, orcamento: 100 },
        { nome: "B", gasto: 81, orcamento: 100 },
        { nome: "C", gasto: 85, orcamento: 100 },
      ]),
    ).toBe("A, C e B já usaram mais de 80% do orçamento|.");
    expect(aviso([{ nome: "A", gasto: 79, orcamento: 100 }])).toBeNull();
    expect(aviso([{ nome: "A", gasto: 500, orcamento: null }])).toBeNull();
  });
});
