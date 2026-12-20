import { describe, expect, it } from "vitest";
import { candidatasParaAuditoria, destinosPossiveis, motivoDaCategoria, ultimaAuditoria, type Cadastro } from "./auditoria";
import type { NotificacaoLida } from "./notificacao";

const contas: Cadastro[] = [
  { id: "alim", nome: "iFood Alimentação", instituicao_id: "ifood", finais: ["4821"] },
  { id: "refeicao", nome: "iFood Refeição", instituicao_id: "ifood", finais: ["4821"] },
  { id: "nu_conta", nome: "Nubank conta", instituicao_id: "nubank", finais: [] },
];
const cartoes: Cadastro[] = [{ id: "nu_cartao", nome: "Nubank cartão", instituicao_id: "nubank", finais: ["1234"] }];

function notificacao(id: string, recebida_em: string, extraido: NotificacaoLida["extraido"], status = "nova") {
  return { id, recebida_em, extraido, texto_original: "Texto", status };
}

describe("destinosPossiveis", () => {
  it("o final lido acha os cartões e as contas com ele", () => {
    expect(destinosPossiveis({ extraido: { final: "4821", carteira: true } }, null, contas, cartoes)).toEqual([
      { tipo: "conta", id: "alim", nome: "iFood Alimentação" },
      { tipo: "conta", id: "refeicao", nome: "iFood Refeição" },
    ]);
    expect(destinosPossiveis({ extraido: { final: "1234" } }, null, contas, cartoes)).toEqual([
      { tipo: "cartao", id: "nu_cartao", nome: "Nubank cartão" },
    ]);
  });

  it("sem final, ou com final sem cadastro, valem os da instituição, pela forma", () => {
    expect(destinosPossiveis({ extraido: { forma: "debito" } }, "nubank", contas, cartoes)).toEqual([
      { tipo: "conta", id: "nu_conta", nome: "Nubank conta" },
    ]);
    expect(destinosPossiveis({ extraido: { forma: "credito", final: "9999" } }, "nubank", contas, cartoes)).toEqual([
      { tipo: "cartao", id: "nu_cartao", nome: "Nubank cartão" },
    ]);
    expect(destinosPossiveis({ extraido: { instituicao_id: "nubank" } }, null, contas, cartoes)).toHaveLength(2);
    expect(destinosPossiveis({ extraido: { final: "9999" } }, null, contas, cartoes)).toEqual([]);
  });
});

describe("candidatasParaAuditoria", () => {
  it("diz os minutos de diferença e se é da mesma instituição", () => {
    const wallet = notificacao("w", "2027-01-10T12:41:00Z", { valor: "42.90", carteira: true, instituicao_id: "nubank" });
    const outras = [
      notificacao("banco", "2027-01-10T12:00:00Z", { valor: "42.90", estabelecimento: "MERCADO", instituicao_id: "nubank" }, "aprovada"),
      notificacao("ifood", "2027-01-10T12:30:00Z", { valor: "42.90", instituicao_id: "ifood" }),
      notificacao("velha", "2027-01-10T11:00:00Z", { valor: "42.90" }),
      notificacao("outro_valor", "2027-01-10T12:40:00Z", { valor: "10.00", instituicao_id: "nubank" }),
    ];
    expect(candidatasParaAuditoria(wallet, outras)).toEqual([
      { id: "ifood", titulo: "Texto", valor: 42.9, recebida_em: "2027-01-10T12:30:00Z", minutos: -11, status: "nova", carteira: false, mesma_instituicao: false },
      { id: "banco", titulo: "MERCADO", valor: 42.9, recebida_em: "2027-01-10T12:00:00Z", minutos: -41, status: "aprovada", carteira: false, mesma_instituicao: true },
      { id: "velha", titulo: "Texto", valor: 42.9, recebida_em: "2027-01-10T11:00:00Z", minutos: -101, status: "nova", carteira: false, mesma_instituicao: null },
    ]);
  });
});

describe("motivoDaCategoria", () => {
  const nome = (id: string) => ({ alim: "Alimentação" })[id];

  it("explica a categoria que a regra pôs pelo histórico", () => {
    const e = { categoria_id: "alim", compras_no_estabelecimento: 6, categorias_no_estabelecimento: 1 };
    expect(motivoDaCategoria({ extraido: e }, "alim", nome)).toBe("Pela regra: as 6 compras anteriores aqui foram em Alimentação.");
    expect(motivoDaCategoria({ extraido: { ...e, compras_no_estabelecimento: 1 } }, "alim", nome)).toBe(
      "Pela regra: a compra anterior aqui foi em Alimentação.",
    );
    expect(motivoDaCategoria({ extraido: e }, "outra", nome)).toBeNull();
  });

  it("explica por que ficou sem categoria", () => {
    expect(motivoDaCategoria({ extraido: { compras_no_estabelecimento: 0, categorias_no_estabelecimento: 0 } }, null, nome)).toBe(
      "Primeira compra aqui: a IA escolhe a categoria na próxima auditoria.",
    );
    expect(motivoDaCategoria({ extraido: { compras_no_estabelecimento: 3, categorias_no_estabelecimento: 2 } }, null, nome)).toBe(
      "As compras anteriores aqui estão em 2 categorias: a regra não escolheu.",
    );
    expect(motivoDaCategoria({ extraido: { valor: "10.00" } }, null, nome)).toBeNull();
  });
});

describe("ultimaAuditoria", () => {
  it("a decisão mais recente da IA e as da meia hora antes dela", () => {
    expect(ultimaAuditoria([])).toBeNull();
    expect(
      ultimaAuditoria([
        { decidido_em: "2027-01-10T13:00:00Z" },
        { decidido_em: "2027-01-10T14:00:00Z" },
        { decidido_em: "2027-01-10T13:45:00Z" },
        { decidido_em: "2027-01-10T13:30:00Z" },
      ]),
    ).toEqual({ quando: "2027-01-10T14:00:00Z", resolvidas: 3 });
  });
});
