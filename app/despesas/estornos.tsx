"use client";

import type { ReactNode } from "react";
import { Botao, Campo, Erro } from "@/app/_componentes/campos";
import { PainelDeEdicao, useFecharPainel } from "@/app/_componentes/painel-de-edicao";
import { useFormulario } from "@/app/_componentes/usar-formulario";
import { formatarValor, valorParaDigitar } from "@/lib/contas/valor";
import { salvarEstorno } from "./acoes";
import { ExcluirDespesa } from "./formularios";

export type EstornoEditavel = { id: string; valor: number; data: string; descricao: string | null };

function CamposDoEstorno({ prefixo, valor, data, descricao }: { prefixo: string; valor: string; data: string; descricao?: string }) {
  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <Campo id={`${prefixo}-valor`} rotulo="Valor estornado" name="valor" inputMode="decimal" defaultValue={valor} required />
        <Campo id={`${prefixo}-data`} rotulo="Data do estorno" name="data" type="date" defaultValue={data} required />
      </div>
      <Campo id={`${prefixo}-descricao`} rotulo="Descrição (opcional)" name="descricao" placeholder="Ex.: item que não veio" defaultValue={descricao} />
    </>
  );
}

// Dentro do painel da despesa: estorna parte ou o resto dela.
export function NovoEstorno({
  despesaId,
  restante,
  credito,
  hoje,
}: {
  despesaId: string;
  restante: number;
  credito: boolean;
  hoje: string;
}) {
  const { estado, enviar, pendente, ref } = useFormulario(salvarEstorno.bind(null, null, despesaId));
  useFecharPainel(estado, ref);

  if (restante <= 0) {
    return <p className="text-sm text-zinc-600 dark:text-zinc-400">Esta despesa já foi estornada por inteiro.</p>;
  }
  return (
    <details className="group/estorno rounded-md border border-zinc-200 p-3 dark:border-zinc-800">
      <summary className="cursor-pointer text-sm font-medium">Estornar esta despesa</summary>
      <form ref={ref} onSubmit={enviar} className="mt-3 flex flex-col gap-4">
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          {credito
            ? "O estorno entra na fatura aberta na data dele e abate a compra no orçamento."
            : "O dinheiro volta para a conta de onde saiu. Não conta como entrada."}{" "}
          Dá para estornar até {formatarValor(restante)}.
        </p>
        <CamposDoEstorno prefixo={`estorno-de-${despesaId}`} valor={valorParaDigitar(restante)} data={hoje} />
        <Erro mensagem={estado.erro} />
        <Botao pendente={pendente}>Lançar estorno</Botao>
      </form>
    </details>
  );
}

// A linha do estorno na lista abre o painel para corrigir valor, data e descrição.
export function EditarEstorno({ estorno, children }: { estorno: EstornoEditavel; children: ReactNode }) {
  const { estado, enviar, pendente, ref } = useFormulario(salvarEstorno.bind(null, estorno.id, null), { limpar: false });
  useFecharPainel(estado, ref);

  return (
    <PainelDeEdicao resumo={children}>
      <form ref={ref} onSubmit={enviar} className="flex flex-col gap-4">
        <CamposDoEstorno
          prefixo={`estorno-${estorno.id}`}
          valor={valorParaDigitar(estorno.valor)}
          data={estorno.data}
          descricao={estorno.descricao ?? undefined}
        />
        <Erro mensagem={estado.erro} />
        <Botao pendente={pendente}>Salvar</Botao>
      </form>
      <ExcluirDespesa
        id={estorno.id}
        rotulo="Excluir estorno"
        pergunta="Excluir este estorno? A despesa volta ao valor cheio, e o histórico guarda o que foi apagado."
      />
    </PainelDeEdicao>
  );
}
