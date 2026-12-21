"use client";

import { ArrowRight, CircleCheck, Target, TrendingUp, TriangleAlert, type LucideIcon } from "lucide-react";
import { useEffect, useState, useTransition, type ReactNode } from "react";
import { Marcador, TOM_DA_COR } from "@/app/_componentes/blocos";
import { Botao, Campo, Erro, Selecao } from "@/app/_componentes/campos";
import type { EstadoDoFormulario } from "@/app/_componentes/estado-do-formulario";
import { PainelDeEdicao, useFecharPainel } from "@/app/_componentes/painel-de-edicao";
import { useFormulario } from "@/app/_componentes/usar-formulario";
import { buttonVariants } from "@/components/ui/button";
import { useSoLeitura } from "@/lib/app-instalavel/conexao";
import { formatarValor, lerValor, valorParaDigitar } from "@/lib/contas/valor";
import type { Tom } from "@/lib/cores";
import { dataCompleta } from "@/lib/datas/mes";
import type { TipoNaMeta } from "@/lib/metas/ler";
import {
  detalheDaMeta,
  linhasDaMeta,
  porcentagem,
  previaDoAlvo,
  type LinhaDaMeta,
  type MetaComProgresso,
} from "@/lib/metas/progresso";
import { cn } from "@/lib/utils";
import { excluirMovimento } from "../movimentos/acoes";
import { concluirMeta, excluirMeta, lancarNaMeta, salvarMeta } from "./acoes";

// As contas que guardam e recebem dinheiro da meta, com o saldo de hoje quando
// a tela tem (em Movimentos, que só edita, não tem).
export type ContaComSaldo = { id: string; nome: string; saldo?: number };
export type CadastrosDaMeta = { contas: ContaComSaldo[]; principalId: string | null; hoje: string };

type Painel = "guardar" | "tirar" | "ajustar" | "editar";

const TIPO_DO_PAINEL: Record<Exclude<Painel, "editar">, TipoNaMeta> = {
  guardar: "guardar_meta",
  tirar: "tirar_meta",
  ajustar: "ajuste",
};

const TOM_DA_LINHA: Record<LinhaDaMeta["tom"], string> = {
  texto: "text-foreground",
  suave: "text-muted-foreground",
  ok: "text-positivo",
  alerta: "text-aviso",
};

const ICONE_DA_LINHA: Record<NonNullable<LinhaDaMeta["icone"]>, LucideIcon> = {
  ok: CircleCheck,
  alerta: TriangleAlert,
  ritmo: TrendingUp,
};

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
  aberto?: boolean; // só nos botões que abrem um painel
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

// Para os botões que chamam uma ação sem formulário (concluir, reabrir, excluir).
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

