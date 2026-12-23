import Link from "next/link";
import type { ReactNode } from "react";
import {
  ArrowDownLeft,
  ArrowUpRight,
  Calendar,
  ChevronRight,
  CircleCheck,
  CreditCard,
  Gauge,
  Inbox,
  Lock,
  Receipt,
  TriangleAlert,
  Undo2,
} from "lucide-react";
import { Suspense } from "react";
import {
  Destaque,
  Falha,
  ICONE_DO_TIPO_DE_CONTA,
  Marcador,
  Numero,
  PONTO_DA_COR,
  Pagina,
  Secao,
  SeletorDeMes,
  TOM_DA_COR,
  Vazio,
  Valor,
} from "@/app/_componentes/blocos";
import { CartaoDoMes } from "@/app/_componentes/cartoes";
import { Carrossel, FaixaDeCartoes } from "@/app/_componentes/carrossel";
import { BarraDaCategoria } from "@/app/_componentes/orcamento";
import { MesesDaProjecao, ProximoMes, temDiaADia } from "@/app/_componentes/projecao";
import { Rosca } from "@/app/_componentes/rosca";
import { buttonVariants } from "@/components/ui/button";
import { exigirLoginCompleto } from "@/lib/acesso/sessao";
import { formatarValor } from "@/lib/contas/valor";
import { coresSemRepetir } from "@/lib/cores";
import { coresDoDono } from "@/lib/cores-do-dono";
import { diaEMes, hojeEmSaoPaulo, lerMes, limitesDoMes, mesCurto, mesVizinho, nomeDoMes } from "@/lib/datas/mes";
import { rotuloDaForma, type Forma, type TipoDeConta } from "@/lib/despesas/formas";
import {
  resumoDosCartoes,
  type FaturaDoCartao,
  type ItemDaFatura,
  type LimiteDoCartao,
  type PagamentoDaFatura,
} from "@/lib/painel/cartoes";
import {
  avisoDoOrcamento,
  categoriasComLimite,
  textoDoOrcamento,
  totaisDosSaldos,
  totalComLimite,
} from "@/lib/painel/contas";
import { SEM_CATEGORIA, type FiltroDoFluxo } from "@/lib/painel/detalhes";
import { contasAPagar, contasPagas, fatiasDoOrcamento } from "@/lib/painel/contas-do-mes";
import {
  mesesDaProjecao,
  projetar,
  quantidadesDoMes,
  semNadaPrevisto,
  type PrevistaDaProjecao,
} from "@/lib/painel/projecao";
import { diaADiaDoMes, lerDiaADia } from "@/lib/painel/dia-a-dia";
import { cn } from "@/lib/utils";

type Saldo = {
  conta_id: string;
  nome: string;
  tipo: TipoDeConta;
  arquivada: boolean;
  saldo: number;
  cheque_especial: number;
  disponivel: number;
};
type Orcamento = { categoria_id: string | null; nome: string | null; orcamento: number | null; gasto: number; previsto: number };
type Fluxo = { entradas: number; saidas: number; estornos: number; resultado: number };
type Fatura = { fatura_id: string; cartao: string; mes_referencia: string; vencimento: string; status: string; total: number };
type Prevista = { id: string; valor: number; data: string; conta_fixa_id: string };
type Busca = Promise<{ mes?: string | string[] }>;
type DoBanco = {
  id: string;
  valor: number;
  descricao: string | null;
  estabelecimento: string | null;
  conta_fixa_id: string | null;
};
type PrevistaAPagar = DoBanco & { data: string; mes_conta_fixa: string };
type DespesaAPagar = DoBanco & { data: string };
type PagaDaConta = DoBanco & { data: string; data_pagamento: string | null; forma: Forma; conta_id: string | null };
type CompraDaFatura = DoBanco & { fatura_id: string; cartao_id: string | null };
type Nome = { id: string; nome: string };


const TIPO_DA_CONTA: Record<TipoDeConta, string> = {
  corrente: "Conta",
  poupanca: "Poupança",
  dinheiro: "Dinheiro",
};

export default function Painel({ searchParams }: { searchParams: Busca }) {
  return (
    <Pagina titulo="Painel">
      <Suspense fallback={<Vazio>Carregando…</Vazio>}>
        <Conteudo searchParams={searchParams} />
      </Suspense>
    </Pagina>
  );
}

const ERRO = <Falha>Não deu para carregar o painel. Atualize a página.</Falha>;

