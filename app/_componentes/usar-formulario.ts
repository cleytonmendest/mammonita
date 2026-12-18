"use client";

import { startTransition, useActionState, useEffect, useRef, useSyncExternalStore, type FormEvent } from "react";
import { useSoLeitura } from "@/lib/app-instalavel/conexao";
import type { EstadoDoFormulario } from "./estado-do-formulario";

const inicial: EstadoDoFormulario = { erro: null };

// Como useActionState com <form action>, mas sem o reset automático do React,
// que limparia o formulário também no erro. Aqui ele só é limpo quando a ação
// dá certo, para não perder o que foi digitado. `limpar: false` mantém tudo,
// como num seletor que salva ao mudar.
//
// `pendente` também vale enquanto a página não hidratou. Antes disso o
// onSubmit ainda não existe, e um clique ou um Enter faria o envio nativo do
// formulário, que é GET: os valores digitados iriam para a URL (e para os logs
// do servidor) sem salvar nada. Com o botão desativado, nem o Enter envia.
//
// Sem internet, ou na cópia salva da tela, `pendente` também vale: o app fica
// só para leitura. `aguardando` é só a espera de verdade, para o rótulo do botão.
export function useFormulario(
  acao: (anterior: EstadoDoFormulario, dados: FormData) => Promise<EstadoDoFormulario>,
  { limpar = true }: { limpar?: boolean } = {},
) {
  const [estado, despachar, enviando] = useActionState(acao, inicial);
  const hidratado = useHidratado();
  const soLeitura = useSoLeitura();
  const ref = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (limpar && estado.ok && ref.current) limparDigitados(ref.current);
  }, [estado, limpar]);

  function enviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    const dados = new FormData(evento.currentTarget);
    startTransition(() => despachar(dados));
  }

  const aguardando = enviando || !hidratado;
  return { estado, enviar, pendente: aguardando || soLeitura, aguardando, ref };
}

const semAssinatura = () => () => {};

// Falso no HTML do servidor e durante a hidratação; verdadeiro depois dela.
function useHidratado() {
  return useSyncExternalStore(
    semAssinatura,
    () => true,
    () => false,
  );
}

// Esvazia o que foi digitado e mantém o que foi escolhido nos seletores e nas
// caixas de marcar. O reset() do formulário voltaria também as escolhas, e uma
// escolha que a tela controla pelo estado do React (como o tipo da conta)
// passaria a mostrar uma opção enquanto os campos seguem outra.
function limparDigitados(formulario: HTMLFormElement) {
  for (const campo of formulario.elements) {
    if (campo instanceof HTMLInputElement) {
      if (campo.type !== "checkbox" && campo.type !== "radio") campo.value = campo.defaultValue;
    } else if (campo instanceof HTMLTextAreaElement) {
      campo.value = campo.defaultValue;
    }
  }
}
