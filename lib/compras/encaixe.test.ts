import { describe, expect, it } from "vitest";
import {
  encaixar,
  ordemDaLista,
  ordemDeEncaixe,
  sobraDepoisDaLista,
  sobrasDosMeses,
  type CompraPlanejada,
  type SobraDoMes,
} from "./encaixe";

const item = (parcial: Partial<CompraPlanejada> & { id: string }): CompraPlanejada => ({
  nome: parcial.id,
  preco: 1000,
  parcelas_max: null,
  preco_parcelado: null,
  prazo: null,
  prioridade: "media",
  meta_id: null,
  criado_em: "2026-12-01T10:00:00Z",
  ...parcial,
});
// Sobras em reais, convertidas para centavos.
const sobras = (...valores: number[]): SobraDoMes[] =>
  valores.map((v, i) => ({ mes: `2027-${String(i + 1).padStart(2, "0")}`, sobra: v * 100, diaADia: 0 }));
const semMeta = new Map<string, number>();
const HOJE = "2026-12-21";

describe("sobra do mês", () => {
  it("é a da projeção menos o dia a dia", () => {
    const diaADia = { porCategoria: new Map([["mercado", 50000]]), base: { tipo: "limites" as const } };
    const [mes] = sobrasDosMeses([{ mes: "2027-01", entradas: 5000, faturas: 1200.5, contasFixas: 1500 }], diaADia, []);
    expect(mes).toEqual({ mes: "2027-01", diaADia: 50000, sobra: 179950 });
  });
});

describe("ordem de encaixe", () => {
  it("quem tem prazo vem antes, pelo prazo; os outros pela prioridade e pela data de cadastro", () => {
    const itens = [
      item({ id: "baixa", prioridade: "baixa" }),
      item({ id: "alta-nova", prioridade: "alta", criado_em: "2026-12-10T00:00:00Z" }),
      item({ id: "alta-velha", prioridade: "alta", criado_em: "2026-12-02T00:00:00Z" }),
      item({ id: "prazo-maio", prazo: "2027-05-01", prioridade: "baixa" }),
      item({ id: "prazo-marco", prazo: "2027-03-01" }),
    ];
    expect(ordemDeEncaixe(itens).map((i) => i.id)).toEqual(["prazo-marco", "prazo-maio", "alta-velha", "alta-nova", "baixa"]);
  });
});

