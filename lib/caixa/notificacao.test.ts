import { describe, expect, it } from "vitest";
import { candidatasADuplicata, despesaDaNotificacao, tituloDaNotificacao, valorLido, type NotificacaoLida } from "./notificacao";

function notificacao(id: string, recebida_em: string, extraido: NotificacaoLida["extraido"], texto = "Texto"): NotificacaoLida {
  return { id, recebida_em, extraido, texto_original: texto };
}

describe("valorLido", () => {
  it("só aceita o valor no formato do parser", () => {
    expect(valorLido({ valor: "47.15" })).toBe(47.15);
    expect(valorLido({ valor: "47,15" })).toBeNull();
    expect(valorLido({})).toBeNull();
    expect(valorLido(null)).toBeNull();
  });
});

describe("tituloDaNotificacao", () => {
  it("a loja lida, ou a primeira linha do texto", () => {
    expect(tituloDaNotificacao({ texto_original: "Compra aprovada\nCompra de…", extraido: { estabelecimento: " PADARIA " } })).toBe("PADARIA");
    expect(tituloDaNotificacao({ texto_original: "\n Pix recebido \nVocê recebeu", extraido: null })).toBe("Pix recebido");
    expect(tituloDaNotificacao({ texto_original: "x".repeat(80), extraido: null })).toHaveLength(60);
    expect(tituloDaNotificacao({ texto_original: "  ", extraido: null })).toBe("Notificação sem texto");
  });
});

describe("despesaDaNotificacao", () => {
  it("preenche com o que foi lido, na data de São Paulo", () => {
    expect(
      despesaDaNotificacao(
        notificacao("n1", "2026-12-19T01:30:00Z", { valor: "47.15", estabelecimento: "PADARIA", forma: "credito", cartao_id: "latam" }),
      ),
    ).toEqual({
      id: "n1",
      valor: 47.15,
      data_compra: "2026-12-18",
      forma: "credito",
      conta_id: null,
      cartao_id: "latam",
      categoria_id: null,
      descricao: null,
      estabelecimento: "PADARIA",
      pago_em: null,
    });
  });

  it("no Google Wallet, sem forma, leva a conta e o cartão do final; sem valor, fica vazio", () => {
    expect(despesaDaNotificacao(notificacao("n2", "2026-12-18T15:00:00Z", { forma: null, conta_id: "ifood" }))).toMatchObject({
      valor: 0,
      forma: "debito",
      conta_id: "ifood",
      cartao_id: null,
    });
    expect(despesaDaNotificacao(notificacao("n3", "2026-12-18T15:00:00Z", { forma: null, cartao_id: "latam" }))).toMatchObject({
      conta_id: null,
      cartao_id: "latam",
    });
  });

  it("sugere a categoria das compras anteriores no mesmo lugar", () => {
    expect(
      despesaDaNotificacao(notificacao("n4", "2026-12-18T15:00:00Z", { estabelecimento: "PADARIA", categoria_id: "alimentacao" })),
    ).toMatchObject({ categoria_id: "alimentacao" });
  });
});

describe("candidatasADuplicata", () => {
  const n = notificacao("n", "2026-12-18T15:00:00Z", { valor: "30.00" });

  it("perto no tempo e com o mesmo valor, a mais próxima primeiro", () => {
    const outras = [
      notificacao("longe", "2026-12-15T15:00:00Z", { valor: "30.00" }),
      notificacao("outro-valor", "2026-12-18T15:05:00Z", { valor: "31.00" }),
      notificacao("depois", "2026-12-18T15:20:00Z", { valor: "30.00" }),
      notificacao("antes", "2026-12-18T14:50:00Z", { valor: "30.00" }),
      notificacao("sem-valor", "2026-12-19T10:00:00Z", null),
      n,
    ];
    expect(candidatasADuplicata(n, outras).map((o) => o.id)).toEqual(["antes", "depois", "sem-valor"]);
  });

  it("sem valor lido, vale qualquer valor", () => {
    const semValor = notificacao("s", "2026-12-18T15:00:00Z", null);
    expect(candidatasADuplicata(semValor, [notificacao("a", "2026-12-18T16:00:00Z", { valor: "99.00" })])).toHaveLength(1);
  });
});
