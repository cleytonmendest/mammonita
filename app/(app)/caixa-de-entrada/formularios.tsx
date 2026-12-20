"use client";

import type { ReactNode } from "react";
import { Botao, Campo, Erro, Selecao } from "@/app/_componentes/campos";
import { PainelDeEdicao } from "@/app/_componentes/painel-de-edicao";
import { useFormulario } from "@/app/_componentes/usar-formulario";
import type { DespesaPreenchida } from "@/lib/caixa/notificacao";
import { CamposDaDespesa, type Cadastros } from "../despesas/formularios";
import { desfazerOperacao } from "../historico/acoes";
import {
  conferirNotificacao,
  descartarNotificacao,
  lancarDaNotificacao,
  marcarDuplicata,
  reabrirNotificacao,
} from "./acoes";

type Opcao = { id: string; nome: string };

// O texto como chegou do celular e o motivo de estar aqui.
function TextoOriginal({ texto, motivo }: { texto: string; motivo: string | null }) {
  return (
    <div className="flex flex-col gap-2">
      <p className="rounded-2xl bg-muted px-4 py-3 text-sm break-words whitespace-pre-line">{texto || "(sem texto)"}</p>
      {motivo && <p className="text-sm text-muted-foreground">{motivo}</p>}
    </div>
  );
}

function Titulo({ children }: { children: string }) {
  return <h3 className="mt-2 text-sm font-medium">{children}</h3>;
}

// Na dúvida: lançar já preenchido, descartar com motivo ou ligar a outra
// notificação da mesma compra.
export function DecidirDuvida({
  id,
  texto,
  motivo,
  despesa,
  prevista,
  candidatas,
  children,
  ...cadastros
}: Cadastros & {
  id: string;
  texto: string;
  motivo: string | null;
  despesa: DespesaPreenchida;
  prevista: Opcao | null; // a conta fixa prevista que esta compra pode confirmar
  candidatas: Opcao[];
  children: ReactNode;
}) {
  return (
    <PainelDeEdicao resumo={children} rotulo="Decidir">
      <TextoOriginal texto={texto} motivo={motivo} />
      <Lancar id={id} despesa={despesa} prevista={prevista} {...cadastros} />
      <Descartar id={id} />
      {candidatas.length > 0 && <Duplicata id={id} candidatas={candidatas} />}
    </PainelDeEdicao>
  );
}

function Lancar({
  id,
  despesa,
  prevista,
  ...cadastros
}: Cadastros & { id: string; despesa: DespesaPreenchida; prevista: Opcao | null }) {
  const { estado, enviar, pendente, ref } = useFormulario(lancarDaNotificacao.bind(null, id), { limpar: false });
  return (
    <form ref={ref} onSubmit={enviar} className="flex flex-col gap-4">
      <Titulo>Lançar como despesa</Titulo>
      <CamposDaDespesa prefixo={`caixa-${id}`} despesa={despesa} {...cadastros} />
      {prevista && (
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="prevista" value={prevista.id} defaultChecked className="mt-0.5 size-4" />
          <span>É a conta fixa {prevista.nome} deste mês: confirmar a prevista, em vez de lançar outra despesa.</span>
        </label>
      )}
      <Erro mensagem={estado.erro} />
      <Botao pendente={pendente}>Lançar despesa</Botao>
    </form>
  );
}

function Descartar({ id }: { id: string }) {
  const { estado, enviar, pendente, ref } = useFormulario(descartarNotificacao.bind(null, id), { limpar: false });
  return (
    <form ref={ref} onSubmit={enviar} className="flex flex-col gap-3">
      <Titulo>Descartar</Titulo>
      <Campo id={`descartar-${id}`} rotulo="Por que descartar" name="motivo" placeholder="Ex.: propaganda do banco" required />
      <Erro mensagem={estado.erro} />
      <Botao pendente={pendente}>Descartar</Botao>
    </form>
  );
}

