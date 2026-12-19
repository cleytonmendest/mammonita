"use client";

import { useState, type ReactNode } from "react";
import { Botao, Campo, Erro, Selecao } from "@/app/_componentes/campos";
import { PainelDeEdicao, useFecharPainel } from "@/app/_componentes/painel-de-edicao";
import { useFormulario } from "@/app/_componentes/usar-formulario";
import { salvarDespesa } from "@/app/(app)/despesas/acoes";
import { CamposDaDespesa, ExcluirDespesa, type Cadastros as CadastrosDaDespesa, type DespesaEditavel } from "@/app/(app)/despesas/formularios";
import { salvarMovimento } from "@/app/(app)/movimentos/acoes";
import { CamposDoMovimento, type CadastrosDoMovimento, type MovimentoEditavel } from "@/app/(app)/movimentos/formularios";
import type { Direcao } from "@/lib/contas-fixas/ler";
import { valorParaDigitar } from "@/lib/contas/valor";
import type { OpcaoDeDestino } from "@/lib/contas/destinos";
import { FORMAS, destinoDaForma, type Forma } from "@/lib/despesas/formas";
import { dispensarPrevista, excluirContaFixa, salvarContaFixa } from "./acoes";

type Opcao = { id: string; nome: string };
export type ContaFixaEditavel = {
  id: string;
  nome: string;
  direcao: Direcao;
  valor_estimado: number;
  dia_vencimento: number;
  categoria_id: string;
  forma: Forma;
  conta_id: string | null;
  cartao_id: string | null; // só no crédito
  ativa: boolean;
};
// Contas e cartões não arquivados, categorias de gasto e de entrada, e a conta principal.
export type CadastrosDaContaFixa = {
  contas: OpcaoDeDestino[];
  gastos: Opcao[];
  entradas: Opcao[];
  principal: Opcao | null;
};

// Conta fixa tem sempre uma forma: "sem forma" é só da despesa avulsa.
const FORMAS_DA_SAIDA = FORMAS.filter((f) => f.forma !== "nenhuma");

