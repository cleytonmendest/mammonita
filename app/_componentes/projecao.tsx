import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatarValor, valorParaDigitar } from "@/lib/contas/valor";
import { mesCurto, nomeDoMes } from "@/lib/datas/mes";
import { barraDaProjecao, colunasDaProjecao, type MesDaProjecao } from "@/lib/painel/projecao";
import { cn } from "@/lib/utils";
import { Valor } from "./blocos";

// Peças da projeção dos próximos meses: o cartão do painel e a página de detalhes.

const SERIES = [
  { chave: "faturas", rotulo: "Faturas", cor: "bg-serie-faturas" },
  { chave: "contasFixas", rotulo: "Contas fixas", cor: "bg-serie-fixas" },
  { chave: "sobra", rotulo: "Sobra", cor: "bg-serie-sobra" },
] as const;

export function rotuloDoMes(mes: string) {
  return mesCurto(`${mes}-01`);
}

// O que a barra mostra, por extenso, para quem usa leitor de tela.
export function resumoDoMes(m: MesDaProjecao) {
  return `${nomeDoMes(m.mes)}: entram ${formatarValor(m.entradas)}, faturas ${formatarValor(m.faturas)}, contas fixas ${formatarValor(m.contasFixas)}, ${m.sobra < 0 ? "faltam" : "sobram"} ${formatarValor(Math.abs(m.sobra))}.`;
}

export function LegendaDaProjecao({ className }: { className?: string }) {
  return (
    <ul className={cn("flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground", className)}>
      {SERIES.map((s) => (
        <li key={s.chave} className="flex items-center gap-1.5">
          <span aria-hidden className={cn("size-2.5 rounded-[3px]", s.cor)} />
          {s.rotulo}
        </li>
      ))}
    </ul>
  );
}

const maiuscula = (texto: string) => texto.charAt(0).toUpperCase() + texto.slice(1);

// "Jan/27": o mês curto da linha do painel.
function mesDaLinha(mes: string) {
  const [nome, ano] = rotuloDoMes(mes).split("/");
  return `${maiuscula(nome)}/${ano.slice(2)}`;
}

// O cartão do painel: uma linha por mês, com o mês, a barra das entradas
// divididas em faturas, contas fixas e sobra, e a sobra sem o "R$".
export function MesesDaProjecao({ meses }: { meses: MesDaProjecao[] }) {
  return (
    <div className="flex flex-col gap-4">
      <ul className="flex flex-col gap-3">
        {meses.map((m) => {
          const barra = barraDaProjecao(m);
          return (
            <li key={m.mes} className="grid grid-cols-[52px_minmax(0,1fr)_auto] items-center gap-3">
              <span className="text-[13px] leading-[18px] text-muted-foreground">{mesDaLinha(m.mes)}</span>
              <div role="img" aria-label={resumoDoMes(m)} className="flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-muted">
                {SERIES.map((s) =>
                  barra[s.chave] > 0 ? <div key={s.chave} className={s.cor} style={{ width: `${barra[s.chave]}%` }} /> : null,
                )}
              </div>
              <span
                className={cn(
                  "min-w-21 text-right font-medium tabular-nums",
                  m.sobra < 0 ? "text-negativo" : "text-positivo",
                )}
              >
                {valorParaDigitar(m.sobra)}
              </span>
            </li>
          );
        })}
      </ul>
      <LegendaDaProjecao className="text-[13px] leading-[18px]" />
    </div>
  );
}


// O gráfico da página de detalhes: uma coluna por mês, a sobra no alto.
// A coluna mais alta ocupa a altura toda; as outras ficam na mesma escala. No
// celular a coluna é estreita demais para o valor: ele fica no toque e na tabela.
export function GraficoDaProjecao({ meses }: { meses: MesDaProjecao[] }) {
  const colunas = colunasDaProjecao(meses);
  return (
    <div className="@container">
      <div className="flex items-stretch gap-2 border-b border-border">
        {meses.map((m, i) => {
          const coluna = colunas[i];
          // De cima para baixo: sobra, contas fixas, faturas. A parte de cima
          // ganha o canto arredondado; a base fica reta.
          const partes = [...SERIES].reverse().filter((s) => coluna[s.chave] > 0);
          const total = coluna.faturas + coluna.contasFixas + coluna.sobra;
          return (
            <Tooltip key={m.mes}>
              <TooltipTrigger asChild>
                {/* A área toda do mês é o alvo do toque, não só a coluna fina. */}
                <div
                  tabIndex={0}
                  aria-label={resumoDoMes(m)}
                  className="flex h-56 min-w-0 flex-1 flex-col items-center justify-end rounded-t-lg outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {/* O valor fica logo acima da coluna, na altura dela. */}
                  <Valor
                    valor={m.sobra}
                    className={cn(
                      "mb-1.5 hidden text-xs font-medium @lg:block @2xl:text-sm",
                      m.sobra < 0 ? "text-negativo" : "text-foreground",
                    )}
                  />
                  <div className="flex w-6 flex-col gap-0.5" style={{ height: `${(total / 100) * 12}rem` }}>
                    {partes.map((s, j) => (
                      <div
                        key={s.chave}
                        className={cn(s.cor, j === 0 && "rounded-t-[4px]")}
                        style={{ height: `${(coluna[s.chave] / total) * 100}%` }}
                      />
                    ))}
                  </div>
                </div>
              </TooltipTrigger>
              <TooltipContent side="top" className="flex flex-col items-start gap-0.5">
                <span className="font-medium">{maiuscula(nomeDoMes(m.mes))}</span>
                <span>Entradas: {formatarValor(m.entradas)}</span>
                <span>Faturas: {formatarValor(m.faturas)}</span>
                <span>Contas fixas: {formatarValor(m.contasFixas)}</span>
                <span>
                  {m.sobra < 0 ? "Falta" : "Sobra"}: {formatarValor(Math.abs(m.sobra))}
                </span>
              </TooltipContent>
            </Tooltip>
          );
        })}
      </div>
      <div aria-hidden className="mt-2 flex gap-2 text-xs text-muted-foreground @2xl:text-sm">
        {meses.map((m) => (
          <span key={m.mes} className="min-w-0 flex-1 text-center">
            <span className="@lg:hidden">{maiuscula(rotuloDoMes(m.mes).slice(0, 3))}</span>
            <span className="hidden @lg:inline">{maiuscula(rotuloDoMes(m.mes))}</span>
          </span>
        ))}
      </div>
    </div>
  );
}
