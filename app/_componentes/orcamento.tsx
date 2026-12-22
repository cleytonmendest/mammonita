import { formatarValor } from "@/lib/contas/valor";
import { barraDoOrcamento, textoDaBarra } from "@/lib/painel/contas";
import { cn } from "@/lib/utils";
import { Valor } from "./blocos";

const COR_DA_BARRA = { passou: "bg-negativo", perto: "bg-aviso", dentro: "bg-primary" } as const;
const COR_DO_TEXTO = { passou: "text-negativo", perto: "text-aviso", dentro: "text-muted-foreground" } as const;

// Uma categoria com limite: o gasto na barra, o previsto mais claro depois dele
// e, quando passou, a marca de onde o limite termina. Sem `ponto`, a linha do
// nome some, como na página da própria categoria.
export function BarraDaCategoria({
  linha,
  ponto,
}: {
  linha: { nome: string; gasto: number; previsto: number; orcamento: number };
  ponto?: string;
}) {
  const barra = barraDoOrcamento(linha)!;
  const { situacao, texto } = textoDaBarra(linha);
  const rotulo =
    `${linha.nome}: ${formatarValor(linha.gasto)} gastos de ${formatarValor(linha.orcamento)}` +
    (linha.previsto !== 0 ? `, mais ${formatarValor(linha.previsto)} previsto` : "");
  return (
    <div className="flex flex-col gap-2">
      {ponto && (
        <div className="flex items-center gap-2.5">
          <span aria-hidden className={cn("size-2.5 shrink-0 rounded-full", ponto)} />
          <span className="min-w-0 flex-1 break-words">{linha.nome}</span>
          <Valor valor={linha.gasto} className="whitespace-nowrap" />
        </div>
      )}
      <div role="img" aria-label={rotulo} className="relative flex h-2.5 overflow-hidden rounded-full bg-muted">
        <span className={cn("h-full", COR_DA_BARRA[situacao])} style={{ width: `${barra.gasto}%` }} />
        {barra.previsto > 0 && <span className="h-full bg-aviso/60" style={{ width: `${barra.previsto}%` }} />}
        {barra.passou && <span className="absolute inset-y-0 w-0.5 bg-foreground" style={{ left: `${barra.limite}%` }} />}
      </div>
      <p className={cn("text-[13px] leading-[18px]", COR_DO_TEXTO[situacao])}>{texto}</p>
    </div>
  );
}
