import { Suspense } from "react";
import { LINHA_COM_VALOR, MARCA_DO_MOVIMENTO, Marcador, Pagina, Secao, SetasDoMes, TituloDoMes } from "@/app/_componentes/blocos";
import { exigirLoginCompleto } from "@/lib/acesso/sessao";
import { formatarValor } from "@/lib/contas/valor";
import { diaEMes, hojeEmSaoPaulo, lerMes, limitesDoMes, mesCurto } from "@/lib/datas/mes";
import { rotuloDaForma, type TipoDeConta } from "@/lib/despesas/formas";
import { EditarLancamentoDaMeta } from "../metas/formularios";
import { EditarMovimento, type MovimentoEditavel } from "./formularios";

type Movimento = Omit<MovimentoEditavel, "tipo"> & {
  tipo: MovimentoEditavel["tipo"] | "saida" | "estorno" | "pagamento_fatura" | "guardar_meta" | "tirar_meta";
  meta_id: string | null;
  status: "prevista" | "a_pagar" | "na_fatura" | "realizada";
  data_pagamento: string | null;
  estabelecimento: string | null;
  estorno_de: string | null;
  conta_fixa_id: string | null;
  saldo_inicial: boolean;
  criado_em: string;
  fatura: { mes_referencia: string; cartao_id: string } | null;
};

// Aqui fica só o que mexe no dinheiro de uma conta: a compra paga fora do
// crédito, o estorno que voltou para a conta, o pagamento de fatura, a entrada
// (prevista ou não), a transferência, o guardar e o tirar de uma meta e o
// ajuste da conta. A compra no crédito, a prevista de saída e o boleto a pagar
// ficam em Despesas; o ajuste de uma meta, que não mexe em conta, fica fora.
const NA_CONTA =
  "tipo.in.(entrada,transferencia,pagamento_fatura,guardar_meta,tirar_meta),and(tipo.eq.ajuste,conta_id.not.is.null),and(tipo.in.(saida,estorno),status.eq.realizada,conta_id.not.is.null)";
const COLUNAS =
  "id, tipo, valor, data, data_pagamento, forma, conta_id, conta_destino_id, categoria_id, descricao, estabelecimento, motivo, status, estorno_de, conta_fixa_id, saldo_inicial, meta_id, criado_em, fatura(mes_referencia, cartao_id)";
type Conta = { id: string; nome: string; tipo: TipoDeConta; arquivada: boolean };
type Busca = Promise<{ mes?: string | string[] }>;

export default function PaginaMovimentos({ searchParams }: { searchParams: Busca }) {
  return (
    <Pagina titulo="Movimentos" descricao="O dinheiro entrando, saindo e mudando de conta. Entradas, transferências e ajustes se lançam pelo botão +; a saída de uma despesa e o estorno nascem em Despesas, e o guardar e o tirar, em Metas.">
      <Suspense fallback={<p className="text-sm text-muted-foreground">Carregando…</p>}>
        <Conteudo searchParams={searchParams} />
      </Suspense>
    </Pagina>
  );
}

const ROTULO_DO_TIPO: Record<Movimento["tipo"], string> = {
  entrada: "Entrada",
  saida: "Saída",
  transferencia: "Transferência",
  estorno: "Estorno",
  ajuste: "Ajuste",
  pagamento_fatura: "Saída",
  guardar_meta: "Meta",
  tirar_meta: "Meta",
};

