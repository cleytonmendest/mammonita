import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { destino } from "@/lib/acesso/destino";
import { estadoDaSessao } from "@/lib/acesso/estado";
import { ambienteSupabase } from "./ambiente";

// Renova a sessão a cada requisição e manda cada estado de login para a tela certa.
// Segue o modelo da doc do Supabase para Next.js: a resposta que leva os cookies
// renovados é a que precisa voltar, inclusive nos redirecionamentos.
export async function atualizarSessao(request: NextRequest) {
  const { url, chave } = ambienteSupabase();
  let resposta = NextResponse.next({ request });

  const supabase = createServerClient(url, chave, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesParaGravar, cabecalhos) {
        cookiesParaGravar.forEach(({ name, value }) => request.cookies.set(name, value));
        resposta = NextResponse.next({ request });
        cookiesParaGravar.forEach(({ name, value, options }) =>
          resposta.cookies.set(name, value, options),
        );
        Object.entries(cabecalhos).forEach(([nome, valor]) => resposta.headers.set(nome, valor));
      },
    },
  });

  // estadoDaSessao() começa por getClaims(), que renova a sessão; não pôr nada
  // entre a criação do cliente e esta chamada (orientação da doc do Supabase).
  const estado = await estadoDaSessao(supabase);

  const para = destino(estado, request.nextUrl.pathname);
  if (!para) return resposta;

  const endereco = request.nextUrl.clone();
  endereco.pathname = para;
  endereco.search = "";
  const redirecionamento = NextResponse.redirect(endereco);
  resposta.cookies.getAll().forEach((cookie) => redirecionamento.cookies.set(cookie));
  resposta.headers.forEach((valor, nome) => {
    if (["cache-control", "expires", "pragma"].includes(nome)) {
      redirecionamento.headers.set(nome, valor);
    }
  });
  return redirecionamento;
}
