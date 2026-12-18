import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { exigirLoginCompleto } from "@/lib/acesso/sessao";
import { formatarValor } from "@/lib/contas/valor";
import type { Direcao } from "@/lib/contas-fixas/ler";
import { diaEMes, hojeEmSaoPaulo, lerMes, mesCurto, mesVizinho, nomeDoMes } from "@/lib/datas/mes";
import { rotuloDaForma, type Forma, type TipoDeConta } from "@/lib/despesas/formas";
import {
  ConfirmarEntrada,
  ConfirmarSaida,
  EditarContaFixa,
  NovaContaFixa,
  type ContaFixaEditavel,
} from "./formularios";

type ContaFixa = ContaFixaEditavel;
type Despesa = {
  id: string;
  valor: number;
  data_compra: string;
  forma: Forma;
  conta_id: string | null;
  categoria_id: string | null;
  descricao: string | null;
  estabelecimento: string | null;
  status: "prevista" | "a_pagar" | "na_fatura" | "paga";
  conta_fixa_id: string;
};
type Movimento = {
  id: string;
  valor: number;
  data: string;
  conta_id: string;
  categoria_id: string | null;
  descricao: string | null;
  status: "prevista" | "realizada";
  conta_fixa_id: string;
};
type Atrasada = { conta_fixa_id: string; mes_conta_fixa: string; vencimento: string };
type Busca = Promise<{ mes?: string | string[] }>;