async function Conteudo({ searchParams }: { searchParams: Busca }) {
  const { mes: pedido } = await searchParams;
  const { id, supabase } = await exigirLoginCompleto();
  const hoje = hojeEmSaoPaulo();
  const mes = lerMes(typeof pedido === "string" ? pedido : undefined, hoje);
  const { inicio, fim } = limitesDoMes(mes);

  const [movimentos, contas, cartoes, categorias, perfil, metas] = await Promise.all([
    supabase
      .from("movimento")
      .select(COLUNAS)
      .or(NA_CONTA)
      .is("data_pagamento", null)
      .gte("data", inicio)
      .lt("data", fim)
      .order("criado_em", { ascending: false })
      .returns<Movimento[]>(),
    // Também as arquivadas, para dar nome aos movimentos antigos delas.
    supabase.from("conta").select("id, nome, tipo, arquivada").order("nome").returns<Conta[]>(),
    supabase.from("cartao").select("id, nome"),
    supabase.from("categoria").select("id, nome").eq("tipo", "entrada").order("nome"),
    supabase.from("usuario").select("conta_principal_id").eq("id", id).maybeSingle(),
    // O nome das metas e quanto cada uma tem, para o guardar e o tirar.
    supabase.rpc("metas_com_progresso").select("meta_id, nome, guardado"),
  ]);

  // O boleto pago tira o dinheiro da conta no dia do pagamento, que pode ser
  // outro mês; e o estorno aparece com o nome da compra que ele devolve.
  const [boletos, originais] = movimentos.error
    ? [null, null]
    : await Promise.all([
        supabase
          .from("movimento")
          .select(COLUNAS)
          .gte("data_pagamento", inicio)
          .lt("data_pagamento", fim)
          .order("criado_em", { ascending: false })
          .returns<Movimento[]>(),
        supabase
          .from("movimento")
          .select("id, descricao, estabelecimento")
          .in("id", [...new Set(movimentos.data.flatMap((m) => (m.estorno_de ? [m.estorno_de] : [])))]),
      ]);

  if (
    movimentos.error || !boletos || boletos.error || !originais || originais.error ||
    contas.error || cartoes.error || categorias.error || perfil.error || metas.error
  ) {
    return (
      <p role="alert" className="text-sm text-destructive">
        Não deu para carregar os movimentos. Atualize a página.
      </p>
    );
  }
  // Do mais recente para o mais antigo, pelo dia em que o dinheiro se moveu.
  const lista = [...movimentos.data, ...boletos.data]
    .map((m) => ({ ...m, data: m.data_pagamento ?? m.data }))
    .sort((a, b) => b.data.localeCompare(a.data) || b.criado_em.localeCompare(a.criado_em));
  const nomeDaOriginal = new Map(originais.data.map((o) => [o.id, o.estabelecimento ?? o.descricao]));

  const nomeDaConta = new Map(contas.data.map((c) => [c.id, c.nome]));
  const nomeDoCartao = new Map(cartoes.data.map((c) => [c.id, c.nome]));
  const nomeDaCategoria = new Map(categorias.data.map((c) => [c.id, c.nome]));
  const metaPorId = new Map(
    (metas.data as { meta_id: string; nome: string; guardado: number | string }[]).map((m) => [
      m.meta_id,
      { meta_id: m.meta_id, nome: m.nome, guardado: Number(m.guardado) },
    ]),
  );
  // Cartão de crédito não é conta: o dinheiro dele sai no pagamento da fatura.
  const comSaldo = contas.data.filter((c) => !c.arquivada).map(({ id, nome, tipo }) => ({ id, nome, tipo }));
  const cadastros = {
    contas: comSaldo,
    categorias: categorias.data,
    principalId: perfil.data?.conta_principal_id ?? null,
    hoje,
  };

  // Saída e estorno se editam pela despesa, o pagamento pela fatura. A
  // entrada prevista de conta fixa se confirma em Contas fixas; confirmada,
  // edita-se aqui, sempre como entrada. O saldo inicial muda na tela da conta.
  function motivoSemEdicao(m: Movimento) {
    if (m.saldo_inicial) return "Edite na tela da conta";
    if (m.tipo === "saida") return "Edite em Despesas";
    if (m.tipo === "estorno") return "Edite o estorno em Despesas";
    if (m.tipo === "pagamento_fatura") return "Edite em Faturas";
    if (m.status === "prevista") return "Confirme em Contas fixas";
    return null;
  }

  function valorComSinal(m: Movimento) {
    const valor = Number(m.valor);
    if (m.tipo === "saida" || m.tipo === "pagamento_fatura" || m.tipo === "guardar_meta") return `− ${formatarValor(valor)}`;
    if (m.tipo === "entrada" || m.tipo === "estorno" || m.tipo === "tirar_meta") return `+ ${formatarValor(valor)}`;
    if (m.tipo === "ajuste") return `${valor < 0 ? "−" : "+"} ${formatarValor(Math.abs(valor))}`;
    return formatarValor(valor);
  }

  function titulo(m: Movimento) {
    if (m.tipo === "transferencia") {
      return `${nomeDaConta.get(m.conta_id) ?? "conta"} → ${m.conta_destino_id ? (nomeDaConta.get(m.conta_destino_id) ?? "conta") : "conta"}`;
    }
    if (m.tipo === "ajuste") return m.motivo ?? "Ajuste";
    if (m.tipo === "guardar_meta" || m.tipo === "tirar_meta") {
      const meta = (m.meta_id ? metaPorId.get(m.meta_id)?.nome : null) ?? "";
      return `${m.tipo === "guardar_meta" ? "Guardado na meta" : "Tirado da meta"} ${meta}`.trim();
    }
    if (m.tipo === "pagamento_fatura" && m.fatura) {
      return `Fatura ${nomeDoCartao.get(m.fatura.cartao_id) ?? "do cartão"} de ${mesCurto(m.fatura.mes_referencia)}`;
    }
    if (m.tipo === "saida") return m.estabelecimento ?? m.descricao ?? "Sem descrição";
    if (m.tipo === "estorno") return m.estabelecimento ?? (m.estorno_de ? nomeDaOriginal.get(m.estorno_de) : null) ?? "Sem descrição";
    return m.descricao ?? (m.categoria_id ? (nomeDaCategoria.get(m.categoria_id) ?? "Entrada") : "Sem descrição");
  }

  const realizados = lista.filter((m) => m.status === "realizada");
  const soma = (...tipos: Movimento["tipo"][]) =>
    realizados.filter((m) => tipos.includes(m.tipo)).reduce((total, m) => total + Number(m.valor), 0);
  const resumo = [
    `Entradas ${formatarValor(soma("entrada"))}`,
    `saídas ${formatarValor(soma("saida", "pagamento_fatura"))}`,
    soma("estorno") > 0 ? `estornos ${formatarValor(soma("estorno"))}` : null,
  ]
    .filter(Boolean)
    .join(", ");
  const dias = [...new Set(lista.map((m) => m.data))];

  return (
    <Secao
      titulo={<TituloDoMes mes={mes} />}
      acao={<SetasDoMes mes={mes} caminho="/movimentos" />}
      descricao={
        realizados.length > 0
          ? `${resumo} neste mês. Transferências e metas só mudam o dinheiro de lugar; ajustes corrigem o saldo.`
          : undefined
      }
    >
      {lista.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nenhum movimento neste mês.</p>
      ) : (
        <div className="flex flex-col gap-5">
          {dias.map((dia) => (
            <div key={dia}>
              <h3 className="text-sm font-medium text-muted-foreground">{diaEMes(dia)}</h3>
              <ul className="mt-1 flex flex-col divide-y divide-border">
                {lista
                  .filter((m) => m.data === dia)
                  .map((m) => {
                    const linha = (
                      <div className="flex min-w-0 flex-1 items-start gap-3">
                        <Marcador icone={MARCA_DO_MOVIMENTO[m.tipo].icone} tom={MARCA_DO_MOVIMENTO[m.tipo].tom} />
                        <div className={LINHA_COM_VALOR}>
                          <div className="min-w-0">
                            <p className="break-words">{titulo(m)}</p>
                            <p className="text-sm text-muted-foreground">
                              {[
                                ROTULO_DO_TIPO[m.tipo],
                                m.tipo === "entrada" && m.forma ? rotuloDaForma(m.forma) : null,
                                m.tipo === "transferencia" ? m.descricao : nomeDaConta.get(m.conta_id),
                                m.tipo === "entrada" && m.categoria_id ? nomeDaCategoria.get(m.categoria_id) : null,
                                m.tipo === "ajuste" ? m.descricao : null,
                                m.status === "prevista" ? "Prevista" : null,
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                            </p>
                          </div>
                          <p className="shrink-0 tabular-nums">{valorComSinal(m)}</p>
                        </div>
                      </div>
                    );
                    const bloqueio = motivoSemEdicao(m);
                    return (
                      <li key={m.id} className="py-3">
                        {m.tipo === "guardar_meta" || m.tipo === "tirar_meta" ? (
                          m.meta_id && metaPorId.has(m.meta_id) ? (
                            <EditarLancamentoDaMeta
                              tipo={m.tipo}
                              meta={metaPorId.get(m.meta_id)!}
                              lancamento={{ id: m.id, valor: Number(m.valor), data: m.data, conta_id: m.conta_id, motivo: null }}
                              contas={cadastros.contas}
                              principalId={cadastros.principalId}
                              hoje={hoje}
                            >
                              {linha}
                            </EditarLancamentoDaMeta>
                          ) : (
                            linha
                          )
                        ) : bloqueio || m.tipo === "saida" || m.tipo === "estorno" || m.tipo === "pagamento_fatura" ? (
                          <div className="flex items-start justify-between gap-3">
                            {linha}
                            <span className="shrink-0 text-xs text-muted-foreground">{bloqueio}</span>
                          </div>
                        ) : (
                          <EditarMovimento
                            movimento={{ ...m, tipo: m.tipo, valor: Number(m.valor) }}
                            soEntrada={m.conta_fixa_id !== null}
                            {...cadastros}
                          >
                            {linha}
                          </EditarMovimento>
                        )}
                      </li>
                    );
                  })}
              </ul>
            </div>
          ))}
        </div>
      )}
    </Secao>
  );
}
