import { describe, expect, it } from "vitest";
import { CORES, corDoNome, coresSemRepetir } from "./cores";

// Acha dois nomes que caem na mesma cor, para o teste não depender de quais são.
function doisNomesDaMesmaCor() {
  const visto = new Map<string, string>();
  for (let i = 0; ; i++) {
    const nome = `Nome ${i}`;
    const cor = corDoNome(nome);
    const outro = visto.get(cor);
    if (outro) return [outro, nome];
    visto.set(cor, nome);
  }
}

describe("corDoNome", () => {
  it("dá sempre a mesma cor ao mesmo nome, entre as seis primeiras", () => {
    expect(corDoNome("Mercado")).toBe(corDoNome("Mercado"));
    for (let i = 0; i < 50; i++) expect(CORES.slice(0, 6)).toContain(corDoNome(`Nome ${i}`));
  });
});

describe("coresSemRepetir", () => {
  it("mantém a cor do nome quando ela está livre", () => {
    const cores = coresSemRepetir(["Mercado"]);
    expect(cores.get("Mercado")).toBe(corDoNome("Mercado"));
  });

  it("dá a próxima cor livre a quem vem depois em ordem alfabética", () => {
    const [a, b] = doisNomesDaMesmaCor().sort((x, y) => x.localeCompare(y, "pt-BR"));
    const cores = coresSemRepetir([b, a]);
    expect(cores.get(a)).toBe(corDoNome(a));
    expect(cores.get(b)).not.toBe(cores.get(a));
  });

  it("não repete cor até as oito estarem em uso", () => {
    const nomes = Array.from({ length: 8 }, (_, i) => `Categoria ${i}`);
    expect(new Set(coresSemRepetir(nomes).values()).size).toBe(8);
  });

  it("com mais de oito nomes, o nono volta à cor do nome", () => {
    const nomes = Array.from({ length: 9 }, (_, i) => `Categoria ${i}`);
    const cores = coresSemRepetir(nomes);
    expect(cores.size).toBe(9);
    expect(new Set(cores.values()).size).toBe(8);
  });

  it("ignora nomes repetidos", () => {
    expect(coresSemRepetir(["Casa", "Casa"]).size).toBe(1);
  });
});
