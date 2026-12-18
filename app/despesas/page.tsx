import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { exigirLoginCompleto } from "@/lib/acesso/sessao";
import { formatarValor } from "@/lib/contas/valor";
import { rotuloDaForma, type TipoDeConta } from "@/lib/despesas/formas";
import { diaEMes, hojeEmSaoPaulo, lerMes, limitesDoMes, mesCurto, mesVizinho, nomeDoMes } from "@/lib/datas/mes";
import { EditarEstorno, NovoEstorno } from "./estornos";
import { EditarDespesa, NovaDespesa, type DespesaEditavel } from "./formularios";
import { EditarCompraParcelada } from "./parcelados";
import { resumoDasParcelas } from "@/lib/parcelados/parcelas";

type Status = "prevista" | "a_pagar" | "na_fatura" | "paga";
type Despesa = Omit<DespesaEditavel, "pago_em"> & {
  status: Status;
  parcelamento_id: string | null;
  numero_parcela: number | null;
  parcelamento: {
    valor_total: number;
    num_parcelas: number;
    data_compra: string;
    cartao_id: string;
    descricao: string | null;
    estabelecimento: string | null;
  } | null;
  estorno_de: string | null;
  fatura: { mes_referencia: string } | null;
  movimento: { data: string; tipo: string }[];
};
type Busca = Promise<{ mes?: string | string[] }>;

