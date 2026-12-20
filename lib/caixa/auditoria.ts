import { candidatasADuplicata, tituloDaNotificacao, valorLido, type NotificacaoLida } from "./notificacao";

// O que a auditoria precisa saber de cada notificação, montado do que a
// leitura guardou e dos cadastros: em que contas ou cartões a compra pode ter
// caído, quais outras notificações podem ser a mesma compra e de onde veio a
// categoria que a regra pôs. Funções puras, testadas em auditoria.test.ts.

export type Cadastro = { id: string; nome: string; instituicao_id: string | null; finais: string[] };
export type Destino = { tipo: "cartao" | "conta"; id: string; nome: string };

const FINAL = /^\d{4}$/;

// Os cartões e as contas com o final lido. Sem final, ou com um final que não
// está em nenhum cadastro, os da instituição: só cartões no crédito, só contas
// no débito.
export function destinosPossiveis(
  n: Pick<NotificacaoLida, "extraido">,
  instituicaoDoApp: string | null,
  contas: Cadastro[],
  cartoes: Cadastro[],
): Destino[] {
  const e = n.extraido;
  const comoDestino = (tipo: Destino["tipo"]) => (c: Cadastro) => ({ tipo, id: c.id, nome: c.nome });
  const final = e?.final && FINAL.test(e.final) ? e.final : null;
  if (final) {
    const pelosFinais = [
      ...cartoes.filter((c) => c.finais.includes(final)).map(comoDestino("cartao")),
      ...contas.filter((c) => c.finais.includes(final)).map(comoDestino("conta")),
    ];
    if (pelosFinais.length > 0) return pelosFinais;
  }
  const instituicao = e?.instituicao_id ?? instituicaoDoApp;
  if (!instituicao) return [];
  const daInstituicao = (c: Cadastro) => c.instituicao_id === instituicao;
  return [
    ...(e?.forma === "debito" ? [] : cartoes.filter(daInstituicao).map(comoDestino("cartao"))),
    ...(e?.forma === "credito" ? [] : contas.filter(daInstituicao).map(comoDestino("conta"))),
  ];
}

export type Candidata = {
  id: string;
  titulo: string;
  valor: number | null;
  recebida_em: string;
  minutos: number; // depois desta notificação; negativo quando chegou antes
  status: string;
  carteira: boolean;
  mesma_instituicao: boolean | null; // null quando uma das duas não sabe a instituição
};

type ComStatus = NotificacaoLida & { status: string };

// As outras notificações que podem ser a mesma compra (candidatasADuplicata),
// com o que a auditoria usa para decidir: os minutos de diferença e se é da
// mesma instituição.
export function candidatasParaAuditoria(n: NotificacaoLida, outras: ComStatus[]): Candidata[] {
  const quando = Date.parse(n.recebida_em);
  const instituicao = n.extraido?.instituicao_id ?? null;
  return candidatasADuplicata(n, outras).map((o) => {
    const outra = o.extraido?.instituicao_id ?? null;
    return {
      id: o.id,
      titulo: tituloDaNotificacao(o),
      valor: valorLido(o.extraido),
      recebida_em: o.recebida_em,
      minutos: Math.round((Date.parse(o.recebida_em) - quando) / 60000),
      status: o.status,
      carteira: o.extraido?.carteira === true,
      mesma_instituicao: instituicao && outra ? instituicao === outra : null,
    };
  });
}

// Por que a compra que a regra lançou está (ou não) com categoria, pelo
// histórico que a leitura guardou. Nulo quando não há o que dizer: compra sem
// estabelecimento, leitura de antes da auditoria ou categoria trocada depois.
export function motivoDaCategoria(
  n: Pick<NotificacaoLida, "extraido">,
  categoriaAtual: string | null,
  nomeDaCategoria: (id: string) => string | undefined,
): string | null {
  const e = n.extraido;
  if (typeof e?.compras_no_estabelecimento !== "number") return null;
  const compras = e.compras_no_estabelecimento;
  const categorias = e.categorias_no_estabelecimento ?? 0;
  if (e.categoria_id) {
    if (categoriaAtual !== e.categoria_id) return null;
    const nome = nomeDaCategoria(e.categoria_id) ?? "a mesma categoria";
    return compras === 1 ? `Pela regra: a compra anterior aqui foi em ${nome}.` : `Pela regra: as ${compras} compras anteriores aqui foram em ${nome}.`;
  }
  if (categoriaAtual) return null;
  if (compras === 0) return "Primeira compra aqui: a IA escolhe a categoria na próxima auditoria.";
  return `As compras anteriores aqui estão em ${categorias} categorias: a regra não escolheu.`;
}

const MEIA_HORA = 30 * 60 * 1000;

// A última rodada da auditoria, pelo que a IA decidiu: a decisão mais recente
// e as que vieram na meia hora antes dela. Nulo quando a IA não decidiu nada.
export function ultimaAuditoria(resolvidas: { decidido_em: string }[]): { quando: string; resolvidas: number } | null {
  if (resolvidas.length === 0) return null;
  const quando = resolvidas.reduce((maior, r) => (Date.parse(r.decidido_em) > Date.parse(maior) ? r.decidido_em : maior), resolvidas[0].decidido_em);
  const fim = Date.parse(quando);
  return { quando, resolvidas: resolvidas.filter((r) => fim - Date.parse(r.decidido_em) <= MEIA_HORA).length };
}

// O instante de tantos dias atrás, para a janela do que a IA resolveu.
export function diasAtras(dias: number, agora = new Date()): string {
  return new Date(agora.getTime() - dias * 24 * 60 * 60 * 1000).toISOString();
}
