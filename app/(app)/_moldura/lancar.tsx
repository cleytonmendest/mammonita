"use client";

import { CalendarClock, Plus, Shapes, X, type LucideIcon } from "lucide-react";
import { usePathname } from "next/navigation";
import { Dialog } from "radix-ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { MARCA_DO_MOVIMENTO, TOM_NEUTRO } from "@/app/_componentes/blocos";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { NovaCategoria, type CategoriaComCor } from "../categorias/formularios";
import { NovaContaFixa } from "../contas-fixas/formularios";
import { NovaDespesa, type Cadastros } from "../despesas/formularios";
import { NovoMovimento, type CadastrosDoMovimento } from "../movimentos/formularios";

type Lancamento = "despesa" | "entrada" | "outro" | "conta-fixa" | "categoria";
type Opcao = { lancamento: Lancamento; rotulo: string; icone: LucideIcon; tom: string };

// Os mesmos ícones e cores das listas de Despesas e Movimentos.
const OPCOES: Opcao[] = [
  { lancamento: "despesa", rotulo: "Despesa", ...MARCA_DO_MOVIMENTO.saida },
  { lancamento: "entrada", rotulo: "Entrada", ...MARCA_DO_MOVIMENTO.entrada },
  { lancamento: "outro", rotulo: "Transferência ou ajuste", ...MARCA_DO_MOVIMENTO.transferencia },
];

// Nas telas de cadastro, o + também cadastra o que a tela lista, com o mesmo
// ícone do menu. Vem antes dos lançamentos, que ficam sempre no mesmo lugar.
const DA_TELA: Record<string, Opcao> = {
  "/contas-fixas": { lancamento: "conta-fixa", rotulo: "Conta fixa", icone: CalendarClock, tom: TOM_NEUTRO },
  "/categorias": { lancamento: "categoria", rotulo: "Categoria", icone: Shapes, tom: TOM_NEUTRO },
};

const TITULOS: Record<Lancamento, { titulo: string; descricao: string }> = {
  despesa: {
    titulo: "Nova despesa",
    descricao: "No crédito, ela entra na fatura do cartão; nas outras formas, o dinheiro sai da conta.",
  },
  entrada: { titulo: "Nova entrada", descricao: "O dinheiro que chegou numa conta, como salário ou reembolso." },
  outro: {
    titulo: "Transferência ou ajuste",
    descricao: "Dinheiro que passa de uma conta para outra, ou a correção do saldo de uma conta.",
  },
  "conta-fixa": {
    titulo: "Nova conta fixa",
    descricao: "Um compromisso que se repete todo mês, de saída (aluguel, escola) ou de entrada (salário).",
  },
  categoria: {
    titulo: "Nova categoria",
    descricao: "Gastos e entradas têm categorias separadas. O orçamento mensal vale só para gastos.",
  },
};

