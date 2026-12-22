import Link from "next/link";
import { ChevronRight, CreditCard } from "lucide-react";
import { formatarValor, valorParaDigitar } from "@/lib/contas/valor";
import { diaEMes, mesVizinho, nomeDoMes } from "@/lib/datas/mes";
import type { ResumoDoCartao } from "@/lib/painel/cartoes";
import { cn } from "@/lib/utils";
import { Marcador } from "./blocos";

const nomeCurto = (mes: string) => nomeDoMes(mes).split(" de ")[0];
const maiuscula = (texto: string) => texto.charAt(0).toUpperCase() + texto.slice(1);
const ouTraco = (valor: number | null) => (valor === null ? "—" : formatarValor(valor));
// Ao lado, sem o "R$": os três valores não cabem com ele num terço da linha.
const aoLado = (valor: number | null) => (valor === null ? "—" : valorParaDigitar(valor));

// O que diz a fatura do mês, embaixo do valor.
function situacao(atual: ResumoDoCartao["atual"]) {
  if (!atual) return { texto: "Sem fatura", tom: "text-muted-foreground" };
  if (atual.situacao === "paga")
    return { texto: atual.data ? `Paga em ${diaEMes(atual.data)}` : "Paga", tom: "text-positivo" };
  if (atual.situacao === "vencida") return { texto: `Venceu em ${diaEMes(atual.data!)}`, tom: "text-negativo" };
  return { texto: `Vence em ${diaEMes(atual.data!)}`, tom: "text-muted-foreground" };
}

// Um cartão de crédito na seção Cartões do painel: as datas da fatura do mês
// embaixo do nome; a fatura do mês no centro, a do mês anterior à esquerda e a
// do próximo à direita; e embaixo o limite usado, a barra e o disponível.
// "Usado" é o limite menos o disponível (regra 38): todas as faturas não pagas.
// O cartão inteiro leva à página da fatura dele no mês.
export function CartaoDoMes({ cartao, mes, tom }: { cartao: ResumoDoCartao; mes: string; tom: string }) {
  const { texto, tom: tomDaSituacao } = situacao(cartao.atual);
  return (
    <Link
      href={`/faturas/${cartao.id}?mes=${mes}`}
      className="group flex w-full rounded-3xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      <article className="flex w-full flex-col gap-4 rounded-3xl border border-black/5 bg-card p-4 text-card-foreground transition-colors group-hover:border-border @4xl:p-5 dark:border-transparent dark:group-hover:border-border">
        <div className="flex min-w-0 items-center gap-3">
          <Marcador icone={CreditCard} tom={tom} />
          <div className="flex min-w-0 flex-1 flex-col">
            <h3 className="truncate text-[15px] leading-[22px] font-medium">{cartao.nome}</h3>
            {cartao.datas && (
              <span className="truncate text-[13px] leading-[18px] text-muted-foreground tabular-nums">
                Fecha {diaEMes(cartao.datas.fechamento)} · Vence {diaEMes(cartao.datas.vencimento)}
              </span>
            )}
          </div>
          <ChevronRight aria-hidden className="size-5 shrink-0 text-muted-foreground group-hover:text-foreground" />
        </div>

        <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-end gap-1">
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="text-[13px] leading-[18px] text-muted-foreground">{maiuscula(nomeCurto(mesVizinho(mes, -1)))}</span>
            <span className="text-sm whitespace-nowrap text-muted-foreground tabular-nums">{aoLado(cartao.anterior)}</span>
          </div>
          <div className="flex flex-col items-center gap-0.5 text-center">
            <span className="text-[13px] leading-[18px] text-muted-foreground">Fatura de {nomeCurto(mes)}</span>
            <span className="text-[22px] leading-7 font-semibold whitespace-nowrap tabular-nums">
              {ouTraco(cartao.atual?.total ?? null)}
            </span>
            <span className={cn("text-[13px] leading-[18px]", tomDaSituacao)}>{texto}</span>
          </div>
          <div className="flex min-w-0 flex-col items-end gap-0.5 text-right">
            <span className="text-[13px] leading-[18px] text-muted-foreground">{maiuscula(nomeCurto(mesVizinho(mes, 1)))}</span>
            <span className="text-sm whitespace-nowrap text-muted-foreground tabular-nums">{aoLado(cartao.proximo)}</span>
          </div>
        </div>

        <div className="mt-auto flex flex-col gap-2 text-[13px] leading-[18px] whitespace-nowrap text-muted-foreground tabular-nums">
          <div className="flex flex-wrap justify-between gap-x-2">
            <span>
              Usado <strong className="font-medium text-foreground">{formatarValor(cartao.emAberto)}</strong>
            </span>
            <span>{cartao.limite !== null ? `Limite ${formatarValor(cartao.limite)}` : "Sem limite"}</span>
          </div>
          {cartao.usado !== null && (
            <div
              role="img"
              aria-label={`${formatarValor(cartao.emAberto)} usados de ${formatarValor(cartao.limite!)}`}
              className="h-1.5 overflow-hidden rounded-full bg-muted"
            >
              <div className="h-full rounded-full bg-primary" style={{ width: `${cartao.usado}%` }} />
            </div>
          )}
          {cartao.disponivel !== null && (
            <span>
              Disponível{" "}
              <strong className={cn("font-medium text-foreground", cartao.disponivel < 0 && "text-negativo")}>
                {formatarValor(cartao.disponivel)}
              </strong>
            </span>
          )}
        </div>
      </article>
    </Link>
  );
}
