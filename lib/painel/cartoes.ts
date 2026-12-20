import { mesVizinho } from "@/lib/datas/mes";

// A seção Cartões do painel: para cada cartão, a fatura que vence no mês
// escolhido (regra 13), a do mês anterior e a do próximo, e o limite (regra 38).

export type CartaoDoPainel = { id: string; nome: string };
export type LimiteDoCartao = { cartao_id: string; limite: number | null; em_aberto: number; disponivel: number | null };
export type FaturaDoCartao = {
  id: string;
  cartao_id: string;
  mes_referencia: string;
  data_fechamento: string;
  vencimento: string;
  status: "aberta" | "fechada" | "paga";
};
export type ItemDaFatura = { fatura_id: string; tipo: "saida" | "estorno"; valor: number };
export type PagamentoDaFatura = { fatura_id: string; data: string };

export type FaturaDoMes = {
  total: number;
  // paga: com a data do pagamento, se houver um. vencida: passou do vencimento sem pagar.
  situacao: "paga" | "vencida" | "a_vencer";
  data: string | null;
};

export type ResumoDoCartao = {
  id: string;
  nome: string;
  // Datas da fatura que vence no mês; sem fatura no mês, não há datas.
  datas: { fechamento: string; vencimento: string } | null;
  anterior: number | null;
  atual: FaturaDoMes | null;
  proximo: number | null;
  limite: number | null;
  emAberto: number;
  disponivel: number | null;
  // Parte do limite em uso, de 0 a 100; sem limite, não há parte.
  usado: number | null;
};

// Soma em centavos, para não acumular erro de ponto flutuante.
const centavos = (valor: number) => Math.round(Number(valor) * 100);

export function resumoDosCartoes({
  mes,
  hoje,
  cartoes,
  limites,
  faturas,
  itens,
  pagamentos,
}: {
  mes: string;
  hoje: string;
  cartoes: CartaoDoPainel[];
  limites: LimiteDoCartao[];
  faturas: FaturaDoCartao[];
  itens: ItemDaFatura[];
  pagamentos: PagamentoDaFatura[];
}): ResumoDoCartao[] {
  // O estorno abate da fatura em que está.
  const totalDa = new Map<string, number>();
  for (const i of itens) {
    const valor = i.tipo === "estorno" ? -centavos(i.valor) : centavos(i.valor);
    totalDa.set(i.fatura_id, (totalDa.get(i.fatura_id) ?? 0) + valor);
  }
  const pagaEm = new Map(pagamentos.map((p) => [p.fatura_id, p.data]));
  const limiteDo = new Map(limites.map((l) => [l.cartao_id, l]));
  const anterior = mesVizinho(mes, -1);
  const proximo = mesVizinho(mes, 1);

  const faturaDe = (cartaoId: string, doMes: string) =>
    faturas.find((f) => f.cartao_id === cartaoId && f.mes_referencia.slice(0, 7) === doMes);
  const totalDe = (f: FaturaDoCartao | undefined) => (f ? (totalDa.get(f.id) ?? 0) / 100 : null);

  return [...cartoes]
    .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"))
    .map((c) => {
      const atual = faturaDe(c.id, mes);
      const limite = limiteDo.get(c.id);
      const valorDoLimite = limite?.limite == null ? null : Number(limite.limite);
      const emAberto = Number(limite?.em_aberto ?? 0);
      return {
        id: c.id,
        nome: c.nome,
        datas: atual ? { fechamento: atual.data_fechamento, vencimento: atual.vencimento } : null,
        anterior: totalDe(faturaDe(c.id, anterior)),
        atual: atual
          ? {
              total: totalDe(atual)!,
              situacao: atual.status === "paga" ? "paga" : atual.vencimento < hoje ? "vencida" : "a_vencer",
              data: atual.status === "paga" ? (pagaEm.get(atual.id) ?? null) : atual.vencimento,
            }
          : null,
        proximo: totalDe(faturaDe(c.id, proximo)),
        limite: valorDoLimite,
        emAberto,
        disponivel: valorDoLimite === null ? null : Number(limite?.disponivel ?? valorDoLimite - emAberto),
        usado:
          valorDoLimite === null || valorDoLimite <= 0
            ? null
            : Math.min(Math.max((emAberto / valorDoLimite) * 100, 0), 100),
      };
    });
}
