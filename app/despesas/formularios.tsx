"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Botao, Campo, Erro, Selecao } from "@/app/_componentes/campos";
import type { EstadoDoFormulario } from "@/app/_componentes/estado-do-formulario";
import { useFormulario } from "@/app/_componentes/usar-formulario";
import { FORMAS, tipoDaConta, type Forma, type TipoDeConta } from "@/lib/despesas/formas";
import { excluirDespesa, salvarDespesa } from "./acoes";

type Opcao = { id: string; nome: string };
export type ContaDaDespesa = Opcao & { tipo: TipoDeConta };
export type DespesaEditavel = {
  id: string;
  valor: number;
  data_compra: string;
  forma: Forma;
  conta_id: string | null;
  categoria_id: string | null;
  descricao: string | null;
  estabelecimento: string | null;
  pago_em: string | null; // só no boleto pago
};
type Cadastros = { contas: ContaDaDespesa[]; categorias: Opcao[]; principal: Opcao | null; hoje: string };

// O valor guardado, no formato em que a pessoa digita: 1234.5 vira "1.234,50".
function paraDigitar(valor: number) {
  return valor.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

const ROTULO_DA_CONTA: Record<TipoDeConta, string> = {
  corrente: "Conta",
  cartao: "Cartão",
  beneficio: "Benefício",
  dinheiro: "Dinheiro",
};

function CamposDaDespesa({
  prefixo,
  despesa,
  contas,
  categorias,
  principal,
  hoje,
}: Cadastros & { prefixo: string; despesa?: DespesaEditavel }) {
  const [forma, setForma] = useState<Forma>(despesa?.forma ?? "debito");
  const [pago, setPago] = useState(despesa?.pago_em != null);
  const tipo = tipoDaConta(forma);
  const opcoes = contas.filter((c) => c.tipo === tipo);
  // Conta já escolhida, se for do tipo certo; na conta corrente, a principal.
  const contaInicial =
    despesa?.conta_id && opcoes.some((c) => c.id === despesa.conta_id)
      ? despesa.conta_id
      : tipo === "corrente" && principal
        ? principal.id
        : "";
  const mostraConta = forma !== "nenhuma" && (forma !== "boleto" || pago);

  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <Campo
          id={`${prefixo}-valor`}
          rotulo="Valor"
          name="valor"
          inputMode="decimal"
          placeholder="Ex.: 52,90"
          defaultValue={despesa ? paraDigitar(despesa.valor) : undefined}
          required
        />
        <Campo
          id={`${prefixo}-data`}
          rotulo="Data da compra"
          name="data_compra"
          type="date"
          defaultValue={despesa?.data_compra ?? hoje}
          required
        />
      </div>
      <Selecao
        id={`${prefixo}-forma`}
        rotulo="Forma de pagamento"
        name="forma"
        value={forma}
        onChange={(e) => setForma(e.target.value as Forma)}
      >
        {FORMAS.map((f) => (
          <option key={f.forma} value={f.forma}>
            {f.rotulo}
          </option>
        ))}
      </Selecao>
      {forma === "boleto" && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="pago" checked={pago} onChange={(e) => setPago(e.target.checked)} className="size-4" />
          Já foi pago
        </label>
      )}
      {forma === "boleto" && pago && (
        <Campo
          id={`${prefixo}-pago-em`}
          rotulo="Pago em"
          name="pago_em"
          type="date"
          defaultValue={despesa?.pago_em ?? hoje}
          required
        />
      )}
      {mostraConta ? (
        <Selecao
          // Trocar o tipo de conta recomeça a escolha.
          key={tipo}
          id={`${prefixo}-conta`}
          rotulo={forma === "boleto" ? "Conta que pagou" : ROTULO_DA_CONTA[tipo]}
          name="conta"
          defaultValue={contaInicial}
          required
          dica={opcoes.length === 0 ? "Nenhuma conta desse tipo. Cadastre em Contas e cartões." : undefined}
        >
          <option value="" disabled>
            Escolha
          </option>
          {opcoes.map((c) => (
            <option key={c.id} value={c.id}>
              {c.nome}
            </option>
          ))}
        </Selecao>
      ) : (
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          {forma === "nenhuma"
            ? principal
              ? `Sai da conta principal: ${principal.nome}.`
              : "Cadastre uma conta corrente antes: a despesa sem forma sai da conta principal."
            : "Fica a pagar até você marcar que foi pago."}
        </p>
      )}
      <Selecao id={`${prefixo}-categoria`} rotulo="Categoria" name="categoria" defaultValue={despesa?.categoria_id ?? ""}>
        <option value="">Sem categoria</option>
        {categorias.map((c) => (
          <option key={c.id} value={c.id}>
            {c.nome}
          </option>
        ))}
      </Selecao>
      <Campo
        id={`${prefixo}-estabelecimento`}
        rotulo="Estabelecimento (opcional)"
        name="estabelecimento"
        placeholder="Ex.: Mercado da esquina"
        defaultValue={despesa?.estabelecimento ?? undefined}
      />
      <Campo
        id={`${prefixo}-descricao`}
        rotulo="Descrição (opcional)"
        name="descricao"
        defaultValue={despesa?.descricao ?? undefined}
      />
    </>
  );
}

