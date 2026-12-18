import Link from "next/link";
import { Suspense } from "react";
import { exigirLoginCompleto } from "@/lib/acesso/sessao";
import { formatarValor } from "@/lib/contas/valor";
import { dataCompleta, diaEMes, hojeEmSaoPaulo, lerMes, mesVizinho, nomeDoMes } from "@/lib/datas/mes";
import { CorrigirDatas, DesfazerPagamento, FecharFatura, MoverDespesa, PagarFatura } from "./formularios";

type Fatura = {
  id: string;
  cartao_id: string;
  data_fechamento: string;
  vencimento: string;
  status: "aberta" | "fechada" | "paga";
};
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
  parcelamento: { num_parcelas: number } | null;
};
type Pagamento = { fatura_id: string; conta_id: string; data: string; valor: number };
type Busca = Promise<{ mes?: string | string[] }>;

const ROTULO_DO_STATUS: Record<Fatura["status"], string> = { aberta: "Aberta", fechada: "Fechada", paga: "Paga" };

export default function PaginaFaturas({ searchParams }: { searchParams: Busca }) {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-8 px-4 py-8">
      <header>
        <Link href="/" className="text-sm underline">
          Voltar ao início
        </Link>
        <h1 className="mt-3 text-2xl font-semibold">Faturas</h1>
        <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
          As compras no crédito de cada cartão, pelo mês do vencimento, que é o mês em que elas contam no orçamento. As
          compras e os estornos se lançam em Despesas.
        </p>
      </header>
      <Suspense fallback={<p className="text-sm text-zinc-600 dark:text-zinc-400">Carregando…</p>}>
        <Conteudo searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

const ERRO = (
  <p role="alert" className="text-sm text-red-700 dark:text-red-400">
    Não deu para carregar as faturas. Atualize a página.
  </p>
);

async function Conteudo({ searchParams }: { searchParams: Busca }) {
  const { mes: pedido } = await searchParams;
  const { id, supabase } = await exigirLoginCompleto();
  const hoje = hojeEmSaoPaulo();
  const mes = lerMes(typeof pedido === "string" ? pedido : undefined, hoje);

  const [faturas, contas, categorias, perfil] = await Promise.all([
    supabase
      .from("fatura")
      .select("id, cartao_id, data_fechamento, vencimento, status")
      .eq("mes_referencia", `${mes}-01`)
      .returns<Fatura[]>(),
    // Também as arquivadas, para dar nome aos pagamentos antigos.
    supabase.from("conta").select("id, nome, tipo, arquivada, conta_pagadora_id").order("nome"),
    supabase.from("categoria").select("id, nome").eq("tipo", "gasto"),
    supabase.from("usuario").select("conta_principal_id").eq("id", id).maybeSingle(),
  ]);
  if (faturas.error || contas.error || categorias.error || perfil.error) return ERRO;

  const ids = faturas.data.map((f) => f.id);
  const [despesas, pagamentos] = await Promise.all([
    supabase
      .from("despesa")
      .select(
        "id, fatura_id, valor, data_compra, descricao, estabelecimento, categoria_id, estorno_de, parcelamento_id, numero_parcela, parcelamento(num_parcelas)",
      )
      .in("fatura_id", ids)
      .order("data_compra")
      .order("criado_em")
      .returns<Despesa[]>(),
    supabase.from("movimento").select("fatura_id, conta_id, data, valor").in("fatura_id", ids).returns<Pagamento[]>(),
  ]);
  if (despesas.error || pagamentos.error) return ERRO;

  // O estorno pode estar numa fatura e a compra dele em outra.
  const idsDasOriginais = [...new Set(despesas.data.flatMap((d) => (d.estorno_de ? [d.estorno_de] : [])))];
  const originais = await supabase.from("despesa").select("id, descricao, estabelecimento").in("id", idsDasOriginais);
  if (originais.error) return ERRO;

  const conta = new Map(contas.data.map((c) => [c.id, c]));
  const nomeDaCategoria = new Map(categorias.data.map((c) => [c.id, c.nome]));
  const nomeDaOriginal = new Map(originais.data.map((o) => [o.id, o.estabelecimento ?? o.descricao ?? "despesa sem descrição"]));
  const pagamentoDa = new Map(pagamentos.data.map((p) => [p.fatura_id, p]));
  const correntes = contas.data.filter((c) => c.tipo === "corrente" && !c.arquivada).map(({ id, nome }) => ({ id, nome }));
  const principalId = perfil.data?.conta_principal_id ?? null;
  const temCartao = contas.data.some((c) => c.tipo === "cartao");

  const ordenadas = [...faturas.data].sort((a, b) =>
    (conta.get(a.cartao_id)?.nome ?? "").localeCompare(conta.get(b.cartao_id)?.nome ?? "", "pt-BR"),
  );

  function titulo(d: Despesa) {
    if (d.estorno_de) return `Estorno de ${nomeDaOriginal.get(d.estorno_de) ?? "despesa"}${d.descricao ? ` (${d.descricao})` : ""}`;
    const nome = d.estabelecimento ?? d.descricao ?? "Sem descrição";
    return d.numero_parcela ? `${nome} (parcela ${d.numero_parcela} de ${d.parcelamento?.num_parcelas ?? "?"})` : nome;
  }

  return (
    <>
      <nav className="flex items-center justify-between gap-3 text-lg font-semibold" aria-label="Mês do vencimento">
        <Link
          href={`/faturas?mes=${mesVizinho(mes, -1)}`}
          aria-label="Mês anterior"
          className="rounded-md px-2 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
        >
          ‹
        </Link>
        <span className="first-letter:uppercase">Vencem em {nomeDoMes(mes)}</span>
        <Link
          href={`/faturas?mes=${mesVizinho(mes, 1)}`}
          aria-label="Mês seguinte"
          className="rounded-md px-2 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
        >
          ›
        </Link>
      </nav>

      {ordenadas.length === 0 ? (
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          {temCartao ? (
            "Nenhuma fatura vence neste mês. A fatura aparece quando uma compra no crédito cai nela."
          ) : (
            <>
              Cadastre um cartão em{" "}
              <Link href="/contas" className="underline">
                Contas e cartões
              </Link>{" "}
              para ver as faturas.
            </>
          )}
        </p>
      ) : (
        ordenadas.map((f) => {
          const cartao = conta.get(f.cartao_id);
          const itens = despesas.data.filter((d) => d.fatura_id === f.id);
          const total = Math.round(itens.reduce((soma, d) => soma + Number(d.valor), 0) * 100) / 100;
          const pagamento = pagamentoDa.get(f.id);
          const fechou = hoje >= f.data_fechamento;
          const padrao = cartao?.conta_pagadora_id ?? principalId;
          return (
            <section
              key={f.id}
              aria-label={`Fatura ${cartao?.nome ?? "do cartão"}`}
              className="flex flex-col gap-4 rounded-lg border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-950"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="break-words text-lg font-semibold">{cartao?.nome ?? "Cartão"}</h2>
                  <p className="text-sm text-zinc-600 dark:text-zinc-400">
                    Fecha em {dataCompleta(f.data_fechamento)} · vence em {dataCompleta(f.vencimento)}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <p className="text-lg font-semibold">{formatarValor(total)}</p>
                  <p className="text-xs text-zinc-600 dark:text-zinc-400">{ROTULO_DO_STATUS[f.status]}</p>
                </div>
              </div>

              {itens.length === 0 ? (
                <p className="text-sm text-zinc-600 dark:text-zinc-400">Sem compras nesta fatura.</p>
              ) : (
                <ul className="flex flex-col divide-y divide-zinc-200 border-y border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
                  {itens.map((d) => (
                    <li key={d.id} className="py-3">
                      <p className="break-words font-medium">
                        {formatarValor(Number(d.valor))}
                        <span className="font-normal"> · {titulo(d)}</span>
                      </p>
                      <p className="text-sm text-zinc-600 dark:text-zinc-400">
                        {[
                          diaEMes(d.data_compra),
                          d.categoria_id ? nomeDaCategoria.get(d.categoria_id) : "Sem categoria",
                        ].join(" · ")}
                      </p>
                      <MoverDespesa
                        despesaId={d.id}
                        titulo={titulo(d)}
                        comAsSeguintes={d.numero_parcela !== null && d.numero_parcela < (d.parcelamento?.num_parcelas ?? 0)}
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
                <p className="text-sm text-zinc-600 dark:text-zinc-400">
                  Fecha em {dataCompleta(f.data_fechamento)}. Dá para fechar e pagar a partir daí.
                </p>
              ) : (
                <div className="flex flex-col gap-4">
                  {f.status === "aberta" && <FecharFatura faturaId={f.id} />}
                  {total < 0 ? (
                    <p className="text-sm text-zinc-600 dark:text-zinc-400">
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
