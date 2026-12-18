import { describe, expect, it } from "vitest";
import { juntarDestinos } from "./destinos";

describe("contas e cartões nos formulários", () => {
  it("junta as duas listas por nome, com o cartão marcado como cartão", () => {
    expect(
      juntarDestinos(
        [
          { id: "c1", nome: "Nubank conta", tipo: "corrente" },
          { id: "c2", nome: "Alimentação", tipo: "beneficio" },
        ],
        [{ id: "k1", nome: "Latam" }],
      ),
    ).toEqual([
      { id: "c2", nome: "Alimentação", tipo: "beneficio" },
      { id: "k1", nome: "Latam", tipo: "cartao" },
      { id: "c1", nome: "Nubank conta", tipo: "corrente" },
    ]);
  });
});
