"use client";

import { CircleCheck, ShoppingBag, TriangleAlert, type LucideIcon } from "lucide-react";
import { useEffect, useState, useTransition } from "react";
import { Marcador } from "@/app/_componentes/blocos";
import { Botao, Campo, Erro, Selecao } from "@/app/_componentes/campos";
import type { EstadoDoFormulario } from "@/app/_componentes/estado-do-formulario";
import { useFormulario } from "@/app/_componentes/usar-formulario";
import { buttonVariants } from "@/components/ui/button";
import { useSoLeitura } from "@/lib/app-instalavel/conexao";
import type { ItemDaLista, LinhaDaCompra } from "@/lib/compras/lista";
import { formatarValor, valorParaDigitar } from "@/lib/contas/valor";
import { cn } from "@/lib/utils";
import { excluirCompra, juntarNumaMeta, marcarComprada, salvarCompra, voltarParaALista } from "./acoes";

export type Opcao = { id: string; nome: string };
// Um lançamento que pode ser a compra: à vista ou a parcela 1, ainda sem item.
export type LancamentoDaCompra = { id: string; rotulo: string };
export type CadastrosDaCompra = { categorias: Opcao[]; metas: Opcao[]; lancamentos: LancamentoDaCompra[]; hoje: string };


const TOM_DA_LINHA: Record<LinhaDaCompra["tom"], string> = {
  ok: "text-positivo",
  alerta: "text-aviso",
  suave: "text-muted-foreground",
};
const ICONE_DA_LINHA: Partial<Record<LinhaDaCompra["tom"], LucideIcon>> = { ok: CircleCheck, alerta: TriangleAlert };

const BOTAO = "h-9 rounded-full px-4 max-sm:h-11";

function BotaoDeAcao({
  rotulo,
  primario = false,
  aberto,
  controla,
  desligado = false,
  onClick,
}: {
  rotulo: string;
  primario?: boolean;
  aberto?: boolean;
  controla?: string;
  desligado?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-expanded={aberto}
      aria-controls={aberto ? controla : undefined}
      disabled={desligado}
      onClick={onClick}
      className={cn(buttonVariants({ variant: aberto ? "secondary" : primario ? "default" : "outline" }), BOTAO)}
    >
      {rotulo}
    </button>
  );
}

// Para os botões que chamam uma ação sem formulário.
function useAcao() {
  const [esperando, iniciar] = useTransition();
  const [erro, setErro] = useState<string | null>(null);
  const soLeitura = useSoLeitura();
  function rodar(acao: () => Promise<EstadoDoFormulario>) {
    setErro(null);
    iniciar(async () => {
      const resultado = await acao();
      if (resultado.erro) setErro(resultado.erro);
    });
  }
  return { pendente: esperando || soLeitura, erro, rodar };
}

type Painel = "comprei" | "editar";

// Um item que falta comprar: a sugestão de quando cabe e as ações, que abrem o
// painel logo abaixo.
export function ItemDaCompra({
  item,
  detalhe,
  linhas,
  ...cadastros
}: CadastrosDaCompra & { item: ItemDaLista; detalhe: string; linhas: LinhaDaCompra[] }) {
  const [aberto, setAberto] = useState<Painel | null>(null);
  const acao = useAcao();
  const idDoPainel = `compra-${item.id}-painel`;
  const alternar = (painel: Painel) => setAberto((atual) => (atual === painel ? null : painel));
  const fechar = () => setAberto(null);

  return (
    <li className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0">
      <div className="flex items-start gap-3">
        <Marcador icone={ShoppingBag} />
        <div className="min-w-0 flex-1">
          <p className="font-medium break-words">{item.nome}</p>
          <p className="text-sm text-muted-foreground">{detalhe}</p>
        </div>
        <div className="shrink-0 text-right">
          <p className="tabular-nums">{formatarValor(item.preco)}</p>
          <p className="text-xs text-muted-foreground">à vista</p>
        </div>
      </div>

      <ul className="flex flex-col gap-1.5 sm:pl-[3.25rem]">
        {linhas.map((linha) => {
          const Icone = ICONE_DA_LINHA[linha.tom];
          return (
            <li key={linha.texto} className={cn("flex items-start gap-2 text-sm", TOM_DA_LINHA[linha.tom])}>
              {Icone && <Icone aria-hidden className="mt-0.5 size-4 shrink-0" />}
              <span>{linha.texto}</span>
            </li>
          );
        })}
      </ul>

      <div className="flex flex-wrap gap-2 sm:pl-[3.25rem]">
        <BotaoDeAcao rotulo="Comprei" primario aberto={aberto === "comprei"} controla={idDoPainel} onClick={() => alternar("comprei")} />
        <BotaoDeAcao rotulo="Editar" aberto={aberto === "editar"} controla={idDoPainel} onClick={() => alternar("editar")} />
        {!item.meta_id && (
          <BotaoDeAcao
            rotulo="Juntar numa meta"
            desligado={acao.pendente}
            onClick={() => acao.rodar(() => juntarNumaMeta(item.id))}
          />
        )}
      </div>
      <Erro mensagem={acao.erro} />

      {aberto && (
        <div id={idDoPainel} className="flex flex-col gap-4 border-t border-border pt-4 sm:ml-[3.25rem]">
          {aberto === "comprei" ? (
            <FormularioDeComprei item={item} aoTerminar={fechar} {...cadastros} />
          ) : (
            <>
              <h3 className="font-semibold">Editar item</h3>
              <FormularioDaCompra compra={item} aoTerminar={fechar} {...cadastros} />
              <ExcluirItem item={item} />
            </>
          )}
        </div>
      )}
    </li>
  );
}