describe("encaixe", () => {
  it("à vista, no primeiro mês em que a sobra paga a compra, e o próximo item vê o que restou", () => {
    const [a, b] = encaixar(HOJE, sobras(500, 1500, 1200), [item({ id: "a", prioridade: "alta" }), item({ id: "b" })], semMeta, []);
    expect(a).toMatchObject({ tipo: "a_vista", mes: "2027-02", valor: 100000 });
    expect(b).toMatchObject({ tipo: "a_vista", mes: "2027-03" });
  });

  it("o prazo limita os meses", () => {
    const [e] = encaixar(HOJE, sobras(500, 500, 2000), [item({ id: "a", prazo: "2027-02-01" })], semMeta, []);
    expect(e).toMatchObject({ tipo: "nao_cabe", prazoPassou: false });
  });

  it("prazo que já passou", () => {
    const [e] = encaixar(HOJE, sobras(5000), [item({ id: "a", prazo: "2026-11-01" })], semMeta, []);
    expect(e).toMatchObject({ tipo: "nao_cabe", prazoPassou: true });
  });

  it("o que a meta guardou desconta do preço; com tudo guardado, a meta já paga", () => {
    const metas = new Map([["m1", 700], ["m2", 1000]]);
    const [a, b] = encaixar(
      HOJE,
      sobras(300),
      [item({ id: "a", meta_id: "m1", prioridade: "alta" }), item({ id: "b", meta_id: "m2" })],
      metas,
      [],
    );
    expect(a).toMatchObject({ tipo: "a_vista", mes: "2027-01", valor: 30000, guardado: 70000 });
    expect(b).toMatchObject({ tipo: "meta" });
  });

  it("dois itens na mesma meta dividem o guardado, na ordem de encaixe", () => {
    const metas = new Map([["m", 1500]]);
    const [a, b] = encaixar(
      HOJE,
      sobras(0, 0),
      [item({ id: "a", meta_id: "m", prioridade: "alta" }), item({ id: "b", meta_id: "m" })],
      metas,
      [],
    );
    expect(a).toMatchObject({ tipo: "meta", guardado: 100000 });
    expect(b).toMatchObject({ tipo: "nao_cabe", guardado: 50000, valor: 50000 });
  });

  describe("parcelado", () => {
    const cartoes = [
      { cartao_id: "latam", nome: "Latam", limite: 5000, disponivel: 1500 },
      { cartao_id: "nubank", nome: "Nubank", limite: 8000, disponivel: 3000 },
    ];

    it("só quando à vista não cabe, no cartão com mais limite, com o menor número de parcelas", () => {
      const [e] = encaixar(HOJE, sobras(400, 400, 400, 400), [item({ id: "a", preco: 1000, parcelas_max: 6 })], semMeta, cartoes);
      expect(e).toMatchObject({
        tipo: "parcelado",
        inicio: "2027-01",
        fim: "2027-03",
        parcelas: 3,
        primeira: 33334,
        parcela: 33333,
        total: 100000,
        cartao: { id: "nubank", nome: "Nubank" },
      });
    });

    it("usa o preço parcelado quando ele é outro", () => {
      const [e] = encaixar(
        HOJE,
        sobras(400, 400, 400, 400),
        [item({ id: "a", preco: 1000, parcelas_max: 6, preco_parcelado: 1200 })],
        semMeta,
        cartoes,
      );
      expect(e).toMatchObject({ tipo: "parcelado", parcelas: 3, total: 120000 });
    });

    it("cada parcela precisa caber em todos os meses dela", () => {
      const [e] = encaixar(HOJE, sobras(400, 100, 400, 400, 400), [item({ id: "a", preco: 1000, parcelas_max: 3 })], semMeta, cartoes);
      expect(e).toMatchObject({ tipo: "parcelado", inicio: "2027-03", parcelas: 3 });
    });

    it("o limite usado por um item fica de fora para o próximo", () => {
      const [a, b] = encaixar(
        HOJE,
        sobras(2000, 2000, 2000),
        [item({ id: "a", preco: 2500, parcelas_max: 3, prioridade: "alta" }), item({ id: "b", preco: 2500, parcelas_max: 3 })],
        semMeta,
        cartoes,
      );
      expect(a).toMatchObject({ tipo: "parcelado", cartao: { id: "nubank" } });
      expect(b).toMatchObject({ tipo: "nao_cabe" });
    });

    it("sem cartão com limite que comporte, usa um cartão sem limite cadastrado", () => {
      const [e] = encaixar(
        HOJE,
        sobras(1000, 1000),
        [item({ id: "a", preco: 1600, parcelas_max: 2 })],
        semMeta,
        [...cartoes, { cartao_id: "inter", nome: "Inter", limite: null, disponivel: null }].map((c) =>
          c.cartao_id === "inter" ? c : { ...c, disponivel: 100 },
        ),
      );
      expect(e).toMatchObject({ tipo: "parcelado", cartao: { id: "inter" } });
    });

    it("a compra até o prazo pode ser no mês atual, com a primeira parcela no mês que vem", () => {
      const [e] = encaixar(
        HOJE,
        sobras(600, 600),
        [item({ id: "a", preco: 1000, parcelas_max: 2, prazo: "2026-12-01" })],
        semMeta,
        cartoes,
      );
      expect(e).toMatchObject({ tipo: "parcelado", inicio: "2027-01", parcelas: 2 });
    });

    it("sem cartão, não parcela", () => {
      const [e] = encaixar(HOJE, sobras(600, 600), [item({ id: "a", preco: 1000, parcelas_max: 2 })], semMeta, []);
      expect(e).toMatchObject({ tipo: "nao_cabe" });
    });
  });

  it("a tela mostra primeiro o que a meta paga, depois pelo mês da compra, e o que não cabe no fim", () => {
    const metas = new Map([["m", 5000]]);
    const encaixes = encaixar(
      HOJE,
      sobras(0, 1000, 0),
      [
        item({ id: "nao", preco: 9000 }),
        item({ id: "fev", prioridade: "alta" }),
        item({ id: "meta", meta_id: "m", prioridade: "baixa" }),
      ],
      metas,
      [],
    );
    expect(ordemDaLista(encaixes).map((e) => e.item.id)).toEqual(["meta", "fev", "nao"]);
  });

  it("o que sobra depois da lista tira o à vista e cada parcela do mês dela", () => {
    const meses = sobras(500, 400, 400, 400);
    const encaixes = encaixar(
      HOJE,
      meses,
      [item({ id: "a", preco: 450, prioridade: "alta" }), item({ id: "b", preco: 1000, parcelas_max: 3 })],
      semMeta,
      [{ cartao_id: "c", nome: "C", limite: null, disponivel: null }],
    );
    expect([...sobraDepoisDaLista(meses, encaixes)]).toEqual([
      ["2027-01", 5000],
      ["2027-02", 6666],
      ["2027-03", 6667],
      ["2027-04", 6667],
    ]);
  });
});