// O cartão de uma meta ativa: quanto tem, a barra, o que falta e as ações, que
// abrem o painel logo abaixo.
export function CartaoDaMeta({ meta, cor, ...cadastros }: CadastrosDaMeta & { meta: MetaComProgresso; cor: Tom }) {
  const [aberto, setAberto] = useState<Painel | null>(null);
  const acao = useAcao();
  const pct = porcentagem(meta.guardado, meta.valor_alvo);
  const atingida = meta.falta <= 0;
  const idDoPainel = `meta-${meta.meta_id}-painel`;
  const alternar = (painel: Painel) => setAberto((atual) => (atual === painel ? null : painel));
  const fechar = () => setAberto(null);

  return (
    <section className="flex flex-col gap-4 rounded-3xl border border-black/5 bg-card p-5 text-card-foreground md:p-6 dark:border-transparent">
      <div className="flex items-center gap-3">
        <Marcador icone={Target} tom={TOM_DA_COR[cor]} />
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-medium break-words">{meta.nome}</h2>
          <p className="text-sm text-muted-foreground">{detalheDaMeta(meta)}</p>
        </div>
        <button
          type="button"
          aria-expanded={aberto === "editar"}
          aria-controls={aberto === "editar" ? idDoPainel : undefined}
          onClick={() => alternar("editar")}
          className={cn(
            buttonVariants({ variant: aberto === "editar" ? "secondary" : "outline", size: "sm" }),
            "shrink-0 rounded-full px-3 max-sm:h-11 max-sm:px-4",
          )}
        >
          Editar
        </button>
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex items-baseline justify-between gap-3">
          <p>
            <span className="text-2xl font-semibold tracking-tight tabular-nums">{formatarValor(meta.guardado)}</span>{" "}
            <span className="text-sm text-muted-foreground">de {formatarValor(meta.valor_alvo)}</span>
          </p>
          <span className="text-sm font-medium tabular-nums">{pct}%</span>
        </div>
        <div
          role="progressbar"
          aria-label={`Quanto já tem de ${meta.nome}`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.min(pct, 100)}
          className="flex h-2.5 overflow-hidden rounded-full bg-muted"
        >
          <span className={cn("h-full", atingida ? "bg-positivo" : "bg-primary")} style={{ width: `${Math.min(pct, 100)}%` }} />
        </div>
      </div>

      <ul className="flex flex-col gap-2">
        {linhasDaMeta(meta).map((linha) => {
          const Icone = linha.icone ? ICONE_DA_LINHA[linha.icone] : null;
          return (
            <li key={linha.texto} className={cn("flex items-start gap-2 text-sm", TOM_DA_LINHA[linha.tom])}>
              {Icone && <Icone aria-hidden className="mt-0.5 size-4 shrink-0" />}
              <span>{linha.texto}</span>
            </li>
          );
        })}
      </ul>

      <div className="flex flex-wrap gap-2">
        {atingida ? (
          <BotaoDeAcao
            rotulo="Concluir"
            primario
            desligado={acao.pendente}
            onClick={() => acao.rodar(() => concluirMeta(meta.meta_id, true))}
          />
        ) : (
          <BotaoDeAcao rotulo="Guardar" primario aberto={aberto === "guardar"} controla={idDoPainel} onClick={() => alternar("guardar")} />
        )}
        {meta.guardado > 0 && (
          <BotaoDeAcao rotulo="Tirar" aberto={aberto === "tirar"} controla={idDoPainel} onClick={() => alternar("tirar")} />
        )}
        {!atingida && (
          <BotaoDeAcao rotulo="Ajustar" aberto={aberto === "ajustar"} controla={idDoPainel} onClick={() => alternar("ajustar")} />
        )}
      </div>
      <Erro mensagem={acao.erro} />

      {aberto && (
        <div id={idDoPainel} className="flex flex-col gap-4 border-t border-border pt-4">
          {aberto === "editar" ? (
            <>
              <h3 className="font-semibold">Editar meta</h3>
              <FormularioDaMeta meta={meta} hoje={cadastros.hoje} aoTerminar={fechar} />
              <FimDaEdicao meta={meta} />
            </>
          ) : (
            <FormularioDoLancamento
              key={aberto}
              tipo={TIPO_DO_PAINEL[aberto]}
              meta={meta}
              aoTerminar={fechar}
              {...cadastros}
            />
          )}
        </div>
      )}
    </section>
  );
}

// O pé do painel de editar: a meta sem lançamento se exclui; a outra se conclui.
function FimDaEdicao({ meta }: { meta: MetaComProgresso }) {
  const acao = useAcao();
  return (
    <div className="flex flex-col gap-2 border-t border-border pt-3">
      {meta.tem_lancamentos ? (
        <>
          <p className="text-xs text-muted-foreground">
            Esta meta já tem lançamentos, então não dá para excluir. Quando não precisar mais dela, conclua.
          </p>
          <button
            type="button"
            disabled={acao.pendente}
            onClick={() => acao.rodar(() => concluirMeta(meta.meta_id, true))}
            className="self-start text-sm underline disabled:opacity-60"
          >
            Concluir meta
          </button>
        </>
      ) : (
        <button
          type="button"
          disabled={acao.pendente}
          onClick={() => {
            if (window.confirm(`Excluir a meta ${meta.nome}? O histórico guarda o que foi apagado.`)) {
              acao.rodar(() => excluirMeta(meta.meta_id));
            }
          }}
          className="self-start text-sm text-destructive underline disabled:opacity-60"
        >
          Excluir meta
        </button>
      )}
      <Erro mensagem={acao.erro} />
    </div>
  );
}

