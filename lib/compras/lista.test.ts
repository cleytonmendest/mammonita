import { describe, expect, it } from "vitest";
import type { Encaixe } from "./encaixe";
import { detalheDoComprado, detalheDoItem, linhasDoItem, sugestao, type ItemDaLista } from "./lista";

const item: ItemDaLista = {
  id: "g",
  nome: "Geladeira",
  preco: 4500,
  parcelas_max: 10,
  preco_parcelado: 4800,
  prazo: "2027-03-01",
  prioridade: "alta",
  meta_id: null,
  criado_em: "2026-12-01T10:00:00Z",
  categoria_id: null,
  descricao: null,
  comprada_em: null,
  movimento_id: null,
};
const texto = (s: string) => s.replace(/\s/g, " ");

describe("textos da lista de compras", () => {
  it("a sugestão de cada encaixe", () => {
    expect(sugestao({ item, guardado: 0, tipo: "a_vista", mes: "2027-02", valor: 450000 }, "2027-11")).toBe(
      "Cabe em fevereiro de 2027, à vista.",
    );
    const parcelado: Encaixe<ItemDaLista> = {
      item,
      guardado: 0,
      tipo: "parcelado",
      inicio: "2027-01",
      fim: "2027-02",
      parcelas: 2,
      primeira: 240000,
      parcela: 240000,
      total: 480000,
      cartao: { id: "c", nome: "Latam" },
    };
    expect(texto(sugestao(parcelado, "2027-11"))).toBe(
      "Dá para comprar em dezembro de 2026, parcelado em 2× de R$ 2.400,00 no Latam (parcelas de janeiro a fevereiro de 2027).",
    );
    expect(linhasDoItem(parcelado, "2027-11", null).map((l) => texto(l.texto))[1]).toBe(
      "Parcelado, custa R$ 300,00 a mais que à vista.",
    );
    expect(sugestao({ item, guardado: 0, tipo: "nao_cabe", valor: 1, prazoPassou: false }, "2027-11")).toBe(
      "Não cabe até março de 2027.",
    );
    expect(sugestao({ item, guardado: 0, tipo: "nao_cabe", valor: 1, prazoPassou: true }, "2027-11")).toBe(
      "O prazo (mar/2027) já passou.",
    );
  });

  it("a meta que desconta do preço", () => {
    const comMeta = { ...item, meta_id: "m" };
    const [, meta] = linhasDoItem({ item: comMeta, guardado: 100000, tipo: "a_vista", mes: "2027-01", valor: 350000 }, "2027-11", {
      nome: "Casa nova",
    });
    expect(texto(meta.texto)).toBe("R$ 1.000,00 já guardados na meta Casa nova descontam do preço.");
  });

  it("o detalhe do item e do comprado", () => {
    expect(detalheDoItem(item, "Casa")).toBe("Prioridade alta · até mar/2027 · Casa · parcela em até 10×");
    expect(detalheDoComprado({ ...item, comprada_em: "2026-12-20", movimento_id: "d" }, "Loja")).toBe(
      "Comprado em 20/12/2026 · Loja",
    );
    expect(detalheDoComprado({ ...item, comprada_em: "2026-12-20" }, null)).toBe("Comprado em 20/12/2026 · sem lançamento no app");
  });
});