// O botão + fica no canto de toda tela, ao alcance do polegar no celular.
// Ele abre a escolha do que lançar, e o lançamento abre num modal, sem sair
// da tela em que você está.
export function BotaoDeLancar({
  despesa,
  movimento,
  categorias,
}: {
  despesa: Cadastros;
  movimento: CadastrosDoMovimento;
  categorias: CategoriaComCor[];
}) {
  const [escolhendo, setEscolhendo] = useState(false);
  const [aberto, setAberto] = useState<Lancamento | null>(null);
  const primeira = useRef<HTMLButtonElement>(null);
  const botao = useRef<HTMLButtonElement>(null);
  const fechar = useCallback(() => setAberto(null), []);
  const daTela = DA_TELA[usePathname()];
  const opcoes = daTela ? [daTela, ...OPCOES] : OPCOES;

  useEffect(() => {
    if (!escolhendo) return;
    primeira.current?.focus();
    function aoTeclar(evento: KeyboardEvent) {
      if (evento.key === "Escape") {
        setEscolhendo(false);
        botao.current?.focus();
      }
    }
    document.addEventListener("keydown", aoTeclar);
    return () => document.removeEventListener("keydown", aoTeclar);
  }, [escolhendo]);

  function escolher(lancamento: Lancamento) {
    setEscolhendo(false);
    setAberto(lancamento);
  }

  return (
    <>
      {escolhendo && (
        <div aria-hidden className="fixed inset-0 z-30 bg-background/60 backdrop-blur-[2px]" onClick={() => setEscolhendo(false)} />
      )}
      <div className="fixed right-4 bottom-[calc(1.25rem+env(safe-area-inset-bottom))] z-40 flex flex-col items-end gap-3 md:right-8 md:bottom-8">
        {escolhendo && (
          <ul role="menu" aria-label="O que lançar" className="flex flex-col items-end gap-2">
            {opcoes.map(({ lancamento, rotulo, icone: Icone, tom }, i) => (
              <li key={lancamento} role="none">
                <button
                  ref={i === 0 ? primeira : undefined}
                  type="button"
                  role="menuitem"
                  onClick={() => escolher(lancamento)}
                  className="flex h-12 items-center gap-3 rounded-full bg-popover pr-5 pl-2 text-sm font-medium text-popover-foreground shadow-lg shadow-black/15 ring-1 ring-border transition-transform active:scale-95"
                >
                  <span aria-hidden className={cn("flex size-9 items-center justify-center rounded-full", tom)}>
                    <Icone className="size-5" />
                  </span>
                  {rotulo}
                </button>
              </li>
            ))}
          </ul>
        )}
        <button
          ref={botao}
          type="button"
          aria-label={escolhendo ? "Fechar" : "Lançar"}
          aria-haspopup="menu"
          aria-expanded={escolhendo}
          onClick={() => setEscolhendo((e) => !e)}
          className="flex size-14 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-lg shadow-black/20 transition-transform active:scale-95"
        >
          {escolhendo ? <X className="size-7" /> : <Plus className="size-7" />}
        </button>
      </div>

      <Dialog.Root open={aberto !== null} onOpenChange={(abrir) => !abrir && fechar()}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-black/40 data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0" />
          <Dialog.Content
            className={cn(
              "fixed inset-x-0 bottom-0 z-50 flex max-h-[92dvh] flex-col gap-4 overflow-y-auto rounded-t-3xl bg-popover p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] text-popover-foreground shadow-xl",
              "sm:inset-x-auto sm:top-1/2 sm:bottom-auto sm:left-1/2 sm:w-full sm:max-w-md sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-3xl sm:p-6",
              "data-open:animate-in data-open:fade-in-0 data-open:slide-in-from-bottom-10 sm:data-open:slide-in-from-bottom-0 sm:data-open:zoom-in-95",
            )}
          >
            {aberto && (
              <>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <Dialog.Title className="text-lg font-semibold tracking-tight">{TITULOS[aberto].titulo}</Dialog.Title>
                    <Dialog.Description className="mt-1 text-sm text-muted-foreground">
                      {TITULOS[aberto].descricao}
                    </Dialog.Description>
                  </div>
                  <Dialog.Close asChild>
                    <Button variant="ghost" size="icon" className="shrink-0 rounded-full">
                      <X />
                      <span className="sr-only">Fechar</span>
                    </Button>
                  </Dialog.Close>
                </div>
                {aberto === "despesa" && <NovaDespesa aoLancar={fechar} {...despesa} />}
                {aberto === "entrada" && (
                  <NovoMovimento prefixo="entrada" tipos={["entrada"]} rotulo="Lançar entrada" aoLancar={fechar} {...movimento} />
                )}
                {aberto === "outro" && (
                  <NovoMovimento prefixo="movimento" tipos={["transferencia", "ajuste"]} aoLancar={fechar} {...movimento} />
                )}
                {aberto === "conta-fixa" && (
                  <NovaContaFixa
                    aoCadastrar={fechar}
                    contas={despesa.contas}
                    gastos={despesa.categorias}
                    entradas={movimento.categorias}
                    principal={despesa.principal}
                    hoje={despesa.hoje}
                  />
                )}
                {aberto === "categoria" && <NovaCategoria categorias={categorias} aoCadastrar={fechar} />}
              </>
            )}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}