// Uma meta concluída: o que ainda tem nela, Tirar e Reabrir.
export function MetaConcluida({ meta, ...cadastros }: CadastrosDaMeta & { meta: MetaComProgresso }) {
  const [tirando, setTirando] = useState(false);
  const acao = useAcao();
  const idDoPainel = `meta-${meta.meta_id}-tirar`;
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-center gap-3">
        <Marcador icone={Target} />
        <div className="min-w-0 flex-[1_1_12rem]">
          <p className="break-words">{meta.nome}</p>
          <p className="text-sm text-muted-foreground">
            Concluída em {dataCompleta(meta.concluida_em!)} · juntou {formatarValor(meta.maior_guardado)}
          </p>
        </div>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-3">
          <span className="text-sm whitespace-nowrap tabular-nums">
            {formatarValor(meta.guardado)} <span className="text-muted-foreground">na meta</span>
          </span>
          <div className="flex flex-wrap gap-2">
            {meta.guardado > 0 && (
              <BotaoDeAcao rotulo="Tirar" aberto={tirando} controla={idDoPainel} onClick={() => setTirando((t) => !t)} />
            )}
            <BotaoDeAcao
              rotulo="Reabrir"
              desligado={acao.pendente}
              onClick={() => acao.rodar(() => concluirMeta(meta.meta_id, false))}
            />
          </div>
        </div>
      </div>
      <Erro mensagem={acao.erro} />
      {tirando && (
        <div id={idDoPainel} className="mt-3 flex flex-col gap-4 border-t border-border pt-4">
          <FormularioDoLancamento tipo="tirar_meta" meta={meta} aoTerminar={() => setTirando(false)} {...cadastros} />
        </div>
      )}
    </li>
  );
}

const TITULO: Record<TipoNaMeta, string> = {
  guardar_meta: "Guardar na meta",
  tirar_meta: "Tirar da meta",
  ajuste: "Ajustar a meta",
};

const NOTA: Record<TipoNaMeta, string> = {
  guardar_meta: "Sai do saldo da conta e entra na meta. Não conta como gasto nem entra no orçamento.",
  tirar_meta: "Sai da meta e volta para o saldo da conta. Não conta como entrada.",
  ajuste: "Corrige o que a meta tem sem mexer em conta nenhuma, como o rendimento da caixinha ou o que já estava guardado antes do app.",
};

// Um lançamento da meta já feito, para editar em Movimentos.
export type LancamentoDaMeta = { id: string; valor: number; data: string; conta_id: string | null; motivo: string | null };

