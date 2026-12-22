import { corDoNome, type Tom } from "@/lib/cores";
import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  Banknote,
  Barcode,
  Building2,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  Landmark,
  PiggyBank,
  Receipt,
  SlidersHorizontal,
  Target,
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
// `marcador` vai ao lado do título, como na página de uma conta ou de um cartão.
export function Pagina({
  titulo,
  descricao,
  acoes,
  marcador,
  children,
}: {
  titulo: ReactNode;
  descricao?: ReactNode;
  acoes?: ReactNode;
  marcador?: ReactNode;
  children: ReactNode;
}) {
  const titulos = (
    <div className="min-w-0">
      <h1 className="text-2xl font-semibold tracking-tight">{titulo}</h1>
      {descricao && <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{descricao}</p>}
    </div>
  );
  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-5 px-4 pt-2 pb-28 md:px-8 md:pt-8">
      <header className="flex flex-wrap items-end justify-between gap-3">
        {marcador ? (
          <div className="flex min-w-0 items-center gap-3">
            {marcador}
            {titulos}
          </div>
        ) : (
          titulos
        )}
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

// Fundo na cor a 15% e o ícone no tom da cor para o tema (globals.css). O
// neutro é o cinza de Sem categoria.
export const TOM_DA_COR: Record<Tom, string> = {
  sky: "bg-marcador-sky/15 text-marcador-sky-icone",
  violet: "bg-marcador-violet/15 text-marcador-violet-icone",
  orange: "bg-marcador-orange/15 text-marcador-orange-icone",
  emerald: "bg-marcador-emerald/15 text-marcador-emerald-icone",
  pink: "bg-marcador-pink/15 text-marcador-pink-icone",
  amber: "bg-marcador-amber/15 text-marcador-amber-icone",
  teal: "bg-marcador-teal/15 text-marcador-teal-icone",
  indigo: "bg-marcador-indigo/15 text-marcador-indigo-icone",
  lime: "bg-marcador-lime/15 text-marcador-lime-icone",
  cyan: "bg-marcador-cyan/15 text-marcador-cyan-icone",
  fuchsia: "bg-marcador-fuchsia/15 text-marcador-fuchsia-icone",
  rose: "bg-marcador-rose/15 text-marcador-rose-icone",
  yellow: "bg-marcador-yellow/15 text-marcador-yellow-icone",
  blue: "bg-marcador-blue/15 text-marcador-blue-icone",
  neutro: "bg-muted text-muted-foreground",
};

// O ponto da categoria no orçamento: a cor cheia.
export const PONTO_DA_COR: Record<Tom, string> = {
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
};

// A cor pelo nome, para o que não tem lista (como os apps da caixa de entrada).
// Categorias, contas e cartões usam a cor que guardam, por coresDoDono.
export function tomDoNome(nome: string) {
  return TOM_DA_COR[corDoNome(nome)];
}

export const TOM_NEUTRO = TOM_DA_COR.neutro;

export const ICONE_DA_FORMA: Record<Forma, LucideIcon> = {
  debito: Landmark,
  pix: Zap,
  ted: Building2,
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
  guardar_meta: { icone: Target, tom: TOM_NEUTRO },
  tirar_meta: { icone: Target, tom: TOM_NEUTRO },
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

// O endereço de outro mês na mesma tela, com o resto da busca (um filtro).
const doMes = (caminho: string, mes: string, busca?: string) => `${caminho}?mes=${mes}${busca ? `&${busca}` : ""}`;

function Anterior({ mes, caminho, busca }: { mes: string; caminho: string; busca?: string }) {
  return (
    <Link href={doMes(caminho, mesVizinho(mes, -1), busca)} aria-label="Mês anterior" className={SETA}>
      <ChevronLeft className="size-5" />
    </Link>
  );
}

function Seguinte({ mes, caminho, busca }: { mes: string; caminho: string; busca?: string }) {
  return (
    <Link href={doMes(caminho, mesVizinho(mes, 1), busca)} aria-label="Mês seguinte" className={SETA}>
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
export function SetasDoMes({ mes, caminho, busca }: { mes: string; caminho: string; busca?: string }) {
  return (
    <nav aria-label="Mês" className="-mt-1.5 -mr-2 flex shrink-0 items-center">
      <Anterior mes={mes} caminho={caminho} busca={busca} />
      <Seguinte mes={mes} caminho={caminho} busca={busca} />
    </nav>
  );
}

export function TituloDoMes({ mes }: { mes: string }) {
  return <span className="block first-letter:uppercase">{nomeDoMes(mes)}</span>;
}

// Um número grande com o rótulo em cima e a legenda embaixo (o Numero do design system).
export function Numero({ rotulo, legenda, children }: { rotulo: ReactNode; legenda?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <p className="text-sm text-muted-foreground">{rotulo}</p>
      <p className="text-[22px] leading-7 font-semibold whitespace-nowrap">{children}</p>
      {legenda && <p className="text-[13px] leading-[18px] text-muted-foreground">{legenda}</p>}
    </div>
  );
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
