"use client";

import { useState } from "react";
import { Botao, Campo, Erro, Selecao } from "@/app/_componentes/campos";
import { useFormulario } from "@/app/_componentes/usar-formulario";
import { adicionarFinal, criarConta, criarInstituicao, ligarApp, removerFinal, tornarPrincipal } from "./acoes";

type Opcao = { id: string; nome: string };

const EXEMPLO_DE_NOME: Record<string, string> = {
  corrente: "Ex.: Nubank conta",
  cartao: "Ex.: Latam Pass",
  beneficio: "Ex.: iFood Alimentação",
  dinheiro: "Ex.: Carteira",
};

const botaoPequeno =
  "rounded-md border border-zinc-300 px-3 py-1 text-sm disabled:opacity-60 dark:border-zinc-700";

export function NovaInstituicao() {
  const { estado, enviar, pendente, ref } = useFormulario(criarInstituicao);
  return (
    <form ref={ref} onSubmit={enviar} className="flex flex-col gap-3">
      <Campo id="instituicao-nome" rotulo="Nome da instituição" name="nome" placeholder="Ex.: Nubank" required />
      <Erro mensagem={estado.erro} />
      <Botao pendente={pendente}>Adicionar instituição</Botao>
    </form>
  );
}

export function NovaConta({ instituicoes, correntes }: { instituicoes: Opcao[]; correntes: Opcao[] }) {
  const { estado, enviar, pendente, ref } = useFormulario(criarConta);
  const [tipo, setTipo] = useState("corrente");

  return (
    <form ref={ref} onSubmit={enviar} className="flex flex-col gap-4">
      <Selecao rotulo="Tipo" name="tipo" value={tipo} onChange={(e) => setTipo(e.target.value)}>
        <option value="corrente">Conta corrente</option>
        <option value="cartao">Cartão de crédito</option>
        <option value="beneficio">Benefício (um saldo)</option>
        <option value="dinheiro">Dinheiro em espécie</option>
      </Selecao>
      <Campo id="conta-nome" rotulo="Nome" name="nome" placeholder={EXEMPLO_DE_NOME[tipo]} required />
      {tipo !== "dinheiro" && (
        <Selecao
          rotulo="Instituição"
          name="instituicao"
          defaultValue=""
          dica={instituicoes.length === 0 ? "Cadastre a instituição na seção abaixo." : "Liga a conta às notificações desse banco."}
        >
          <option value="">Nenhuma</option>
          {instituicoes.map((i) => (
            <option key={i.id} value={i.id}>
              {i.nome}
            </option>
          ))}
        </Selecao>
      )}
      {tipo === "cartao" ? (
        <>
          <div className="grid grid-cols-2 gap-3">
            <Campo rotulo="Dia do fechamento" name="dia_fechamento" type="number" min={1} max={31} inputMode="numeric" required />
            <Campo rotulo="Dia do vencimento" name="dia_vencimento" type="number" min={1} max={31} inputMode="numeric" required />
          </div>
          <Selecao rotulo="Conta que paga a fatura" name="conta_pagadora" defaultValue="">
            <option value="">A conta principal do momento</option>
            {correntes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nome}
              </option>
            ))}
          </Selecao>
        </>
      ) : (
        <Campo
          rotulo="Saldo de hoje (opcional)"
          name="saldo_inicial"
          inputMode="decimal"
          placeholder="Ex.: 1.234,56"
          dica="Entra como ajuste de saldo, sem contar como gasto nem como entrada."
        />
      )}
      <Erro mensagem={estado.erro} />
      <Botao pendente={pendente}>Criar conta</Botao>
    </form>
  );
}

export function TornarPrincipal({ contaId }: { contaId: string }) {
  const { estado, enviar, pendente, aguardando, ref } = useFormulario(tornarPrincipal.bind(null, contaId));
  return (
    <form ref={ref} onSubmit={enviar} className="flex flex-col items-end gap-1">
      <button type="submit" disabled={pendente} className={botaoPequeno}>
        {aguardando ? "Aguarde…" : "Tornar principal"}
      </button>
      <Erro mensagem={estado.erro} />
    </form>
  );
}

