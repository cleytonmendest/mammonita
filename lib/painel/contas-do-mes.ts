// O que o painel mostra do mês escolhido em Contas a pagar, Contas pagas e na
// rosca do Orçamento (spec, App > Painel). Tudo aqui é cálculo puro: a página
// busca as linhas no banco e passa para cá.

export type FaturaEmAberto = {
  fatura_id: string;
  cartao: string;
  mes_referencia: string;
  vencimento: string;
  status: string;
  total: number;
};
export type PrevistaDeSaida = { id: string; nome: string; valor: number; data: string; mes_conta_fixa: string };
export type DespesaAPagar = { id: string; nome: string; valor: number; data: string };

export type ContaAPagar = {
  id: string;
  tipo: "fatura" | "prevista" | "despesa";
  nome: string;
  vencimento: string;
  valor: number;
  // O mês a que a conta pertence: o da fatura, o da conta fixa ou o da despesa.
  mes: string;
  fechada: boolean;
};

export type Proximas = { vencimento: string; nomes: string[]; total: number };

const centavos = (valor: number) => Math.round(valor * 100) / 100;

const porVencimento = (a: ContaAPagar, b: ContaAPagar) =>
  a.vencimento.localeCompare(b.vencimento) || a.nome.localeCompare(b.nome, "pt-BR");

// As contas do mês, mais as atrasadas de meses anteriores. Sem nenhuma, o
// painel mostra as próximas: as que vencem primeiro depois do mês.
export function contasAPagar({
  mes,
  hoje,
  faturas,
  previstas,
  despesas,
}: {
  mes: string;
  hoje: string;
  faturas: FaturaEmAberto[];
  previstas: PrevistaDeSaida[];
  despesas: DespesaAPagar[];
}): { doMes: ContaAPagar[]; total: number; proximas: Proximas | null } {
  const todas: ContaAPagar[] = [
    ...faturas.map((f) => ({
      id: f.fatura_id,
      tipo: "fatura" as const,
      nome: f.cartao,
      vencimento: f.vencimento,
      valor: Number(f.total),
      mes: f.mes_referencia.slice(0, 7),
      fechada: f.status === "fechada",
    })),
    ...previstas.map((p) => ({
      id: p.id,
      tipo: "prevista" as const,
      nome: p.nome,
      vencimento: p.data,
      valor: Number(p.valor),
      mes: p.mes_conta_fixa.slice(0, 7),
      fechada: false,
    })),
    ...despesas.map((d) => ({
      id: d.id,
      tipo: "despesa" as const,
      nome: d.nome,
      vencimento: d.data,
      valor: Number(d.valor),
      mes: d.data.slice(0, 7),
      fechada: false,
    })),
  ];

  const doMes = todas.filter((c) => c.mes === mes || (c.mes < mes && c.vencimento < hoje)).sort(porVencimento);
  const total = centavos(doMes.reduce((soma, c) => soma + c.valor, 0));

  const depois = todas.filter((c) => c.mes > mes).sort(porVencimento);
  const primeira = depois[0];
  const proximas = primeira
    ? (() => {
        const doDia = depois.filter((c) => c.vencimento === primeira.vencimento);
        return {
          vencimento: primeira.vencimento,
          nomes: doDia.map((c) => c.nome),
          total: centavos(doDia.reduce((soma, c) => soma + c.valor, 0)),
        };
      })()
    : null;

  return { doMes, total, proximas };
}

// Os nomes numa frase: "a, b e c".
export function emFrase(nomes: string[]): string {
  if (nomes.length <= 1) return nomes[0] ?? "";
  return `${nomes.slice(0, -1).join(", ")} e ${nomes[nomes.length - 1]}`;
}

export type PagaDaConta = {
  id: string;
  nome: string;
  valor: number;
  // A data em que o dinheiro saiu: a do pagamento no boleto, senão a do movimento.
  data: string;
  forma: string;
  conta: string;
};
export type CompraDeFatura = { id: string; nome: string; valor: number; fatura_id: string; cartao: string };
export type PagamentoDeFatura = { fatura_id: string; data: string };

