import { Undo2 } from "lucide-react";
import { Suspense } from "react";
import { Colunas, ICONE_DA_FORMA, LINHA_COM_VALOR, Marcador, Pagina, Secao, SetasDoMes, TituloDoMes, tomDoNome } from "@/app/_componentes/blocos";
import { exigirLoginCompleto } from "@/lib/acesso/sessao";
import { formatarValor } from "@/lib/contas/valor";
import { juntarDestinos } from "@/lib/contas/destinos";
import { rotuloDaForma, type TipoDeConta } from "@/lib/despesas/formas";
import { diaEMes, hojeEmSaoPaulo, lerMes, limitesDoMes, mesCurto } from "@/lib/datas/mes";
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
    <Pagina titulo="Despesas" descricao="O que você gastou ou deve. No crédito, a despesa entra na fatura do cartão; nas outras formas, o dinheiro sai da conta.">
      <Suspense fallback={<p className="text-sm text-muted-foreground">Carregando…</p>}>
        <Conteudo searchParams={searchParams} />
      </Suspense>
    </Pagina>
  );
}

async function Conteudo({ searchParams }: { searchParams: Busca }) {
  const { mes: pedido } = await searchParams;
  const { id, supabase } = await exigirLoginCompleto();
  const hoje = hojeEmSaoPaulo();
  const mes = lerMes(typeof pedido === "string" ? pedido : undefined, hoje);
  const { inicio, fim } = limitesDoMes(mes);

  const [despesas, contas, cartoes, categorias, perfil] = await Promise.all([
    supabase
      .from("despesa")
      .select(
        "id, valor, data_compra, forma, conta_id, cartao_id, categoria_id, descricao, estabelecimento, status, parcelamento_id, numero_parcela, parcelamento(valor_total, num_parcelas, data_compra, cartao_id, descricao, estabelecimento), estorno_de, fatura(mes_referencia), movimento(data, tipo)",
      )
      .gte("data_compra", inicio)
      .lt("data_compra", fim)
      .order("data_compra", { ascending: false })
      .order("criado_em", { ascending: false })
      .returns<Despesa[]>(),
    supabase.from("conta").select("id, nome, tipo").eq("arquivada", false).order("nome").returns<{ id: string; nome: string; tipo: TipoDeConta }[]>(),
    supabase.from("cartao").select("id, nome").eq("arquivado", false).order("nome"),
    supabase.from("categoria").select("id, nome").eq("tipo", "gasto").order("nome"),
    supabase.from("usuario").select("conta_principal_id").eq("id", id).maybeSingle(),
  ]);

  if (despesas.error || contas.error || cartoes.error || categorias.error || perfil.error) {
    return (
      <p role="alert" className="text-sm text-destructive">
        Não deu para carregar as despesas. Atualize a página.
      </p>
    );
  }

  // Estornos e originais podem estar em outros meses: busca só o que falta.
  const originais = despesas.data.filter((d) => !d.estorno_de).map((d) => d.id);
  const deQuem = [...new Set(despesas.data.flatMap((d) => (d.estorno_de ? [d.estorno_de] : [])))];
  const [estornosDasOriginais, originaisDosEstornos, lancadasPelaRegra] = await Promise.all([
    originais.length > 0
      ? supabase.from("despesa").select("estorno_de, valor").in("estorno_de", originais)
      : { data: [], error: null },
    deQuem.length > 0
      ? supabase.from("despesa").select("id, descricao, estabelecimento").in("id", deQuem)
      : { data: [], error: null },
    // A compra que a regra lançou de uma notificação, até você conferir.
    originais.length > 0
      ? supabase.from("notificacao").select("despesa_id").eq("status", "aprovada").eq("decidido_por", "regra").in("despesa_id", originais)
      : { data: [], error: null },
  ]);
  if (estornosDasOriginais.error || originaisDosEstornos.error || lancadasPelaRegra.error) {
    return (
      <p role="alert" className="text-sm text-destructive">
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

  const naoAuditada = new Set((lancadasPelaRegra.data as { despesa_id: string }[]).map((n) => n.despesa_id));
  const destinos = juntarDestinos(contas.data, cartoes.data);
  const nomeDaConta = new Map(destinos.map((c) => [c.id, c.nome]));
  const nomeDaCategoria = new Map(categorias.data.map((c) => [c.id, c.nome]));
  const principalId = perfil.data?.conta_principal_id ?? null;
  const principal = principalId ? { id: principalId, nome: nomeDaConta.get(principalId) ?? "conta padrão" } : null;
  const cadastros = { contas: destinos, categorias: categorias.data, principal, hoje };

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

  // A prevista se confirma, se muda ou se apaga em Contas fixas.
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
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <Marcador icone={ICONE_DA_FORMA.credito} tom={tomDoNome(categorias.size > 1 ? "Várias" : (primeira.categoria_id ? nomeDaCategoria.get(primeira.categoria_id) : null) ?? "Sem categoria")} />
        <div className={LINHA_COM_VALOR}>
          <div className="min-w-0">
            <p className="break-words">{compra.estabelecimento ?? compra.descricao ?? "Sem descrição"}</p>
            <p className="text-sm text-muted-foreground">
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
          <p className="shrink-0 tabular-nums">{formatarValor(Number(compra.valor_total))}</p>
        </div>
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

      <Colunas
        lateral={
          <Secao id="nova" titulo="Nova despesa">
            <NovaDespesa {...cadastros} />
          </Secao>
        }
      >
        <Secao
          titulo={<TituloDoMes mes={mes} />}
          acao={<SetasDoMes mes={mes} caminho="/despesas" />}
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
            <p className="text-sm text-muted-foreground">Nenhuma despesa com data de compra neste mês.</p>
          ) : (
            <div className="flex flex-col gap-5">
              {dias.map((dia) => (
                <div key={dia}>
                  <h3 className="text-sm font-medium text-muted-foreground">{diaEMes(dia)}</h3>
                  <ul className="mt-1 flex flex-col divide-y divide-border">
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
                          <div className="flex min-w-0 flex-1 items-start gap-3">
                            <Marcador icone={d.estorno_de ? Undo2 : ICONE_DA_FORMA[d.forma]} tom={tomDoNome((d.categoria_id ? nomeDaCategoria.get(d.categoria_id) : null) ?? "Sem categoria")} />
                            <div className={LINHA_COM_VALOR}>
                              <div className="min-w-0">
                                <p className="break-words">
                                  {titulo}
                                  {naoAuditada.has(d.id) && (
                                    <span className="ml-2 inline-block rounded-full bg-aviso/15 px-2 py-0.5 align-middle text-xs text-aviso">
                                      Não auditada
                                    </span>
                                  )}
                                </p>
                                <p className="text-sm text-muted-foreground">
                                  {[
                                    rotuloDaForma(d.forma),
                                    nomeDaConta.get(d.cartao_id ?? d.conta_id ?? ""),
                                    d.categoria_id ? nomeDaCategoria.get(d.categoria_id) : "Sem categoria",
                                    situacao(d),
                                    jaEstornado > 0 ? `Estornado ${formatarValor(jaEstornado)}` : null,
                                  ]
                                    .filter(Boolean)
                                    .join(" · ")}
                                </p>
                              </div>
                              <p className="shrink-0 tabular-nums">{formatarValor(Number(d.valor))}</p>
                            </div>
                          </div>
                        );
                        const bloqueio = motivoSemEdicao(d);
                        const saida = d.movimento.find((m) => m.tipo === "saida");
                        return (
                          <li key={d.id} className="py-3">
                            {bloqueio ? (
                              <div className="flex items-start justify-between gap-3">
                                {linha}
                                <span className="shrink-0 text-xs text-muted-foreground">{bloqueio}</span>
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
      </Colunas>
    </>
  );
}
