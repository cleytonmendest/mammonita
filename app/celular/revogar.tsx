"use client";

import { useActionState } from "react";
import { revogarCelular, type EstadoDaRevogacao } from "./acoes";
import { Erro } from "@/app/_componentes/campos";
import { useSoLeitura } from "@/lib/app-instalavel/conexao";

const inicial: EstadoDaRevogacao = { erro: null };

export function Revogar({ id, nome }: { id: string; nome: string }) {
  const [estado, revogar, revogando] = useActionState(revogarCelular, inicial);
  const soLeitura = useSoLeitura();

  return (
    <form
      action={revogar}
      onSubmit={(evento) => {
        const confirmou = window.confirm(
          `Revogar “${nome}”? Ele para de enviar notificações até ser pareado de novo.`,
        );
        if (!confirmou) evento.preventDefault();
      }}
      className="flex flex-col items-end gap-1"
    >
      <input type="hidden" name="id" value={id} />
      <button
        type="submit"
        disabled={revogando || soLeitura}
        className="rounded-md border border-zinc-300 px-3 py-1 text-sm disabled:opacity-60 dark:border-zinc-700"
      >
        {revogando ? "Revogando…" : `Revogar ${nome}`}
      </button>
      <Erro mensagem={estado.erro} />
    </form>
  );
}
