"use client";

import { useActionState } from "react";
import {
  ativarAutenticador,
  gerarQrCode,
  type EstadoDoCadastro,
  type EstadoDoFormulario,
} from "@/app/acoes-de-acesso";
import { Botao, Campo, Erro } from "@/app/_componentes/campos";

const inicialDoQr: EstadoDoCadastro = { erro: null };
const inicialDaAtivacao: EstadoDoFormulario = { erro: null };

export function CadastroDoAutenticador() {
  const [qr, gerar, gerando] = useActionState(gerarQrCode, inicialDoQr);
  const [ativacao, ativar, ativando] = useActionState(ativarAutenticador, inicialDaAtivacao);

  if (!qr.fator) {
    return (
      <form action={gerar} className="flex flex-col gap-4">
        <Campo
          rotulo="Nome do aparelho"
          name="nome"
          defaultValue="Celular"
          dica="Ajuda a reconhecer o aparelho se você cadastrar mais de um."
          required
        />
        <Erro mensagem={qr.erro} />
        <Botao pendente={gerando}>Gerar QR code</Botao>
      </form>
    );
  }

  return (
    <form action={ativar} className="flex flex-col gap-4">
      <ol className="list-decimal space-y-1 pl-5 text-sm">
        <li>No app autenticador, adicione uma conta lendo o QR code.</li>
        <li>Digite abaixo o código de 6 números que aparecer.</li>
      </ol>
      {/* QR code em SVG gerado pelo Supabase, em data URI; next/image não otimiza isso. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={qr.fator.qrCode} alt="QR code para o app autenticador" className="mx-auto size-48 bg-white p-2" />
      <details className="text-sm">
        <summary className="cursor-pointer">Não consigo ler o QR code</summary>
        <p className="mt-2">Digite esta chave no app autenticador:</p>
        <code className="mt-1 block break-all rounded bg-zinc-100 p-2 dark:bg-zinc-900">{qr.fator.segredo}</code>
      </details>
      <input type="hidden" name="fator" value={qr.fator.id} />
      <Campo
        rotulo="Código"
        name="codigo"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9 ]{6,7}"
        maxLength={7}
        required
      />
      <Erro mensagem={ativacao.erro} />
      <Botao pendente={ativando}>Ativar autenticador</Botao>
    </form>
  );
}