export function NovaDespesa(cadastros: Cadastros) {
  const { estado, enviar, pendente, ref } = useFormulario(salvarDespesa.bind(null, null));
  return (
    <form ref={ref} onSubmit={enviar} className="flex flex-col gap-4">
      <CamposDaDespesa prefixo="nova" {...cadastros} />
      <Erro mensagem={estado.erro} />
      <Botao pendente={pendente}>Lançar despesa</Botao>
    </form>
  );
}

// A linha da despesa abre o painel de edição logo abaixo dela.
export function EditarDespesa({
  despesa,
  children,
  ...cadastros
}: Cadastros & { despesa: DespesaEditavel; children: ReactNode }) {
  const { estado, enviar, pendente, ref } = useFormulario(salvarDespesa.bind(null, despesa.id), { limpar: false });
  const painel = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    if (estado.ok && painel.current) painel.current.open = false;
  }, [estado]);

  return (
    <details ref={painel} className="group">
      <summary className="flex cursor-pointer list-none items-start justify-between gap-3 [&::-webkit-details-marker]:hidden">
        {children}
        <span className="shrink-0 rounded-md border border-zinc-300 px-3 py-1 text-sm dark:border-zinc-700">
          <span className="group-open:hidden">Editar</span>
          <span className="hidden group-open:inline">Fechar</span>
        </span>
      </summary>
      <div className="mt-3 flex flex-col gap-3">
        <form ref={ref} onSubmit={enviar} className="flex flex-col gap-4">
          <CamposDaDespesa prefixo={`despesa-${despesa.id}`} despesa={despesa} {...cadastros} />
          <Erro mensagem={estado.erro} />
          <Botao pendente={pendente}>Salvar</Botao>
        </form>
        <ExcluirDespesa id={despesa.id} />
      </div>
    </details>
  );
}

function ExcluirDespesa({ id }: { id: string }) {
  const acao = async (): Promise<EstadoDoFormulario> => excluirDespesa(id);
  const { estado, enviar, pendente, ref } = useFormulario(acao);
  return (
    <form
      ref={ref}
      onSubmit={(evento) => {
        if (!window.confirm("Excluir esta despesa? O histórico guarda o que foi apagado.")) {
          evento.preventDefault();
          return;
        }
        enviar(evento);
      }}
      className="flex flex-col gap-1"
    >
      <button
        type="submit"
        disabled={pendente}
        className="self-start text-sm text-red-700 underline disabled:opacity-60 dark:text-red-400"
      >
        {pendente ? "Aguarde…" : "Excluir despesa"}
      </button>
      <Erro mensagem={estado.erro} />
    </form>
  );
}
