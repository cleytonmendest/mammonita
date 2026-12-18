"use client";

import { Pencil, X } from "lucide-react";
import { useEffect, type ReactNode, type RefObject } from "react";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { EstadoDoFormulario } from "./estado-do-formulario";

// Linha de uma lista que abre, logo abaixo dela, o painel para editar o item.
export function PainelDeEdicao({
  resumo,
  children,
  rotulo = "Editar",
}: {
  resumo: ReactNode;
  children: ReactNode;
  rotulo?: string;
}) {
  return (
    <details data-painel className="group">
      <summary className="flex cursor-pointer list-none items-start justify-between gap-3 [&::-webkit-details-marker]:hidden">
        {resumo}
        <span
          className={cn(
            buttonVariants({ variant: "outline", size: "sm" }),
            "shrink-0 rounded-full px-3 max-sm:size-8 max-sm:px-0",
          )}
        >
          <span className="inline-flex items-center group-open:hidden">
            <Pencil aria-hidden className="sm:hidden" />
            <span className="max-sm:sr-only">{rotulo}</span>
          </span>
          <span className="hidden items-center group-open:inline-flex">
            <X aria-hidden className="sm:hidden" />
            <span className="max-sm:sr-only">Fechar</span>
          </span>
        </span>
      </summary>
      <div className="mt-3 flex flex-col gap-3">{children}</div>
    </details>
  );
}

// Fecha o painel em que o formulário está quando a ação dá certo.
export function useFecharPainel(estado: EstadoDoFormulario, formulario: RefObject<HTMLFormElement | null>) {
  useEffect(() => {
    const painel = formulario.current?.closest<HTMLDetailsElement>("details[data-painel]");
    if (estado.ok && painel) painel.open = false;
  }, [estado, formulario]);
}
