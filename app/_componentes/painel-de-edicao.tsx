"use client";

import { useEffect, type ReactNode, type RefObject } from "react";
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
        <span className="shrink-0 rounded-md border border-zinc-300 px-3 py-1 text-sm dark:border-zinc-700">
          <span className="group-open:hidden">{rotulo}</span>
          <span className="hidden group-open:inline">Fechar</span>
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
