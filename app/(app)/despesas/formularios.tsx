"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Botao, Campo, Erro, Selecao } from "@/app/_componentes/campos";
import type { EstadoDoFormulario } from "@/app/_componentes/estado-do-formulario";
import { PainelDeEdicao, useFecharPainel } from "@/app/_componentes/painel-de-edicao";
import { useFormulario } from "@/app/_componentes/usar-formulario";
import { valorParaDigitar } from "@/lib/contas/valor";
import type { OpcaoDeDestino } from "@/lib/contas/destinos";
import { FORMAS, destinoDaForma, type Destino, type Forma } from "@/lib/despesas/formas";
import { excluirDespesa, salvarDespesa } from "./acoes";

type Opcao = { id: string; nome: string };
export type ContaDaDespesa = OpcaoDeDestino;  // uma conta ou, no crédito, um cartão
export type DespesaEditavel = {
  id: string;
  valor: number;
  data_compra: string;
  forma: Forma;
  conta_id: string | null;
  cartao_id: string | null; // só no crédito
  categoria_id: string | null;
  descricao: string | null;
  estabelecimento: string | null;
  pago_em: string | null; // só no boleto pago
};
export type Cadastros = { contas: ContaDaDespesa[]; categorias: Opcao[]; principal: Opcao | null; hoje: string };

// À vista e de 2x a 99x, como no banco.
export const OPCOES_DE_PARCELAS = Array.from({ length: 99 }, (_, k) => k + 1);

const ROTULO_DA_CONTA: Record<Destino, string> = {
  corrente: "Conta",
  cartao: "Cartão",
  poupanca: "Poupança",
  dinheiro: "Dinheiro",
};

export function CamposDaDespesa({
  prefixo,
  despesa,
  contas,
  categorias,
  principal,
  hoje,
  parcelavel = false,
}: Cadastros & { prefixo: string; despesa?: DespesaEditavel; parcelavel?: boolean }) {
  const [forma, setForma] = useState<Forma>(despesa?.forma ?? "debito");
  const [pago, setPago] = useState(despesa?.pago_em != null);
  // Seletor, e não campo de texto, para continuar escolhido depois de lançar,
  // como a forma de pagamento.
  const [parcelas, setParcelas] = useState("1");
  const parcelado = parcelavel && forma === "credito" && parcelas !== "1";
  const tipo = destinoDaForma(forma);
  const opcoes = contas.filter((c) => c.tipo === tipo);
  // Cartão (no crédito) ou conta já escolhida, se for do tipo certo; na conta
  // corrente, a principal.
  const escolhida = tipo === "cartao" ? despesa?.cartao_id : despesa?.conta_id;
  const contaInicial =
    escolhida && opcoes.some((c) => c.id === escolhida)
      ? escolhida
      : tipo === "corrente" && principal
        ? principal.id
        : "";
  const mostraConta = forma !== "nenhuma" && (forma !== "boleto" || pago);

  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <Campo
          id={`${prefixo}-valor`}
          rotulo={parcelado ? "Valor total" : "Valor"}
          name="valor"
          inputMode="decimal"
          placeholder="Ex.: 52,90"
          // Zero é o valor que a notificação não deixou ler: o campo fica vazio.
          defaultValue={despesa && despesa.valor > 0 ? valorParaDigitar(despesa.valor) : undefined}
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
      {parcelavel && forma === "credito" && (
        <Selecao
          id={`${prefixo}-parcelas`}
          rotulo="Parcelas"
          name="parcelas"
          value={parcelas}
          onChange={(e) => setParcelas(e.target.value)}
          dica={
            parcelado
              ? "As parcelas nascem todas agora, uma em cada fatura a partir da desta compra. O valor é o total, e os centavos que sobram vão na 1ª."
              : undefined
          }
        >
          {OPCOES_DE_PARCELAS.map((n) => (
            <option key={n} value={n}>
              {n === 1 ? "À vista" : `${n}x`}
            </option>
          ))}
        </Selecao>
      )}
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
          dica={opcoes.length === 0 ? (tipo === "cartao" ? "Nenhum cartão. Cadastre em Cartões." : "Nenhuma conta desse tipo. Cadastre em Contas.") : undefined}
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
        <p className="text-sm text-muted-foreground">
          {forma === "nenhuma"
            ? principal
              ? `Sai da conta padrão: ${principal.nome}.`
              : "Cadastre uma conta corrente antes: a despesa sem forma sai da conta padrão."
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

// `aoLancar` avisa quem abriu o formulário (o modal do botão +) que deu certo.
export function NovaDespesa({ aoLancar, ...cadastros }: Cadastros & { aoLancar?: () => void }) {
  const { estado, enviar, pendente, ref } = useFormulario(salvarDespesa.bind(null, null));
  useEffect(() => {
    if (estado.ok) aoLancar?.();
  }, [estado, aoLancar]);
  return (
    <form ref={ref} onSubmit={enviar} className="flex flex-col gap-4">
      <CamposDaDespesa prefixo="nova" parcelavel {...cadastros} />
      <Erro mensagem={estado.erro} />
      <Botao pendente={pendente}>Lançar despesa</Botao>
    </form>
  );
}

// A linha da despesa abre o painel de edição logo abaixo dela. O estorno, quando
// cabe, entra no mesmo painel.
export function EditarDespesa({
  despesa,
  children,
  estorno,
  ...cadastros
}: Cadastros & { despesa: DespesaEditavel; children: ReactNode; estorno?: ReactNode }) {
  const { estado, enviar, pendente, ref } = useFormulario(salvarDespesa.bind(null, despesa.id), { limpar: false });
  useFecharPainel(estado, ref);

  return (
    <PainelDeEdicao resumo={children}>
      <form ref={ref} onSubmit={enviar} className="flex flex-col gap-4">
        <CamposDaDespesa prefixo={`despesa-${despesa.id}`} despesa={despesa} {...cadastros} />
        <Erro mensagem={estado.erro} />
        <Botao pendente={pendente}>Salvar</Botao>
      </form>
      {estorno}
      <ExcluirDespesa id={despesa.id} />
    </PainelDeEdicao>
  );
}

export function ExcluirDespesa({
  id,
  acao = async () => excluirDespesa(id),
  rotulo = "Excluir despesa",
  pergunta = "Excluir esta despesa? O histórico guarda o que foi apagado.",
}: {
  id: string;
  acao?: () => Promise<EstadoDoFormulario>;
  rotulo?: string;
  pergunta?: string;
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
      <button
        type="submit"
        disabled={pendente}
        className="self-start text-sm text-destructive underline disabled:opacity-60"
      >
        {aguardando ? "Aguarde…" : rotulo}
      </button>
      <Erro mensagem={estado.erro} />
    </form>
  );
}
