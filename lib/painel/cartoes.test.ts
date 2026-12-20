import { describe, expect, it } from "vitest";
import { resumoDosCartoes, type FaturaDoCartao } from "./cartoes";

const fatura = (id: string, cartao_id: string, mes: string, vencimento: string, status: FaturaDoCartao["status"]) => ({
  id,
  cartao_id,
  mes_referencia: `${mes}-01`,
  data_fechamento: `${mes}-03`,
  vencimento,
  status,
});

describe("resumoDosCartoes", () => {
  const base = {
    mes: "2027-03",
    hoje: "2027-03-15",
    cartoes: [
      { id: "b", nome: "Cartão Beta" },
      { id: "a", nome: "Cartão Alfa" },
    ],
    limites: [
      { cartao_id: "a", limite: 2000, em_aberto: 500, disponivel: 1500 },
      { cartao_id: "b", limite: null, em_aberto: 80, disponivel: null },
    ],
  };

  it("mostra a fatura do mês paga, com a anterior e a próxima, e o limite em uso", () => {
    const [alfa] = resumoDosCartoes({
      ...base,
      faturas: [
        fatura("f2", "a", "2027-02", "2027-02-10", "paga"),
        fatura("f3", "a", "2027-03", "2027-03-10", "paga"),
        fatura("f4", "a", "2027-04", "2027-04-10", "aberta"),
      ],
      itens: [
        { fatura_id: "f2", tipo: "saida", valor: 100.1 },
        { fatura_id: "f3", tipo: "saida", valor: 300 },
        { fatura_id: "f3", tipo: "saida", valor: 50.2 },
        { fatura_id: "f3", tipo: "estorno", valor: 20.1 },
        { fatura_id: "f4", tipo: "saida", valor: 500 },
      ],
      pagamentos: [{ fatura_id: "f3", data: "2027-03-08" }],
    });
    expect(alfa).toEqual({
      id: "a",
      nome: "Cartão Alfa",
      datas: { fechamento: "2027-03-03", vencimento: "2027-03-10" },
      anterior: 100.1,
      atual: { total: 330.1, situacao: "paga", data: "2027-03-08" },
      proximo: 500,
      limite: 2000,
      emAberto: 500,
      disponivel: 1500,
      usado: 25,
    });
  });

  it("separa a fatura vencida da que ainda vai vencer", () => {
    const [alfa, beta] = resumoDosCartoes({
      ...base,
      faturas: [fatura("f1", "a", "2027-03", "2027-03-10", "fechada"), fatura("f2", "b", "2027-03", "2027-03-20", "aberta")],
      itens: [{ fatura_id: "f1", tipo: "saida", valor: 40 }],
      pagamentos: [],
    });
    expect(alfa.atual).toEqual({ total: 40, situacao: "vencida", data: "2027-03-10" });
    expect(beta.atual).toEqual({ total: 0, situacao: "a_vencer", data: "2027-03-20" });
  });

  it("sem fatura no mês nem limite, deixa os campos vazios", () => {
    const [, beta] = resumoDosCartoes({ ...base, faturas: [], itens: [], pagamentos: [] });
    expect(beta).toMatchObject({ datas: null, anterior: null, atual: null, proximo: null, limite: null, disponivel: null, usado: null });
  });
});
