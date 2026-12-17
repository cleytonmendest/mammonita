"use client";

import { useActionState } from "react";
import { definirSenha, type EstadoDoFormulario } from "@/app/acoes-de-acesso";
import { Botao, Campo, Erro } from "@/app/_componentes/campos";

const inicial: EstadoDoFormulario = { erro: null };

export function FormularioSenha() {
  const [estado, acao, pendente] = useActionState(definirSenha, inicial);
  return (
    <form action={acao} className="flex flex-col gap-4">
      <Campo
        rotulo="Senha"
        name="senha"
        type="password"
        autoComplete="new-password"
        minLength={12}
        dica="Pelo menos 12 caracteres."
        required
      />
      <Campo rotulo="Repita a senha" name="confirmacao" type="password" autoComplete="new-password" minLength={12} required />
      <Erro mensagem={estado.erro} />
      <Botao pendente={pendente}>Salvar senha</Botao>
    </form>
  );
}
