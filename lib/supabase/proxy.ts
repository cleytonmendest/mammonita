import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { caminhoDeVolta, COOKIE_DE_VOLTA, destino } from "@/lib/acesso/destino";
import { estadoDaSessao } from "@/lib/acesso/estado";
import { ambienteSupabase } from "./ambiente";
import { COOKIES_DA_SESSAO } from "./cookies";

// Renova a sessão a cada requisição e manda cada estado de login para a tela certa.
// Segue o modelo da doc do Supabase para Next.js: a resposta que leva os cookies
// renovados é a que precisa voltar, inclusive nos redirecionamentos.
export async function atualizarSessao(request: NextRequest) {
  const { url, chave } = ambienteSupabase();
  let resposta = NextResponse.next({ request });

  const supabase = createServerClient(url, chave, {
    cookieOptions: COOKIES_DA_SESSAO,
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

  // Quem abre uma tela do app sem o login completo volta para ela no fim do
  // login (acoes-de-acesso.ts). Só quando o navegador abre a página de fato:
  // o proxy não distingue o pré-carregamento de links, que não pode valer.
  const volta = caminhoDeVolta(request.nextUrl.pathname + request.nextUrl.search);
  if (estado !== "completa" && volta && request.headers.get("sec-fetch-mode") === "navigate") {
    redirecionamento.cookies.set(COOKIE_DE_VOLTA, volta, {
      httpOnly: true,
      sameSite: "lax",
      secure: request.nextUrl.protocol === "https:",
      path: "/",
      maxAge: 10 * 60,
    });
  }
  return redirecionamento;
}
