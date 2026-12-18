// Para onde cada estado de sessão pode ir. Função pura, testada em destino.test.ts.
// Isto só organiza a navegação: quem protege os dados é o banco, que recusa
// qualquer token sem MFA verificado (supabase/migrations/*_exigir_mfa.sql).

export type EstadoDaSessao =
  | "sem_sessao" // ninguém logado
  | "falta_cadastrar_mfa" // logado só com senha e sem app autenticador cadastrado
  | "falta_codigo" // logado só com senha, com app autenticador cadastrado
  | "completa"; // senha + código do autenticador (aal2)

const LIVRES = ["/auth/confirmar"];

const PERMITIDAS: Record<EstadoDaSessao, { rotas: string[]; padrao: string }> = {
  sem_sessao: { rotas: ["/entrar"], padrao: "/entrar" },
  falta_codigo: { rotas: ["/entrar/codigo", "/sair"], padrao: "/entrar/codigo" },
  falta_cadastrar_mfa: {
    rotas: ["/definir-senha", "/mfa/cadastrar", "/sair"],
    padrao: "/mfa/cadastrar",
  },
  completa: { rotas: [], padrao: "/" },
};

// Telas de entrada que não fazem sentido para quem já completou o login.
const SO_ANTES_DO_LOGIN = ["/entrar", "/entrar/codigo"];

function bate(caminho: string, rota: string) {
  return caminho === rota || caminho.startsWith(`${rota}/`);
}

/** Devolve o caminho para onde redirecionar, ou null para seguir. */
export function destino(estado: EstadoDaSessao, caminho: string): string | null {
  if (LIVRES.some((rota) => bate(caminho, rota))) return null;

  if (estado === "completa") {
    return SO_ANTES_DO_LOGIN.includes(caminho) ? "/" : null;
  }

  const { rotas, padrao } = PERMITIDAS[estado];
  // "/entrar" não pode liberar "/entrar/codigo" para quem não tem sessão.
  const liberada = rotas.some((rota) =>
    rota === "/entrar" ? caminho === rota : bate(caminho, rota),
  );
  return liberada ? null : padrao;
}

// Cookie que guarda, durante o login, a página que a pessoa tinha aberto.
export const COOKIE_DE_VOLTA = "mammonita-volta";

// Telas do próprio login: voltar para elas depois do login não faz sentido.
const ETAPAS_DO_LOGIN = ["/entrar", "/mfa", "/definir-senha", "/sair", "/auth"];

/** A página para onde ir depois do login, se for uma tela do app; senão null. */
export function caminhoDeVolta(valor: string | null | undefined): string | null {
  // Só caminho deste site: "//outro.site" e "/\\outro.site" levariam o navegador para fora.
  if (!valor || !valor.startsWith("/") || valor.startsWith("//")) return null;
  if ([...valor].some((c) => c === "\\" || c <= " " || c === "\x7f")) return null;
  const caminho = valor.split(/[?#]/, 1)[0];
  if (caminho === "/" || ETAPAS_DO_LOGIN.some((rota) => bate(caminho, rota))) return null;
  return valor;
}