// Guardar, tirar ou ajustar. Sem `lancamento`, lança e mostra como ficam a
// conta e a meta; com ele, edita o que já foi lançado.
export function FormularioDoLancamento({
  tipo,
  meta,
  contas,
  principalId,
  hoje,
  lancamento,
  aoTerminar,
}: CadastrosDaMeta & {
  tipo: TipoNaMeta;
  meta: Pick<MetaComProgresso, "meta_id" | "nome" | "guardado">;
  lancamento?: LancamentoDaMeta;
  aoTerminar?: () => void;
}) {
  const { estado, enviar, pendente, ref } = useFormulario(
    lancarNaMeta.bind(null, meta.meta_id, tipo, lancamento?.id ?? null),
    { limpar: !lancamento },
  );
  useFecharPainel(estado, ref);
  useEffect(() => {
    if (estado.ok) aoTerminar?.();
  }, [estado, aoTerminar]);

  const padrao = contas.some((c) => c.id === principalId) ? principalId! : (contas[0]?.id ?? "");
  const [texto, setTexto] = useState(lancamento ? valorParaDigitar(Math.abs(lancamento.valor)) : "");
  const [contaId, setContaId] = useState(lancamento?.conta_id ?? padrao);
  const [sentido, setSentido] = useState(lancamento && lancamento.valor < 0 ? "diminui" : "aumenta");
  const valor = lerValor(texto);
  const conta = contas.find((c) => c.id === contaId);
  const prefixo = `meta-${meta.meta_id}-${lancamento?.id ?? tipo}`;

  let previa: ReactNode = null;
  if (!lancamento && valor !== null && valor > 0) {
    const naMeta = tipo === "guardar_meta" || (tipo === "ajuste" && sentido === "aumenta") ? valor : -valor;
    const linhas: [string, number, number][] = [[meta.nome, meta.guardado, meta.guardado + naMeta]];
    if (conta?.saldo !== undefined && tipo === "guardar_meta") linhas.unshift([conta.nome, conta.saldo, conta.saldo - valor]);
    if (conta?.saldo !== undefined && tipo === "tirar_meta") linhas.push([conta.nome, conta.saldo, conta.saldo + valor]);
    previa = (
      <Previa
        titulo={tipo === "guardar_meta" ? "Depois de guardar" : tipo === "tirar_meta" ? "Depois de tirar" : "Depois de ajustar"}
        linhas={linhas.map(([nome, antes, depois]) => [nome, formatarValor(antes), formatarValor(depois)])}
        nota={NOTA[tipo]}
      />
    );
  }

  const rotulo = lancamento
    ? "Salvar"
    : tipo === "ajuste"
      ? "Ajustar"
      : `${tipo === "guardar_meta" ? "Guardar" : "Tirar"}${valor !== null && valor > 0 ? ` ${formatarValor(valor)}` : ""}`;

  return (
    <form ref={ref} onSubmit={enviar} className="flex flex-col gap-4">
      {!lancamento && <h3 className="font-semibold">{TITULO[tipo]}</h3>}
      {tipo === "ajuste" && (
        <Selecao
          id={`${prefixo}-sentido`}
          rotulo="O ajuste"
          name="sentido"
          value={sentido}
          onChange={(e) => setSentido(e.target.value)}
        >
          <option value="aumenta">Aumenta a meta</option>
          <option value="diminui">Diminui a meta</option>
        </Selecao>
      )}
      <Campo
        id={`${prefixo}-valor`}
        rotulo="Valor"
        name="valor"
        inputMode="decimal"
        placeholder="0,00"
        autoComplete="off"
        value={texto}
        onChange={(e) => setTexto(e.target.value)}
        autoFocus={!lancamento}
        required
      />
      {tipo === "ajuste" ? (
        <Campo
          id={`${prefixo}-motivo`}
          rotulo="Motivo"
          name="motivo"
          placeholder="Ex.: rendimento da caixinha"
          defaultValue={lancamento?.motivo ?? undefined}
          required
        />
      ) : contas.length === 0 ? (
        <p className="text-sm text-muted-foreground">Cadastre uma conta antes: o dinheiro da meta sai de uma conta e volta para uma.</p>
      ) : (
        <Selecao
          id={`${prefixo}-conta`}
          rotulo={tipo === "guardar_meta" ? "De qual conta" : "Para qual conta"}
          name="conta"
          value={contaId}
          onChange={(e) => setContaId(e.target.value)}
          required
        >
          {contas.map((c) => (
            <option key={c.id} value={c.id}>
              {c.saldo === undefined ? c.nome : `${c.nome} · saldo ${formatarValor(c.saldo)}`}
            </option>
          ))}
        </Selecao>
      )}
      <Campo id={`${prefixo}-data`} rotulo="Data" name="data" type="date" defaultValue={lancamento?.data ?? hoje} required />
      {previa}
      <Erro mensagem={estado.erro} />
      <div className="flex flex-col gap-2">
        <Botao pendente={pendente}>{rotulo}</Botao>
        {aoTerminar && <Cancelar aoCancelar={aoTerminar} />}
      </div>
    </form>
  );
}

// Em Movimentos: o guardar ou o tirar abre o painel para editar ou excluir.
export function EditarLancamentoDaMeta({
  tipo,
  meta,
  lancamento,
  children,
  ...cadastros
}: CadastrosDaMeta & {
  tipo: "guardar_meta" | "tirar_meta";
  meta: Pick<MetaComProgresso, "meta_id" | "nome" | "guardado">;
  lancamento: LancamentoDaMeta;
  children: ReactNode;
}) {
  const acao = useAcao();
  return (
    <PainelDeEdicao resumo={children}>
      <FormularioDoLancamento tipo={tipo} meta={meta} lancamento={lancamento} {...cadastros} />
      <button
        type="button"
        disabled={acao.pendente}
        onClick={() => {
          if (window.confirm("Excluir este lançamento da meta? O histórico guarda o que foi apagado.")) {
            acao.rodar(() => excluirMovimento(lancamento.id));
          }
        }}
        className="self-start text-sm text-destructive underline disabled:opacity-60"
      >
        Excluir lançamento
      </button>
      <Erro mensagem={acao.erro} />
    </PainelDeEdicao>
  );
}

