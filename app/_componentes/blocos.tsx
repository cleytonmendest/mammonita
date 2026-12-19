import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  Banknote,
  Barcode,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  Landmark,
  PiggyBank,
  Receipt,
  SlidersHorizontal,
  Undo2,
  Wallet,
  Zap,
} from "lucide-react";
import type { ReactNode } from "react";
import { buttonVariants } from "@/components/ui/button";
import { formatarValor } from "@/lib/contas/valor";
import { mesVizinho, nomeDoMes } from "@/lib/datas/mes";
import type { Forma, TipoDeConta } from "@/lib/despesas/formas";
import { cn } from "@/lib/utils";

// O conteúdo de uma tela logada: título, explicação e os cartões. O espaço no
// fim é para o botão de lançar, que no celular fica por cima da tela.
export function Pagina({
  titulo,
  descricao,
  acoes,
  children,
}: {
  titulo: ReactNode;
  descricao?: ReactNode;
  acoes?: ReactNode;
  children: ReactNode;
}) {
  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-5 px-4 pt-2 pb-28 md:px-8 md:pt-8">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight">{titulo}</h1>
          {descricao && <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{descricao}</p>}
        </div>
        {acoes}
      </header>
      {children}
    </main>
  );
}

export function Secao({
  titulo,
  descricao,
  acao,
  id,
  className,
  children,
}: {
  titulo?: ReactNode;
  descricao?: ReactNode;
  acao?: ReactNode;
  id?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      className={cn(
        "scroll-mt-16 rounded-3xl border border-black/5 bg-card p-5 text-card-foreground md:p-6 dark:border-transparent",
        className,
      )}
    >
      {(titulo || acao) && (
        <div className="mb-4 flex items-start justify-between gap-3">
          <div className="min-w-0">
            {titulo && <h2 className="text-lg font-medium">{titulo}</h2>}
            {descricao && <p className="mt-1 text-sm text-muted-foreground">{descricao}</p>}
          </div>
          {acao}
        </div>
      )}
      {children}
    </section>
  );
}

// O bloco de dentro do cartão, para o total.
export function Destaque({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn("rounded-2xl bg-muted px-4 py-3", className)}>{children}</div>;
}

// "saldo": só o negativo ganha cor. "fluxo": entrada verde, saída vermelha.
export function Valor({
  valor,
  tom = "neutro",
  className,
}: {
  valor: number;
  tom?: "neutro" | "saldo" | "fluxo";
  className?: string;
}) {
  const cor =
    tom === "neutro" ? "" : valor < 0 ? "text-negativo" : tom === "fluxo" && valor > 0 ? "text-positivo" : "";
  return <span className={cn("tabular-nums", cor, className)}>{formatarValor(valor)}</span>;
}

const TONS = [
  "bg-sky-500/15 text-sky-700 dark:text-sky-300",
  "bg-violet-500/15 text-violet-700 dark:text-violet-300",
  "bg-orange-500/15 text-orange-700 dark:text-orange-300",
  "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  "bg-pink-500/15 text-pink-700 dark:text-pink-300",
  "bg-amber-500/15 text-amber-700 dark:text-amber-300",
] as const;

// A mesma conta ganha sempre a mesma cor, pelo nome.
export function tomDoNome(nome: string) {
  let soma = 0;
  for (const letra of nome) soma = (soma * 31 + letra.charCodeAt(0)) >>> 0;
  return TONS[soma % TONS.length];
}

export const TOM_NEUTRO = "bg-muted text-muted-foreground";

export const ICONE_DA_FORMA: Record<Forma, LucideIcon> = {
  debito: Landmark,
  pix: Zap,
  credito: CreditCard,
  boleto: Barcode,
  dinheiro: Banknote,
  nenhuma: Receipt,
};

export const ICONE_DO_TIPO_DE_CONTA: Record<TipoDeConta, LucideIcon> = {
  corrente: Landmark,
  poupanca: PiggyBank,
  dinheiro: Wallet,
};

export const MARCA_DO_MOVIMENTO: Record<string, { icone: LucideIcon; tom: string }> = {
  entrada: { icone: ArrowDownLeft, tom: "bg-positivo/15 text-positivo" },
  saida: { icone: ArrowUpRight, tom: "bg-negativo/15 text-negativo" },
  transferencia: { icone: ArrowLeftRight, tom: TOM_NEUTRO },
  ajuste: { icone: SlidersHorizontal, tom: TOM_NEUTRO },
  estorno: { icone: Undo2, tom: "bg-positivo/15 text-positivo" },
  pagamento_fatura: { icone: ArrowUpRight, tom: "bg-negativo/15 text-negativo" },
};

