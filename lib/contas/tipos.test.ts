import { describe, expect, it } from "vitest";
import { lerBandeira, lerTipoDeConta, rotuloDaBandeira, rotuloDoTipo } from "./tipos";

describe("tipos de conta", () => {
  it("são corrente, poupança e dinheiro; o benefício virou conta corrente", () => {
    expect(lerTipoDeConta("poupanca")).toBe("poupanca");
    expect(lerTipoDeConta("beneficio")).toBeNull();
    expect(lerTipoDeConta("cartao")).toBeNull();
    expect(rotuloDoTipo("dinheiro")).toBe("Dinheiro em espécie");
  });
});

describe("bandeiras do cartão", () => {
  it("guarda o código e mostra o nome", () => {
    expect(lerBandeira("amex")).toBe("amex");
    expect(lerBandeira("diners")).toBeNull();
    expect(rotuloDaBandeira("amex")).toBe("American Express");
  });
});
