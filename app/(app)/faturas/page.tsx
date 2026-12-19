import Link from "next/link";
import { CreditCard, Lock } from "lucide-react";
import { Suspense } from "react";
import { Marcador, Pagina, SeletorDeMes, TOM_DA_COR } from "@/app/_componentes/blocos";
import { coresDoDono } from "@/lib/cores-do-dono";
import { exigirLoginCompleto } from "@/lib/acesso/sessao";
import { formatarValor } from "@/lib/contas/valor";
import { dataCompleta, diaEMes, hojeEmSaoPaulo, lerMes, nomeDoMes } from "@/lib/datas/mes";
import { CorrigirDatas, DesfazerPagamento, FecharFatura, MoverDespesa, PagarFatura } from "./formularios";

type Fatura = {
  id: string;
  cartao_id: string;
  data_fechamento: string;
  vencimento: string;
  status: "aberta" | "fechada" | "paga";
};
// A compra e o estorno da fatura. O estorno tem valor positivo: o tipo diz
// que ele devolve.
type Despesa = {
  id: string;
  fatura_id: string;
  valor: number;
  data_compra: string;
  descricao: string | null;
  estabelecimento: string | null;
  categoria_id: string | null;
  estorno_de: string | null;
  parcelamento_id: string | null;
  numero_parcela: number | null;
  num_parcelas: number | null;
};
type Pagamento = { fatura_id: string; conta_id: string; data: string; valor: number };
type Busca = Promise<{ mes?: string | string[] }>;

const ROTULO_DO_STATUS: Record<Fatura["status"], string> = { aberta: "Aberta", fechada: "Fechada", paga: "Paga" };

export default function PaginaFaturas({ searchParams }: { searchParams: Busca }) {
  return (
    <Pagina titulo="Faturas" descricao="As compras no crédito de cada cartão, pelo mês do vencimento, que é o mês em que elas contam no orçamento. As compras e os estornos se lançam em Despesas.">
      <Suspense fallback={<p className="text-sm text-muted-foreground">Carregando…</p>}>
        <Conteudo searchParams={searchParams} />
      </Suspense>
    </Pagina>
  );
}

const ERRO = (
  <p role="alert" className="text-sm text-destructive">
    Não deu para carregar as faturas. Atualize a página.
  </p>
);