function ExcluirItem({ item }: { item: ItemDaLista }) {
  const acao = useAcao();
  return (
    <div className="flex flex-col gap-2 border-t border-border pt-3">
      <button
        type="button"
        disabled={acao.pendente}
        onClick={() => {
          if (window.confirm(`Excluir ${item.nome} da lista? O histórico guarda o que foi apagado.`)) {
            acao.rodar(() => excluirCompra(item.id));
          }
        }}
        className="self-start text-sm text-destructive underline disabled:opacity-60"
      >
        Excluir da lista
      </button>
      <Erro mensagem={acao.erro} />
    </div>
  );
}

// Comprei: o lançamento da compra, que dá o dia, ou só o dia, sem lançamento.
function FormularioDeComprei({
  item,
  lancamentos,
  hoje,
  aoTerminar,
}: CadastrosDaCompra & { item: ItemDaLista; aoTerminar: () => void }) {
  const { estado, enviar, pendente, ref } = useFormulario(marcarComprada.bind(null, item.id), { limpar: false });
  useEffect(() => {
    if (estado.ok) aoTerminar();
  }, [estado, aoTerminar]);
  const [escolhido, setEscolhido] = useState("");
  const prefixo = `compra-${item.id}`;

  return (
    <form ref={ref} onSubmit={enviar} className="flex flex-col gap-4">
      <h3 className="font-semibold">Comprei {item.nome}</h3>
      <Selecao
        id={`${prefixo}-lancamento`}
        rotulo="Lançamento da compra"
        name="lancamento"
        value={escolhido}
        onChange={(e) => setEscolhido(e.target.value)}
        dica="Despesas dos últimos 90 dias. No parcelado, a parcela 1. Se excluir o lançamento, o item volta para a lista."
        required
      >
        <option value="" disabled>
          Escolha o lançamento
        </option>
        {lancamentos.map((l) => (
          <option key={l.id} value={l.id}>
            {l.rotulo}
          </option>
        ))}
        <option value="nenhum">Comprei sem lançar no app</option>
      </Selecao>
      {escolhido === "nenhum" && (
        <Campo id={`${prefixo}-dia`} rotulo="Dia da compra" name="dia" type="date" defaultValue={hoje} max={hoje} required />
      )}
      {item.meta_id && (
        <p className="text-xs text-muted-foreground">
          A meta do item continua com o dinheiro. Se ele saiu da meta para pagar a compra, tire em Metas.
        </p>
      )}
      <Erro mensagem={estado.erro} />
      <div className="flex flex-col gap-2">
        <Botao pendente={pendente}>Marcar como comprado</Botao>
        <Cancelar aoCancelar={aoTerminar} />
      </div>
    </form>
  );
}

