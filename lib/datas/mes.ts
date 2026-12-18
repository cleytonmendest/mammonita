// Datas no formato do banco ("2026-12-18") e meses como "2026-12", sempre no
// fuso de São Paulo, como as datas de compra e de movimento.

const NOMES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

export function hojeEmSaoPaulo(agora: Date = new Date()): string {
  return agora.toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
}

// O mês pedido na URL, ou o mês de hoje quando vier vazio ou inválido.
export function lerMes(texto: string | undefined, hoje: string): string {
  if (texto && /^\d{4}-(0[1-9]|1[0-2])$/.test(texto)) return texto;
  return hoje.slice(0, 7);
}

export function mesVizinho(mes: string, delta: number): string {
  const [ano, numero] = mes.split("-").map(Number);
  const data = new Date(Date.UTC(ano, numero - 1 + delta, 1));
  return data.toISOString().slice(0, 7);
}

// Primeiro dia do mês e primeiro dia do mês seguinte, para filtrar [início, fim).
export function limitesDoMes(mes: string): { inicio: string; fim: string } {
  return { inicio: `${mes}-01`, fim: `${mesVizinho(mes, 1)}-01` };
}

export function nomeDoMes(mes: string): string {
  const [ano, numero] = mes.split("-").map(Number);
  return `${NOMES[numero - 1]} de ${ano}`;
}

// "2027-01-01" vira "jan/2027".
export function mesCurto(data: string): string {
  const [ano, numero] = data.split("-").map(Number);
  return `${NOMES[numero - 1].slice(0, 3)}/${ano}`;
}

// "2026-12-05" vira "05/12".
export function diaEMes(data: string): string {
  const [, mes, dia] = data.split("-");
  return `${dia}/${mes}`;
}

// "2026-12-25" vira "25/12/2026".
export function dataCompleta(data: string): string {
  const [ano, mes, dia] = data.split("-");
  return `${dia}/${mes}/${ano}`;
}

// "2026-12-18T18:12:24+00:00" vira "18/12/2026 às 15:12", no horário de Brasília.
export function dataEHora(iso: string): string {
  const texto = new Date(iso).toLocaleString("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
  return texto.replace(", ", " às ");
}
