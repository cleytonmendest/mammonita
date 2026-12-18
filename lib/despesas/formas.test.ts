import { describe, expect, it } from "vitest";
import { lerForma, destinoDaForma } from "./formas";

describe("formas de pagamento", () => {
  it("o crédito cai num cartão; as outras formas, na conta do tipo do banco", () => {
    expect(destinoDaForma("credito")).toBe("cartao");
    expect(destinoDaForma("pix")).toBe("corrente");
    expect(destinoDaForma("boleto")).toBe("corrente");
    expect(destinoDaForma("nenhuma")).toBe("corrente");
    expect(destinoDaForma("beneficio")).toBe("beneficio");
    expect(destinoDaForma("dinheiro")).toBe("dinheiro");
  });

  it("recusa forma desconhecida", () => {
    expect(lerForma("cheque")).toBeNull();
    expect(lerForma("pix")).toBe("pix");
  });
});
