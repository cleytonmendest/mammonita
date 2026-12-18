import type { NextRequest } from "next/server";
import { atualizarSessao } from "@/lib/supabase/proxy";

export async function proxy(request: NextRequest) {
  return atualizarSessao(request);
}

export const config = {
  matcher: [
    // Tudo, menos arquivos estáticos e imagens. O service worker e o manifesto
    // também ficam de fora: o navegador os busca sem o login. A leitura das
    // notificações (api/parser) é chamada pelo banco, sem sessão, e confere o
    // segredo dela.
    "/((?!_next/static|_next/image|favicon.ico|sw\\.js$|manifest\\.webmanifest$|api/parser$|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