export function Marcador({ icone: Icone, tom = TOM_NEUTRO }: { icone: LucideIcon; tom?: string }) {
  return (
    <span aria-hidden className={cn("flex size-10 shrink-0 items-center justify-center rounded-full", tom)}>
      <Icone className="size-5" />
    </span>
  );
}

// Uma linha de lista: marcador, nome com detalhe e o valor à direita.
// Linha de lista: título e valor na primeira linha, e o detalhe embaixo dos
// dois, para usar a largura toda no celular. Espera um <div> com o título e o
// detalhe, seguido do <p> do valor.
export const LINHA_COM_VALOR =
  "grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 [&>div]:contents [&>div>p+p]:col-span-2 [&>p]:col-start-2 [&>p]:row-start-1 [&>p]:text-right";

export function Item({
  marcador,
  titulo,
  detalhe,
  valor,
  abaixoDoValor,
}: {
  marcador?: ReactNode;
  titulo: ReactNode;
  detalhe?: ReactNode;
  valor?: ReactNode;
  abaixoDoValor?: ReactNode;
}) {
  return (
    <div className="flex items-center gap-3 py-2.5">
      {marcador}
      <div className="min-w-0 flex-1">
        <p className="break-words">{titulo}</p>
        {detalhe && <p className="text-sm text-muted-foreground">{detalhe}</p>}
      </div>
      {(valor || abaixoDoValor) && (
        <div className="shrink-0 text-right">
          {valor}
          {abaixoDoValor && <p className="text-xs text-muted-foreground">{abaixoDoValor}</p>}
        </div>
      )}
    </div>
  );
}

const SETA = cn(buttonVariants({ variant: "ghost", size: "icon-lg" }), "rounded-full text-muted-foreground");

function Anterior({ mes, caminho }: { mes: string; caminho: string }) {
  return (
    <Link href={`${caminho}?mes=${mesVizinho(mes, -1)}`} aria-label="Mês anterior" className={SETA}>
      <ChevronLeft className="size-5" />
    </Link>
  );
}

function Seguinte({ mes, caminho }: { mes: string; caminho: string }) {
  return (
    <Link href={`${caminho}?mes=${mesVizinho(mes, 1)}`} aria-label="Mês seguinte" className={SETA}>
      <ChevronRight className="size-5" />
    </Link>
  );
}

// O mês no meio, com as setas dos lados.
export function SeletorDeMes({
  mes,
  caminho,
  rotulo,
  aria = "Mês",
  className,
}: {
  mes: string;
  caminho: string;
  rotulo?: ReactNode;
  aria?: string;
  className?: string;
}) {
  return (
    <nav aria-label={aria} className={cn("flex items-center justify-between gap-2", className)}>
      <Anterior mes={mes} caminho={caminho} />
      <span className="text-lg font-medium first-letter:uppercase">{rotulo ?? nomeDoMes(mes)}</span>
      <Seguinte mes={mes} caminho={caminho} />
    </nav>
  );
}

// Só as setas, para o canto de um cartão que tem o mês no título.
export function SetasDoMes({ mes, caminho }: { mes: string; caminho: string }) {
  return (
    <nav aria-label="Mês" className="-mt-1.5 -mr-2 flex shrink-0 items-center">
      <Anterior mes={mes} caminho={caminho} />
      <Seguinte mes={mes} caminho={caminho} />
    </nav>
  );
}

export function TituloDoMes({ mes }: { mes: string }) {
  return <span className="block first-letter:uppercase">{nomeDoMes(mes)}</span>;
}

export function Vazio({ children }: { children: ReactNode }) {
  return <p className="text-sm text-muted-foreground">{children}</p>;
}

export function Falha({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="text-sm text-destructive">
      {children}
    </p>
  );
}

// No computador largo, o formulário de lançar fica numa coluna à direita; no
// celular, vem depois da lista, e o botão de lançar leva até ele.
export function Colunas({ lateral, children }: { lateral: ReactNode; children: ReactNode }) {
  return (
    <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
      <div className="flex min-w-0 flex-col gap-5">{children}</div>
      <div className="flex min-w-0 flex-col gap-5">{lateral}</div>
    </div>
  );
}
