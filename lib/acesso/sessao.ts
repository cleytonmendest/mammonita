import "server-only";
import { redirect } from "next/navigation";
import { criarClienteServidor } from "@/lib/supabase/servidor";

// Ponto único para telas do app conferirem o login no servidor. O proxy já
// redireciona antes, mas ele é só uma checagem otimista (doc do Next.js).
export async function exigirLoginCompleto() {
  const supabase = await criarClienteServidor();
  const { data } = await supabase.auth.getClaims();
  const claims = data?.claims;
  if (!claims) redirect("/entrar");
  if (claims.aal !== "aal2") redirect("/entrar/codigo");
  return { id: claims.sub, supabase };
}
