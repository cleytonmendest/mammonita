// Os cookies da sessão. O padrão do @supabase/ssr os deixa legíveis por script,
// porque serve também a quem abre o Supabase no navegador. Aqui só o servidor
// os lê, então nenhum script da página os alcança.
export const COOKIES_DA_SESSAO = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
} as const;
