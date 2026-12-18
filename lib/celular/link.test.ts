import { describe, expect, it } from "vitest";
import { linkDePareamento, PACOTE_ANDROID } from "./link";

describe("linkDePareamento", () => {
  const link = linkDePareamento({
    url: "https://abc.supabase.co",
    chave: "sb_publishable_x+y",
    token: "a-b_c",
  });

  it("aponta o esquema e o pacote do app Android", () => {
    expect(link.startsWith("intent://parear?")).toBe(true);
    expect(link.endsWith(`#Intent;scheme=mammonita;package=${PACOTE_ANDROID};end`)).toBe(true);
  });

  it("leva URL, chave e token codificados, sem perder caracteres", () => {
    const consulta = link.slice("intent://parear?".length, link.indexOf("#"));
    const lidos = new URLSearchParams(consulta);
    expect(lidos.get("url")).toBe("https://abc.supabase.co");
    expect(lidos.get("chave")).toBe("sb_publishable_x+y");
    expect(lidos.get("token")).toBe("a-b_c");
  });
});
