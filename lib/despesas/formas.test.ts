import { describe, expect, it } from "vitest";
import { contaRecebe, destinoDaForma, lerForma, lerFormaDaEntrada, rotuloDaForma } from "./formas";

describe("formas de pagamento", () => {
  it("o crédito cai num cartão; as outras formas, na conta do tipo do banco", () => {
    expect(destinoDaForma("credito")).toBe("cartao");
    expect(destinoDaForma("pix")).toBe("corrente");
    expect(destinoDaForma("boleto")).toBe("corrente");
    expect(destinoDaForma("nenhuma")).toBe("corrente");
    expect(destinoDaForma("dinheiro")).toBe("dinheiro");
  });

  it("recusa forma desconhecida, e o benefício deixou de ser forma", () => {
    expect(lerForma("cheque")).toBeNull();
    expect(lerForma("beneficio")).toBeNull();
    expect(lerForma("pix")).toBe("pix");
  });

  it("TED ou depósito é só da entrada", () => {
    expect(lerForma("ted")).toBeNull();
    expect(lerFormaDaEntrada("ted")).toBe("ted");
    expect(lerFormaDaEntrada("debito")).toBeNull();
    expect(lerFormaDaEntrada("")).toBeNull();
    expect(rotuloDaForma("ted")).toBe("TED ou depósito");
  });

  it("dinheiro entra na conta de dinheiro; Pix e TED, numa conta do banco; sem forma, em qualquer uma", () => {
    expect(contaRecebe("dinheiro", "dinheiro")).toBe(true);
    expect(contaRecebe("dinheiro", "corrente")).toBe(false);
    expect(contaRecebe("pix", "poupanca")).toBe(true);
    expect(contaRecebe("ted", "dinheiro")).toBe(false);
    expect(contaRecebe(null, "dinheiro")).toBe(true);
  });
});