export type ContaPaga = {
  id: string;
  nome: string;
  valor: number;
  data: string;
  origem: "conta" | "cartao";
  // De onde saiu: a conta, na paga direto da conta; o cartão, na compra de uma fatura.
  onde: string;
  // A forma de pagamento, só na paga direto da conta.
  forma: string | null;
};

// As despesas pagas no mês. A compra de uma fatura paga no mês entra uma a
// uma, com a data do pagamento da fatura; o pagamento em si não entra.
export function contasPagas({
  daConta,
  compras,
  pagamentos,
}: {
  daConta: PagaDaConta[];
  compras: CompraDeFatura[];
  pagamentos: PagamentoDeFatura[];
}) {
  const pagaEm = new Map(pagamentos.map((p) => [p.fatura_id, p.data]));
  const doCartao = compras.filter((c) => pagaEm.has(c.fatura_id));
  const todas: ContaPaga[] = [
    ...daConta.map((d) => ({
      id: d.id,
      nome: d.nome,
      valor: Number(d.valor),
      data: d.data,
      origem: "conta" as const,
      onde: d.conta,
      forma: d.forma,
    })),
    ...doCartao.map((c) => ({
      id: c.id,
      nome: c.nome,
      valor: Number(c.valor),
      data: pagaEm.get(c.fatura_id) as string,
      origem: "cartao" as const,
      onde: c.cartao,
      forma: null,
    })),
  ].sort((a, b) => b.valor - a.valor || b.data.localeCompare(a.data) || a.nome.localeCompare(b.nome, "pt-BR"));

  const somaDe = (lista: ContaPaga[]) => centavos(lista.reduce((soma, c) => soma + c.valor, 0));
  const daContaPagas = todas.filter((c) => c.origem === "conta");
  const peloCartao = todas.filter((c) => c.origem === "cartao");

  return {
    total: somaDe(todas),
    quantidade: todas.length,
    daConta: { total: somaDe(daContaPagas), quantidade: daContaPagas.length },
    peloCartao: {
      total: somaDe(peloCartao),
      quantidade: peloCartao.length,
      faturas: new Set(doCartao.map((c) => c.fatura_id)).size,
    },
    maiores: todas.slice(0, 5),
  };
}

export type Fatia = { chave: string; nome: string; valor: number; parte: number; outras: number };

// As 5 categorias com mais gasto e o resto somado em "Outras".
export function fatiasDoOrcamento(linhas: { chave: string; nome: string; gasto: number }[], maximo = 5): Fatia[] {
  const comGasto = linhas
    .filter((l) => l.gasto > 0)
    .sort((a, b) => b.gasto - a.gasto || a.nome.localeCompare(b.nome, "pt-BR"));
  const total = comGasto.reduce((soma, l) => soma + l.gasto, 0);
  if (total <= 0) return [];
  const fatias: Fatia[] = comGasto
    .slice(0, maximo)
    .map((l) => ({ chave: l.chave, nome: l.nome, valor: centavos(l.gasto), parte: l.gasto / total, outras: 0 }));
  const resto = comGasto.slice(maximo);
  if (resto.length > 0) {
    const valor = resto.reduce((soma, l) => soma + l.gasto, 0);
    fatias.push({ chave: "outras", nome: "Outras", valor: centavos(valor), parte: valor / total, outras: resto.length });
  }
  return fatias;
}

// Cada fatia vira um arco do círculo: o traço e onde ele começa, com um vão
// entre as fatias quando há mais de uma.
export function arcosDaRosca(partes: number[], raio: number, vao = 2): { traco: number; resto: number; inicio: number }[] {
  const volta = 2 * Math.PI * raio;
  const comVao = partes.length > 1 ? vao : 0;
  let andado = 0;
  return partes.map((parte) => {
    const tamanho = parte * volta;
    const traco = Math.max(tamanho - comVao, 0);
    const arco = { traco, resto: volta - traco, inicio: -andado };
    andado += tamanho;
    return arco;
  });
}
