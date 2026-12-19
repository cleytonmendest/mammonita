import Link from "next/link";
import type { ReactNode } from "react";
import {
  ArrowDownLeft,
  ArrowUpRight,
  Calendar,
  ChevronRight,
  CreditCard,
  Inbox,
  Lock,
  TriangleAlert,
  Undo2,
} from "lucide-react";
import { Suspense } from "react";
import {
  Destaque,
  Falha,
  ICONE_DO_TIPO_DE_CONTA,
  Marcador,
  PONTO_DA_COR,
  Pagina,
  Secao,
  SeletorDeMes,
  TOM_DA_COR,
  Vazio,
  Valor,
} from "@/app/_componentes/blocos";
import { MesesDaProjecao } from "@/app/_componentes/projecao";
import { buttonVariants } from "@/components/ui/button";
import { exigirLoginCompleto } from "@/lib/acesso/sessao";
import { formatarValor } from "@/lib/contas/valor";
import { coresSemRepetir } from "@/lib/cores";
import { coresDoDono } from "@/lib/cores-do-dono";
import { diaEMes, hojeEmSaoPaulo, lerMes, mesCurto, nomeDoMes } from "@/lib/datas/mes";
import type { TipoDeConta } from "@/lib/despesas/formas";
import { barraDoOrcamento, textoDoOrcamento, totaisDosSaldos } from "@/lib/painel/contas";
import {
  mesesDaProjecao,
  projetar,
  semNadaPrevisto,
  type PrevistaDaProjecao,
} from "@/lib/painel/projecao";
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

// A barra do orçamento: o gasto, o previsto logo depois e a marca de onde o
// orçamento termina, quando o total passa dele.
function Barra({
  barra,
  trilho = "bg-muted",
}: {
  barra: NonNullable<ReturnType<typeof barraDoOrcamento>>;
  trilho?: string;
}) {
  return (
    <div aria-hidden className={cn("relative flex h-2.5 overflow-hidden rounded-full", trilho)}>
      <div className={barra.passou ? "bg-negativo" : "bg-primary"} style={{ width: `${barra.gasto}%` }} />
      <div className="bg-aviso/60" style={{ width: `${barra.previsto}%` }} />
      {barra.limite < 100 && <div className="absolute inset-y-0 w-0.5 bg-foreground" style={{ left: `${barra.limite}%` }} />}
    </div>
  );
}