// Cadastro (sem `meta`) e edição. Na edição, mostra como a meta fica com o novo alvo.
export function FormularioDaMeta({
  meta,
  hoje,
  aoTerminar,
}: {
  meta?: Pick<MetaComProgresso, "meta_id" | "nome" | "valor_alvo" | "prazo" | "descricao" | "guardado">;
  hoje?: string; // só para a prévia da edição
  aoTerminar?: () => void;
}) {
  const { estado, enviar, pendente, ref } = useFormulario(salvarMeta.bind(null, meta?.meta_id ?? null), { limpar: false });
  useEffect(() => {
    if (estado.ok) aoTerminar?.();
  }, [estado, aoTerminar]);
  const [alvo, setAlvo] = useState(meta ? valorParaDigitar(meta.valor_alvo) : "");
  const [prazo, setPrazo] = useState(meta?.prazo?.slice(0, 7) ?? "");
  const prefixo = meta ? `meta-${meta.meta_id}` : "meta-nova";
  const novoAlvo = lerValor(alvo);
  const mudouAlvo = meta && novoAlvo !== null && novoAlvo > 0 && novoAlvo !== meta.valor_alvo;
  const previa =
    meta && mudouAlvo && hoje
      ? previaDoAlvo({ guardado: meta.guardado, alvoAntes: meta.valor_alvo, alvoDepois: novoAlvo, prazo: prazo || null, hoje })
      : null;

  return (
    <form ref={ref} onSubmit={enviar} className="flex flex-col gap-4">
      <Campo
        id={`${prefixo}-nome`}
        rotulo="Nome"
        name="nome"
        defaultValue={meta?.nome}
        placeholder="Ex.: Viagem de férias"
        required
      />
      <Campo
        id={`${prefixo}-alvo`}
        rotulo="Valor alvo"
        name="alvo"
        inputMode="decimal"
        placeholder="0,00"
        autoComplete="off"
        value={alvo}
        onChange={(e) => setAlvo(e.target.value)}
        dica={meta && mudouAlvo ? `Era ${formatarValor(meta.valor_alvo)}.` : undefined}
        required
      />
      <Campo
        id={`${prefixo}-prazo`}
        rotulo="Prazo"
        name="prazo"
        type="month"
        value={prazo}
        onChange={(e) => setPrazo(e.target.value)}
        dica="Opcional. Sem prazo, a meta mostra só o ritmo."
      />
      <Campo
        id={`${prefixo}-descricao`}
        rotulo="Descrição (opcional)"
        name="descricao"
        defaultValue={meta?.descricao ?? undefined}
      />
      {meta && previa && (
        <Previa titulo="Com o novo alvo" linhas={[[meta.nome, `${previa.antes}%`, `${previa.depois}%`]]} nota={previa.nota} />
      )}
      <Erro mensagem={estado.erro} />
      <div className="flex flex-col gap-2">
        <Botao pendente={pendente}>{meta ? "Salvar" : "Criar meta"}</Botao>
        {aoTerminar && <Cancelar aoCancelar={aoTerminar} />}
      </div>
    </form>
  );
}

function Cancelar({ aoCancelar }: { aoCancelar: () => void }) {
  return (
    <button type="button" onClick={aoCancelar} className={cn(buttonVariants({ variant: "outline" }), "h-10 w-full rounded-xl")}>
      Cancelar
    </button>
  );
}

// Como ficam a conta e a meta (ou a porcentagem) depois do que se está lançando.
function Previa({ titulo, linhas, nota }: { titulo: string; linhas: [string, string, string][]; nota: string }) {
  return (
    <div className="flex flex-col gap-2 rounded-2xl bg-muted px-4 py-3" aria-live="polite">
      <p className="text-xs font-medium text-muted-foreground">{titulo}</p>
      {linhas.map(([nome, antes, depois]) => (
        <div key={nome} className="flex items-center justify-between gap-3 text-sm">
          <span className="min-w-0 break-words">{nome}</span>
          <span className="flex items-center gap-1.5 whitespace-nowrap tabular-nums">
            <span className="text-muted-foreground">{antes}</span>
            <ArrowRight aria-label="passa a" className="size-3.5 text-muted-foreground" />
            <span className="font-medium">{depois}</span>
          </span>
        </div>
      ))}
      <p className="text-xs text-muted-foreground">{nota}</p>
    </div>
  );
}
