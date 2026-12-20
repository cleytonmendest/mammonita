import { describe, expect, it } from "vitest";
import { avisoDosFinais } from "./finais";

const home = { nome: "iFood Home office", instituicao_id: "ifood", finais: ["4821"] };
const cultura = { nome: "iFood Cultura", instituicao_id: "ifood", finais: ["4821"] };
const nubank = { nome: "Nubank conta", instituicao_id: "nubank", finais: ["7310"] };

describe("avisoDosFinais", () => {
  it("sem final repetido, nenhum aviso", () => {
    expect(avisoDosFinais("", "ifood", [home])).toBeNull();
    expect(avisoDosFinais("1111", "ifood", [home, nubank])).toBeNull();
  });

  it("o mesmo final em outro saldo da mesma instituição é o mesmo cartão", () => {
    expect(avisoDosFinais("4821", "ifood", [home, nubank])).toBe(
      "O final 4821 também está em iFood Home office. É o mesmo cartão para os dois saldos: a compra com ele fica em dúvida até a auditoria escolher o saldo.",
    );
    expect(avisoDosFinais("4821", "ifood", [home, cultura])).toContain(
      "também está em iFood Home office e iFood Cultura. É o mesmo cartão para todos esses saldos",
    );
  });

  it("o mesmo final em outro banco pede para conferir a digitação", () => {
    expect(avisoDosFinais("1234, 7310", "ifood", [home, nubank])).toBe(
      "O final 7310 também está em Nubank conta, de outra instituição. Confira se digitou certo: a compra com ele fica em dúvida até a auditoria escolher a conta.",
    );
    expect(avisoDosFinais("4821", null, [home])).toContain("de outra instituição");
  });

  it("enquanto o texto não é uma lista de finais, não avisa", () => {
    expect(avisoDosFinais("482", "ifood", [home])).toBeNull();
  });
});
