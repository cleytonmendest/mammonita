// Endereço e chave pública do Supabase. A chave publicável pode ir ao navegador:
// quem protege os dados é o RLS do banco, que exige login com MFA.
export function ambienteSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const chave = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !chave) {
    throw new Error(
      "Faltam NEXT_PUBLIC_SUPABASE_URL e NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY. Copie .env.example para .env.local e preencha.",
    );
  }
  return { url, chave };
}
