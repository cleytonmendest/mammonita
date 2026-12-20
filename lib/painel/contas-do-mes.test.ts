import { describe, expect, it } from "vitest";
import { arcosDaRosca, contasAPagar, contasPagas, emFrase, fatiasDoOrcamento } from "./contas-do-mes";

const fatura = (id: string, mes: string, vencimento: string, total: number, status = "aberta") => ({
  fatura_id: id,
  cartao: `Cartão ${id}`,
  mes_referencia: `${mes}-01`,
  vencimento,
  status,
  total,
});

describe("contasAPagar", () => {
  it("junta faturas, previstas e despesas a pagar do mês, por vencimento", () => {
    const r = contasAPagar({
      mes: "2027-01",
      hoje: "2027-01-02",
      faturas: [fatura("a", "2027-01", "2027-01-10", 300, "fechada")],
      previstas: [{ id: "p", nome: "Internet", valor: 100, data: "2027-01-05", mes_conta_fixa: "2027-01-01" }],
      despesas: [{ id: "d", nome: "Boleto da escola", valor: 50.1, data: "2027-01-20" }],
    });
    expect(r.doMes.map((c) => [c.tipo, c.nome])).toEqual([
      ["prevista", "Internet"],
      ["fatura", "Cartão a"],
      ["despesa", "Boleto da escola"],
    ]);
    expect(r.doMes[1].fechada).toBe(true);
    expect(r.total).toBe(450.1);
  });

  it("mantém as atrasadas de meses anteriores e deixa de fora as que ainda não venceram", () => {
    const r = contasAPagar({
      mes: "2027-02",
      hoje: "2027-01-15",
      faturas: [fatura("velha", "2026-12", "2026-12-10", 80), fatura("jan", "2027-01", "2027-01-20", 90)],
      previstas: [],
      despesas: [],
    });
    expect(r.doMes.map((c) => c.id)).toEqual(["velha"]);
  });

  it("sem nada no mês, diz quais vencem primeiro depois dele", () => {
    const r = contasAPagar({
      mes: "2027-01",
      hoje: "2027-01-02",
      faturas: [fatura("fev", "2027-02", "2027-02-10", 300)],
      previstas: [
        { id: "p1", nome: "Seguro", valor: 150, data: "2027-02-01", mes_conta_fixa: "2027-02-01" },
        { id: "p2", nome: "Aluguel", valor: 500, data: "2027-02-01", mes_conta_fixa: "2027-02-01" },
      ],
      despesas: [],
    });
    expect(r.doMes).toEqual([]);
    expect(r.total).toBe(0);
    expect(r.proximas).toEqual({ vencimento: "2027-02-01", nomes: ["Aluguel", "Seguro"], total: 650 });
  });

  it("sem nada depois, não há próximas", () => {
    const r = contasAPagar({ mes: "2027-01", hoje: "2027-01-02", faturas: [], previstas: [], despesas: [] });
    expect(r.proximas).toBeNull();
  });
});

describe("emFrase", () => {
  it("junta os nomes com vírgula e 'e'", () => {
    expect(emFrase([])).toBe("");
    expect(emFrase(["a"])).toBe("a");
    expect(emFrase(["a", "b"])).toBe("a e b");
    expect(emFrase(["a", "b", "c"])).toBe("a, b e c");
  });
});

describe("contasPagas", () => {
  it("põe as compras da fatura paga no mês uma a uma, com a data do pagamento", () => {
    const r = contasPagas({
      daConta: [{ id: "x", nome: "Padaria", valor: 20, data: "2027-01-03", forma: "pix", conta: "Banco A" }],
      compras: [
        { id: "c1", nome: "Mercado", valor: 200.5, fatura_id: "f1", cartao: "Cartão A" },
        { id: "c2", nome: "Farmácia", valor: 30, fatura_id: "f1", cartao: "Cartão A" },
        { id: "c3", nome: "Fora do mês", valor: 999, fatura_id: "f2", cartao: "Cartão B" },
      ],
      pagamentos: [{ fatura_id: "f1", data: "2027-01-10" }],
    });
    expect(r.maiores.map((c) => [c.id, c.data, c.origem])).toEqual([
      ["c1", "2027-01-10", "cartao"],
      ["c2", "2027-01-10", "cartao"],
      ["x", "2027-01-03", "conta"],
    ]);
    expect(r.total).toBe(250.5);
    expect(r.daConta).toEqual({ total: 20, quantidade: 1 });
    expect(r.peloCartao).toEqual({ total: 230.5, quantidade: 2, faturas: 1 });
  });

  it("mostra só as 5 maiores, mas soma todas", () => {
    const daConta = [1, 2, 3, 4, 5, 6].map((v) => ({
      id: `d${v}`,
      nome: `Despesa ${v}`,
      valor: v,
      data: "2027-01-01",
      forma: "debito",
      conta: "Banco A",
    }));
    const r = contasPagas({ daConta, compras: [], pagamentos: [] });
    expect(r.maiores.map((c) => c.valor)).toEqual([6, 5, 4, 3, 2]);
    expect(r.quantidade).toBe(6);
    expect(r.total).toBe(21);
  });
});

describe("fatiasDoOrcamento", () => {
  const linha = (nome: string, gasto: number) => ({ chave: nome, nome, gasto });

  it("deixa as 5 maiores e soma o resto em Outras", () => {
    const fatias = fatiasDoOrcamento([
      linha("A", 60),
      linha("B", 50),
      linha("C", 40),
      linha("D", 30),
      linha("E", 10),
      linha("F", 6),
      linha("G", 4),
      linha("Sem gasto", 0),
    ]);
    expect(fatias.map((f) => f.nome)).toEqual(["A", "B", "C", "D", "E", "Outras"]);
    expect(fatias[5]).toMatchObject({ valor: 10, outras: 2 });
    expect(fatias.reduce((soma, f) => soma + f.parte, 0)).toBeCloseTo(1);
  });

  it("sem gasto, não há fatias", () => {
    expect(fatiasDoOrcamento([linha("A", 0)])).toEqual([]);
  });
});

describe("arcosDaRosca", () => {
  it("divide a volta com um vão entre as fatias", () => {
    const volta = 2 * Math.PI * 66;
    const [a, b] = arcosDaRosca([0.25, 0.75], 66);
    expect(a.traco).toBeCloseTo(volta * 0.25 - 2);
    expect(a.inicio).toBeCloseTo(0);
    expect(b.inicio).toBeCloseTo(-volta * 0.25);
    expect(a.traco + a.resto).toBeCloseTo(volta);
  });

  it("uma fatia só fecha o círculo, sem vão", () => {
    const [a] = arcosDaRosca([1], 66);
    expect(a.traco).toBeCloseTo(2 * Math.PI * 66);
  });
});
