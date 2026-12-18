import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { exigirLoginCompleto } from "@/lib/acesso/sessao";
import { formatarValor } from "@/lib/contas/valor";
import { diaEMes, hojeEmSaoPaulo, lerMes, mesCurto, mesVizinho, nomeDoMes } from "@/lib/datas/mes";
import type { TipoDeConta } from "@/lib/despesas/formas";
import { barraDoOrcamento, textoDoOrcamento, totaisDosSaldos } from "@/lib/painel/contas";

type Saldo = { conta_id: string; nome: string; tipo: TipoDeConta; arquivada: boolean; saldo: number };
type Orcamento = { categoria_id: string | null; nome: string | null; orcamento: number | null; gasto: number; previsto: number };
type Fluxo = { entradas: number; saidas: number; estornos: number; resultado: number };
type Fatura = { fatura_id: string; cartao: string; mes_referencia: string; vencimento: string; status: string; total: number };
type Prevista = { id: string; valor: number; data: string; conta_fixa_id: string };
type Busca = Promise<{ mes?: string | string[] }>;

const LINKS = [
  ["/despesas", "Despesas"],
  ["/movimentos", "Movimentos"],
  ["/faturas", "Faturas"],
  ["/contas-fixas", "Contas fixas"],
  ["/contas", "Contas e cartões"],
  ["/categorias", "Categorias"],
  ["/celular", "Celular"],
  ["/historico", "Histórico"],
] as const;

export default function Painel({ searchParams }: { searchParams: Busca }) {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-8 px-4 py-8">
      <header className="flex flex-col gap-3">
        <h1 className="text-2xl font-semibold">Mammonita</h1>
        <nav aria-label="Telas" className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          {LINKS.map(([href, rotulo]) => (
            <Link key={href} href={href} className="underline">
              {rotulo}
            </Link>
          ))}
        </nav>
      </header>
      <Suspense fallback={<p className="text-sm text-zinc-600 dark:text-zinc-400">Carregando…</p>}>
        <Conteudo searchParams={searchParams} />
      </Suspense>
      <footer className="flex flex-wrap items-center gap-4 border-t border-zinc-200 pt-6 text-sm dark:border-zinc-800">
        <Link href="/mfa/cadastrar" className="underline">
          Cadastrar outro autenticador
        </Link>
        <form action="/sair" method="post">
          <button type="submit" className="rounded-md border border-zinc-300 px-4 py-2 dark:border-zinc-700">
            Sair
          </button>
        </form>
      </footer>
    </main>
  );
}

