// As oito cores dos marcadores, na ordem do design system. A cor de cada nome
// vem de um cálculo sobre o nome, entre as seis primeiras; verde-azulado e
// índigo só entram quando a cor do nome já está em uso na mesma lista.
export const CORES = ["sky", "violet", "orange", "emerald", "pink", "amber", "teal", "indigo"] as const;
export type Cor = (typeof CORES)[number];

const CORES_DO_NOME = 6;

export function corDoNome(nome: string): Cor {
  let soma = 0;
  for (const letra of nome) soma = (soma * 31 + letra.charCodeAt(0)) >>> 0;
  return CORES[soma % CORES_DO_NOME];
}

// Numa mesma lista (categorias, contas ou cartões), dois nomes só repetem cor
// quando as oito estão em uso: em ordem alfabética, quem encontra a sua cor
// ocupada pega a próxima livre na ordem de CORES.
export function coresSemRepetir(nomes: Iterable<string>): Map<string, Cor> {
  const ordem = [...new Set(nomes)].sort((a, b) => a.localeCompare(b, "pt-BR"));
  const usadas = new Set<Cor>();
  const cores = new Map<string, Cor>();
  for (const nome of ordem) {
    const propria = corDoNome(nome);
    const cor = usadas.has(propria) ? (CORES.find((c) => !usadas.has(c)) ?? propria) : propria;
    usadas.add(cor);
    cores.set(nome, cor);
  }
  return cores;
}
