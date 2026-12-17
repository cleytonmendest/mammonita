"use client";

import { useActionState } from "react";
import { entrar, type EstadoDoFormulario } from "@/app/acoes-de-acesso";
import { Botao, Campo, Erro } from "@/app/_componentes/campos";

const inicial: EstadoDoFormulario = { erro: null };

export function FormularioEntrar() {
  const [estado, acao, pendente] = useActionState(entrar, inicial);
  return (
    <form action={acao} className="flex flex-col gap-4">
      <Campo rotulo="E-mail" name="email" type="email" autoComplete="email" defaultValue={estado.email} required />
      <Campo rotulo="Senha" name="senha" type="password" autoComplete="current-password" required />
      <Erro mensagem={estado.erro} />
      <Botao pendente={pendente}>Entrar</Botao>
    </form>
  );
}