function Duplicata({ id, candidatas }: { id: string; candidatas: Opcao[] }) {
  const { estado, enviar, pendente, ref } = useFormulario(marcarDuplicata.bind(null, id), { limpar: false });
  return (
    <form ref={ref} onSubmit={enviar} className="flex flex-col gap-3">
      <Titulo>É a mesma compra de outra notificação</Titulo>
      <Selecao id={`duplicata-${id}`} rotulo="Notificação da mesma compra" name="duplicata_de" required defaultValue="">
        <option value="" disabled>
          Escolha
        </option>
        {candidatas.map((c) => (
          <option key={c.id} value={c.id}>
            {c.nome}
          </option>
        ))}
      </Selecao>
      <Erro mensagem={estado.erro} />
      <Botao pendente={pendente}>Marcar como duplicata</Botao>
    </form>
  );
}

// Na não auditada: conferir com a categoria, ou desfazer o que a regra lançou.
export function ConferirCompra({
  id,
  texto,
  motivo,
  categoriaId,
  categorias,
  children,
}: {
  id: string;
  texto: string;
  motivo: string | null;
  categoriaId: string | null;
  categorias: Opcao[];
  children: ReactNode;
}) {
  const { estado, enviar, pendente, ref } = useFormulario(conferirNotificacao.bind(null, id), { limpar: false });
  return (
    <PainelDeEdicao resumo={children} rotulo="Conferir">
      <TextoOriginal texto={texto} motivo={motivo} />
      <form ref={ref} onSubmit={enviar} className="flex flex-col gap-3">
        <Selecao id={`conferir-${id}`} rotulo="Categoria" name="categoria" defaultValue={categoriaId ?? ""}>
          <option value="">Sem categoria</option>
          {categorias.map((c) => (
            <option key={c.id} value={c.id}>
              {c.nome}
            </option>
          ))}
        </Selecao>
        <Erro mensagem={estado.erro} />
        <Botao pendente={pendente}>Conferir</Botao>
      </form>
      <Reabrir
        id={id}
        rotulo="Desfazer o lançamento"
        pergunta="Desfazer o lançamento? A despesa que a regra criou é apagada, e a notificação volta para a dúvida."
      />
    </PainelDeEdicao>
  );
}

// No que a regra descartou ou ligou como duplicata: voltar para a dúvida.
export function VerDescartada({ id, texto, motivo, children }: { id: string; texto: string; motivo: string | null; children: ReactNode }) {
  return (
    <PainelDeEdicao resumo={children} rotulo="Ver">
      <TextoOriginal texto={texto} motivo={motivo} />
      <Reabrir id={id} rotulo="Voltar para a dúvida" pergunta="Voltar esta notificação para a dúvida?" />
    </PainelDeEdicao>
  );
}

// No que a IA decidiu sozinha: desfazer pelo histórico, que volta a
// notificação e a compra ao que eram antes. Sem a operação no histórico (a IA
// decidiu e outra coisa mudou depois), fica só o texto.
export function ResolvidaPelaIa({
  texto,
  motivo,
  historicoId,
  children,
}: {
  texto: string;
  motivo: string | null;
  historicoId: number | null;
  children: ReactNode;
}) {
  return (
    <PainelDeEdicao resumo={children} rotulo="Ver">
      <TextoOriginal texto={texto} motivo={motivo} />
      {historicoId !== null && (
        <Confirmar
          acao={async () => desfazerOperacao(historicoId)}
          rotulo="Desfazer o que a IA decidiu"
          pergunta="Desfazer o que a IA decidiu? A notificação e a compra voltam a ser como eram antes."
        />
      )}
    </PainelDeEdicao>
  );
}

function Reabrir({ id, rotulo, pergunta }: { id: string; rotulo: string; pergunta: string }) {
  return <Confirmar acao={async () => reabrirNotificacao(id)} rotulo={rotulo} pergunta={pergunta} />;
}

function Confirmar({
  acao,
  rotulo,
  pergunta,
}: {
  acao: () => ReturnType<typeof reabrirNotificacao>;
  rotulo: string;
  pergunta: string;
}) {
  const { estado, enviar, pendente, aguardando, ref } = useFormulario(acao);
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
      <button type="submit" disabled={pendente} className="self-start text-sm text-destructive underline disabled:opacity-60">
        {aguardando ? "Aguarde…" : rotulo}
      </button>
      <Erro mensagem={estado.erro} />
    </form>
  );
}