// Cadastro (sem `compra`) e edição de um item.
export function FormularioDaCompra({
  compra,
  categorias,
  metas,
  aoTerminar,
}: Pick<CadastrosDaCompra, "categorias" | "metas"> & { compra?: ItemDaLista; aoTerminar?: () => void }) {
  const { estado, enviar, pendente, ref } = useFormulario(salvarCompra.bind(null, compra?.id ?? null), { limpar: false });
  useEffect(() => {
    if (estado.ok) aoTerminar?.();
  }, [estado, aoTerminar]);
  const [parcelar, setParcelar] = useState(Boolean(compra?.parcelas_max));
  const prefixo = compra ? `compra-${compra.id}` : "compra-nova";

  return (
    <form ref={ref} onSubmit={enviar} className="flex flex-col gap-4">
      <Campo id={`${prefixo}-nome`} rotulo="Nome" name="nome" defaultValue={compra?.nome} placeholder="Ex.: Geladeira" required />
      <Campo
        id={`${prefixo}-preco`}
        rotulo="Preço à vista"
        name="preco"
        inputMode="decimal"
        placeholder="0,00"
        autoComplete="off"
        defaultValue={compra ? valorParaDigitar(compra.preco) : undefined}
        required
      />
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="parcelar" checked={parcelar} onChange={(e) => setParcelar(e.target.checked)} className="size-4" />
        Dá para parcelar no cartão
      </label>
      {parcelar && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Campo
            id={`${prefixo}-parcelas`}
            rotulo="Em até quantas vezes"
            name="parcelas"
            type="number"
            min={2}
            max={24}
            inputMode="numeric"
            defaultValue={compra?.parcelas_max ?? undefined}
            required
          />
          <Campo
            id={`${prefixo}-preco-parcelado`}
            rotulo="Total parcelado (opcional)"
            name="preco_parcelado"
            inputMode="decimal"
            placeholder="0,00"
            autoComplete="off"
            defaultValue={compra?.preco_parcelado ? valorParaDigitar(compra.preco_parcelado) : undefined}
            dica="Só se o parcelado custar mais que à vista."
          />
        </div>
      )}
      <Campo
        id={`${prefixo}-prazo`}
        rotulo="Comprar até"
        name="prazo"
        type="month"
        defaultValue={compra?.prazo?.slice(0, 7)}
        dica="Opcional. Sem prazo, a lista procura o primeiro mês em que cabe."
      />
      <Selecao id={`${prefixo}-prioridade`} rotulo="Prioridade" name="prioridade" defaultValue={compra?.prioridade ?? "media"}>
        <option value="alta">Alta</option>
        <option value="media">Média</option>
        <option value="baixa">Baixa</option>
      </Selecao>
      <Selecao id={`${prefixo}-categoria`} rotulo="Categoria (opcional)" name="categoria" defaultValue={compra?.categoria_id ?? ""}>
        <option value="">Sem categoria</option>
        {categorias.map((c) => (
          <option key={c.id} value={c.id}>
            {c.nome}
          </option>
        ))}
      </Selecao>
      <Selecao
        id={`${prefixo}-meta`}
        rotulo="Meta (opcional)"
        name="meta"
        defaultValue={compra?.meta_id ?? ""}
        dica="O que a meta já guardou desconta do preço na conta da lista."
      >
        <option value="">Sem meta</option>
        {metas.map((m) => (
          <option key={m.id} value={m.id}>
            {m.nome}
          </option>
        ))}
      </Selecao>
      <Campo id={`${prefixo}-descricao`} rotulo="Descrição (opcional)" name="descricao" defaultValue={compra?.descricao ?? undefined} />
      <Erro mensagem={estado.erro} />
      <div className="flex flex-col gap-2">
        <Botao pendente={pendente}>{compra ? "Salvar" : "Pôr na lista"}</Botao>
        {aoTerminar && <Cancelar aoCancelar={aoTerminar} />}
      </div>
    </form>
  );
}

// Um item já comprado: quando e com qual lançamento, e voltar para a lista.
export function ItemComprado({ item, detalhe }: { item: ItemDaLista; detalhe: string }) {
  const acao = useAcao();
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-center gap-3">
        <Marcador icone={ShoppingBag} />
        <div className="min-w-0 flex-[1_1_12rem]">
          <p className="break-words">{item.nome}</p>
          <p className="text-sm text-muted-foreground">{detalhe}</p>
        </div>
        <div className="ml-auto flex flex-wrap gap-2">
          <BotaoDeAcao rotulo="Voltar para a lista" desligado={acao.pendente} onClick={() => acao.rodar(() => voltarParaALista(item.id))} />
          <BotaoDeAcao
            rotulo="Excluir"
            desligado={acao.pendente}
            onClick={() => {
              if (window.confirm(`Excluir ${item.nome}? O histórico guarda o que foi apagado.`)) acao.rodar(() => excluirCompra(item.id));
            }}
          />
        </div>
      </div>
      <Erro mensagem={acao.erro} />
    </li>
  );
}

function Cancelar({ aoCancelar }: { aoCancelar: () => void }) {
  return (
    <button type="button" onClick={aoCancelar} className={cn(buttonVariants({ variant: "outline" }), "h-10 w-full rounded-xl")}>
      Cancelar
    </button>
  );
}
