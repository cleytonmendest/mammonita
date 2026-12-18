import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST } from "./route";

const SEGREDO = "s".repeat(40);
const ID = "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b";
const CORPO = { notificacoes: [{ id: ID, pacote: "com.itau", texto: "Aviso sem valor" }] };

function pedido(cabecalho: string | null, corpo: unknown = CORPO) {
  return new Request("http://localhost/api/parser", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(cabecalho ? { Authorization: cabecalho } : {}) },
    body: typeof corpo === "string" ? corpo : JSON.stringify(corpo),
  });
}

describe("POST /api/parser", () => {
  beforeEach(() => {
    process.env.PARSER_SEGREDO = SEGREDO;
  });
  afterEach(() => {
    delete process.env.PARSER_SEGREDO;
  });

  it("com o segredo certo, devolve as leituras", async () => {
    const resposta = await POST(pedido(`Bearer ${SEGREDO}`));
    expect(resposta.status).toBe(200);
    expect(await resposta.json()).toEqual({ leituras: [{ id: ID, tipo: "descarte", motivo: "Sem valor em R$." }] });
  });

  it("sem segredo, ou com outro, recusa", async () => {
    expect((await POST(pedido(null))).status).toBe(401);
    expect((await POST(pedido(`Bearer ${"x".repeat(40)}`))).status).toBe(401);
    expect((await POST(pedido(SEGREDO))).status).toBe(401);
  });

  it("sem o segredo configurado, ou curto demais, recusa tudo", async () => {
    delete process.env.PARSER_SEGREDO;
    expect((await POST(pedido("Bearer "))).status).toBe(401);
    process.env.PARSER_SEGREDO = "curto";
    expect((await POST(pedido("Bearer curto"))).status).toBe(401);
  });

  it("corpo fora da forma combinada é 400", async () => {
    expect((await POST(pedido(`Bearer ${SEGREDO}`, "não é json"))).status).toBe(400);
    expect((await POST(pedido(`Bearer ${SEGREDO}`, { notificacoes: [] }))).status).toBe(400);
  });
});
