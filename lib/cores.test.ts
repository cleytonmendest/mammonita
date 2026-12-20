import { describe, expect, it } from "vitest";
import { CORES, CORES_DO_SELETOR, NOME_DA_COR, corDoNome, coresSemRepetir, ehCor, lerCor, sugerirCor, type Cor } from "./cores";

describe("corDoNome", () => {
  it("dá sempre a mesma cor ao mesmo nome, entre as seis primeiras", () => {
    expect(corDoNome("Mercado")).toBe(corDoNome("Mercado"));
    for (let i = 0; i < 50; i++) expect(CORES.slice(0, 6)).toContain(corDoNome(`Nome ${i}`));
  });

  // Os mesmos nomes e cores estão em supabase/tests/database/cores.test.sql:
  // o banco e a tela precisam dar a mesma cor ao mesmo nome.
  it("faz a mesma conta que o banco", () => {
    expect(corDoNome("Mercado")).toBe("amber");
    expect(corDoNome("Alimentação fora")).toBe("orange");
    expect(corDoNome("Água")).toBe("sky");
    expect(corDoNome("Viagens")).toBe("emerald");
    expect(corDoNome("Pets 🐶")).toBe("violet");
  });
});

describe("sugerirCor", () => {
  it("sugere a cor do nome quando ela está livre", () => {
    expect(sugerirCor("Mercado", [])).toBe("amber");
  });

  it("sugere a primeira livre quando a cor do nome está em uso", () => {
    expect(sugerirCor("Mercado", ["amber"])).toBe("sky");
    expect(sugerirCor("Mercado", ["amber", "sky", "violet"])).toBe("orange");
  });

  it("passa das 8 de antes para as novas, na ordem", () => {
    const oito = CORES.slice(0, 8);
    expect(sugerirCor("Mercado", oito)).toBe("lime");
    expect(sugerirCor("Mercado", [...oito, "lime"])).toBe("cyan");
  });

  it("com as 14 em uso, volta à cor do nome", () => {
    expect(sugerirCor("Mercado", CORES)).toBe("amber");
  });

  // A migração deu cor a cada lista assim, em ordem alfabética. O teste do
  // banco usa a mesma lista e espera as mesmas cores.
  it("aplicada a uma lista em ordem alfabética, não repete cor", () => {
    const nomes = ["Mercado", "Farmácia", "Lazer", "Viagens", "Academia", "Água", "Escola", "Roupas", "Presentes", "Livros"];
    const cores: Cor[] = [];
    const resultado = [...nomes]
      .sort((a, b) => a.localeCompare(b, "pt-BR"))
      .map((nome) => {
        const cor = sugerirCor(nome, cores);
        cores.push(cor);
        return [nome, cor];
      });
    expect(resultado).toEqual([
      ["Academia", "emerald"],
      ["Água", "sky"],
      ["Escola", "amber"],
      ["Farmácia", "violet"],
      ["Lazer", "orange"],
      ["Livros", "pink"],
      ["Mercado", "teal"],
      ["Presentes", "indigo"],
      ["Roupas", "lime"],
      ["Viagens", "cyan"],
    ]);
  });
});

describe("coresSemRepetir", () => {
  it("dá a cada nome da lista uma cor diferente enquanto houver cor livre, em ordem alfabética", () => {
    const nomes = ["Viagens", "Água", "Mercado", "Academia", "Farmácia", "Escola", "Lazer", "Livros", "Presentes", "Roupas"];
    const cores = coresSemRepetir(nomes);
    expect(new Set(cores.values()).size).toBe(nomes.length);
    // A primeira em ordem alfabética fica com a cor do nome.
    expect(cores.get("Academia")).toBe(corDoNome("Academia"));
    // A mesma lista em outra ordem dá as mesmas cores.
    expect(coresSemRepetir([...nomes].reverse())).toEqual(cores);
  });

  it("ignora nomes repetidos", () => {
    expect([...coresSemRepetir(["Luz", "Luz", "Água"]).keys()]).toEqual(["Água", "Luz"]);
  });
});

describe("lerCor", () => {
  it("vazio é sem cor, uma das 14 passa e o resto é inválido", () => {
    expect(lerCor("")).toBeNull();
    expect(lerCor("rose")).toBe("rose");
    expect(lerCor("purple")).toBeUndefined();
  });
});

describe("a paleta", () => {
  it("o seletor mostra as 14, sem repetir, e cada uma tem nome", () => {
    expect([...CORES_DO_SELETOR].sort()).toEqual([...CORES].sort());
    for (const cor of CORES) expect(NOME_DA_COR[cor]).toBeTruthy();
  });

  it("ehCor aceita só as 14", () => {
    expect(ehCor("fuchsia")).toBe(true);
    expect(ehCor("purple")).toBe(false);
    expect(ehCor(null)).toBe(false);
  });
});
