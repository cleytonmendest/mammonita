"use client";

import { useActionState } from "react";
import { parearCelular, type EstadoDoPareamento } from "./acoes";
import { Botao, Campo, Erro } from "@/app/_componentes/campos";

const inicial: EstadoDoPareamento = { erro: null };

export function Parear() {
  const [estado, parear, pareando] = useActionState(parearCelular, inicial);

  if (estado.pareado) {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-sm">
          “{estado.pareado.nome}” foi pareado. Neste celular, toque no botão para configurar o app.
        </p>
        <a
          href={estado.pareado.link}
          className="w-full rounded-md bg-zinc-900 px-4 py-2 text-center font-medium text-white dark:bg-zinc-100 dark:text-zinc-900"
        >
          Abrir no app Mammonita
        </a>
        <p className="text-xs text-zinc-500">
          O botão só aparece agora. Se fechar esta tela antes de abrir o app, revogue este celular e pareie de
          novo.
        </p>
      </div>
    );
  }

  return (
    <form action={parear} className="flex flex-col gap-4">
      <Campo
        rotulo="Nome do celular"
        name="nome"
        defaultValue="Celular"
        dica="Faça isto no navegador do próprio celular, com o app Mammonita já instalado."
        required
      />
      <Erro mensagem={estado.erro} />
      <Botao pendente={pareando}>Parear este celular</Botao>
    </form>
  );
}
