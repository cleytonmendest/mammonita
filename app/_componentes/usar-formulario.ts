"use client";

import { startTransition, useActionState, useEffect, useRef, type FormEvent } from "react";
import type { EstadoDoFormulario } from "./estado-do-formulario";

const inicial: EstadoDoFormulario = { erro: null };

// Como useActionState com <form action>, mas sem o reset automático do React,
// que limparia o formulário também no erro. Aqui ele só é limpo quando a ação
// dá certo, para não perder o que foi digitado. `limpar: false` mantém tudo,
// como num seletor que salva ao mudar.
export function useFormulario(
  acao: (anterior: EstadoDoFormulario, dados: FormData) => Promise<EstadoDoFormulario>,
  { limpar = true }: { limpar?: boolean } = {},
) {
  const [estado, despachar, pendente] = useActionState(acao, inicial);
  const ref = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (limpar && estado.ok && ref.current) limparDigitados(ref.current);
  }, [estado, limpar]);

  function enviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    const dados = new FormData(evento.currentTarget);
    startTransition(() => despachar(dados));
  }

  return { estado, enviar, pendente, ref };
}

// Esvazia o que foi digitado e mantém o que foi escolhido nos seletores. O
// reset() do formulário voltaria também os seletores, e um seletor que a tela
// controla pelo estado do React (como o tipo da conta) passaria a mostrar uma
// opção enquanto os campos seguem outra.
function limparDigitados(formulario: HTMLFormElement) {
  for (const campo of formulario.elements) {
    if (campo instanceof HTMLInputElement) {
      if (campo.type === "checkbox" || campo.type === "radio") campo.checked = campo.defaultChecked;
      else campo.value = campo.defaultValue;
    } else if (campo instanceof HTMLTextAreaElement) {
      campo.value = campo.defaultValue;
    }
  }
}