function Porcentagem({ gasto, orcamento }: { gasto: number; orcamento: number | null }) {
  if (orcamento === null || orcamento <= 0) return null;
  const passou = gasto > orcamento;
  return (
    <span className={cn("text-xs font-medium tabular-nums", passou ? "text-negativo" : "text-muted-foreground")}>
      {Math.round((gasto / orcamento) * 100)}%
    </span>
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
    previstasAFrente.error
  ) {
    return ERRO;
  }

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
  const linhas = (orcamento.data as Orcamento[]).map((o) => ({
    ...o,
    nome: o.nome ?? "Sem categoria",
    gasto: Number(o.gasto),
    previsto: Number(o.previsto),
    orcamento: o.orcamento === null ? null : Number(o.orcamento),
  }));
  const gastoDoMes = linhas.reduce((soma, l) => soma + l.gasto, 0);
  const previstoDoMes = linhas.reduce((soma, l) => soma + l.previsto, 0);
  const orcado = linhas.reduce((soma, l) => soma + (l.orcamento ?? 0), 0);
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
  const totalDoMes = { gasto: gastoDoMes, previsto: previstoDoMes, orcamento: orcado > 0 ? orcado : null };
  const barraDoMes = barraDoOrcamento(totalDoMes);
  const projecao = projetar(mesesAFrente, previstasAFrente.data, aPagar);

  // Saldos: as três contas com mais saldo, e o resto somado numa linha.
  const porSaldo = [...contas].sort((a, b) => b.saldo - a.saldo || a.nome.localeCompare(b.nome, "pt-BR"));
  const outras = porSaldo.slice(3);
  const somaDasOutras = Math.round(outras.reduce((soma, c) => soma + c.saldo, 0) * 100) / 100;

  // Orçamento: as categorias com gasto no mês, da maior para a menor.
  const comGasto = linhas
    .filter((l) => l.gasto > 0)
    .sort((a, b) => b.gasto - a.gasto || a.nome.localeCompare(b.nome, "pt-BR"));
  const maiorGasto = comGasto[0]?.gasto ?? 0;
  const semOrcamento = linhas.every((l) => l.orcamento === null);

  // Faturas a pagar: o mês mais próximo em aberto, e o resto numa frase.
  const mesDaFatura = aPagar[0]?.mes_referencia.slice(0, 7);
  const doMes = aPagar.filter((f) => f.mes_referencia.slice(0, 7) === mesDaFatura);
  const depois = aPagar.filter((f) => f.mes_referencia.slice(0, 7) !== mesDaFatura);
  const proximaDepois = depois.map((f) => f.vencimento).sort()[0];
  const totalDaFatura = doMes.reduce((soma, f) => soma + f.total, 0);

  const linhaDoOrcamento = (l: (typeof comGasto)[number]) => {
    const barra = barraDoOrcamento(l);
    return (
      <li key={l.categoria_id ?? "sem-categoria"} className="flex flex-col gap-2">
        <div className="flex items-center gap-2.5">
          <span aria-hidden className={cn("size-2.5 shrink-0 rounded-full", PONTO_DA_COR[cores.categoria(l.nome)])} />
          <span className="min-w-0 flex-1 break-words">{l.nome}</span>
          {barra ? (
            <Porcentagem gasto={l.gasto} orcamento={l.orcamento} />
          ) : (
            <Valor valor={l.gasto} className="whitespace-nowrap" />
          )}
        </div>
        {barra ? (
          <Barra barra={barra} />
        ) : (
          // Sem orçamento, a barra cinza compara com a categoria que mais gastou.
          <div aria-hidden className="flex h-2.5 overflow-hidden rounded-full bg-muted">
            <div className="bg-muted-foreground/45" style={{ width: `${maiorGasto > 0 ? (l.gasto / maiorGasto) * 100 : 0}%` }} />
          </div>
        )}
        <p className={cn("text-[13px] leading-[18px]", barra?.passou ? "text-negativo" : "text-muted-foreground")}>
          {barra ? textoDoOrcamento(l) : `${Math.round((l.gasto / gastoDoMes) * 100)}% dos gastos do mês`}
        </p>
      </li>
    );
  };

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
        <Secao titulo="Saldos" descricao="Hoje, pela soma dos movimentos realizados.">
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

        <Secao
          titulo="Próximos meses"
          descricao="Quanto sobra das entradas fixas depois das faturas e contas fixas. Gastos do dia a dia ficam de fora."
          acao={
            semNadaPrevisto(projecao) ? undefined : (
              <Link href="/proximos-meses" className={PILULA}>
                Ver detalhes
              </Link>
            )
          }
        >
          {semNadaPrevisto(projecao) ? (
            <Vazio>
              Nenhuma conta fixa nem fatura nos próximos meses. Cadastre em{" "}
              <Link href="/contas-fixas" className="underline">
                Contas fixas
              </Link>
              .
            </Vazio>
          ) : (
            <MesesDaProjecao meses={projecao} />
          )}
        </Secao>
      </div>

      {/* O seletor vira o título da parte de baixo, que mostra só o mês escolhido. */}
      <div className="flex flex-col items-center gap-1 border-t border-border pt-3 md:flex-row md:flex-wrap md:gap-x-4 md:gap-y-2">
        <SeletorDeMes mes={mes} caminho="/" className="w-full max-w-sm md:w-80" />
        <span className="text-[13px] text-muted-foreground md:text-sm">Os cartões abaixo mostram só este mês.</span>
      </div>

      <Secao titulo="Fluxo de caixa" descricao="Pela data em que o dinheiro entrou ou saiu. Transferências e ajustes ficam de fora.">
        {/* No computador, três números grandes. */}
        <div className="hidden grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-x-6 gap-y-4 md:grid">
          <Numero rotulo="Entradas">
            <Valor valor={Number(caixa.entradas)} tom="fluxo" />
          </Numero>
          <Numero rotulo="Saídas" legenda="Com pagamento de fatura">
            <Valor valor={Number(caixa.saidas)} />
          </Numero>
          {Number(caixa.estornos) !== 0 && (
            <Numero rotulo="Estornos">
              <Valor valor={Number(caixa.estornos)} tom="fluxo" />
            </Numero>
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
          <Linha
            marcador={<Marcador icone={ArrowDownLeft} tom={TOM_DA_COR.emerald} />}
            titulo="Entradas"
            valor={<Valor valor={Number(caixa.entradas)} tom="fluxo" />}
          />
          <Linha
            marcador={<Marcador icone={ArrowUpRight} tom={TOM_DA_COR.orange} />}
            titulo="Saídas"
            detalhe="Com pagamento de fatura"
            valor={<Valor valor={Number(caixa.saidas)} />}
          />
          {Number(caixa.estornos) !== 0 && (
            <Linha marcador={<Marcador icone={Undo2} />} titulo="Estornos" valor={<Valor valor={Number(caixa.estornos)} />} />
          )}
          <Destaque className="flex items-center justify-between gap-3 text-sm">
            <p>Resultado do mês</p>
            <Valor valor={Number(caixa.resultado)} tom="saldo" className="font-medium" />
          </Destaque>
        </div>
      </Secao>

      <div className={GRADE}>
        <Secao titulo="Orçamento" descricao="O crédito conta no mês do vencimento da fatura.">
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
              {semOrcamento && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-[22px] border border-dashed border-border px-4 py-3">
                  <span className="text-sm">Nenhuma categoria tem orçamento ainda.</span>
                  <Link href="/categorias" className={cn(buttonVariants({ variant: "outline", size: "sm" }), "h-8 rounded-full px-3 text-[13px]")}>
                    Definir orçamentos
                  </Link>
                </div>
              )}
              {comGasto.length === 0 ? (
                <Vazio>Nenhum gasto neste mês.</Vazio>
              ) : (
                <ul className="flex flex-col gap-4">{comGasto.slice(0, 5).map(linhaDoOrcamento)}</ul>
              )}
              {comGasto.length > 5 && (
                <details className="group">
                  <summary className="flex min-h-11 cursor-pointer list-none items-center text-sm text-primary [&::-webkit-details-marker]:hidden">
                    <span className="group-open:hidden">Ver as {comGasto.length} categorias</span>
                    <span className="hidden group-open:inline">Ver só as 5 maiores</span>
                  </summary>
                  <ul className="mt-2 flex flex-col gap-4">{comGasto.slice(5).map(linhaDoOrcamento)}</ul>
                </details>
              )}
              <Destaque className="text-sm">
                <div className="flex items-center justify-between gap-3">
                  <p>Total do mês</p>
                  <Valor valor={gastoDoMes} className="font-medium" />
                </div>
                {barraDoMes && (
                  <>
                    <div className="mt-2">
                      <Barra barra={barraDoMes} trilho="bg-card" />
                    </div>
                    <p className="mt-1.5 text-muted-foreground">{textoDoOrcamento(totalDoMes)}</p>
                  </>
                )}
              </Destaque>
            </div>
          )}
        </Secao>

        <div className="flex min-w-0 flex-col gap-5">
          <Secao
            titulo="Faturas a pagar"
            descricao="Todas as que ainda não foram pagas, de qualquer mês."
            acao={
              <Link href="/faturas" className={PILULA}>
                Ver faturas
              </Link>
            }
          >
            {aPagar.length === 0 || !mesDaFatura ? (
              <Vazio>Nenhuma fatura a pagar.</Vazio>
            ) : (
              <div className="flex flex-col gap-4">
                <p className="text-[13px] leading-[18px] text-muted-foreground first-letter:uppercase">
                  {nomeDoMes(mesDaFatura)}
                </p>
                <ul className="flex flex-col gap-1">
                  {doMes.map((f) => {
                    const vencida = f.vencimento < hoje;
                    return (
                      <li key={f.fatura_id}>
                        <Link
                          href={`/faturas?mes=${mesDaFatura}`}
                          className="-mx-2 block rounded-2xl px-2 py-1 transition-colors hover:bg-muted"
                        >
                          <Linha
                            marcador={<Marcador icone={CreditCard} tom={TOM_DA_COR[cores.cartao(f.cartao)]} />}
                            titulo={f.cartao}
                            detalhe={
                              <span className={vencida ? "font-medium text-negativo" : undefined}>
                                {vencida ? `Venceu em ${diaEMes(f.vencimento)} e não foi paga` : `Vence em ${diaEMes(f.vencimento)}`}
                              </span>
                            }
                            valor={
                              <span className="flex items-center justify-end gap-1.5">
                                {f.status === "fechada" && <Lock aria-label="Fechada" className="size-3.5 text-muted-foreground" />}
                                <Valor valor={f.total} />
                              </span>
                            }
                          />
                        </Link>
                      </li>
                    );
                  })}
                </ul>
                <Destaque className="flex items-center justify-between gap-3 text-sm">
                  <p>Total de {nomeDoMes(mesDaFatura).split(" de ")[0]}</p>
                  <Valor valor={totalDaFatura} className="font-medium" />
                </Destaque>
                {depois.length > 0 && proximaDepois && (
                  <p className="text-sm text-muted-foreground">
                    E mais {depois.length === 1 ? "uma fatura futura" : `${depois.length} faturas futuras`}. A próxima vence
                    em {diaEMes(proximaDepois)}.
                  </p>
                )}
              </div>
            )}
          </Secao>

          <Secao titulo="Previstos" descricao="Contas fixas do mês ainda sem lançamento.">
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
      </div>
    </>
  );
}

// Duas colunas iguais no computador; uma só quando não cabem 380px em cada.
const GRADE = "grid items-start gap-5 grid-cols-[repeat(auto-fit,minmax(min(100%,380px),1fr))]";

const PILULA = cn(buttonVariants({ variant: "outline", size: "sm" }), "shrink-0 rounded-full px-3");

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

// Um dos números grandes do Fluxo de caixa.
function Numero({ rotulo, legenda, children }: { rotulo: string; legenda?: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <p className="text-sm text-muted-foreground">{rotulo}</p>
      <p className="text-[22px] leading-7 font-semibold whitespace-nowrap">{children}</p>
      {legenda && <p className="text-[13px] leading-[18px] text-muted-foreground">{legenda}</p>}
    </div>
  );
}
