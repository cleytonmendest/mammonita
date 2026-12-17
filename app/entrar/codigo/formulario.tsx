"use client";

import { useActionState } from "react";
import { confirmarCodigo, type EstadoDoFormulario } from "@/app/acoes-de-acesso";
import { Botao, Campo, Erro } from "@/app/_componentes/campos";

const inicial: EstadoDoFormulario = { erro: null };

export function FormularioCodigo() {
  const [estado, acao, pendente] = useActionState(confirmarCodigo, inicial);
  return (
    <form action={acao} className="flex flex-col gap-4">
      <Campo
        rotulo="Código"
        name="codigo"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9 ]{6,7}"
        maxLength={7}
        required
        autoFocus
      />
      <Erro mensagem={estado.erro} />
      <Botao pendente={pendente}>Confirmar código</Botao>
    </form>
  );
}
