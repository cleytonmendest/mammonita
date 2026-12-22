import { describe, expect, it } from "vitest";
import {
  detalheDaCategoria,
  detalheDaFatura,
  entraNoFiltro,
  lerFiltroDoFluxo,
  type LancamentoDaCategoria,
  type LancamentoDaFatura,
} from "./detalhes";

const daCategoria = (l: Partial<LancamentoDaCategoria> & { id: string; valor: number }): LancamentoDaCategoria => ({
  tipo: "saida",
  status: "realizada",
  data: "2026-12-05",
  forma: "pix",
  nome: l.id,
  fatura: null,
  conta: "Nubank",
  parcela: null,
  ...l,
});

describe("detalheDaCategoria", () => {
  it("lista do maior para o menor, com o estorno descontando no fim", () => {
    const r = detalheDaCategoria([
      daCategoria({ id: "spotify", valor: 21.9 }),
      daCategoria({ id: "estorno", valor: 10, tipo: "estorno" }),
      daCategoria({ id: "claude", valor: 110, forma: "credito", conta: null, fatura: { mes: "2026-12-01", cartao: "Nubank" } }),
    ]);
    expect(r.itens.map((i) => [i.id, i.noMes])).toEqual([
      ["claude", 110],
      ["spotify", 21.9],
      ["estorno", -10],
    ]);
    expect(r.total).toBe(121.9);
  });

  it("separa o que foi pela fatura do que saiu direto da conta", () => {
    const fatura = { mes: "2026-12-01", cartao: "Inter" };
    const r = detalheDaCategoria([
      daCategoria({ id: "a", valor: 0.1, forma: "credito", conta: null, fatura }),
      daCategoria({ id: "b", valor: 0.2, forma: "credito", conta: null, fatura }),
      daCategoria({ id: "c", valor: 50, forma: "boleto", status: "a_pagar" }),
    ]);
    expect(r.pelaFatura).toEqual({ total: 0.3, quantidade: 2 });
    expect(r.daConta).toEqual({ total: 50, quantidade: 1 });
  });

  it("deixa a prevista fora do total, à parte e pela data", () => {
    const r = detalheDaCategoria([
      daCategoria({ id: "paga", valor: 40 }),
      daCategoria({ id: "internet", valor: 100, status: "prevista", data: "2026-12-20" }),
      daCategoria({ id: "luz", valor: 80, status: "prevista", data: "2026-12-10" }),
    ]);
    expect(r.total).toBe(40);
    expect(r.itens.map((i) => i.id)).toEqual(["paga"]);
    expect(r.previstas.map((p) => p.id)).toEqual(["luz", "internet"]);
    expect(r.previsto).toBe(180);
  });

  it("sem nada no mês, tudo zero", () => {
    const r = detalheDaCategoria([]);
    expect(r.total).toBe(0);
    expect(r.itens).toEqual([]);
    expect(r.previsto).toBe(0);
  });
});

const daFatura = (l: Partial<LancamentoDaFatura> & { id: string; valor: number }): LancamentoDaFatura => ({
  tipo: "saida",
  data: "2026-11-20",
  nome: l.id,
  categoria_id: "mercado",
  categoria: "Mercado",
  parcela: null,
  ...l,
});

describe("detalheDaFatura", () => {
  it("soma à vista, parcelas e estornos, e o total com o estorno abatido", () => {
    const r = detalheDaFatura([
      daFatura({ id: "mercado", valor: 120.5 }),
      daFatura({ id: "tv", valor: 300, parcela: { numero: 3, de: 10 }, categoria_id: "casa", categoria: "Casa" }),
      daFatura({ id: "volta", valor: 20.5, tipo: "estorno", data: "2026-11-25" }),
    ]);
    expect(r.total).toBe(400);
    expect(r.aVista).toEqual({ total: 120.5, quantidade: 1 });
    expect(r.parceladas).toEqual({ total: 300, quantidade: 1 });
    expect(r.estornos).toEqual({ total: -20.5, quantidade: 1 });
  });

  it("junta por categoria, com o estorno descontando da categoria dele e a sem categoria à parte", () => {
    const r = detalheDaFatura([
      daFatura({ id: "a", valor: 100 }),
      daFatura({ id: "b", valor: 30, tipo: "estorno" }),
      daFatura({ id: "c", valor: 15, categoria_id: null, categoria: "Sem categoria" }),
    ]);
    expect(r.categorias).toEqual([
      { chave: "mercado", nome: "Mercado", gasto: 70 },
      { chave: "sem-categoria", nome: "Sem categoria", gasto: 15 },
    ]);
  });

  it("lista pela data da compra", () => {
    const r = detalheDaFatura([
      daFatura({ id: "depois", valor: 1, data: "2026-11-28" }),
      daFatura({ id: "antes", valor: 1, data: "2026-10-02", parcela: { numero: 2, de: 3 } }),
    ]);
    expect(r.itens.map((i) => i.id)).toEqual(["antes", "depois"]);
  });
});

describe("filtro do fluxo de caixa em Movimentos", () => {
  it("lê só os três filtros do painel", () => {
    expect(lerFiltroDoFluxo("entrada")).toBe("entrada");
    expect(lerFiltroDoFluxo("saida")).toBe("saida");
    expect(lerFiltroDoFluxo("estorno")).toBe("estorno");
    expect(lerFiltroDoFluxo("transferencia")).toBeNull();
    expect(lerFiltroDoFluxo(undefined)).toBeNull();
  });

  it("as saídas levam o pagamento de fatura junto, como no fluxo de caixa", () => {
    expect(entraNoFiltro("saida", "saida")).toBe(true);
    expect(entraNoFiltro("saida", "pagamento_fatura")).toBe(true);
    expect(entraNoFiltro("saida", "transferencia")).toBe(false);
    expect(entraNoFiltro("entrada", "entrada")).toBe(true);
    expect(entraNoFiltro("entrada", "estorno")).toBe(false);
    expect(entraNoFiltro(null, "ajuste")).toBe(true);
  });
});