async function Conteudo({ searchParams }: { searchParams: Busca }) {
  const { mes: pedido } = await searchParams;
  const { id, supabase } = await exigirLoginCompleto();
  const cores = await coresDoDono(supabase);
  const hoje = hojeEmSaoPaulo();
  const mes = lerMes(typeof pedido === "string" ? pedido : undefined, hoje);

  const [faturas, contas, cartoes, categorias, perfil] = await Promise.all([
    supabase
      .from("fatura")
      .select("id, cartao_id, data_fechamento, vencimento, status")
      .eq("mes_referencia", `${mes}-01`)
      .returns<Fatura[]>(),
    // Também as arquivadas, para dar nome aos pagamentos antigos.
    supabase.from("conta").select("id, nome, tipo, arquivada").order("nome"),
    supabase.from("cartao").select("id, nome, conta_pagadora_id").order("nome"),
    supabase.from("categoria").select("id, nome").eq("tipo", "gasto"),
    supabase.from("usuario").select("conta_principal_id").eq("id", id).maybeSingle(),
  ]);
  if (faturas.error || contas.error || cartoes.error || categorias.error || perfil.error) return ERRO;

  const ids = faturas.data.map((f) => f.id);
  const [despesas, pagamentos] = await Promise.all([
    supabase
      .from("movimento")
      .select(
        "id, fatura_id, valor, data_compra:data, descricao, estabelecimento, categoria_id, estorno_de, parcelamento_id, numero_parcela, num_parcelas",
      )
      .in("tipo", ["saida", "estorno"])
      .in("fatura_id", ids)
      .order("data")
      .order("criado_em")
      .returns<Despesa[]>(),
    supabase
      .from("movimento")
      .select("fatura_id, conta_id, data, valor")
      .eq("tipo", "pagamento_fatura")
      .in("fatura_id", ids)
      .returns<Pagamento[]>(),
  ]);
  if (despesas.error || pagamentos.error) return ERRO;

  // O estorno pode estar numa fatura e a compra dele em outra.
  const idsDasOriginais = [...new Set(despesas.data.flatMap((d) => (d.estorno_de ? [d.estorno_de] : [])))];
  const originais = await supabase.from("movimento").select("id, descricao, estabelecimento").in("id", idsDasOriginais);
  if (originais.error) return ERRO;

  const conta = new Map(contas.data.map((c) => [c.id, c]));
  const cartaoPorId = new Map(cartoes.data.map((c) => [c.id, c]));
  const nomeDaCategoria = new Map(categorias.data.map((c) => [c.id, c.nome]));
  const nomeDaOriginal = new Map(originais.data.map((o) => [o.id, o.estabelecimento ?? o.descricao ?? "despesa sem descrição"]));
  const pagamentoDa = new Map(pagamentos.data.map((p) => [p.fatura_id, p]));
  const correntes = contas.data.filter((c) => c.tipo === "corrente" && !c.arquivada).map(({ id, nome }) => ({ id, nome }));
  const principalId = perfil.data?.conta_principal_id ?? null;
  const temCartao = cartoes.data.length > 0;

  const ordenadas = [...faturas.data].sort((a, b) =>
    (cartaoPorId.get(a.cartao_id)?.nome ?? "").localeCompare(cartaoPorId.get(b.cartao_id)?.nome ?? "", "pt-BR"),
  );

  function titulo(d: Despesa) {
    if (d.estorno_de) return `Estorno de ${nomeDaOriginal.get(d.estorno_de) ?? "despesa"}${d.descricao ? ` (${d.descricao})` : ""}`;
    const nome = d.estabelecimento ?? d.descricao ?? "Sem descrição";
    return d.numero_parcela ? `${nome} (parcela ${d.numero_parcela} de ${d.num_parcelas ?? "?"})` : nome;
  }

  const valorNaFatura = (d: Despesa) => (d.estorno_de ? -Number(d.valor) : Number(d.valor));

  return (
    <>
      <SeletorDeMes mes={mes} caminho="/faturas" rotulo={`Vencem em ${nomeDoMes(mes)}`} aria="Mês do vencimento" className="mx-auto w-full max-w-sm" />

      {ordenadas.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {temCartao ? (
            "Nenhuma fatura vence neste mês. A fatura aparece quando uma compra no crédito cai nela."
          ) : (
            <>
              Cadastre um cartão em{" "}
              <Link href="/cartoes" className="underline">
                Cartões
              </Link>{" "}
              para ver as faturas.
            </>
          )}
        </p>
      ) : (
        ordenadas.map((f) => {
          const cartao = cartaoPorId.get(f.cartao_id);
          const itens = despesas.data.filter((d) => d.fatura_id === f.id);
          const total = Math.round(itens.reduce((soma, d) => soma + valorNaFatura(d), 0) * 100) / 100;
          const pagamento = pagamentoDa.get(f.id);
          const fechou = hoje >= f.data_fechamento;
          const padrao = cartao?.conta_pagadora_id ?? principalId;
          return (
            <section
              key={f.id}
              aria-label={`Fatura ${cartao?.nome ?? "do cartão"}`}
              className="flex flex-col gap-4 rounded-3xl border border-black/5 bg-card p-5 md:p-6 dark:border-transparent"
            >
              <div className="flex items-start gap-3">
                <Marcador icone={CreditCard} tom={TOM_DA_COR[cores.cartao(cartao?.nome ?? "Cartão")]} />
                <div className="min-w-0 flex-1">
                  <h2 className="break-words text-lg font-medium">{cartao?.nome ?? "Cartão"}</h2>
                  <p className="text-sm text-muted-foreground">
                    Fecha em {dataCompleta(f.data_fechamento)} · vence em {dataCompleta(f.vencimento)}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <p className="text-lg font-semibold tabular-nums">{formatarValor(total)}</p>
                  <p className="flex items-center justify-end gap-1 text-xs text-muted-foreground">
                    {f.status === "fechada" && <Lock aria-hidden className="size-3" />}
                    {ROTULO_DO_STATUS[f.status]}
                  </p>
                </div>
              </div>

              {itens.length === 0 ? (
                <p className="text-sm text-muted-foreground">Sem compras nesta fatura.</p>
              ) : (
                <ul className="flex flex-col divide-y divide-border border-y border-border">
                  {itens.map((d) => (
                    <li key={d.id} className="py-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="break-words">{titulo(d)}</p>
                          <p className="text-sm text-muted-foreground">
                            {[
                              diaEMes(d.data_compra),
                              d.categoria_id ? nomeDaCategoria.get(d.categoria_id) : "Sem categoria",
                            ].join(" · ")}
                          </p>
                        </div>
                        <p className="shrink-0 tabular-nums">{formatarValor(valorNaFatura(d))}</p>
                      </div>
                      <MoverDespesa
                        despesaId={d.id}
                        titulo={titulo(d)}
                        comAsSeguintes={d.numero_parcela !== null && d.numero_parcela < (d.num_parcelas ?? 0)}
                      />
                    </li>
                  ))}
                </ul>
              )}

              {f.status === "paga" ? (
                <div className="flex flex-col gap-2">
                  <p className="text-sm">
                    {pagamento
                      ? `Paga em ${dataCompleta(pagamento.data)}. O dinheiro saiu de ${conta.get(pagamento.conta_id)?.nome ?? "uma conta"}.`
                      : "Quitada com total zero, sem pagamento."}
                  </p>
                  <DesfazerPagamento faturaId={f.id} />
                </div>
              ) : !fechou ? (
                <p className="text-sm text-muted-foreground">
                  Fecha em {dataCompleta(f.data_fechamento)}. Dá para fechar e pagar a partir daí.
                </p>
              ) : (
                <div className="flex flex-col gap-4">
                  {f.status === "aberta" && <FecharFatura faturaId={f.id} />}
                  {total < 0 ? (
                    <p className="text-sm text-muted-foreground">
                      O total está negativo: mova o estorno para a próxima fatura, como o banco faz com o saldo a favor.
                    </p>
                  ) : (
                    <PagarFatura
                      faturaId={f.id}
                      total={total}
                      contas={correntes}
                      contaPadrao={correntes.some((c) => c.id === padrao) ? padrao : null}
                      hoje={hoje}
                      fechamento={f.data_fechamento}
                    />
                  )}
                </div>
              )}

              {f.status !== "paga" && (
                <CorrigirDatas faturaId={f.id} fechamento={f.data_fechamento} vencimento={f.vencimento} />
              )}
            </section>
          );
        })
      )}
    </>
  );
}