export default function PaginaContasFixas({ searchParams }: { searchParams: Busca }) {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-8 px-4 py-8">
      <header>
        <Link href="/" className="text-sm underline">
          Voltar ao início
        </Link>
        <h1 className="mt-3 text-2xl font-semibold">Contas fixas</h1>
        <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
          Compromissos que se repetem todo mês, de saída (aluguel, escola) ou de entrada (salário, benefício). Cada mês
          nasce uma prevista, que vira o lançamento real quando você confirma.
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

const ERRO = (
  <p role="alert" className="text-sm text-red-700 dark:text-red-400">
    Não deu para carregar as contas fixas. Atualize a página.
  </p>
);

async function Conteudo({ searchParams }: { searchParams: Busca }) {
  const { mes: pedido } = await searchParams;
  const { id, supabase } = await exigirLoginCompleto();
  const hoje = hojeEmSaoPaulo();
  const mes = lerMes(typeof pedido === "string" ? pedido : undefined, hoje);
  const primeiroDia = `${mes}-01`;

  const [fixas, despesas, movimentos, despesasAtrasadas, entradasAtrasadas, contas, categorias, perfil] =
    await Promise.all([
      supabase
        .from("conta_fixa")
        .select("id, nome, direcao, valor_estimado, dia_vencimento, categoria_id, forma, conta_id, ativa")
        .order("nome")
        .returns<ContaFixa[]>(),
      supabase
        .from("despesa")
        .select("id, valor, data_compra, forma, conta_id, categoria_id, descricao, estabelecimento, status, conta_fixa_id")
        .eq("mes_conta_fixa", primeiroDia)
        .returns<Despesa[]>(),
      supabase
        .from("movimento")
        .select("id, valor, data, conta_id, categoria_id, descricao, status, conta_fixa_id")
        .eq("mes_conta_fixa", primeiroDia)
        .returns<Movimento[]>(),
      // O alerta da regra 20: prevista que passou do vencimento, de qualquer mês.
      supabase
        .from("despesa")
        .select("conta_fixa_id, mes_conta_fixa, vencimento:data_compra")
        .eq("status", "prevista")
        .lt("data_compra", hoje)
        .returns<Atrasada[]>(),
      supabase
        .from("movimento")
        .select("conta_fixa_id, mes_conta_fixa, vencimento:data")
        .eq("status", "prevista")
        .lt("data", hoje)
        .returns<Atrasada[]>(),
      // Também as arquivadas, para dar nome aos lançamentos antigos.
      supabase.from("conta").select("id, nome, tipo, arquivada").order("nome"),
      supabase.from("categoria").select("id, nome, tipo").order("nome"),
      supabase.from("usuario").select("conta_principal_id").eq("id", id).maybeSingle(),
    ]);
  if (
    fixas.error ||
    despesas.error ||
    movimentos.error ||
    despesasAtrasadas.error ||
    entradasAtrasadas.error ||
    contas.error ||
    categorias.error ||
    perfil.error
  ) {
    return ERRO;
  }

  const fixa = new Map(fixas.data.map((f) => [f.id, f]));
  const nomeDaConta = new Map(contas.data.map((c) => [c.id, c.nome]));
  const nomeDaCategoria = new Map(categorias.data.map((c) => [c.id, c.nome]));
  const abertas = contas.data
    .filter((c) => !c.arquivada)
    .map(({ id, nome, tipo }) => ({ id, nome, tipo: tipo as TipoDeConta }));
  const principalId = perfil.data?.conta_principal_id ?? null;
  const principal = principalId ? { id: principalId, nome: nomeDaConta.get(principalId) ?? "conta principal" } : null;
  const gastos = categorias.data.filter((c) => c.tipo === "gasto").map(({ id, nome }) => ({ id, nome }));
  const entradas = categorias.data.filter((c) => c.tipo === "entrada").map(({ id, nome }) => ({ id, nome }));
  const cadastrosDaDespesa = { contas: abertas, categorias: gastos, principal, hoje };
  const cadastrosDoMovimento = {
    contas: abertas.filter((c) => c.tipo !== "cartao").map(({ id, nome }) => ({ id, nome })),
    categorias: entradas,
    principalId,
    hoje,
  };
  const cadastrosDaContaFixa = { contas: abertas, gastos, entradas, principal };

  const atrasadas = [...despesasAtrasadas.data, ...entradasAtrasadas.data].sort((a, b) =>
    a.vencimento.localeCompare(b.vencimento),
  );

  // Os lançamentos das contas fixas neste mês, pela data.
  const doMes = [
    ...despesas.data.map((d) => ({ tipo: "saida" as const, data: d.data_compra, despesa: d })),
    ...movimentos.data.map((m) => ({ tipo: "entrada" as const, data: m.data, movimento: m })),
  ].sort((a, b) => a.data.localeCompare(b.data));
  const comLancamento = new Set([...despesas.data, ...movimentos.data].map((l) => l.conta_fixa_id));
  const semLancamento = fixas.data.filter((f) => f.ativa && !comLancamento.has(f.id));
  const mesAtual = hoje.slice(0, 7);

  function prazo(vencimento: string) {
    return vencimento < hoje ? (
      <span className="font-medium text-red-700 dark:text-red-400">Venceu em {diaEMes(vencimento)} e não chegou</span>
    ) : (
      <span>Vence em {diaEMes(vencimento)}</span>
    );
  }

  function linha(valor: number, nome: string, detalhes: ReactNode, prevista: boolean) {
    return (
      <div className="min-w-0">
        <p className="break-words font-medium">
          {formatarValor(Number(valor))}
          <span className="font-normal"> · {nome}</span>
        </p>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          {prevista && "Prevista · "}
          {detalhes}
        </p>
      </div>
    );
  }

  function saida(d: Despesa) {
    const f = fixa.get(d.conta_fixa_id);
    const nome = f?.nome ?? d.descricao ?? "Conta fixa";
    if (d.status === "prevista") {
      return (
        <ConfirmarSaida
          despesa={{ ...d, valor: Number(d.valor), pago_em: null }}
          contaFixaId={d.conta_fixa_id}
          mes={primeiroDia}
          {...cadastrosDaDespesa}
        >
          {linha(d.valor, nome, prazo(d.data_compra), true)}
        </ConfirmarSaida>
      );
    }
    const situacao = d.status === "a_pagar" ? "a pagar" : d.status === "na_fatura" ? "na fatura" : "paga";
    return (
      <div className="flex items-start justify-between gap-3">
        {linha(
          d.valor,
          nome,
          [
            `Confirmada em ${diaEMes(d.data_compra)}`,
            rotuloDaForma(d.forma),
            d.conta_id ? nomeDaConta.get(d.conta_id) : null,
            situacao,
          ]
            .filter(Boolean)
            .join(" · "),
          false,
        )}
        <Link href={`/despesas?mes=${d.data_compra.slice(0, 7)}`} className="shrink-0 text-xs text-zinc-500 underline">
          Edite em Despesas
        </Link>
      </div>
    );
  }

  function entrada(m: Movimento) {
    const f = fixa.get(m.conta_fixa_id);
    const nome = f?.nome ?? m.descricao ?? "Conta fixa";
    if (m.status === "prevista") {
      // Conta fixa sem conta segue a principal do momento (regra 12).
      const conta = f?.conta_id ?? principalId ?? m.conta_id;
      return (
        <ConfirmarEntrada
          movimento={{
            id: m.id,
            tipo: "entrada",
            valor: Number(m.valor),
            data: m.data,
            conta_id: conta,
            conta_destino_id: null,
            categoria_id: m.categoria_id,
            descricao: m.descricao,
            motivo: null,
          }}
          contaFixaId={m.conta_fixa_id}
          mes={primeiroDia}
          {...cadastrosDoMovimento}
        >
          {linha(m.valor, nome, prazo(m.data), true)}
        </ConfirmarEntrada>
      );
    }
    return (
      <div className="flex items-start justify-between gap-3">
        {linha(
          m.valor,
          nome,
          [`Recebida em ${diaEMes(m.data)}`, nomeDaConta.get(m.conta_id)].filter(Boolean).join(" · "),
          false,
        )}
        <Link href={`/movimentos?mes=${m.data.slice(0, 7)}`} className="shrink-0 text-xs text-zinc-500 underline">
          Edite em Movimentos
        </Link>
      </div>
    );
  }

  function resumoDaFixa(f: ContaFixa) {
    const conta = f.conta_id ? nomeDaConta.get(f.conta_id) : "conta principal";
    return (
      <div className="min-w-0">
        <p className="break-words font-medium">
          {f.nome}
          <span className="font-normal"> · {formatarValor(Number(f.valor_estimado))}</span>
        </p>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          {[
            f.direcao === "saida" ? "Saída" : "Entrada",
            `todo dia ${f.dia_vencimento}`,
            f.direcao === "saida" ? rotuloDaForma(f.forma) : null,
            conta,
            nomeDaCategoria.get(f.categoria_id),
            f.ativa ? null : "Desativada",
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </div>
    );
  }

  return (
    <>
      {atrasadas.length > 0 && (
        <div
          role="status"
          className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100"
        >
          <p className="font-medium">
            {atrasadas.length === 1 ? "Uma conta fixa venceu" : `${atrasadas.length} contas fixas venceram`} sem
            lançamento:
          </p>
          <ul className="mt-1 flex flex-col gap-0.5">
            {atrasadas.map((a) => (
              <li key={`${a.conta_fixa_id}-${a.mes_conta_fixa}`}>
                <Link href={`/contas-fixas?mes=${a.mes_conta_fixa.slice(0, 7)}`} className="underline">
                  {fixa.get(a.conta_fixa_id)?.nome ?? "Conta fixa"}, venceu em {diaEMes(a.vencimento)}
                </Link>
              </li>
            ))}
          </ul>
          <p className="mt-2">Confirme quando chegar, ou dispense se não vai ter neste mês.</p>
        </div>
      )}

      <Secao
        titulo={
          <span className="flex items-center justify-between gap-3">
            <Link
              href={`/contas-fixas?mes=${mesVizinho(mes, -1)}`}
              aria-label="Mês anterior"
              className="rounded-md px-2 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
            >
              ‹
            </Link>
            <span className="first-letter:uppercase">{nomeDoMes(mes)}</span>
            <Link
              href={`/contas-fixas?mes=${mesVizinho(mes, 1)}`}
              aria-label="Mês seguinte"
              className="rounded-md px-2 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
            >
              ›
            </Link>
          </span>
        }
        descricao={
          doMes.length > 0
            ? "Confirme cada prevista com o valor e a data reais: ela vira a despesa ou a entrada de verdade."
            : undefined
        }
      >
        {doMes.length === 0 ? (
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            {mes > mesAtual
              ? `As previstas de ${mesCurto(primeiroDia)} nascem no dia 1º.`
              : "Nenhuma prevista ou lançamento de conta fixa neste mês."}
          </p>
        ) : (
          <ul className="flex flex-col divide-y divide-zinc-200 dark:divide-zinc-800">
            {doMes.map((l) => (
              <li key={l.tipo === "saida" ? l.despesa.id : l.movimento.id} className="py-3">
                {l.tipo === "saida" ? saida(l.despesa) : entrada(l.movimento)}
              </li>
            ))}
          </ul>
        )}
        {mes <= mesAtual && doMes.length > 0 && semLancamento.length > 0 && (
          <p className="mt-3 text-sm text-zinc-600 dark:text-zinc-400">
            Sem prevista neste mês: {semLancamento.map((f) => f.nome).join(", ")}. Foi dispensada, ou a conta fixa
            começou depois.
          </p>
        )}
      </Secao>

      <Secao titulo="Nova conta fixa">
        <NovaContaFixa {...cadastrosDaContaFixa} />
      </Secao>

      <Secao titulo="Suas contas fixas">
        {fixas.data.length === 0 ? (
          <p className="text-sm text-zinc-600 dark:text-zinc-400">Nenhuma conta fixa ainda.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-zinc-200 dark:divide-zinc-800">
            {fixas.data.map((f) => (
              <li key={f.id} className="py-3">
                <EditarContaFixa
                  contaFixa={{ ...f, valor_estimado: Number(f.valor_estimado), direcao: f.direcao as Direcao }}
                  {...cadastrosDaContaFixa}
                >
                  {resumoDaFixa(f)}
                </EditarContaFixa>
              </li>
            ))}
          </ul>
        )}
      </Secao>
    </>
  );
}