async function Conteudo({ searchParams }: { searchParams: Busca }) {
  const { mes: pedido } = await searchParams;
  const { id, supabase } = await exigirLoginCompleto();
  const hoje = hojeEmSaoPaulo();
  const mes = lerMes(typeof pedido === "string" ? pedido : undefined, hoje);
  const primeiroDia = `${mes}-01`;
  const mesesAFrente = mesesDaProjecao(hoje);
  const mesDeHoje = hoje.slice(0, 7);
  const { inicio, fim } = limitesDoMes(mes);

  const [
    perfil,
    saldos,
    orcamento,
    fluxo,
    faturas,
    saidas,
    entradas,
    fixas,
    atrasadas,
    entradasAtrasadas,
    duvidas,
    naoAuditadas,
    previstasAFrente,
    cores,
    previstasAPagar,
    despesasAPagar,
    pagasDaConta,
    pagamentosDoMes,
    nomesDasContas,
    nomesDosCartoes,
    cartoesAtivos,
    limitesDosCartoes,
    faturasDosCartoes,
    orcamentoDeHoje,
    metas,
    esperado,
  ] = await Promise.all([
      supabase.from("usuario").select("nome").eq("id", id).maybeSingle(),
      supabase.rpc("saldos"),
      supabase.rpc("orcamento_do_mes", { mes: primeiroDia }),
      supabase.rpc("fluxo_do_mes", { mes: primeiroDia }),
      supabase.rpc("faturas_a_pagar"),
      // Os previstos do mês: as contas fixas ainda pendentes.
      supabase
        .from("movimento")
        .select("id, valor, data, conta_fixa_id")
        .eq("tipo", "saida")
        .eq("status", "prevista")
        .eq("mes_conta_fixa", primeiroDia)
        .returns<Prevista[]>(),
      supabase
        .from("movimento")
        .select("id, valor, data, conta_fixa_id")
        .eq("tipo", "entrada")
        .eq("status", "prevista")
        .eq("mes_conta_fixa", primeiroDia)
        .returns<Prevista[]>(),
      supabase.from("conta_fixa").select("id, nome"),
      // O alerta da regra 20, de qualquer mês.
      supabase.from("movimento").select("id", { count: "exact", head: true }).eq("tipo", "saida").eq("status", "prevista").lt("data", hoje),
      supabase.from("movimento").select("id", { count: "exact", head: true }).eq("tipo", "entrada").eq("status", "prevista").lt("data", hoje),
      // A caixa de entrada: o que espera você decidir e o que a regra lançou.
      supabase.from("notificacao").select("id", { count: "exact", head: true }).eq("status", "nova").not("lida_em", "is", null),
      supabase.from("notificacao").select("id", { count: "exact", head: true }).eq("status", "aprovada").eq("decidido_por", "regra"),
      // Próximos meses: as contas fixas ainda previstas, de entrada e de saída.
      supabase
        .from("movimento")
        .select("tipo, valor, mes_conta_fixa")
        .eq("status", "prevista")
        .in("tipo", ["entrada", "saida"])
        .gte("mes_conta_fixa", `${mesesAFrente[0]}-01`)
        .lte("mes_conta_fixa", `${mesesAFrente[mesesAFrente.length - 1]}-01`)
        .returns<PrevistaDaProjecao[]>(),
      coresDoDono(supabase),
      // Contas a pagar: as previstas de saída até o mês, para achar também as atrasadas.
      supabase
        .from("movimento")
        .select("id, valor, data, mes_conta_fixa, conta_fixa_id, descricao, estabelecimento")
        .eq("tipo", "saida")
        .eq("status", "prevista")
        .lt("mes_conta_fixa", `${mesVizinho(mes, 1)}-01`)
        .returns<PrevistaAPagar[]>(),
      supabase
        .from("movimento")
        .select("id, valor, data, conta_fixa_id, descricao, estabelecimento")
        .eq("tipo", "saida")
        .eq("status", "a_pagar")
        .returns<DespesaAPagar[]>(),
      // Contas pagas: o que saiu direto da conta no mês, pela data em que o dinheiro saiu.
      supabase
        .from("movimento")
        .select("id, valor, data, data_pagamento, forma, conta_id, conta_fixa_id, descricao, estabelecimento")
        .eq("tipo", "saida")
        .eq("status", "realizada")
        .neq("forma", "credito")
        .or(
          `and(data_pagamento.gte.${inicio},data_pagamento.lt.${fim}),and(data_pagamento.is.null,data.gte.${inicio},data.lt.${fim})`,
        )
        .returns<PagaDaConta[]>(),
      // E as faturas pagas no mês, pela data do pagamento.
      supabase
        .from("movimento")
        .select("fatura_id, data")
        .eq("tipo", "pagamento_fatura")
        .gte("data", inicio)
        .lt("data", fim)
        .returns<{ fatura_id: string; data: string }[]>(),
      supabase.from("conta").select("id, nome").returns<Nome[]>(),
      supabase.from("cartao").select("id, nome").returns<Nome[]>(),
      // Cartões: as faturas do mês anterior, do escolhido e do próximo, e o limite de cada um.
      supabase.from("cartao").select("id, nome").eq("arquivado", false).returns<Nome[]>(),
      supabase.rpc("limites_dos_cartoes"),
      supabase
        .from("fatura")
        .select("id, cartao_id, mes_referencia, data_fechamento, vencimento, status")
        .gte("mes_referencia", `${mesVizinho(mes, -1)}-01`)
        .lte("mes_referencia", `${mesVizinho(mes, 1)}-01`)
        .returns<FaturaDoCartao[]>(),
      // O aviso do orçamento é sempre do mês de hoje.
      mes === mesDeHoje ? null : supabase.rpc("orcamento_do_mes", { mes: `${mesDeHoje}-01` }),
      // O dinheiro guardado em metas, que está fora do saldo das contas.
      supabase.rpc("metas_com_progresso").select("guardado"),
      // O gasto esperado do dia a dia, para o Próximo mês e os Próximos meses.
      lerDiaADia(supabase, hoje),
    ]);
  if (
    perfil.error ||
    saldos.error ||
    orcamento.error ||
    fluxo.error ||
    faturas.error ||
    saidas.error ||
    entradas.error ||
    fixas.error ||
    atrasadas.error ||
    entradasAtrasadas.error ||
    duvidas.error ||
    naoAuditadas.error ||
    previstasAFrente.error ||
    previstasAPagar.error ||
    despesasAPagar.error ||
    pagasDaConta.error ||
    pagamentosDoMes.error ||
    nomesDasContas.error ||
    nomesDosCartoes.error ||
    cartoesAtivos.error ||
    limitesDosCartoes.error ||
    faturasDosCartoes.error ||
    orcamentoDeHoje?.error ||
    metas.error ||
    !esperado
  ) {
    return ERRO;
  }

  // As compras das faturas pagas no mês, que entram uma a uma em Contas pagas.
  const faturasPagas = pagamentosDoMes.data.map((p) => p.fatura_id).filter(Boolean);
  const compras =
    faturasPagas.length > 0
      ? await supabase
          .from("movimento")
          .select("id, valor, fatura_id, cartao_id, conta_fixa_id, descricao, estabelecimento")
          .eq("tipo", "saida")
          .in("fatura_id", faturasPagas)
          .returns<CompraDaFatura[]>()
      : { data: [] as CompraDaFatura[], error: null };
  if (compras.error) return ERRO;

  // O total de cada fatura dos cartões e quando ela foi paga.
  const idsDasFaturas = faturasDosCartoes.data.map((f) => f.id);
  const [itensDasFaturas, pagamentosDasFaturas] =
    idsDasFaturas.length > 0
      ? await Promise.all([
          supabase
            .from("movimento")
            .select("fatura_id, tipo, valor")
            .in("tipo", ["saida", "estorno"])
            .in("fatura_id", idsDasFaturas)
            .returns<ItemDaFatura[]>(),
          supabase
            .from("movimento")
            .select("fatura_id, data")
            .eq("tipo", "pagamento_fatura")
            .in("fatura_id", idsDasFaturas)
            .order("data")
            .returns<PagamentoDaFatura[]>(),
        ])
      : [
          { data: [] as ItemDaFatura[], error: null },
          { data: [] as PagamentoDaFatura[], error: null },
        ];
  if (itensDasFaturas.error || pagamentosDasFaturas.error) return ERRO;
  const cartoesDoMes = resumoDosCartoes({
    mes,
    hoje,
    cartoes: cartoesAtivos.data,
    limites: limitesDosCartoes.data as LimiteDoCartao[],
    faturas: faturasDosCartoes.data,
    itens: itensDasFaturas.data,
    pagamentos: pagamentosDasFaturas.data,
  });

  // O cliente não tem os tipos do banco: as funções de leitura voltam como listas.
  const contas = (saldos.data as Saldo[]).map((s) => ({
    ...s,
    saldo: Number(s.saldo),
    cheque_especial: Number(s.cheque_especial),
    disponivel: Number(s.disponivel),
  }));
  const negativas = contas.filter((c) => !c.arquivada && c.saldo < 0);
  const aPagar = (faturas.data as Fatura[])
    .map((f) => ({ ...f, total: Number(f.total) }))
    .sort((a, b) => a.mes_referencia.localeCompare(b.mes_referencia) || a.vencimento.localeCompare(b.vencimento));
  const totais = totaisDosSaldos(contas);
  const emMetas = (metas.data as { guardado: number | string }[]).reduce((soma, m) => soma + Number(m.guardado), 0);
  const linhas = linhasDoOrcamento(orcamento.data as Orcamento[]);
  const gastoDoMes = linhas.reduce((soma, l) => soma + l.gasto, 0);
  const avisoDoMes = avisoDoOrcamento(
    orcamentoDeHoje ? linhasDoOrcamento(orcamentoDeHoje.data as Orcamento[]) : linhas,
  );
  const caixa = (fluxo.data as Fluxo[])[0] ?? { entradas: 0, saidas: 0, estornos: 0, resultado: 0 };
  const nomeDaFixa = new Map(fixas.data.map((f) => [f.id, f.nome]));
  const corDaFixa = coresSemRepetir(fixas.data.map((f) => f.nome));
  const previstas = [
    ...saidas.data.map((p) => ({ ...p, direcao: "saida" as const })),
    ...entradas.data.map((p) => ({ ...p, direcao: "entrada" as const })),
  ].sort((a, b) => a.data.localeCompare(b.data));
  const aSair = saidas.data.reduce((soma, p) => soma + Number(p.valor), 0);
  const aEntrar = entradas.data.reduce((soma, p) => soma + Number(p.valor), 0);
  const vencidas = (atrasadas.count ?? 0) + (entradasAtrasadas.count ?? 0);
  const emDuvida = duvidas.count ?? 0;
  const aConferir = naoAuditadas.count ?? 0;

  const temPoupanca = contas.some((c) => c.tipo === "poupanca");
  const projecao = projetar(mesesAFrente, previstasAFrente.data, aPagar, (m) =>
    diaADiaDoMes(m, esperado.diaADia, esperado.gastos),
  );

  // Saldos: as três contas com mais saldo, e o resto somado numa linha.
  const porSaldo = [...contas].sort((a, b) => b.saldo - a.saldo || a.nome.localeCompare(b.nome, "pt-BR"));
  const outras = porSaldo.slice(3);
  const somaDasOutras = Math.round(outras.reduce((soma, c) => soma + c.saldo, 0) * 100) / 100;

  // Orçamento: as barras das categorias com limite, das mais apertadas para as
  // mais folgadas, e a lista de todas as categorias com gasto no mês.
  const comLimite = categoriasComLimite(linhas);
  const totalDosLimites = totalComLimite(linhas);
  const comGasto = linhas
    .filter((l) => l.gasto > 0)
    .sort((a, b) => b.gasto - a.gasto || a.nome.localeCompare(b.nome, "pt-BR"));
  const semOrcamento = comLimite.length === 0;

  // A página de cada categoria no mês escolhido.
  const daCategoria = (categoriaId: string | null) => `/orcamento/${categoriaId ?? SEM_CATEGORIA}?mes=${mes}`;

  const fatias = fatiasDoOrcamento(
    comGasto.map((l) => ({ chave: l.categoria_id ?? "sem-categoria", nome: l.nome, gasto: l.gasto })),
  );

  // Contas a pagar e Contas pagas, do mês escolhido.
  const mesPorExtenso = nomeDoMes(mes).split(" de ")[0].toLowerCase();
  const nomeDe = (m: DoBanco) =>
    m.estabelecimento ?? m.descricao ?? (m.conta_fixa_id ? nomeDaFixa.get(m.conta_fixa_id) : undefined) ?? "Despesa sem descrição";
  const aPagarNoMes = contasAPagar({
    mes,
    hoje,
    faturas: aPagar,
    previstas: previstasAPagar.data.map((p) => ({
      id: p.id,
      nome: (p.conta_fixa_id ? nomeDaFixa.get(p.conta_fixa_id) : undefined) ?? p.descricao ?? "Conta fixa",
      valor: Number(p.valor),
      data: p.data,
      mes_conta_fixa: p.mes_conta_fixa,
    })),
    despesas: despesasAPagar.data.map((d) => ({ id: d.id, nome: nomeDe(d), valor: Number(d.valor), data: d.data })),
  });
  const nomeDaConta = new Map(nomesDasContas.data.map((c) => [c.id, c.nome]));
  const nomeDoCartao = new Map(nomesDosCartoes.data.map((c) => [c.id, c.nome]));
  const pagas = contasPagas({
    daConta: pagasDaConta.data.map((d) => ({
      id: d.id,
      nome: nomeDe(d),
      valor: Number(d.valor),
      data: d.data_pagamento ?? d.data,
      forma: d.forma,
      conta: (d.conta_id ? nomeDaConta.get(d.conta_id) : undefined) ?? "Conta",
    })),
    compras: compras.data.map((c) => ({
      id: c.id,
      nome: nomeDe(c),
      valor: Number(c.valor),
      fatura_id: c.fatura_id,
      cartao: (c.cartao_id ? nomeDoCartao.get(c.cartao_id) : undefined) ?? "Cartão",
    })),
    pagamentos: pagamentosDoMes.data,
  });
  const mesJaChegou = mes <= hoje.slice(0, 7);

  return (
    <>
      <p className="-mt-3 text-muted-foreground">Olá, {perfil.data?.nome ?? "você"}.</p>

      {vencidas > 0 && (
        <Link
          href="/contas-fixas"
          className="flex items-center gap-3 rounded-3xl bg-aviso/10 p-4 transition-colors hover:bg-aviso/15"
        >
          <Marcador icone={TriangleAlert} tom="bg-aviso/20 text-aviso" />
          <span className="min-w-0 flex-1">
            {vencidas === 1 ? "Uma conta fixa venceu" : `${vencidas} contas fixas venceram`} sem lançamento. Confira.
          </span>
          <ChevronRight className="size-5 shrink-0 text-muted-foreground" />
        </Link>
      )}

      {negativas.length > 0 && (
        <Link
          href={negativas.length === 1 ? `/contas/${negativas[0].conta_id}` : "/contas"}
          className="flex items-center gap-3 rounded-3xl bg-aviso/10 p-4 transition-colors hover:bg-aviso/15"
        >
          <Marcador icone={TriangleAlert} tom="bg-aviso/20 text-aviso" />
          <span className="min-w-0 flex-1">
            {negativas.length === 1
              ? `${negativas[0].nome} está com saldo negativo`
              : `${negativas.length} contas estão com saldo negativo`}
            {negativas.every((c) => c.disponivel >= 0) ? ", dentro do cheque especial." : "."}
          </span>
          <ChevronRight className="size-5 shrink-0 text-muted-foreground" />
        </Link>
      )}

      {avisoDoMes && (
        <Link
          href="/#orcamento"
          className="flex items-center gap-3 rounded-3xl bg-aviso/10 p-4 transition-colors hover:bg-aviso/15"
        >
          <Marcador icone={Gauge} tom="bg-aviso/20 text-aviso" />
          <span className="min-w-0 flex-1">
            <strong className="font-medium">{avisoDoMes.destaque}</strong>
            {avisoDoMes.resto}
          </span>
          <ChevronRight className="size-5 shrink-0 text-muted-foreground" />
        </Link>
      )}

      {(emDuvida > 0 || aConferir > 0) && (
        <Link
          href="/caixa-de-entrada"
          className="flex items-center gap-3 rounded-3xl bg-card p-4 transition-colors hover:bg-muted"
        >
          <Marcador icone={Inbox} />
          <span className="min-w-0 flex-1">
            Caixa de entrada:{" "}
            {[
              emDuvida > 0 ? (emDuvida === 1 ? "uma notificação em dúvida" : `${emDuvida} notificações em dúvida`) : null,
              aConferir > 0 ? (aConferir === 1 ? "uma compra não auditada" : `${aConferir} compras não auditadas`) : null,
            ]
              .filter(Boolean)
              .join(" e ")}
            .
          </span>
          <ChevronRight className="size-5 shrink-0 text-muted-foreground" />
        </Link>
      )}

      {/* Saldos e Próximos meses não mudam com o mês escolhido. */}
      <div className={GRADE}>
        <Secao
          titulo="Saldos"
          descricao={
            emMetas > 0
              ? "Hoje, pela soma dos movimentos realizados. O dinheiro guardado em metas fica fora."
              : "Hoje, pela soma dos movimentos realizados."
          }
        >
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-end gap-3">
              <div className="mr-auto">
                <p className="text-sm text-muted-foreground">Em contas</p>
                <Valor valor={totais.emContas} tom="saldo" className="block text-4xl font-semibold tracking-tight" />
              </div>
              {temPoupanca && (
                <Destaque className="py-2">
                  <p className="text-xs text-muted-foreground">Na poupança</p>
                  <Valor valor={totais.poupanca} tom="saldo" className="font-medium" />
                </Destaque>
              )}
              {emMetas > 0 && (
                <Link
                  href="/metas"
                  className="group flex min-h-11 items-center gap-3 rounded-2xl bg-muted py-2 pr-3 pl-4 transition-colors hover:bg-[color-mix(in_oklch,var(--muted),var(--foreground)_5%)]"
                >
                  <span>
                    <span className="block text-xs text-muted-foreground">Em metas</span>
                    <Valor valor={emMetas} className="font-medium" />
                  </span>
                  <ChevronRight aria-hidden className="size-[18px] shrink-0 text-muted-foreground group-hover:text-foreground" />
                </Link>
              )}
            </div>
            {contas.length === 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <Vazio>Nenhuma conta cadastrada.</Vazio>
                <Link href="/contas" className={PILULA}>
                  Cadastrar conta
                </Link>
              </div>
            ) : (
              <ul className="flex flex-col gap-3">
                {porSaldo.slice(0, 3).map((c) => (
                  <li key={c.conta_id}>
                    <Linha
                      marcador={<Marcador icone={ICONE_DO_TIPO_DE_CONTA[c.tipo]} tom={TOM_DA_COR[cores.conta(c.nome)]} />}
                      titulo={c.nome}
                      detalhe={c.arquivada ? `${TIPO_DA_CONTA[c.tipo]} · arquivada` : TIPO_DA_CONTA[c.tipo]}
                      valor={<Valor valor={c.saldo} tom="saldo" />}
                      abaixoDoValor={c.cheque_especial > 0 ? `disponível ${formatarValor(c.disponivel)}` : undefined}
                    />
                  </li>
                ))}
              </ul>
            )}
            {outras.length > 0 && (
              <Link
                href="/contas"
                className="group flex min-h-11 items-center justify-between gap-3 border-t border-border pt-3 text-sm"
              >
                <span>
                  <span className={cn("font-medium tabular-nums", somaDasOutras < 0 && "text-negativo")}>
                    {somaDasOutras < 0 ? formatarValor(somaDasOutras) : `+ ${formatarValor(somaDasOutras)}`}
                  </span>
                  <span className="text-muted-foreground"> em outros bancos</span>
                </span>
                <ChevronRight className="size-[18px] shrink-0 text-muted-foreground group-hover:text-foreground" />
              </Link>
            )}
          </div>
        </Secao>

        {semNadaPrevisto(projecao) ? (
          <Secao
            titulo="Próximos meses"
            descricao="Quanto sobra das entradas fixas depois das faturas, das contas fixas e do gasto esperado do dia a dia."
          >
            <Vazio>
              Nenhuma conta fixa nem fatura nos próximos meses. Cadastre em{" "}
              <Link href="/contas-fixas" className="underline">
                Contas fixas
              </Link>
              .
            </Vazio>
          </Secao>
        ) : (
          <Carrossel
            rotulo="Próximo mês e próximos meses"
            slides={[
              {
                rotulo: "Próximo mês",
                conteudo: (
                  <div className="flex flex-col gap-4">
                    <CabecalhoDoSlide
                      titulo="Próximo mês"
                      descricao={`${maiuscula(nomeDoMes(projecao[0].mes))}. O que entra fixo, o que já está comprometido${projecao[0].diaADia > 0 ? ", o que você costuma gastar" : ""} e quanto sobra.`}
                    />
                    <ProximoMes mes={projecao[0]} quantidades={quantidadesDoMes(projecao[0].mes, previstasAFrente.data, aPagar)} />
                  </div>
                ),
              },
              {
                rotulo: "Próximos meses",
                conteudo: (
                  <div className="flex flex-col gap-4">
                    <CabecalhoDoSlide
                      titulo="Próximos meses"
                      descricao={
                        temDiaADia(projecao)
                          ? "Quanto sobra das entradas fixas depois das faturas, das contas fixas e do gasto esperado do dia a dia."
                          : "Quanto sobra das entradas fixas depois das faturas e contas fixas."
                      }
                    />
                    <MesesDaProjecao meses={projecao} />
                  </div>
                ),
              },
            ]}
          />
        )}
      </div>

      {/* O seletor vira o título da parte de baixo, que mostra só o mês escolhido. */}
      <div className="flex flex-col items-center gap-1 border-t border-border pt-3 md:flex-row md:flex-wrap md:gap-x-4 md:gap-y-2">
        <SeletorDeMes mes={mes} caminho="/" className="w-full max-w-sm md:w-80" />
        <span className="text-[13px] text-muted-foreground md:text-sm">Os cartões abaixo mostram só este mês.</span>
      </div>

      <Secao
        titulo="Fluxo de caixa"
        descricao="Pela data em que o dinheiro entrou ou saiu. Transferências e ajustes ficam de fora. Toque num número para ver de onde ele vem."
      >
        {/* No computador, três números grandes. */}
        <div className="hidden grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-x-6 gap-y-4 md:grid">
          <NumeroDoFluxo mes={mes} filtro="entrada" rotulo="Entradas">
            <Valor valor={Number(caixa.entradas)} tom="fluxo" />
          </NumeroDoFluxo>
          <NumeroDoFluxo mes={mes} filtro="saida" rotulo="Saídas" legenda="Com pagamento de fatura">
            <Valor valor={Number(caixa.saidas)} />
          </NumeroDoFluxo>
          {Number(caixa.estornos) !== 0 && (
            <NumeroDoFluxo mes={mes} filtro="estorno" rotulo="Estornos">
              <Valor valor={Number(caixa.estornos)} tom="fluxo" />
            </NumeroDoFluxo>
          )}
          <Numero
            rotulo="Resultado"
            legenda={Number(caixa.estornos) !== 0 ? "Entradas e estornos menos saídas" : "Entradas menos saídas"}
          >
            <Valor valor={Number(caixa.resultado)} tom="fluxo" />
          </Numero>
        </div>
        {/* No celular, as linhas e o resultado embaixo. */}
        <div className="flex flex-col gap-3 md:hidden">
          <LinhaDoFluxo mes={mes} filtro="entrada">
            <Linha
              marcador={<Marcador icone={ArrowDownLeft} tom={TOM_DA_COR.emerald} />}
              titulo="Entradas"
              valor={<Valor valor={Number(caixa.entradas)} tom="fluxo" />}
            />
          </LinhaDoFluxo>
          <LinhaDoFluxo mes={mes} filtro="saida">
            <Linha
              marcador={<Marcador icone={ArrowUpRight} tom={TOM_DA_COR.orange} />}
              titulo="Saídas"
              detalhe="Com pagamento de fatura"
              valor={<Valor valor={Number(caixa.saidas)} />}
            />
          </LinhaDoFluxo>
          {Number(caixa.estornos) !== 0 && (
            <LinhaDoFluxo mes={mes} filtro="estorno">
              <Linha marcador={<Marcador icone={Undo2} />} titulo="Estornos" valor={<Valor valor={Number(caixa.estornos)} />} />
            </LinhaDoFluxo>
          )}
          <Destaque className="flex items-center justify-between gap-3 text-sm">
            <p>Resultado do mês</p>
            <Valor valor={Number(caixa.resultado)} tom="saldo" className="font-medium" />
          </Destaque>
        </div>
      </Secao>

      {cartoesDoMes.length > 0 && (
        <section aria-labelledby="titulo-cartoes" className="flex flex-col gap-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="min-w-0">
              <h2 id="titulo-cartoes" className="text-lg font-medium">
                Cartões
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">Fatura de cada cartão: o mês passado, este mês e o próximo. Toque num cartão para ver a fatura dele.</p>
            </div>
            <Link href="/cartoes" className={PILULA}>
              Ver cartões
            </Link>
          </div>
          <FaixaDeCartoes nomes={cartoesDoMes.map((c) => c.nome)}>
            {cartoesDoMes.map((c) => (
              <CartaoDoMes key={c.id} cartao={c} mes={mes} tom={TOM_DA_COR[cores.cartao(c.nome)]} />
            ))}
          </FaixaDeCartoes>
        </section>
      )}

      {/* Duas colunas da mesma altura no computador: o que falta pagar ao lado do que foi pago. */}
      <div className={GRADE_IGUAL}>
        <Secao
          className="flex flex-col"
          titulo="Contas a pagar"
          descricao={`Tudo o que falta pagar em ${mesPorExtenso}: faturas, contas fixas e outras despesas, mais as atrasadas.`}
        >
          {aPagarNoMes.doMes.length === 0 ? (
            // No computador, o aviso fica no meio da altura que sobra.
            <div className="flex flex-1 flex-col justify-center gap-4">
              <div className="flex items-center gap-3 rounded-[22px] bg-muted p-4">
                <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-full bg-positivo/15 text-positivo">
                  <CircleCheck className="size-5" />
                </span>
                <div className="flex min-w-0 flex-col gap-0.5 text-sm">
                  <p className="text-[15px] leading-[22px] font-medium">Nada falta pagar em {mesPorExtenso}</p>
                  <p className="text-muted-foreground">
                    {mesJaChegou
                      ? "As faturas e as contas fixas do mês já foram pagas."
                      : "Nenhuma fatura nem conta fixa para este mês ainda."}
                  </p>
                </div>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              <ul className="flex flex-col gap-1">
                {aPagarNoMes.doMes.map((c) => {
                  const venceu = c.tipo !== "despesa" && c.vencimento < hoje;
                  const destino =
                    c.tipo === "fatura"
                      ? `/faturas?mes=${c.mes}`
                      : c.tipo === "prevista"
                        ? `/contas-fixas?mes=${c.mes}`
                        : `/despesas?mes=${c.mes}`;
                  const cor = c.tipo === "prevista" ? corDaFixa.get(c.nome) : undefined;
                  const marcador =
                    c.tipo === "fatura" ? (
                      <Marcador icone={CreditCard} tom={TOM_DA_COR[cores.cartao(c.nome)]} />
                    ) : c.tipo === "prevista" ? (
                      <Marcador icone={Calendar} tom={cor ? TOM_DA_COR[cor] : undefined} />
                    ) : (
                      <Marcador icone={Receipt} />
                    );
                  const quando =
                    c.tipo === "despesa"
                      ? `de ${diaEMes(c.vencimento)}`
                      : venceu
                        ? `venceu em ${diaEMes(c.vencimento)}`
                        : `vence em ${diaEMes(c.vencimento)}`;
                  const rotulo = c.tipo === "fatura" ? "Fatura" : c.tipo === "prevista" ? "Prevista" : "A pagar";
                  return (
                    <li key={`${c.tipo}-${c.id}`}>
                      <Link href={destino} className="-mx-2 block rounded-2xl px-2 py-1 transition-colors hover:bg-muted">
                        <Linha
                          marcador={marcador}
                          titulo={c.nome}
                          detalhe={
                            <span className={venceu ? "font-medium text-negativo" : undefined}>
                              {rotulo} · {quando}
                            </span>
                          }
                          valor={
                            <span className="flex items-center justify-end gap-1.5">
                              {c.fechada && <Lock aria-label="Fechada" className="size-3.5 text-muted-foreground" />}
                              <Valor valor={c.valor} />
                            </span>
                          }
                        />
                      </Link>
                    </li>
                  );
                })}
              </ul>
              <Destaque className="flex items-center justify-between gap-3 text-sm">
                <p>Falta pagar</p>
                <Valor valor={aPagarNoMes.total} className="font-medium" />
              </Destaque>
            </div>
          )}
        </Secao>

        <Secao
          className="flex flex-col"
          titulo="Contas pagas"
          descricao={`Despesas pagas em ${mesPorExtenso}. As compras de uma fatura paga no mês entram uma a uma.`}
          acao={
            <Link href={`/movimentos?mes=${mes}`} className={PILULA}>
              Ver todas
            </Link>
          }
        >
          {pagas.quantidade === 0 ? (
            <Vazio>Nenhuma despesa paga neste mês.</Vazio>
          ) : (
            <div className="flex flex-col gap-4">
              <div className="grid grid-cols-2 gap-4">
                <Numero
                  rotulo="Direto da conta"
                  legenda={pagas.daConta.quantidade === 1 ? "1 pagamento" : `${pagas.daConta.quantidade} pagamentos`}
                >
                  <Valor valor={pagas.daConta.total} />
                </Numero>
                <Numero
                  rotulo="Pelo cartão"
                  legenda={`${pagas.peloCartao.quantidade === 1 ? "1 compra" : `${pagas.peloCartao.quantidade} compras`} em ${
                    pagas.peloCartao.faturas === 1 ? "1 fatura" : `${pagas.peloCartao.faturas} faturas`
                  }`}
                >
                  <Valor valor={pagas.peloCartao.total} />
                </Numero>
              </div>
              <p className="text-[13px] leading-[18px] text-muted-foreground">Maiores do mês</p>
              <ul className="flex flex-col gap-3">
                {pagas.maiores.map((c) => (
                  <li key={c.id}>
                    <Linha
                      marcador={
                        c.origem === "cartao" ? (
                          <Marcador icone={CreditCard} tom={TOM_DA_COR[cores.cartao(c.onde)]} />
                        ) : (
                          <Marcador icone={ArrowUpRight} tom={TOM_DA_COR[cores.conta(c.onde)]} />
                        )
                      }
                      titulo={c.nome}
                      detalhe={`${diaEMes(c.data)} · ${
                        c.origem === "cartao" ? `Fatura ${c.onde}` : rotuloDaForma(c.forma as Forma)
                      }`}
                      valor={<Valor valor={c.valor} />}
                    />
                  </li>
                ))}
              </ul>
              <Destaque className="flex items-center justify-between gap-3 text-sm">
                <p>Total pago em {mesPorExtenso}</p>
                <Valor valor={pagas.total} className="font-medium" />
              </Destaque>
            </div>
          )}
        </Secao>

      </div>

      {/* Embaixo, Orçamento e Previstos. */}
      <div className={GRADE}>
        <Secao
          id="orcamento"
          titulo="Orçamento"
          descricao="Quanto cada categoria já gastou do limite do mês. O crédito conta no mês do vencimento da fatura. Toque numa categoria para ver o que entrou nela."
          acao={
            !semOrcamento && (
              <Link href="/categorias" className={PILULA}>
                Definir limites
              </Link>
            )
          }
        >
          {linhas.length === 0 ? (
            <Vazio>
              Nenhuma categoria de gasto ainda. Cadastre em{" "}
              <Link href="/categorias" className="underline">
                Categorias
              </Link>
              .
            </Vazio>
          ) : (
            <div className="flex flex-col gap-4">
              {semOrcamento ? (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-[22px] border border-dashed border-border px-4 py-3">
                  <span className="min-w-0 flex-[1_1_240px] text-sm">
                    Nenhuma categoria tem limite ainda. Com um limite, a categoria ganha uma barra do mês, e o painel
                    avisa quando ela chega perto e quando passa.
                  </span>
                  <Link href="/categorias" className={cn(buttonVariants({ variant: "outline", size: "sm" }), "h-8 rounded-full px-3 text-[13px]")}>
                    Definir limites
                  </Link>
                </div>
              ) : (
                <>
                  <Destaque className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm">
                    <span>
                      {totalDosLimites.quantas === 1 ? "1 categoria com limite" : `${totalDosLimites.quantas} categorias com limite`}
                    </span>
                    <span className="font-medium whitespace-nowrap tabular-nums">
                      {formatarValor(totalDosLimites.gasto)} de {formatarValor(totalDosLimites.orcamento)}
                    </span>
                  </Destaque>
                  <ul className="flex flex-col gap-4">
                    {comLimite.map((l) => (
                      <li key={l.categoria_id ?? SEM_CATEGORIA}>
                        <Link href={daCategoria(l.categoria_id)} className={LINHA_CLICAVEL}>
                          <BarraDaCategoria linha={l} ponto={PONTO_DA_COR[cores.categoria(l.categoria_id)]} />
                        </Link>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              <div className="flex flex-col gap-4 border-t border-border pt-4">
                <p className="text-[13px] leading-[18px] text-muted-foreground">Todos os gastos do mês</p>
                {fatias.length === 0 ? (
                  <Vazio>Nenhum gasto neste mês.</Vazio>
                ) : (
                  <Rosca
                    fatias={fatias}
                    total={gastoDoMes}
                    rotulo="Gastos do mês"
                    corDa={(f) => (f.chave === "outras" ? "outras" : cores.categoria(f.chave === "sem-categoria" ? null : f.chave))}
                    enderecoDa={(f) =>
                      f.chave === "outras" ? null : daCategoria(f.chave === "sem-categoria" ? null : f.chave)
                    }
                  />
                )}
              </div>
              {(comGasto.length > 5 || !semOrcamento) && comGasto.length > 0 && (
                <details className="group">
                  <summary className="flex min-h-11 cursor-pointer list-none items-center self-start text-sm text-primary [&::-webkit-details-marker]:hidden">
                    <span className="group-open:hidden">
                      {comGasto.length === 1 ? "Ver a categoria" : `Ver as ${comGasto.length} categorias`}
                    </span>
                    <span className="hidden group-open:inline">Esconder as categorias</span>
                  </summary>
                  <ul className="mt-2 flex flex-col gap-1">
                    {comGasto.map((l) => {
                      const passou = l.orcamento !== null && l.gasto + l.previsto > l.orcamento;
                      return (
                        <li key={l.categoria_id ?? SEM_CATEGORIA}>
                          <Link href={daCategoria(l.categoria_id)} className={cn(LINHA_CLICAVEL, "flex flex-col gap-0.5")}>
                            <div className="flex items-center gap-2.5">
                              <span aria-hidden className={cn("size-2.5 shrink-0 rounded-full", PONTO_DA_COR[cores.categoria(l.categoria_id)])} />
                              <span className="min-w-0 flex-1 break-words">{l.nome}</span>
                              <Valor valor={l.gasto} className="whitespace-nowrap" />
                            </div>
                            {l.orcamento !== null && (
                              <p className={cn("pl-5 text-[13px] leading-[18px]", passou ? "text-negativo" : "text-muted-foreground")}>
                                {textoDoOrcamento(l)}
                              </p>
                            )}
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                </details>
              )}
            </div>
          )}
        </Secao>

          <Secao
            titulo="Previstos"
            descricao="Contas fixas do mês ainda sem lançamento, de entrada e de saída. Só contam depois que você confirma."
          >
            {previstas.length === 0 ? (
              <Vazio>
                {mes > hoje.slice(0, 7)
                  ? `As previstas de ${mesCurto(primeiroDia)} nascem no dia 1º.`
                  : "Nenhuma prevista pendente neste mês."}
              </Vazio>
            ) : (
              <div className="flex flex-col gap-4">
                <ul className="flex flex-col gap-3">
                  {previstas.map((p) => {
                    const nomeDaPrevista = nomeDaFixa.get(p.conta_fixa_id) ?? "Conta fixa";
                    const venceu = p.data < hoje;
                    const cor = corDaFixa.get(nomeDaPrevista);
                    return (
                      <li key={p.id}>
                        <Linha
                          marcador={<Marcador icone={Calendar} tom={cor ? TOM_DA_COR[cor] : undefined} />}
                          titulo={nomeDaPrevista}
                          detalhe={
                            <span className={venceu ? "font-medium text-negativo" : undefined}>
                              {venceu ? `Venceu em ${diaEMes(p.data)} e não chegou` : `Vence em ${diaEMes(p.data)}`}
                              {` · ${p.direcao === "saida" ? "saída" : "entrada"}`}
                            </span>
                          }
                          valor={<Valor valor={Number(p.valor)} className={p.direcao === "entrada" ? "text-positivo" : undefined} />}
                        />
                      </li>
                    );
                  })}
                </ul>
                <Destaque className="flex flex-wrap items-center justify-between gap-3 text-sm">
                  <p>A sair {formatarValor(aSair)}</p>
                  <p className="font-medium">A entrar {formatarValor(aEntrar)}</p>
                </Destaque>
                <Link href={`/contas-fixas?mes=${mes}`} className={cn(PILULA, "self-start")}>
                  Confirmar em Contas fixas
                </Link>
              </div>
            )}
          </Secao>
      </div>
    </>
  );
}

// Duas colunas iguais no computador; uma só quando não cabem 380px em cada.
const GRADE = "grid items-start gap-5 grid-cols-[repeat(auto-fit,minmax(min(100%,380px),1fr))]";
// A mesma grade, com os dois cartões da linha esticados até a mesma altura.
const GRADE_IGUAL = "grid items-stretch gap-5 grid-cols-[repeat(auto-fit,minmax(min(100%,380px),1fr))]";

const PILULA = cn(buttonVariants({ variant: "outline", size: "sm" }), "shrink-0 rounded-full px-3");
// A linha que abre uma página de detalhe: o fundo muda ao passar o mouse.
const LINHA_CLICAVEL = "-mx-2 block rounded-2xl px-2 py-1.5 transition-colors hover:bg-muted";

// O cliente não tem os tipos do banco: os números voltam como texto.
function linhasDoOrcamento(dados: Orcamento[]) {
  return dados.map((o) => ({
    ...o,
    nome: o.nome ?? "Sem categoria",
    gasto: Number(o.gasto),
    previsto: Number(o.previsto),
    orcamento: o.orcamento === null ? null : Number(o.orcamento),
  }));
}

// Linha com marcador: título e detalhe à esquerda, o valor à direita.
function Linha({
  marcador,
  titulo,
  detalhe,
  valor,
  abaixoDoValor,
}: {
  marcador: ReactNode;
  titulo: ReactNode;
  detalhe?: ReactNode;
  valor: ReactNode;
  abaixoDoValor?: ReactNode;
}) {
  return (
    <div className="flex min-h-10 items-center gap-3">
      {marcador}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p className="truncate">{titulo}</p>
        {detalhe && <p className="text-sm text-muted-foreground">{detalhe}</p>}
      </div>
      <div className="shrink-0 text-right whitespace-nowrap">
        {valor}
        {abaixoDoValor && <p className="text-xs text-muted-foreground">{abaixoDoValor}</p>}
      </div>
    </div>
  );
}

const maiuscula = (texto: string) => texto.charAt(0).toUpperCase() + texto.slice(1);

// O título de um slide do carrossel, com o "Ver detalhes" dos próximos meses.
function CabecalhoDoSlide({ titulo, descricao }: { titulo: string; descricao: string }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <h2 className="text-lg font-medium">{titulo}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{descricao}</p>
      </div>
      <Link href="/proximos-meses" className={PILULA}>
        Ver detalhes
      </Link>
    </div>
  );
}

// Um número do Fluxo de caixa, no computador, que abre Movimentos só com ele.
function NumeroDoFluxo({
  mes,
  filtro,
  rotulo,
  legenda,
  children,
}: {
  mes: string;
  filtro: FiltroDoFluxo;
  rotulo: string;
  legenda?: string;
  children: ReactNode;
}) {
  return (
    <Link href={`/movimentos?mes=${mes}&tipo=${filtro}`} className="group -m-2 rounded-2xl p-2 transition-colors hover:bg-muted">
      <Numero
        rotulo={
          <span className="flex items-center gap-1">
            {rotulo}
            <ChevronRight aria-hidden className="size-4 group-hover:text-foreground" />
          </span>
        }
        legenda={legenda}
      >
        {children}
      </Numero>
    </Link>
  );
}

// A mesma coisa no celular, numa linha.
function LinhaDoFluxo({ mes, filtro, children }: { mes: string; filtro: FiltroDoFluxo; children: ReactNode }) {
  return (
    <Link
      href={`/movimentos?mes=${mes}&tipo=${filtro}`}
      className="-mx-2 flex items-center gap-1 rounded-2xl px-2 py-1 transition-colors hover:bg-muted"
    >
      <div className="min-w-0 flex-1">{children}</div>
      <ChevronRight aria-hidden className="size-[18px] shrink-0 text-muted-foreground" />
    </Link>
  );
}
