import { describe, expect, it } from "vitest";
import { lerForma, tipoDaConta } from "./formas";

describe("formas de pagamento", () => {
  it("cada forma usa o tipo de conta do banco", () => {
    expect(tipoDaConta("credito")).toBe("cartao");
    expect(tipoDaConta("pix")).toBe("corrente");
    expect(tipoDaConta("boleto")).toBe("corrente");
    expect(tipoDaConta("nenhuma")).toBe("corrente");
    expect(tipoDaConta("beneficio")).toBe("beneficio");
    expect(tipoDaConta("dinheiro")).toBe("dinheiro");
  });

  it("recusa forma desconhecida", () => {
    expect(lerForma("cheque")).toBeNull();
    expect(lerForma("pix")).toBe("pix");
  });
});
