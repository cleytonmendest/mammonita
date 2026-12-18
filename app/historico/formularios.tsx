"use client";

import { Erro } from "@/app/_componentes/campos";
import type { EstadoDoFormulario } from "@/app/_componentes/estado-do-formulario";
import { useFormulario } from "@/app/_componentes/usar-formulario";
import { desfazerOperacao } from "./acoes";

// Desfazer volta cada registro ao que era antes; desfazer um desfazer refaz.
export function Desfazer({ historicoId, refazer = false }: { historicoId: number; refazer?: boolean }) {
  const acao = async (): Promise<EstadoDoFormulario> => desfazerOperacao(historicoId);
  const { estado, enviar, pendente, aguardando, ref } = useFormulario(acao);
  const pergunta = refazer
    ? "Refazer esta operação? Os registros voltam a como ficaram depois dela."
    : "Desfazer esta operação? Cada registro volta a como era antes, e dá para refazer depois.";
  return (
    <form
      ref={ref}
      onSubmit={(evento) => {
        if (!window.confirm(pergunta)) {
          evento.preventDefault();
          return;
        }
        enviar(evento);
      }}
      className="flex flex-col gap-1"
    >
      <button
        type="submit"
        disabled={pendente}
        className="self-start rounded-md border border-zinc-300 px-3 py-1 text-sm disabled:opacity-60 dark:border-zinc-700"
      >
        {aguardando ? "Aguarde…" : refazer ? "Refazer" : "Desfazer"}
      </button>
      <Erro mensagem={estado.erro} />
    </form>
  );
}
