"use client";

import type { FormEvent, ReactNode } from "react";
import { Botao, Campo, Erro, Selecao } from "@/app/_componentes/campos";
import type { EstadoDoFormulario } from "@/app/_componentes/estado-do-formulario";
import { PainelDeEdicao, useFecharPainel } from "@/app/_componentes/painel-de-edicao";
import { useFormulario } from "@/app/_componentes/usar-formulario";
import { lerValor, valorParaDigitar } from "@/lib/contas/valor";
import { lerParcelas } from "@/lib/parcelados/parcelas";
import { excluirParcelamento, salvarParcela, salvarParcelamento } from "./acoes";
import { ExcluirDespesa, OPCOES_DE_PARCELAS, type Cadastros } from "./formularios";

export type CompraParcelada = {
  id: string;
  valor_total: number;
  num_parcelas: number;
  data_compra: string;
  cartao_id: string;
  categoria_id: string | null; // a da 1ª parcela
  descricao: string | null;
  estabelecimento: string | null;
};
export type ParcelaEditavel = {
  id: string;
  numero: number;
  valor: number;
  categoria_id: string | null;
  descricao: string | null;
  estabelecimento: string | null;
  resumo: string; // ex.: "R$ 100,00 · Na fatura de jan/2027 · Casa"
};

// A compra parcelada aparece uma vez em Despesas, no dia da compra. O painel
// dela edita a compra inteira e, logo abaixo, cada parcela sozinha.
export function EditarCompraParcelada({
  compra,
  parcelas,
  children,
  ...cadastros
}: Cadastros & { compra: CompraParcelada; parcelas: ParcelaEditavel[]; children: ReactNode }) {
  const { estado, enviar, pendente, ref } = useFormulario(salvarParcelamento.bind(null, compra.id), { limpar: false });
  useFecharPainel(estado, ref);
  const cartoes = cadastros.contas.filter((c) => c.tipo === "cartao" || c.id === compra.cartao_id);
  const prefixo = `compra-${compra.id}`;
  // O campo guarda o valor de quando apareceu. Editar uma parcela muda o
  // total da compra; a chave nova remonta o formulário com os dados novos, e
  // salvar a compra depois disso não refaz as parcelas com o total antigo.
  const versao = [
    compra.valor_total,
    compra.num_parcelas,
    compra.data_compra,
    compra.cartao_id,
    compra.categoria_id,
    compra.descricao,
    compra.estabelecimento,
  ].join("|");

  // Mudar o total, o número de parcelas, a data ou o cartão refaz todas as
  // parcelas em partes iguais, e os ajustes feitos nelas se perdem: pergunta antes.
  function conferir(evento: FormEvent<HTMLFormElement>) {
    const dados = new FormData(evento.currentTarget);
    const refaz =
      lerValor(String(dados.get("valor") ?? "")) !== compra.valor_total ||
      lerParcelas(String(dados.get("parcelas") ?? "")) !== compra.num_parcelas ||
      dados.get("data_compra") !== compra.data_compra ||
      dados.get("conta") !== compra.cartao_id;
    if (
      refaz &&
      !window.confirm(
        "Isso refaz todas as parcelas em partes iguais, e os ajustes feitos nelas se perdem. Continuar?",
      )
    ) {
      evento.preventDefault();
      return;
    }
    enviar(evento);
  }

  return (
    <PainelDeEdicao resumo={children}>
      <form key={versao} ref={ref} onSubmit={conferir} className="flex flex-col gap-4">
        <h4 className="text-sm font-medium">A compra inteira</h4>
        <div className="grid grid-cols-2 gap-3">
          <Campo
            id={`${prefixo}-valor`}
            rotulo="Valor total"
            name="valor"
            inputMode="decimal"
            defaultValue={valorParaDigitar(compra.valor_total)}
            required
          />
          <Selecao id={`${prefixo}-parcelas`} rotulo="Parcelas" name="parcelas" defaultValue={String(compra.num_parcelas)}>
            {OPCOES_DE_PARCELAS.slice(1).map((n) => (
              <option key={n} value={n}>
                {n}x
              </option>
            ))}
          </Selecao>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Campo
            id={`${prefixo}-data`}
            rotulo="Data da compra"
            name="data_compra"
            type="date"
            defaultValue={compra.data_compra}
            required
          />
          <Selecao id={`${prefixo}-cartao`} rotulo="Cartão" name="conta" defaultValue={compra.cartao_id} required>
            {cartoes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nome}
              </option>
            ))}
          </Selecao>
        </div>
        <Selecao id={`${prefixo}-categoria`} rotulo="Categoria" name="categoria" defaultValue={compra.categoria_id ?? ""}>
          <option value="">Sem categoria</option>
          {cadastros.categorias.map((c) => (
            <option key={c.id} value={c.id}>
              {c.nome}
            </option>
          ))}
        </Selecao>
        <Campo
          id={`${prefixo}-estabelecimento`}
          rotulo="Estabelecimento (opcional)"
          name="estabelecimento"
          defaultValue={compra.estabelecimento ?? undefined}
        />
        <Campo id={`${prefixo}-descricao`} rotulo="Descrição (opcional)" name="descricao" defaultValue={compra.descricao ?? undefined} />
        <p className="text-xs text-zinc-500">
          Mudar o valor total, as parcelas, a data ou o cartão refaz todas as parcelas em partes iguais. A categoria, o
          estabelecimento e a descrição que você mudar aqui valem para todas.
        </p>
        <Erro mensagem={estado.erro} />
        <Botao pendente={pendente}>Salvar compra</Botao>
      </form>

      <div className="flex flex-col gap-1">
        <h4 className="text-sm font-medium">Parcelas</h4>
        <ul className="flex flex-col divide-y divide-zinc-200 dark:divide-zinc-800">
          {parcelas.map((p) => (
            <li key={p.id} className="py-2">
              <EditarParcela
                // Refazer a compra muda a parcela: remonta com os dados novos.
                key={[p.valor, p.categoria_id, p.descricao, p.estabelecimento].join("|")}
                parcela={p}
                total={parcelas.length}
                categorias={cadastros.categorias}
              />
            </li>
          ))}
        </ul>
      </div>

      <ExcluirCompraParcelada id={compra.id} parcelas={parcelas.length} />
    </PainelDeEdicao>
  );
}

