// Lê um valor em reais digitado no formato brasileiro, como "1.234,56", "-50"
// ou "R$ 10,5". Devolve null quando não é um valor com até duas casas decimais.
export function lerValor(texto: string): number | null {
  const limpo = texto.replace(/R\$/i, "").replace(/\s/g, "");
  let normal = limpo;
  if (limpo.includes(",")) {
    normal = limpo.replace(/\./g, "").replace(",", ".");
  } else if (/^-?\d{1,3}(\.\d{3})+$/.test(limpo)) {
    // Sem vírgula, ponto a cada três dígitos é milhar: "1.234" são mil reais.
    normal = limpo.replace(/\./g, "");
  }
  if (!/^-?\d+(\.\d{1,2})?$/.test(normal)) return null;
  return Number(normal);
}

// Dia do mês de 1 a 31, como no fechamento e no vencimento do cartão.
export function lerDia(texto: string): number | null {
  const dia = Number(texto);
  return texto.trim() !== "" && Number.isInteger(dia) && dia >= 1 && dia <= 31 ? dia : null;
}

// Os finais do cartão digitados num campo só, como "1234, 5678": separados por
// vírgula, ponto e vírgula ou espaço, sem repetir, na ordem digitada. Devolve
// null quando algum não tem exatamente 4 dígitos.
export function lerFinais(texto: string): string[] | null {
  const finais = texto.split(/[\s,;]+/).filter(Boolean);
  if (!finais.every((f) => /^[0-9]{4}$/.test(f))) return null;
  return [...new Set(finais)];
}

const REAIS = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

// Valor em reais para mostrar na tela, como "R$ 1.234,56".
export function formatarValor(valor: number): string {
  return REAIS.format(valor);
}

// Valor guardado no formato em que a pessoa digita: 1234.5 vira "1.234,50".
export function valorParaDigitar(valor: number): string {
  return valor.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
