// Formulários da fatura: o pagamento e a correção das datas reais.

const DATA = /^\d{4}-\d{2}-\d{2}$/;

function campo(dados: FormData, nome: string) {
  return String(dados.get(nome) ?? "").trim();
}

export function lerPagamento(dados: FormData): { pagamento: { conta_id: string; data: string } } | { erro: string } {
  const conta = campo(dados, "conta");
  if (!conta) return { erro: "Escolha a conta que pagou." };
  const data = campo(dados, "data");
  if (!DATA.test(data)) return { erro: "Informe a data do pagamento." };
  return { pagamento: { conta_id: conta, data } };
}

export function lerDatas(
  dados: FormData,
): { datas: { data_fechamento: string; vencimento: string } } | { erro: string } {
  const fechamento = campo(dados, "fechamento");
  if (!DATA.test(fechamento)) return { erro: "Informe a data de fechamento." };
  const vencimento = campo(dados, "vencimento");
  if (!DATA.test(vencimento)) return { erro: "Informe o vencimento." };
  if (vencimento <= fechamento) return { erro: "O vencimento precisa ser depois do fechamento." };
  return { datas: { data_fechamento: fechamento, vencimento } };
}
