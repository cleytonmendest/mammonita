import Link from "next/link";
import {
  ArrowDownLeft,
  ArrowUpRight,
  CalendarClock,
  ChevronRight,
  CreditCard,
  Inbox,
  Lock,
  Tag,
  TriangleAlert,
  Undo2,
} from "lucide-react";
import { Suspense } from "react";
import {
  Destaque,
  Falha,
  ICONE_DO_TIPO_DE_CONTA,
  Item,
  Marcador,
  Pagina,
  Secao,
  SeletorDeMes,
  Vazio,
  Valor,
  tomDoNome,
} from "@/app/_componentes/blocos";
import { MesesDaProjecao } from "@/app/_componentes/projecao";
import { buttonVariants } from "@/components/ui/button";
import { exigirLoginCompleto } from "@/lib/acesso/sessao";
import { formatarValor } from "@/lib/contas/valor";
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
    <div aria-hidden className={cn("relative mt-2 flex h-2.5 overflow-hidden rounded-full", trilho)}>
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
  const aPagar = faturas.data as Fatura[];
  const totais = totaisDosSaldos(contas);
  const linhas = (orcamento.data as Orcamento[]).map((o) => ({
    ...o,
    gasto: Number(o.gasto),
    previsto: Number(o.previsto),
    orcamento: o.orcamento === null ? null : Number(o.orcamento),
  }));
  const gastoDoMes = linhas.reduce((soma, l) => soma + l.gasto, 0);
  const previstoDoMes = linhas.reduce((soma, l) => soma + l.previsto, 0);
  const orcado = linhas.reduce((soma, l) => soma + (l.orcamento ?? 0), 0);
  const caixa = (fluxo.data as Fluxo[])[0] ?? { entradas: 0, saidas: 0, estornos: 0, resultado: 0 };
  const nomeDaFixa = new Map(fixas.data.map((f) => [f.id, f.nome]));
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

      <Secao titulo="Saldos" descricao="Hoje, pela soma dos movimentos realizados.">
        {contas.length === 0 ? (
          <Vazio>
            Nenhuma conta ainda. Cadastre em{" "}
            <Link href="/contas" className="underline">
              Contas
            </Link>
            .
          </Vazio>
        ) : (
          <>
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
            <ul className="mt-4 grid border-t border-border pt-2 lg:grid-cols-2 lg:gap-x-8">
              {contas.map((c) => (
                <li key={c.conta_id}>
                  <Item
                    marcador={<Marcador icone={ICONE_DO_TIPO_DE_CONTA[c.tipo]} tom={tomDoNome(c.nome)} />}
                    titulo={c.nome}
                    detalhe={c.arquivada ? `${TIPO_DA_CONTA[c.tipo]} · arquivada` : TIPO_DA_CONTA[c.tipo]}
                    valor={<Valor valor={c.saldo} tom="saldo" />}
                    abaixoDoValor={c.cheque_especial > 0 ? `disponível ${formatarValor(c.disponivel)}` : undefined}
                  />
                </li>
              ))}
            </ul>
          </>
        )}
      </Secao>

      <Secao
        titulo="Próximos meses"
        descricao="Quanto sobra das entradas fixas depois das faturas e das contas fixas. Gastos do dia a dia ficam de fora."
        acao={
          semNadaPrevisto(projecao) ? undefined : (
            <Link
              href="/proximos-meses"
              className={cn(buttonVariants({ variant: "outline", size: "sm" }), "shrink-0 rounded-full px-3")}
            >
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

      <SeletorDeMes mes={mes} caminho="/" className="mx-auto w-full max-w-sm" />

      <div className="lg:columns-2 lg:gap-5 [&>*]:mb-5 [&>*]:break-inside-avoid">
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
            <>
              <ul className="flex flex-col gap-4">
                {linhas.map((l) => {
                  const barra = barraDoOrcamento(l);
                  const nomeDaCategoria = l.nome ?? "Sem categoria";
                  return (
                    <li key={l.categoria_id ?? "sem-categoria"} className="flex gap-3">
                      <Marcador icone={Tag} tom={tomDoNome(nomeDaCategoria)} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-3">
                          <p className="break-words">{nomeDaCategoria}</p>
                          <Porcentagem gasto={l.gasto} orcamento={l.orcamento} />
                        </div>
                        {barra && <Barra barra={barra} />}
                        <p className={cn("mt-1.5 text-sm", barra?.passou ? "text-negativo" : "text-muted-foreground")}>
                          {textoDoOrcamento(l)}
                        </p>
                      </div>
                    </li>
                  );
                })}
              </ul>
              <Destaque className="mt-5">
                <div className="flex items-baseline justify-between gap-3">
                  <p className="font-medium">Total do mês</p>
                  <Porcentagem gasto={gastoDoMes} orcamento={totalDoMes.orcamento} />
                </div>
                {barraDoMes && <Barra barra={barraDoMes} trilho="bg-card" />}
                <p className="mt-1.5 text-sm text-muted-foreground">{textoDoOrcamento(totalDoMes)}</p>
              </Destaque>
            </>
          )}
        </Secao>

        <Secao titulo="Fluxo de caixa" descricao="Pela data em que o dinheiro entrou ou saiu. Transferências e ajustes ficam de fora.">
          <Item
            marcador={<Marcador icone={ArrowDownLeft} tom="bg-positivo/15 text-positivo" />}
            titulo="Entradas"
            valor={<Valor valor={Number(caixa.entradas)} />}
          />
          <Item
            marcador={<Marcador icone={ArrowUpRight} tom="bg-negativo/15 text-negativo" />}
            titulo="Saídas"
            detalhe="Com pagamento de fatura"
            /* 0 - x, e não -x, para saída zero não virar "-R$ 0,00". */
            valor={<Valor valor={0 - Number(caixa.saidas)} />}
          />
          {Number(caixa.estornos) !== 0 && (
            <Item
              marcador={<Marcador icone={Undo2} />}
              titulo="Estornos"
              valor={<Valor valor={Number(caixa.estornos)} />}
            />
          )}
          <Destaque className="mt-3 flex items-baseline justify-between gap-3">
            <p className="font-medium">Resultado do mês</p>
            <Valor valor={Number(caixa.resultado)} tom="fluxo" className="text-lg font-semibold" />
          </Destaque>
        </Secao>

        <Secao titulo="Previstos" descricao="Contas fixas do mês ainda sem lançamento.">
          {previstas.length === 0 ? (
            <Vazio>
              {mes > hoje.slice(0, 7)
                ? `As previstas de ${mesCurto(primeiroDia)} nascem no dia 1º.`
                : "Nenhuma prevista pendente neste mês."}
            </Vazio>
          ) : (
            <>
              <ul>
                {previstas.map((p) => {
                  const nomeDaPrevista = nomeDaFixa.get(p.conta_fixa_id) ?? "Conta fixa";
                  const venceu = p.data < hoje;
                  return (
                    <li key={p.id}>
                      <Item
                        marcador={<Marcador icone={CalendarClock} tom={tomDoNome(nomeDaPrevista)} />}
                        titulo={nomeDaPrevista}
                        detalhe={
                          <span className={venceu ? "font-medium text-negativo" : undefined}>
                            {venceu ? `Venceu em ${diaEMes(p.data)} e não chegou` : `Vence em ${diaEMes(p.data)}`}
                            {` · ${p.direcao === "saida" ? "saída" : "entrada"}`}
                          </span>
                        }
                        valor={<Valor valor={Number(p.valor)} />}
                      />
                    </li>
                  );
                })}
              </ul>
              <Destaque className="mt-3 flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm">
                  {[aSair > 0 && `${formatarValor(aSair)} a sair`, aEntrar > 0 && `${formatarValor(aEntrar)} a entrar`]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                <Link
                  href={`/contas-fixas?mes=${mes}`}
                  className={cn(buttonVariants({ variant: "outline", size: "sm" }), "rounded-full px-3")}
                >
                  Confirmar em Contas fixas
                </Link>
              </Destaque>
            </>
          )}
        </Secao>

        <Secao titulo="Faturas a pagar" descricao="Todas as que ainda não foram pagas, de qualquer mês.">
          {aPagar.length === 0 ? (
            <Vazio>Nenhuma fatura a pagar.</Vazio>
          ) : (
            <ul>
              {aPagar.map((f) => {
                const vencida = f.vencimento < hoje;
                return (
                  <li key={f.fatura_id}>
                    <Link
                      href={`/faturas?mes=${f.mes_referencia.slice(0, 7)}`}
                      className="-mx-2 block rounded-2xl px-2 transition-colors hover:bg-muted"
                    >
                      <Item
                        marcador={<Marcador icone={CreditCard} tom={tomDoNome(f.cartao)} />}
                        titulo={
                          <>
                            {f.cartao}
                            <span className="text-muted-foreground"> · {nomeDoMes(f.mes_referencia.slice(0, 7))}</span>
                          </>
                        }
                        detalhe={
                          <span className={vencida ? "font-medium text-negativo" : undefined}>
                            {vencida ? `Venceu em ${diaEMes(f.vencimento)} e não foi paga` : `Vence em ${diaEMes(f.vencimento)}`}
                          </span>
                        }
                        valor={
                          <span className="flex items-center justify-end gap-1.5">
                            {f.status === "fechada" && <Lock aria-label="Fechada" className="size-3.5 text-muted-foreground" />}
                            <Valor valor={Number(f.total)} />
                          </span>
                        }
                      />
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </Secao>
      </div>
    </>
  );
}
