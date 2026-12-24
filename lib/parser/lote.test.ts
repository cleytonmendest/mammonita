import { describe, expect, it } from "vitest";
import { lerLote } from "./lote";

const ID = "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b";

describe("lerLote", () => {
  it("lê cada notificação e devolve com o id dela", () => {
    expect(lerLote({ notificacoes: [{ id: ID, pacote: "com.itau", texto: "Aviso sem valor" }] })).toEqual({
      leituras: [{ id: ID, tipo: "descarte", motivo: "Sem valor em R$." }],
    });
  });

  it("recusa pedido fora da forma combinada", () => {
    expect(lerLote(null)).toBeNull();
    expect(lerLote({})).toBeNull();
    expect(lerLote({ notificacoes: [] })).toBeNull();
    expect(lerLote({ notificacoes: [{ id: "1", pacote: "com.itau", texto: "x" }] })).toBeNull();
    expect(lerLote({ notificacoes: [{ id: ID, pacote: "", texto: "x" }] })).toBeNull();
    expect(lerLote({ notificacoes: [{ id: ID, pacote: "com.itau", texto: 1 }] })).toBeNull();
    expect(lerLote({ notificacoes: [{ id: ID, pacote: "com.itau", texto: "x".repeat(20001) }] })).toBeNull();
  });

  it("um item inválido fica de fora, sem derrubar os outros", () => {
    const boa = { id: ID, pacote: "com.itau", texto: "Aviso sem valor" };
    const pacoteLongo = { ...boa, pacote: "a".repeat(201) };
    const textoLongo = { ...boa, texto: "x".repeat(20001) };
    expect(lerLote({ notificacoes: [pacoteLongo, boa, null, textoLongo] })).toEqual({
      leituras: [{ id: ID, tipo: "descarte", motivo: "Sem valor em R$." }],
    });
  });

  it("recusa mais de 100 por pedido", () => {
    const item = { id: ID, pacote: "com.itau", texto: "x" };
    expect(lerLote({ notificacoes: Array(100).fill(item) })).not.toBeNull();
    expect(lerLote({ notificacoes: Array(101).fill(item) })).toBeNull();
  });
});