function CamposDaContaFixa({
  prefixo,
  contaFixa,
  contas,
  gastos,
  entradas,
  principal,
}: CadastrosDaContaFixa & { prefixo: string; contaFixa?: ContaFixaEditavel }) {
  const [direcao, setDirecao] = useState<Direcao>(contaFixa?.direcao ?? "saida");
  const [forma, setForma] = useState<Forma>(contaFixa?.direcao === "saida" ? contaFixa.forma : "boleto");
  const tipo = destinoDaForma(forma);
  // Saída: conta do tipo da forma. Entrada: qualquer conta com saldo. Vazio é
  // a conta principal do momento, que só vale para conta corrente.
  const opcoes = direcao === "saida" ? contas.filter((c) => c.tipo === tipo) : contas.filter((c) => c.tipo !== "cartao");
  const aceitaPrincipal = direcao === "entrada" || tipo === "corrente";
  const escolhida = direcao === "saida" && tipo === "cartao" ? contaFixa?.cartao_id : contaFixa?.conta_id;
  const contaInicial = escolhida && opcoes.some((c) => c.id === escolhida) ? escolhida : "";
  const categorias = direcao === "saida" ? gastos : entradas;
  const rotuloDaConta = direcao === "entrada" ? "Conta que recebe" : forma === "credito" ? "Cartão" : "Conta que paga";

  return (
    <>
      <Campo
        id={`${prefixo}-nome`}
        rotulo="Nome"
        name="nome"
        placeholder={direcao === "saida" ? "Ex.: Aluguel" : "Ex.: Salário"}
        defaultValue={contaFixa?.nome}
        required
      />
      {contaFixa ? (
        // A direção não muda depois de criada.
        <input type="hidden" name="direcao" value={contaFixa.direcao} />
      ) : (
        <Selecao
          id={`${prefixo}-direcao`}
          rotulo="Tipo"
          name="direcao"
          value={direcao}
          onChange={(e) => setDirecao(e.target.value as Direcao)}
        >
          <option value="saida">Saída, como aluguel e escola</option>
          <option value="entrada">Entrada, como salário e benefício</option>
        </Selecao>
      )}
      <div className="grid grid-cols-2 gap-3">
        <Campo
          id={`${prefixo}-valor`}
          rotulo="Valor estimado"
          name="valor"
          inputMode="decimal"
          placeholder="Ex.: 1.500,00"
          defaultValue={contaFixa ? valorParaDigitar(contaFixa.valor_estimado) : undefined}
          required
        />
        <Campo
          id={`${prefixo}-dia`}
          rotulo="Dia do vencimento"
          name="dia"
          type="number"
          inputMode="numeric"
          min={1}
          max={31}
          placeholder="Ex.: 10"
          defaultValue={contaFixa?.dia_vencimento}
          required
        />
      </div>
      <Selecao
        // Trocar a direção troca as categorias e recomeça a escolha.
        key={`categoria-${direcao}`}
        id={`${prefixo}-categoria`}
        rotulo="Categoria"
        name="categoria"
        defaultValue={contaFixa?.categoria_id ?? ""}
        required
        dica={
          categorias.length === 0
            ? `Nenhuma categoria de ${direcao === "saida" ? "gasto" : "entrada"}. Cadastre em Categorias.`
            : undefined
        }
      >
        <option value="" disabled>
          Escolha
        </option>
        {categorias.map((c) => (
          <option key={c.id} value={c.id}>
            {c.nome}
          </option>
        ))}
      </Selecao>
      {direcao === "saida" && (
        <Selecao
          id={`${prefixo}-forma`}
          rotulo="Forma de pagamento"
          name="forma"
          value={forma}
          onChange={(e) => setForma(e.target.value as Forma)}
        >
          {FORMAS_DA_SAIDA.map((f) => (
            <option key={f.forma} value={f.forma}>
              {f.rotulo}
            </option>
          ))}
        </Selecao>
      )}
      <Selecao
        // Trocar o tipo de conta recomeça a escolha.
        key={`conta-${direcao}-${tipo}`}
        id={`${prefixo}-conta`}
        rotulo={rotuloDaConta}
        name="conta"
        defaultValue={contaInicial}
        required={!aceitaPrincipal}
        dica={
          !aceitaPrincipal && opcoes.length === 0
            ? tipo === "cartao"
              ? "Nenhum cartão. Cadastre em Cartões."
              : "Nenhuma conta desse tipo. Cadastre em Contas."
            : undefined
        }
      >
        {aceitaPrincipal ? (
          <option value="">{principal ? `Conta padrão (${principal.nome})` : "Conta padrão"}</option>
        ) : (
          <option value="" disabled>
            Escolha
          </option>
        )}
        {opcoes.map((c) => (
          <option key={c.id} value={c.id}>
            {c.nome}
          </option>
        ))}
      </Selecao>
      {contaFixa && (
        <Selecao
          id={`${prefixo}-ativa`}
          rotulo="Situação"
          name="ativa"
          defaultValue={contaFixa.ativa ? "sim" : "nao"}
          dica="Desativada, ela para de gerar previstas, e a pendente some."
        >
          <option value="sim">Ativa</option>
          <option value="nao">Desativada</option>
        </Selecao>
      )}
    </>
  );
}

export function NovaContaFixa(cadastros: CadastrosDaContaFixa) {
  const { estado, enviar, pendente, ref } = useFormulario(salvarContaFixa.bind(null, null));
  return (
    <form ref={ref} onSubmit={enviar} className="flex flex-col gap-4">
      <CamposDaContaFixa prefixo="nova" {...cadastros} />
      <p className="text-sm text-muted-foreground">
        Todo mês nasce uma prevista com o valor estimado. Se o vencimento deste mês ainda não passou, a primeira já nasce
        agora; senão, no mês seguinte.
      </p>
      <Erro mensagem={estado.erro} />
      <Botao pendente={pendente}>Cadastrar conta fixa</Botao>
    </form>
  );
}