export function NovoFinal({ contaId, contaNome }: { contaId: string; contaNome: string }) {
  const { estado, enviar, pendente, aguardando, ref } = useFormulario(adicionarFinal.bind(null, contaId));
  const prefixo = `final-${contaId}`;
  return (
    <form ref={ref} onSubmit={enviar} className="flex flex-col gap-2">
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex w-24 flex-col gap-1">
          <label htmlFor={`${prefixo}-final`} className="text-xs font-medium">
            Final
          </label>
          <input
            id={`${prefixo}-final`}
            name="final"
            inputMode="numeric"
            pattern="[0-9]{4}"
            maxLength={4}
            placeholder="1234"
            aria-label={`Final do cartão de ${contaNome}`}
            required
            className="rounded-md border border-zinc-300 bg-white px-2 py-1 text-base dark:border-zinc-700 dark:bg-zinc-900"
          />
        </div>
        <div className="flex min-w-32 flex-1 flex-col gap-1">
          <label htmlFor={`${prefixo}-descricao`} className="text-xs font-medium">
            Descrição (opcional)
          </label>
          <input
            id={`${prefixo}-descricao`}
            name="descricao"
            placeholder="Ex.: virtual"
            className="rounded-md border border-zinc-300 bg-white px-2 py-1 text-base dark:border-zinc-700 dark:bg-zinc-900"
          />
        </div>
        <button type="submit" disabled={pendente} className={botaoPequeno}>
          {aguardando ? "Aguarde…" : "Adicionar final"}
        </button>
      </div>
      <Erro mensagem={estado.erro} />
    </form>
  );
}

export function RemoverFinal({ finalId, final }: { finalId: string; final: string }) {
  const { estado, enviar, pendente, ref } = useFormulario(removerFinal.bind(null, finalId));
  return (
    <form
      ref={ref}
      onSubmit={(evento) => {
        if (!window.confirm(`Remover o final ${final}? As notificações com ele deixam de achar esta conta.`)) {
          evento.preventDefault();
          return;
        }
        enviar(evento);
      }}
      className="inline-flex flex-col"
    >
      <button
        type="submit"
        disabled={pendente}
        aria-label={`Remover o final ${final}`}
        className="flex size-7 items-center justify-center rounded-full text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 disabled:opacity-60 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
      >
        ×
      </button>
      <Erro mensagem={estado.erro} />
    </form>
  );
}

export function InstituicaoDoApp({
  appId,
  appNome,
  atual,
  instituicoes,
}: {
  appId: string;
  appNome: string;
  atual: string | null;
  instituicoes: Opcao[];
}) {
  const { estado, enviar, pendente, ref } = useFormulario(ligarApp.bind(null, appId), { limpar: false });
  return (
    <form ref={ref} onSubmit={enviar} className="flex shrink-0 flex-col gap-1">
      <div className="flex items-center gap-2">
        <label htmlFor={`app-${appId}`} className="sr-only">
          Instituição de {appNome}
        </label>
        <select
          id={`app-${appId}`}
          name="instituicao"
          defaultValue={atual ?? ""}
          disabled={pendente}
          // Salva ao escolher.
          onChange={(e) => e.currentTarget.form?.requestSubmit()}
          className="rounded-md border border-zinc-300 bg-white px-2 py-1 text-sm dark:border-zinc-700 dark:bg-zinc-900"
        >
          <option value="">Nenhuma</option>
          {instituicoes.map((i) => (
            <option key={i.id} value={i.id}>
              {i.nome}
            </option>
          ))}
        </select>
        {pendente && <span className="text-xs text-zinc-500">Salvando…</span>}
      </div>
      <Erro mensagem={estado.erro} />
    </form>
  );
}
