import Link from "next/link";
import { formatarValor } from "@/lib/contas/valor";
import type { Tom } from "@/lib/cores";
import { arcosDaRosca, type Fatia } from "@/lib/painel/contas-do-mes";
import { cn } from "@/lib/utils";

// As classes ficam escritas por inteiro para o Tailwind encontrá-las.
export const TRACO_DA_COR: Record<Tom | "outras", string> = {
  sky: "stroke-marcador-sky",
  violet: "stroke-marcador-violet",
  orange: "stroke-marcador-orange",
  emerald: "stroke-marcador-emerald",
  pink: "stroke-marcador-pink",
  amber: "stroke-marcador-amber",
  teal: "stroke-marcador-teal",
  indigo: "stroke-marcador-indigo",
  lime: "stroke-marcador-lime",
  cyan: "stroke-marcador-cyan",
  fuchsia: "stroke-marcador-fuchsia",
  rose: "stroke-marcador-rose",
  yellow: "stroke-marcador-yellow",
  blue: "stroke-marcador-blue",
  neutro: "stroke-muted-foreground",
  outras: "stroke-serie-outras",
};

export const PONTO_DA_FATIA: Record<Tom | "outras", string> = {
  sky: "bg-marcador-sky",
  violet: "bg-marcador-violet",
  orange: "bg-marcador-orange",
  emerald: "bg-marcador-emerald",
  pink: "bg-marcador-pink",
  amber: "bg-marcador-amber",
  teal: "bg-marcador-teal",
  indigo: "bg-marcador-indigo",
  lime: "bg-marcador-lime",
  cyan: "bg-marcador-cyan",
  fuchsia: "bg-marcador-fuchsia",
  rose: "bg-marcador-rose",
  yellow: "bg-marcador-yellow",
  blue: "bg-marcador-blue",
  neutro: "bg-muted-foreground",
  outras: "bg-serie-outras",
};

const RAIO = 66;

function porcentagem(parte: number): string {
  const inteira = Math.round(parte * 100);
  return inteira === 0 ? "<1%" : `${inteira}%`;
}

// A rosca do Orçamento: uma fatia por categoria, o total no meio e a legenda
// com o valor e a parte de cada uma. Com `enderecoDa`, a linha da legenda leva
// à página da categoria.
export function Rosca({
  fatias,
  total,
  rotulo,
  corDa,
  enderecoDa,
}: {
  fatias: Fatia[];
  total: number;
  rotulo: string;
  corDa: (fatia: Fatia) => Tom | "outras";
  enderecoDa?: (fatia: Fatia) => string | null;
}) {
  const arcos = arcosDaRosca(
    fatias.map((f) => f.parte),
    RAIO,
  );
  return (
    <div className="flex flex-wrap items-center justify-center gap-5">
      <div className="relative size-44 shrink-0">
        <svg viewBox="0 0 176 176" role="img" aria-label={`${rotulo}: ${formatarValor(total)}`} className="size-full -rotate-90">
          {fatias.map((f, i) => (
            <circle
              key={f.chave}
              cx="88"
              cy="88"
              r={RAIO}
              fill="none"
              strokeWidth="22"
              strokeDasharray={`${arcos[i].traco.toFixed(2)} ${arcos[i].resto.toFixed(2)}`}
              strokeDashoffset={arcos[i].inicio.toFixed(2)}
              className={TRACO_DA_COR[corDa(f)]}
            />
          ))}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-0.5 text-center">
          <span className="text-[13px] leading-[18px] text-muted-foreground">{rotulo}</span>
          <span className="text-base font-semibold tabular-nums">{formatarValor(total)}</span>
        </div>
      </div>
      <ul className="flex min-w-0 flex-[1_1_220px] flex-col">
        {fatias.map((f) => {
          const endereco = enderecoDa?.(f) ?? null;
          const conteudo = (
            <>
              <span aria-hidden className={cn("size-2.5 rounded-full", PONTO_DA_FATIA[corDa(f)])} />
              <span className="truncate">{f.outras > 0 ? `${f.nome} (${f.outras})` : f.nome}</span>
              <span className="text-right whitespace-nowrap tabular-nums">{formatarValor(f.valor)}</span>
              <span className="text-right text-muted-foreground tabular-nums">{porcentagem(f.parte)}</span>
            </>
          );
          return (
            <li key={f.chave}>
              {endereco ? (
                <Link
                  href={endereco}
                  className="-mx-2 grid grid-cols-[10px_minmax(0,1fr)_auto_36px] items-center gap-2 rounded-xl px-2 py-1 text-sm transition-colors hover:bg-muted"
                >
                  {conteudo}
                </Link>
              ) : (
                <div className="grid grid-cols-[10px_minmax(0,1fr)_auto_36px] items-center gap-2 py-1 text-sm">{conteudo}</div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
