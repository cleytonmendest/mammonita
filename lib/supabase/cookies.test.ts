import { createServerClient } from "@supabase/ssr";
import { describe, expect, it } from "vitest";
import { COOKIES_DA_SESSAO } from "./cookies";

describe("cookies da sessão", () => {
  it("nenhum script da página lê os cookies que o Supabase grava", async () => {
    const gravados: { name: string; options: { httpOnly?: boolean; sameSite?: unknown } }[] = [];
    const supabase = createServerClient("http://local.test", "chave", {
      cookieOptions: COOKIES_DA_SESSAO,
      cookies: { getAll: () => [], setAll: (cookies) => void gravados.push(...cookies) },
      global: {
        fetch: async () =>
          Response.json({
            access_token: "a.b.c",
            refresh_token: "r",
            token_type: "bearer",
            expires_in: 3600,
            user: { id: "u", aud: "authenticated", email: "a@teste" },
          }),
      },
    });
    const { error } = await supabase.auth.signInWithPassword({ email: "a@teste", password: "x" });
    expect(error).toBeNull();
    expect(gravados.length).toBeGreaterThan(0);
    for (const { options } of gravados) expect(options).toMatchObject({ httpOnly: true, sameSite: "lax" });
  });
});