export function EditarContaFixa({
  contaFixa,
  children,
  ...cadastros
}: CadastrosDaContaFixa & { contaFixa: ContaFixaEditavel; children: ReactNode }) {
  const { estado, enviar, pendente, ref } = useFormulario(salvarContaFixa.bind(null, contaFixa.id), { limpar: false });
  useFecharPainel(estado, ref);

  return (
    <PainelDeEdicao resumo={children}>
      <form ref={ref} onSubmit={enviar} className="flex flex-col gap-4">
        <CamposDaContaFixa prefixo={`fixa-${contaFixa.id}`} contaFixa={contaFixa} {...cadastros} />
        <p className="text-sm text-muted-foreground">
          A prevista ainda pendente acompanha a mudança; o que já foi confirmado não muda.
        </p>
        <Erro mensagem={estado.erro} />
        <Botao pendente={pendente}>Salvar</Botao>
      </form>
      <ExcluirDespesa
        id={contaFixa.id}
        acao={async () => excluirContaFixa(contaFixa.id)}
        rotulo="Excluir conta fixa"
        pergunta="Excluir esta conta fixa? Só dá se ela nunca teve lançamento confirmado; se teve, desative."
      />
    </PainelDeEdicao>
  );
}

function Dispensar({ contaFixaId, mes }: { contaFixaId: string; mes: string }) {
  return (
    <ExcluirDespesa
      id={contaFixaId}
      acao={async () => dispensarPrevista(contaFixaId, mes)}
      rotulo="Não vai ter este mês"
      pergunta="Dispensar a prevista deste mês? Ela não volta."
    />
  );
}

// Confirmar é salvar a prevista com os dados reais: ela vira a própria despesa,
// pela regra da forma de pagamento (regra 19).
export function ConfirmarSaida({
  despesa,
  contaFixaId,
  mes,
  children,
  ...cadastros
}: CadastrosDaDespesa & { despesa: DespesaEditavel; contaFixaId: string; mes: string; children: ReactNode }) {
  const { estado, enviar, pendente, ref } = useFormulario(salvarDespesa.bind(null, despesa.id), { limpar: false });
  useFecharPainel(estado, ref);

  return (
    <PainelDeEdicao resumo={children} rotulo="Confirmar">
      <form ref={ref} onSubmit={enviar} className="flex flex-col gap-4">
        <CamposDaDespesa prefixo={`prevista-${despesa.id}`} despesa={{ ...despesa, data_compra: cadastros.hoje }} {...cadastros} />
        <Erro mensagem={estado.erro} />
        <Botao pendente={pendente}>Confirmar despesa</Botao>
      </form>
      <Dispensar contaFixaId={contaFixaId} mes={mes} />
    </PainelDeEdicao>
  );
}

export function ConfirmarEntrada({
  movimento,
  contaFixaId,
  mes,
  children,
  ...cadastros
}: CadastrosDoMovimento & { movimento: MovimentoEditavel; contaFixaId: string; mes: string; children: ReactNode }) {
  const { estado, enviar, pendente, ref } = useFormulario(salvarMovimento.bind(null, movimento.id), { limpar: false });
  useFecharPainel(estado, ref);

  return (
    <PainelDeEdicao resumo={children} rotulo="Confirmar">
      <form ref={ref} onSubmit={enviar} className="flex flex-col gap-4">
        <CamposDoMovimento
          prefixo={`prevista-${movimento.id}`}
          movimento={{ ...movimento, data: cadastros.hoje }}
          soEntrada
          {...cadastros}
        />
        <Erro mensagem={estado.erro} />
        <Botao pendente={pendente}>Confirmar entrada</Botao>
      </form>
      <Dispensar contaFixaId={contaFixaId} mes={mes} />
    </PainelDeEdicao>
  );
}
