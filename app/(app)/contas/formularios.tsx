"use client";

import { useState } from "react";
import { CampoDeCor, useCorDoCadastro, type CorUsada } from "@/app/_componentes/campo-de-cor";
import { Botao, Campo, Erro, Selecao } from "@/app/_componentes/campos";
import { useFormulario } from "@/app/_componentes/usar-formulario";
import { avisoDosFinais, type FinaisDeOutraConta } from "@/lib/contas/finais";
import { TIPOS_DE_CONTA } from "@/lib/contas/tipos";
import type { Cor } from "@/lib/cores";
import type { TipoDeConta } from "@/lib/despesas/formas";
import { arquivarConta, criarConta, criarInstituicao, editarConta, ligarApp } from "./acoes";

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
  cor: Cor;
  // Os finais separados por vírgula, como a pessoa digita.
  finais: string;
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
// `usadas` são as outras contas, para sugerir uma cor livre e avisar quando repete.
// `finaisDasOutras`, as outras contas ativas, para avisar do final repetido.
export function FormularioDaConta({
  conta,
  instituicoes,
  usadas,
  finaisDasOutras = [],
  travaDoTipo,
}: {
  conta?: ContaEditavel;
  instituicoes: Opcao[];
  usadas: CorUsada[];
  finaisDasOutras?: FinaisDeOutraConta[];
  travaDoTipo?: string | null;
}) {
  const acao = conta ? editarConta.bind(null, conta.id) : criarConta;
  const { estado, enviar, pendente, ref } = useFormulario(acao, { limpar: false });
  const [tipo, setTipo] = useState<TipoDeConta>(conta?.tipo ?? "corrente");
  const [instituicao, setInstituicao] = useState(conta?.instituicao_id ?? "");
  const [finais, setFinais] = useState(conta?.finais ?? "");
  // Só a corrente tem finais. A conta que já tem fica com o campo, para apagar
  // antes de mudar o tipo.
  const mostraFinais = tipo === "corrente" || Boolean(conta?.finais);
  const avisoDoFinal = mostraFinais ? avisoDosFinais(finais, instituicao || null, finaisDasOutras) : null;
  const exemplo = TIPOS_DE_CONTA.find((t) => t.tipo === tipo)?.exemplo;
  const cor = useCorDoCadastro({ usadas, guardada: conta?.cor, estado });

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
      <Campo
        id="conta-nome"
        rotulo="Nome"
        name="nome"
        defaultValue={conta?.nome}
        placeholder={exemplo}
        required
        onChange={(e) => cor.aoDigitarNome(e.target.value)}
      />
      <CampoDeCor {...cor} usadas={usadas} semRepetir="Nenhuma outra conta usa esta cor." />
      {tipo !== "dinheiro" && (
        <Selecao
          rotulo="Instituição"
          name="instituicao"
          value={instituicao}
          onChange={(e) => setInstituicao(e.target.value)}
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
      {mostraFinais && (
        <div className="flex flex-col gap-3">
          <Campo
            rotulo="Finais (opcional)"
            name="finais"
            defaultValue={conta?.finais}
            placeholder="1234, 5678"
            autoComplete="off"
            onChange={(e) => setFinais(e.target.value)}
            dica={
              tipo === "corrente"
                ? "Os 4 últimos dígitos do cartão de débito ou de benefício desta conta, separados por vírgula. O cartão de crédito guarda os finais no cadastro dele."
                : "Só a conta corrente tem finais. Apague-os para mudar o tipo."
            }
          />
          {avisoDoFinal && (
            <p role="note" className="rounded-2xl bg-muted p-3 text-sm">
              {avisoDoFinal}
            </p>
          )}
        </div>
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
