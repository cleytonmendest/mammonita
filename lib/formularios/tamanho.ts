// O tamanho máximo dos textos livres dos formulários: os mesmos limites que as
// ferramentas da IA já usam (lib/mcp/ferramentas).
export const MAXIMO = {
  cadastro: 80, // nome de conta, cartão, categoria, instituição e celular
  nome: 120, // nome de conta fixa, meta e item da lista de compras
  lancamento: 200, // descrição e estabelecimento de um lançamento
  longo: 500, // motivo e descrição de meta e de item da lista
} as const;

/** A frase de erro do primeiro texto que passa do limite, ou null se todos cabem. */
export function textoLongo(...textos: [rotulo: string, texto: string | null, maximo: number][]): string | null {
  const passou = textos.find(([, texto, maximo]) => (texto?.length ?? 0) > maximo);
  return passou ? `${passou[0]}: use até ${passou[2]} letras.` : null;
}
