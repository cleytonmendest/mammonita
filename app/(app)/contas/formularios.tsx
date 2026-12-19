"use client";

import { useState } from "react";
import { Botao, Campo, Erro, Selecao } from "@/app/_componentes/campos";
import { useFormulario } from "@/app/_componentes/usar-formulario";
import { TIPOS_DE_CONTA } from "@/lib/contas/tipos";
import type { TipoDeConta } from "@/lib/despesas/formas";
import { adicionarFinal, arquivarConta, criarConta, criarInstituicao, editarConta, ligarApp, removerFinal } from "./acoes";

type Opcao = { id: string; nome: string };

// A conta como a tela de edição recebe: valores prontos para digitar.
export type ContaEditavel = {
  id: string;
  nome: string;
  tipo: TipoDeConta;
  instituicao_id: string | null;
  cheque_especial: string;
  saldo_inicial: string;
  padrao: boolean;
};

const botaoPequeno =
  "inline-flex h-8 items-center rounded-full border border-input px-3 text-sm transition-colors hover:bg-muted disabled:opacity-60";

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

// Cadastro (sem `conta`) e edição. `travaDoTipo` explica por que o tipo não
// pode mudar; o banco confere de novo ao salvar.
export function FormularioDaConta({
  conta,
  instituicoes,
  travaDoTipo,
}: {
  conta?: ContaEditavel;
  instituicoes: Opcao[];
  travaDoTipo?: string | null;
}) {
  const acao = conta ? editarConta.bind(null, conta.id) : criarConta;
  const { estado, enviar, pendente, ref } = useFormulario(acao, { limpar: false });
  const [tipo, setTipo] = useState<TipoDeConta>(conta?.tipo ?? "corrente");
  const exemplo = TIPOS_DE_CONTA.find((t) => t.tipo === tipo)?.exemplo;

  return (
    <form ref={ref} onSubmit={enviar} className="flex flex-col gap-4">
      <Selecao
        rotulo="Tipo"
        name="tipo"
        value={tipo}
        onChange={(e) => setTipo(e.target.value as TipoDeConta)}
        disabled={Boolean(travaDoTipo)}
        dica={
          travaDoTipo ??
          (tipo === "poupanca"
            ? "Dinheiro guardado: recebe entradas e transferências, e só sai por transferência. Não paga compra nem fatura."
            : undefined)
        }
      >
        {TIPOS_DE_CONTA.map((t) => (
          <option key={t.tipo} value={t.tipo}>
            {t.rotulo}
          </option>
        ))}
      </Selecao>
      {/* Seletor desligado não vai no formulário. */}
      {travaDoTipo && <input type="hidden" name="tipo" value={tipo} />}
      <Campo id="conta-nome" rotulo="Nome" name="nome" defaultValue={conta?.nome} placeholder={exemplo} required />
      {tipo !== "dinheiro" && (
        <Selecao
          rotulo="Instituição"
          name="instituicao"
          defaultValue={conta?.instituicao_id ?? ""}
          dica={instituicoes.length === 0 ? "Cadastre a instituição em Contas, no fim da página." : "Liga a conta às notificações desse banco."}
        >
          <option value="">Nenhuma</option>
          {instituicoes.map((i) => (
            <option key={i.id} value={i.id}>
              {i.nome}
            </option>
          ))}
        </Selecao>
      )}
      <Campo
        rotulo="Saldo inicial (opcional)"
        name="saldo_inicial"
        inputMode="decimal"
        defaultValue={conta?.saldo_inicial}
        placeholder="Ex.: 1.234,56"
        dica={
          conta
            ? "O saldo de quando a conta entrou no app. Entra como ajuste, sem contar como gasto nem como entrada; vazio apaga."
            : "O saldo de hoje. Entra como ajuste, sem contar como gasto nem como entrada."
        }
      />
      {tipo === "corrente" && (
        <>
          <Campo
            rotulo="Cheque especial (opcional)"
            name="cheque_especial"
            inputMode="decimal"
            defaultValue={conta?.cheque_especial}
            placeholder="Ex.: 1.000,00"
            dica="Quanto o banco deixa a conta ficar negativa. O disponível é o saldo mais o cheque especial."
          />
          <label className="flex items-start gap-3 rounded-2xl bg-muted p-3 text-sm">
            <input
              type="checkbox"
              name="padrao"
              defaultChecked={conta?.padrao}
              // A padrão não se desmarca: marca-se outra.
              disabled={conta?.padrao}
              className="mt-0.5 size-4 accent-primary"
            />
            <span>
              <span className="font-medium">Conta padrão</span>
              <span className="block text-muted-foreground">
                {conta?.padrao
                  ? "Esta é a padrão. Para trocar, marque outra conta como padrão."
                  : "Paga as faturas, as contas fixas e as despesas sem forma que não escolhem outra conta."}
              </span>
            </span>
          </label>
          {conta?.padrao && <input type="hidden" name="padrao" value="on" />}
        </>
      )}
      <Erro mensagem={estado.erro} />
      {estado.ok && (
        <p role="status" className="text-sm text-muted-foreground">
          Salvo.
        </p>
      )}
      <Botao pendente={pendente}>{conta ? "Salvar conta" : "Criar conta"}</Botao>
    </form>
  );
}

