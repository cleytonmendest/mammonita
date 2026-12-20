// As 14 cores dos marcadores de categoria, conta e cartão. A ordem é a da
// sugestão: as 8 de antes e as 6 que entraram com a cor fixa (issue #33). A
// mesma lista está no domínio public.cor_marcador do banco.
export const CORES = [
  "sky",
  "violet",
  "orange",
  "emerald",
  "pink",
  "amber",
  "teal",
  "indigo",
  "lime",
  "cyan",
  "fuchsia",
  "rose",
  "yellow",
  "blue",
] as const;
export type Cor = (typeof CORES)[number];

// A ordem do seletor, pelo matiz, do vermelho ao rosa.
export const CORES_DO_SELETOR: readonly Cor[] = [
  "rose",
  "orange",
  "amber",
  "yellow",
  "lime",
  "emerald",
  "teal",
  "cyan",
  "sky",
  "blue",
  "indigo",
  "violet",
  "fuchsia",
  "pink",
];

export const NOME_DA_COR: Record<Cor, string> = {
  rose: "Framboesa",
  orange: "Laranja",
  amber: "Âmbar",
  yellow: "Mostarda",
  lime: "Verde",
  emerald: "Esmeralda",
  teal: "Turquesa",
  cyan: "Ciano",
  sky: "Celeste",
  blue: "Azul",
  indigo: "Índigo",
  violet: "Violeta",
  fuchsia: "Fúcsia",
  pink: "Rosa",
};

export function ehCor(valor: unknown): valor is Cor {
  return typeof valor === "string" && (CORES as readonly string[]).includes(valor);
}

const CORES_DO_NOME = 6;

// A cor de um nome, entre as seis primeiras. O banco faz a mesma conta em
// public.cor_do_nome.
export function corDoNome(nome: string): Cor {
  let soma = 0;
  for (const letra of nome) soma = (soma * 31 + letra.charCodeAt(0)) >>> 0;
  return CORES[soma % CORES_DO_NOME];
}

// A cor sugerida a quem entra numa lista (categorias do mesmo tipo, contas ou
// cartões): a cor do nome ou, se ela já estiver em uso, a primeira livre na
// ordem de CORES. Com as 14 em uso, volta à cor do nome. É a regra de
// public.cor_sugerida, que preenche a cor de quem cadastra sem escolher.
export function sugerirCor(nome: string, usadas: Iterable<Cor>): Cor {
  const ocupadas = new Set(usadas);
  const propria = corDoNome(nome);
  if (!ocupadas.has(propria)) return propria;
  return CORES.find((c) => !ocupadas.has(c)) ?? propria;
}

// O tom de um marcador: uma das 14 cores ou o cinza de quem não é cadastro,
// como "Sem categoria".
export type Tom = Cor | "neutro";

// A sugestão aplicada a uma lista inteira, em ordem alfabética, para o que não
// guarda cor (as contas fixas): dois nomes só repetem cor com as 14 em uso.
export function coresSemRepetir(nomes: Iterable<string>): Map<string, Cor> {
  const ordem = [...new Set(nomes)].sort((a, b) => a.localeCompare(b, "pt-BR"));
  const cores = new Map<string, Cor>();
  for (const nome of ordem) cores.set(nome, sugerirCor(nome, cores.values()));
  return cores;
}

// A cor que veio de um formulário: null sem cor (o banco põe a sugerida no
// cadastro novo e mantém a guardada na edição), undefined quando não é uma das 14.
export function lerCor(texto: string): Cor | null | undefined {
  if (!texto) return null;
  return ehCor(texto) ? texto : undefined;
}
