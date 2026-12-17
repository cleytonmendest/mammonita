import { redirect } from "next/navigation";
import type { NextRequest } from "next/server";
import { criarClienteServidor } from "@/lib/supabase/servidor";

// Destino do link do e-mail de convite (supabase/templates/convite.html).
// Troca o token do link por uma sessão gravada em cookie no servidor.
export async function GET(request: NextRequest) {
  const tokenHash = request.nextUrl.searchParams.get("token_hash");
  const tipo = request.nextUrl.searchParams.get("type");

  if (tokenHash && tipo === "invite") {
    const supabase = await criarClienteServidor();
    const { error } = await supabase.auth.verifyOtp({ type: "invite", token_hash: tokenHash });
    if (!error) redirect("/definir-senha");
  }
  redirect("/entrar?erro=link");
}