function Secao({ titulo, descricao, children }: { titulo: ReactNode; descricao?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-lg border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-950">
      <h2 className="text-lg font-semibold">{titulo}</h2>
      {descricao && <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">{descricao}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

function Linha({ rotulo, valor, destaque = false }: { rotulo: ReactNode; valor: number; destaque?: boolean }) {
  return (
    <div className={`flex items-baseline justify-between gap-3 ${destaque ? "font-semibold" : ""}`}>
      <dt className="min-w-0 break-words">{rotulo}</dt>
      <dd className="shrink-0 tabular-nums">{formatarValor(valor)}</dd>
    </div>
  );
}

const ERRO = (
  <p role="alert" className="text-sm text-red-700 dark:text-red-400">
    Não deu para carregar o painel. Atualize a página.
  </p>
);

async function Conteudo({ searchParams }: { searchParams: Busca }) {
  const { mes: pedido } = await searchParams;
  const { id, supabase } = await exigirLoginCompleto();
  const hoje = hojeEmSaoPaulo();
  const mes = lerMes(typeof pedido === "string" ? pedido : undefined, hoje);
  const primeiroDia = `${mes}-01`;

  const [perfil, saldos, orcamento, fluxo, faturas, saidas, entradas, fixas, atrasadas, entradasAtrasadas] =
    await Promise.all([
      supabase.from("usuario").select("nome").eq("id", id).maybeSingle(),
      supabase.rpc("saldos"),
      supabase.rpc("orcamento_do_mes", { mes: primeiroDia }),
      supabase.rpc("fluxo_do_mes", { mes: primeiroDia }),
      supabase.rpc("faturas_a_pagar"),
      // Os previstos do mês: as contas fixas ainda pendentes.
      supabase
        .from("despesa")
        .select("id, valor, data:data_compra, conta_fixa_id")
        .eq("status", "prevista")
        .eq("mes_conta_fixa", primeiroDia)
        .returns<Prevista[]>(),
      supabase
        .from("movimento")
        .select("id, valor, data, conta_fixa_id")
        .eq("status", "prevista")
        .eq("mes_conta_fixa", primeiroDia)
        .returns<Prevista[]>(),
      supabase.from("conta_fixa").select("id, nome"),
      // O alerta da regra 20, de qualquer mês.
      supabase.from("despesa").select("id", { count: "exact", head: true }).eq("status", "prevista").lt("data_compra", hoje),
      supabase.from("movimento").select("id", { count: "exact", head: true }).eq("status", "prevista").lt("data", hoje),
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
    entradasAtrasadas.error
  ) {
    return ERRO;
  }

  // O cliente não tem os tipos do banco: as funções de leitura voltam como listas.
  const contas = (saldos.data as Saldo[]).map((s) => ({ ...s, saldo: Number(s.saldo) }));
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
  const nome = nomeDoMes(mes);

  return (
    <>
      <p>Olá, {perfil.data?.nome ?? "você"}.</p>
      {vencidas > 0 && (
        <Link
          href="/contas-fixas"
          className="rounded-md border border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100"
        >
          {vencidas === 1 ? "Uma conta fixa venceu" : `${vencidas} contas fixas venceram`} sem lançamento. Confira.
        </Link>
      )}

      <Secao titulo="Saldos" descricao="Hoje, pela soma dos movimentos realizados.">
        {contas.length === 0 ? (
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Nenhuma conta ainda. Cadastre em{" "}
            <Link href="/contas" className="underline">
              Contas e cartões
            </Link>
            .
          </p>
        ) : (
          <dl className="flex flex-col gap-2">
            {contas.map((c) => (
              <Linha key={c.conta_id} rotulo={c.arquivada ? `${c.nome} (arquivada)` : c.nome} valor={c.saldo} />
            ))}
            <div className="mt-2 flex flex-col gap-2 border-t border-zinc-200 pt-3 dark:border-zinc-800">
              <Linha rotulo="Em contas" valor={totais.emContas} destaque />
              {contas.some((c) => c.tipo === "beneficio") && <Linha rotulo="Benefícios" valor={totais.beneficios} destaque />}
            </div>
          </dl>
        )}
      </Secao>

      <nav aria-label="Mês" className="flex items-center justify-between gap-3">
        <Link
          href={`/?mes=${mesVizinho(mes, -1)}`}
          aria-label="Mês anterior"
          className="rounded-md px-3 py-1 text-lg text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
        >
          ‹
        </Link>
        <span className="text-lg font-semibold first-letter:uppercase">{nome}</span>
        <Link
          href={`/?mes=${mesVizinho(mes, 1)}`}
          aria-label="Mês seguinte"
          className="rounded-md px-3 py-1 text-lg text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
        >
          ›
        </Link>
      </nav>

      <Secao
        titulo="Orçamento"
        descricao={
          <>
            {formatarValor(gastoDoMes)} gastos
            {orcado > 0 && ` de ${formatarValor(orcado)} orçados`}
            {previstoDoMes !== 0 && `, mais ${formatarValor(previstoDoMes)} previsto`}. O crédito conta no mês do
            vencimento da fatura.
          </>
        }
      >
        {linhas.length === 0 ? (
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Nenhuma categoria de gasto ainda. Cadastre em{" "}
            <Link href="/categorias" className="underline">
              Categorias
            </Link>
            .
          </p>
        ) : (
          <ul className="flex flex-col gap-4">
            {linhas.map((l) => {
              const barra = barraDoOrcamento(l);
              return (
                <li key={l.categoria_id ?? "sem-categoria"} className="flex flex-col gap-1.5">
                  <p className="break-words font-medium">{l.nome ?? "Sem categoria"}</p>
                  {barra && (
                    <div aria-hidden className="relative flex h-2 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
                      <div
                        className={barra.passou ? "bg-red-600" : "bg-zinc-700 dark:bg-zinc-300"}
                        style={{ width: `${barra.gasto}%` }}
                      />
                      <div className="bg-amber-300 dark:bg-amber-700" style={{ width: `${barra.previsto}%` }} />
                      {barra.limite < 100 && (
                        <div className="absolute inset-y-0 w-0.5 bg-zinc-950 dark:bg-white" style={{ left: `${barra.limite}%` }} />
                      )}
                    </div>
                  )}
                  <p
                    className={`text-sm ${
                      barra?.passou ? "text-red-700 dark:text-red-400" : "text-zinc-600 dark:text-zinc-400"
                    }`}
                  >
                    {textoDoOrcamento(l)}
                  </p>
                </li>
              );
            })}
          </ul>
        )}
      </Secao>

      <Secao titulo="Fluxo de caixa" descricao="Pela data em que o dinheiro entrou ou saiu. Transferências e ajustes ficam de fora.">
        <dl className="flex flex-col gap-2">
          <Linha rotulo="Entradas" valor={Number(caixa.entradas)} />
          {/* 0 - x, e não -x, para saída zero não virar "-R$ 0,00". */}
          <Linha rotulo="Saídas, com pagamento de fatura" valor={0 - Number(caixa.saidas)} />
          {Number(caixa.estornos) !== 0 && <Linha rotulo="Estornos" valor={Number(caixa.estornos)} />}
          <div className="mt-2 border-t border-zinc-200 pt-3 dark:border-zinc-800">
            <Linha rotulo="Resultado do mês" valor={Number(caixa.resultado)} destaque />
          </div>
        </dl>
      </Secao>

      <Secao titulo="Previstos" descricao="Contas fixas do mês ainda sem lançamento.">
        {previstas.length === 0 ? (
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            {mes > hoje.slice(0, 7)
              ? `As previstas de ${mesCurto(primeiroDia)} nascem no dia 1º.`
              : "Nenhuma prevista pendente neste mês."}
          </p>
        ) : (
          <>
            <ul className="flex flex-col divide-y divide-zinc-200 dark:divide-zinc-800">
              {previstas.map((p) => (
                <li key={p.id} className="flex items-start justify-between gap-3 py-2">
                  <div className="min-w-0">
                    <p className="break-words font-medium">
                      {nomeDaFixa.get(p.conta_fixa_id) ?? "Conta fixa"}
                      <span className="font-normal"> · {p.direcao === "saida" ? "saída" : "entrada"}</span>
                    </p>
                    <p
                      className={`text-sm ${
                        p.data < hoje ? "font-medium text-red-700 dark:text-red-400" : "text-zinc-600 dark:text-zinc-400"
                      }`}
                    >
                      {p.data < hoje ? `Venceu em ${diaEMes(p.data)} e não chegou` : `Vence em ${diaEMes(p.data)}`}
                    </p>
                  </div>
                  <p className="shrink-0 tabular-nums">{formatarValor(Number(p.valor))}</p>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-sm text-zinc-600 dark:text-zinc-400">
              {[aSair > 0 && `${formatarValor(aSair)} a sair`, aEntrar > 0 && `${formatarValor(aEntrar)} a entrar`]
                .filter(Boolean)
                .join(" · ")}
              .{" "}
              <Link href={`/contas-fixas?mes=${mes}`} className="underline">
                Confirmar em Contas fixas
              </Link>
            </p>
          </>
        )}
      </Secao>

      <Secao titulo="Faturas a pagar" descricao="Todas as que ainda não foram pagas, de qualquer mês.">
        {aPagar.length === 0 ? (
          <p className="text-sm text-zinc-600 dark:text-zinc-400">Nenhuma fatura a pagar.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-zinc-200 dark:divide-zinc-800">
            {aPagar.map((f) => {
              const vencida = f.vencimento < hoje;
              return (
                <li key={f.fatura_id} className="flex items-start justify-between gap-3 py-2">
                  <div className="min-w-0">
                    <Link href={`/faturas?mes=${f.mes_referencia.slice(0, 7)}`} className="break-words font-medium underline">
                      {f.cartao} · {nomeDoMes(f.mes_referencia.slice(0, 7))}
                    </Link>
                    <p
                      className={`text-sm ${
                        vencida ? "font-medium text-red-700 dark:text-red-400" : "text-zinc-600 dark:text-zinc-400"
                      }`}
                    >
                      {vencida ? `Venceu em ${diaEMes(f.vencimento)} e não foi paga` : `Vence em ${diaEMes(f.vencimento)}`}
                      {f.status === "fechada" && " · fechada"}
                    </p>
                  </div>
                  <p className="shrink-0 tabular-nums">{formatarValor(Number(f.total))}</p>
                </li>
              );
            })}
          </ul>
        )}
      </Secao>
    </>
  );
}