export default function PaginaDespesas({ searchParams }: { searchParams: Busca }) {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-8 px-4 py-8">
      <header>
        <Link href="/" className="text-sm underline">
          Voltar ao início
        </Link>
        <h1 className="mt-3 text-2xl font-semibold">Despesas</h1>
        <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
          O que você gastou ou deve. No crédito, a despesa entra na fatura do cartão; nas outras formas, o dinheiro sai
          da conta.
        </p>
      </header>
      <Suspense fallback={<p className="text-sm text-zinc-600 dark:text-zinc-400">Carregando…</p>}>
        <Conteudo searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

function Secao({ titulo, descricao, children }: { titulo: ReactNode; descricao?: string; children: ReactNode }) {
  return (
    <section className="rounded-lg border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-950">
      <h2 className="text-lg font-semibold">{titulo}</h2>
      {descricao && <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">{descricao}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

async function Conteudo({ searchParams }: { searchParams: Busca }) {
  const { mes: pedido } = await searchParams;
  const { id, supabase } = await exigirLoginCompleto();
  const hoje = hojeEmSaoPaulo();
  const mes = lerMes(typeof pedido === "string" ? pedido : undefined, hoje);
  const { inicio, fim } = limitesDoMes(mes);

  const [despesas, contas, categorias, perfil] = await Promise.all([
    supabase
      .from("despesa")
      .select(
        "id, valor, data_compra, forma, conta_id, categoria_id, descricao, estabelecimento, status, parcelamento_id, numero_parcela, parcelamento(valor_total, num_parcelas, data_compra, cartao_id, descricao, estabelecimento), estorno_de, fatura(mes_referencia), movimento(data, tipo)",
      )
      .gte("data_compra", inicio)
      .lt("data_compra", fim)
      .order("data_compra", { ascending: false })
      .order("criado_em", { ascending: false })
      .returns<Despesa[]>(),
    supabase.from("conta").select("id, nome, tipo").eq("arquivada", false).order("nome").returns<{ id: string; nome: string; tipo: TipoDeConta }[]>(),
    supabase.from("categoria").select("id, nome").eq("tipo", "gasto").order("nome"),
    supabase.from("usuario").select("conta_principal_id").eq("id", id).maybeSingle(),
  ]);

  if (despesas.error || contas.error || categorias.error || perfil.error) {
    return (
      <p role="alert" className="text-sm text-red-700 dark:text-red-400">
        Não deu para carregar as despesas. Atualize a página.
      </p>
    );
  }

  // Estornos e originais podem estar em outros meses: busca só o que falta.
  const originais = despesas.data.filter((d) => !d.estorno_de).map((d) => d.id);
  const deQuem = [...new Set(despesas.data.flatMap((d) => (d.estorno_de ? [d.estorno_de] : [])))];
  const [estornosDasOriginais, originaisDosEstornos] = await Promise.all([
    originais.length > 0
      ? supabase.from("despesa").select("estorno_de, valor").in("estorno_de", originais)
      : { data: [], error: null },
    deQuem.length > 0
      ? supabase.from("despesa").select("id, descricao, estabelecimento").in("id", deQuem)
      : { data: [], error: null },
  ]);
  if (estornosDasOriginais.error || originaisDosEstornos.error) {
    return (
      <p role="alert" className="text-sm text-red-700 dark:text-red-400">
        Não deu para carregar as despesas. Atualize a página.
      </p>
    );
  }
  const estornado = new Map<string, number>();
  for (const e of estornosDasOriginais.data as { estorno_de: string; valor: number }[]) {
    estornado.set(e.estorno_de, (estornado.get(e.estorno_de) ?? 0) - Number(e.valor));
  }
  const original = new Map(
    (originaisDosEstornos.data as { id: string; descricao: string | null; estabelecimento: string | null }[]).map((o) => [
      o.id,
      o.estabelecimento ?? o.descricao ?? "despesa sem descrição",
    ]),
  );

  const nomeDaConta = new Map(contas.data.map((c) => [c.id, c.nome]));
  const nomeDaCategoria = new Map(categorias.data.map((c) => [c.id, c.nome]));
  const principalId = perfil.data?.conta_principal_id ?? null;
  const principal = principalId ? { id: principalId, nome: nomeDaConta.get(principalId) ?? "conta principal" } : null;
  const cadastros = { contas: contas.data, categorias: categorias.data, principal, hoje };

  function situacao(d: Despesa) {
    if (d.forma === "credito" && d.fatura) {
      const fatura = mesCurto(d.fatura.mes_referencia);
      return d.status === "paga" ? `Na fatura paga de ${fatura}` : `Na fatura de ${fatura}`;
    }
    if (d.status === "na_fatura") return "Na fatura";
    if (d.status === "a_pagar") return "A pagar";
    if (d.status === "prevista") return "Prevista";
    if (d.estorno_de) return "Devolvido à conta";
    const saida = d.movimento.find((m) => m.tipo === "saida");
    if (d.forma === "boleto" && saida) return `Paga em ${diaEMes(saida.data)}`;
    return "Paga";
  }

  // A prevista se confirma ou se dispensa em Contas fixas.
  function motivoSemEdicao(d: Despesa) {
    if (d.status === "prevista") return "Confirme em Contas fixas";
    return null;
  }

  // As parcelas da mesma compra, na ordem. Toda parcela guarda a data da
  // compra, então elas estão todas neste mês, no mesmo dia.
  const parcelasDa = new Map<string, Despesa[]>();
  for (const d of despesas.data) {
    if (d.parcelamento_id) parcelasDa.set(d.parcelamento_id, [...(parcelasDa.get(d.parcelamento_id) ?? []), d]);
  }
  for (const lista of parcelasDa.values()) lista.sort((a, b) => (a.numero_parcela ?? 0) - (b.numero_parcela ?? 0));

  function compraParcelada(parcelamentoId: string) {
    const parcelas = parcelasDa.get(parcelamentoId) ?? [];
    const [primeira] = parcelas;
    const compra = primeira.parcelamento!;
    const categorias = new Set(parcelas.map((p) => p.categoria_id));
    const pagas = parcelas.filter((p) => p.status === "paga").length;
    const ultima = parcelas[parcelas.length - 1];
    const meses =
      primeira.fatura && ultima.fatura
        ? `faturas de ${mesCurto(primeira.fatura.mes_referencia)} a ${mesCurto(ultima.fatura.mes_referencia)}`
        : null;
    const linha = (
      <div className="min-w-0">
        <p className="break-words font-medium">
          {formatarValor(Number(compra.valor_total))}
          <span className="font-normal"> · {compra.estabelecimento ?? compra.descricao ?? "Sem descrição"}</span>
        </p>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          {[
            rotuloDaForma("credito"),
            nomeDaConta.get(compra.cartao_id),
            categorias.size > 1
              ? "Várias categorias"
              : primeira.categoria_id
                ? nomeDaCategoria.get(primeira.categoria_id)
                : "Sem categoria",
            resumoDasParcelas(parcelas.map((p) => Number(p.valor))),
            meses,
            pagas > 0 ? `${pagas} de ${parcelas.length} ${pagas === 1 ? "paga" : "pagas"}` : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </div>
    );
    return (
      <EditarCompraParcelada
        compra={{
          id: parcelamentoId,
          valor_total: Number(compra.valor_total),
          num_parcelas: compra.num_parcelas,
          data_compra: compra.data_compra,
          cartao_id: compra.cartao_id,
          categoria_id: primeira.categoria_id,
          descricao: compra.descricao,
          estabelecimento: compra.estabelecimento,
        }}
        parcelas={parcelas.map((p) => ({
          id: p.id,
          numero: p.numero_parcela ?? 0,
          valor: Number(p.valor),
          categoria_id: p.categoria_id,
          descricao: p.descricao,
          estabelecimento: p.estabelecimento,
          resumo: [
            formatarValor(Number(p.valor)),
            situacao(p),
            p.categoria_id ? nomeDaCategoria.get(p.categoria_id) : "Sem categoria",
          ].join(" · "),
        }))}
        {...cadastros}
      >
        {linha}
      </EditarCompraParcelada>
    );
  }

  // A prevista de conta fixa ainda não aconteceu: fica fora do total.
  const total = despesas.data.filter((d) => d.status !== "prevista").reduce((soma, d) => soma + Number(d.valor), 0);
  const dias = [...new Set(despesas.data.map((d) => d.data_compra))];

  return (
    <>
      <Secao titulo="Nova despesa">
        <NovaDespesa {...cadastros} />
      </Secao>

      <Secao
        titulo={
          <span className="flex items-center justify-between gap-3">
            <Link href={`/despesas?mes=${mesVizinho(mes, -1)}`} aria-label="Mês anterior" className="rounded-md px-2 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800">
              ‹
            </Link>
            <span className="first-letter:uppercase">{nomeDoMes(mes)}</span>
            <Link href={`/despesas?mes=${mesVizinho(mes, 1)}`} aria-label="Mês seguinte" className="rounded-md px-2 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800">
              ›
            </Link>
          </span>
        }
        descricao={
          despesas.data.length > 0
            ? `${formatarValor(total)} em despesas com data neste mês${
                despesas.data.some((d) => d.estorno_de) ? ", já descontados os estornos" : ""
              }${
                despesas.data.some((d) => d.status === "prevista") ? ", sem as previstas de contas fixas" : ""
              }. No orçamento, o crédito conta pelo mês da fatura.`
            : undefined
        }
      >
        {despesas.data.length === 0 ? (
          <p className="text-sm text-zinc-600 dark:text-zinc-400">Nenhuma despesa com data de compra neste mês.</p>
        ) : (
          <div className="flex flex-col gap-5">
            {dias.map((dia) => (
              <div key={dia}>
                <h3 className="text-sm font-medium text-zinc-600 dark:text-zinc-400">{diaEMes(dia)}</h3>
                <ul className="mt-1 flex flex-col divide-y divide-zinc-200 dark:divide-zinc-800">
                  {despesas.data
                    .filter((d) => d.data_compra === dia)
                    // A compra parcelada aparece uma vez, no lugar da 1ª parcela listada.
                    .filter(
                      (d, i, lista) =>
                        !d.parcelamento_id || lista.findIndex((o) => o.parcelamento_id === d.parcelamento_id) === i,
                    )
                    .map((d) => {
                      if (d.parcelamento_id) {
                        return (
                          <li key={d.parcelamento_id} className="py-3">
                            {compraParcelada(d.parcelamento_id)}
                          </li>
                        );
                      }
                      const jaEstornado = estornado.get(d.id) ?? 0;
                      const titulo = d.estorno_de
                        ? `Estorno de ${original.get(d.estorno_de) ?? "despesa"}${d.descricao ? ` (${d.descricao})` : ""}`
                        : (d.estabelecimento ?? d.descricao ?? "Sem descrição");
                      const linha = (
                        <div className="min-w-0">
                          <p className="break-words font-medium">
                            {formatarValor(Number(d.valor))}
                            <span className="font-normal"> · {titulo}</span>
                          </p>
                          <p className="text-sm text-zinc-600 dark:text-zinc-400">
                            {[
                              rotuloDaForma(d.forma),
                              d.conta_id ? nomeDaConta.get(d.conta_id) : null,
                              d.categoria_id ? nomeDaCategoria.get(d.categoria_id) : "Sem categoria",
                              situacao(d),
                              jaEstornado > 0 ? `Estornado ${formatarValor(jaEstornado)}` : null,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </p>
                        </div>
                      );
                      const bloqueio = motivoSemEdicao(d);
                      const saida = d.movimento.find((m) => m.tipo === "saida");
                      return (
                        <li key={d.id} className="py-3">
                          {bloqueio ? (
                            <div className="flex items-start justify-between gap-3">
                              {linha}
                              <span className="shrink-0 text-xs text-zinc-500">{bloqueio}</span>
                            </div>
                          ) : d.estorno_de ? (
                            <EditarEstorno
                              estorno={{ id: d.id, valor: -Number(d.valor), data: d.data_compra, descricao: d.descricao }}
                            >
                              {linha}
                            </EditarEstorno>
                          ) : (
                            <EditarDespesa
                              despesa={{ ...d, valor: Number(d.valor), pago_em: d.forma === "boleto" && saida ? saida.data : null }}
                              estorno={
                                d.status === "paga" || d.status === "na_fatura" ? (
                                  <NovoEstorno
                                    despesaId={d.id}
                                    restante={Number(d.valor) - jaEstornado}
                                    credito={d.forma === "credito"}
                                    hoje={hoje}
                                  />
                                ) : undefined
                              }
                              {...cadastros}
                            >
                              {linha}
                            </EditarDespesa>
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
    </>
  );
}