// Painel próprio, com grupo nomeado: dentro do painel da compra, o "Editar"
// da parcela não pode seguir o aberto e fechado do painel de fora.
function EditarParcela({
  parcela,
  total,
  categorias,
}: {
  parcela: ParcelaEditavel;
  total: number;
  categorias: Cadastros["categorias"];
}) {
  const { estado, enviar, pendente, ref } = useFormulario(salvarParcela.bind(null, parcela.id), { limpar: false });
  useFecharPainel(estado, ref);
  const prefixo = `parcela-${parcela.id}`;

  return (
    <details data-painel className="group/parcela">
      <summary className="flex cursor-pointer list-none items-start justify-between gap-3 [&::-webkit-details-marker]:hidden">
        <p className="min-w-0 break-words text-sm">
          <span className="font-medium">
            {parcela.numero}ª de {total}
          </span>{" "}
          · {parcela.resumo}
        </p>
        <span className="shrink-0 rounded-md border border-zinc-300 px-2 py-0.5 text-xs dark:border-zinc-700">
          <span className="group-open/parcela:hidden">Editar</span>
          <span className="hidden group-open/parcela:inline">Fechar</span>
        </span>
      </summary>
      <form ref={ref} onSubmit={enviar} className="mt-3 flex flex-col gap-4">
        <Campo
          id={`${prefixo}-valor`}
          rotulo={`Valor da ${parcela.numero}ª parcela`}
          name="valor"
          inputMode="decimal"
          defaultValue={valorParaDigitar(parcela.valor)}
          required
          dica="O total da compra passa a ser a soma das parcelas."
        />
        <Selecao id={`${prefixo}-categoria`} rotulo="Categoria" name="categoria" defaultValue={parcela.categoria_id ?? ""}>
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
          defaultValue={parcela.estabelecimento ?? undefined}
        />
        <Campo id={`${prefixo}-descricao`} rotulo="Descrição (opcional)" name="descricao" defaultValue={parcela.descricao ?? undefined} />
        <Erro mensagem={estado.erro} />
        <Botao pendente={pendente}>Salvar parcela</Botao>
      </form>
    </details>
  );
}

function ExcluirCompraParcelada({ id, parcelas }: { id: string; parcelas: number }) {
  const acao = async (): Promise<EstadoDoFormulario> => excluirParcelamento(id);
  return (
    <ExcluirDespesa
      id={id}
      acao={acao}
      rotulo="Excluir compra parcelada"
      pergunta={`Excluir a compra parcelada inteira, com as ${parcelas} parcelas? O histórico guarda o que foi apagado.`}
    />
  );
}
