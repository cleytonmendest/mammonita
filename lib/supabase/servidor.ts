import "server-only";
import { createServerClient } from "@supabase/ssr";
import { io } from "next/cache";
import { cookies } from "next/headers";
import { ambienteSupabase } from "./ambiente";
import { COOKIES_DA_SESSAO } from "./cookies";

// Cliente do Supabase para Server Components, Server Actions e Route Handlers.
// Um por requisição: ele carrega os cookies da sessão de quem pediu.
export async function criarClienteServidor() {
  // cookies() primeiro: marca a tela como dinâmica antes de qualquer outra coisa,
  // para o pré-render do build não tentar montar a sessão. io(): o cliente do
  // Supabase lê Date.now() ao carregar a sessão, e no pré-fetch de runtime do
  // Next isso só pode acontecer depois dele (doc: functions/io.md).
  const cookieStore = await cookies();
  await io();
  const { url, chave } = ambienteSupabase();

  return createServerClient(url, chave, {
    cookieOptions: COOKIES_DA_SESSAO,
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesParaGravar) {
        try {
          cookiesParaGravar.forEach(({ name, value, options }) =>
            cookieStore.set(name, value, options),
          );
        } catch {
          // Server Component não grava cookie. O proxy renova a sessão a cada
          // requisição, então dá para ignorar aqui.
        }
      },
    },
  });
}