// Arquivar e reativar. `trava` explica por que não dá para arquivar agora.
export function ArquivarConta({
  contaId,
  nome,
  arquivada,
  trava,
}: {
  contaId: string;
  nome: string;
  arquivada: boolean;
  trava: string | null;
}) {
  const { estado, enviar, pendente, aguardando, ref } = useFormulario(arquivarConta.bind(null, contaId, !arquivada));
  if (!arquivada && trava) return <p className="text-sm text-muted-foreground">{trava}</p>;
  return (
    <form
      ref={ref}
      onSubmit={(evento) => {
        if (!arquivada && !window.confirm(`Arquivar ${nome}? Ela sai das listas de escolha, e o que já foi lançado continua.`)) {
          evento.preventDefault();
          return;
        }
        enviar(evento);
      }}
      className="flex flex-col items-start gap-2"
    >
      <button type="submit" disabled={pendente} className={botaoPequeno}>
        {aguardando ? "Aguarde…" : arquivada ? "Reativar conta" : "Arquivar conta"}
      </button>
      <Erro mensagem={estado.erro} />
    </form>
  );
}

export function NovoFinal({ onde, contaId, contaNome }: { onde: "conta" | "cartao"; contaId: string; contaNome: string }) {
  const { estado, enviar, pendente, aguardando, ref } = useFormulario(adicionarFinal.bind(null, onde, contaId));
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
            className="h-9 rounded-xl border border-input bg-transparent px-2.5 text-base dark:bg-input/30"
          />
        </div>
        <div className="flex min-w-32 flex-1 flex-col gap-1">
          <label htmlFor={`${prefixo}-descricao`} className="text-xs font-medium">
            Descrição (opcional)
          </label>
          <input
            id={`${prefixo}-descricao`}
            name="descricao"
            placeholder={onde === "cartao" ? "Ex.: virtual" : "Ex.: cartão de débito"}
            className="h-9 rounded-xl border border-input bg-transparent px-2.5 text-base dark:bg-input/30"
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

export function RemoverFinal({ finalId, final, de }: { finalId: string; final: string; de: "conta" | "cartao" }) {
  const { estado, enviar, pendente, ref } = useFormulario(removerFinal.bind(null, finalId));
  return (
    <form
      ref={ref}
      onSubmit={(evento) => {
        const aviso = `Remover o final ${final}? As notificações com ele deixam de achar ${de === "conta" ? "esta conta" : "este cartão"}.`;
        if (!window.confirm(aviso)) {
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
        className="flex size-7 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-60"
      >
        ×
      </button>
      <Erro mensagem={estado.erro} />
    </form>
  );
}

// Os finais de uma conta (do cartão de débito) ou os extras de um cartão.
export function ListaDeFinais({
  de,
  id,
  nome,
  finais,
}: {
  de: "conta" | "cartao";
  id: string;
  nome: string;
  finais: { id: string; final: string; descricao: string | null }[];
}) {
  const ordenados = [...finais].sort((a, b) => a.final.localeCompare(b.final));
  return (
    <div className="flex flex-col gap-3">
      {ordenados.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {ordenados.map((f) => (
            <li key={f.id} className="flex items-center gap-1 rounded-full bg-muted py-0.5 pl-3 pr-1 text-sm">
              <span>
                •• {f.final}
                {f.descricao && <span className="text-muted-foreground"> {f.descricao}</span>}
              </span>
              <RemoverFinal finalId={f.id} final={f.final} de={de} />
            </li>
          ))}
        </ul>
      )}
      <NovoFinal onde={de} contaId={id} contaNome={nome} />
    </div>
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
          className="h-8 rounded-xl border border-input bg-transparent px-2.5 text-sm dark:bg-input/30"
        >
          <option value="">Nenhuma</option>
          {instituicoes.map((i) => (
            <option key={i.id} value={i.id}>
              {i.nome}
            </option>
          ))}
        </select>
        {pendente && <span className="text-xs text-muted-foreground">Salvando…</span>}
      </div>
      <Erro mensagem={estado.erro} />
    </form>
  );
}
