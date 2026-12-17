import { criarClienteServidor } from "@/lib/supabase/servidor";

export async function POST() {
  const supabase = await criarClienteServidor();
  await supabase.auth.signOut();
  // Location relativo mantém o host que o navegador usou; no dev, request.url vem
  // como localhost mesmo quando o navegador abriu 127.0.0.1, e o cookie é por host.
  // 303 para o navegador abrir /entrar com GET, e não reenviar o POST.
  return new Response(null, { status: 303, headers: { Location: "/entrar" } });
}
