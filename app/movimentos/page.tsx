import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { exigirLoginCompleto } from "@/lib/acesso/sessao";
import { formatarValor } from "@/lib/contas/valor";
import { diaEMes, hojeEmSaoPaulo, lerMes, limitesDoMes, mesCurto, mesVizinho, nomeDoMes } from "@/lib/datas/mes";
import { EditarMovimento, NovoMovimento, type MovimentoEditavel } from "./formularios";

type Movimento = Omit<MovimentoEditavel, "tipo"> & {
  tipo: MovimentoEditavel["tipo"] | "saida" | "estorno";
  status: "prevista" | "realizada";
  despesa_id: string | null;
  fatura_id: string | null;
  conta_fixa_id: string | null;
  fatura: { mes_referencia: string; cartao_id: string } | null;
};
type Busca = Promise<{ mes?: string | string[] }>;

export default function PaginaMovimentos({ searchParams }: { searchParams: Busca }) {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-8 px-4 py-8">
      <header>
        <Link href="/" className="text-sm underline">
          Voltar ao início
        </Link>
        <h1 className="mt-3 text-2xl font-semibold">Movimentos</h1>
        <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
          O dinheiro entrando, saindo e mudando de conta. Entradas, transferências e ajustes se lançam aqui; a saída de
          uma despesa e o estorno nascem em Despesas.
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

const ROTULO_DO_TIPO: Record<Movimento["tipo"], string> = {
  entrada: "Entrada",
  saida: "Saída",
  transferencia: "Transferência",
  estorno: "Estorno",
  ajuste: "Ajuste",
};

async function Conteudo({ searchParams }: { searchParams: Busca }) {
  const { mes: pedido } = await searchParams;
  const { id, supabase } = await exigirLoginCompleto();
  const hoje = hojeEmSaoPaulo();
  const mes = lerMes(typeof pedido === "string" ? pedido : undefined, hoje);
  const { inicio, fim } = limitesDoMes(mes);

  const [movimentos, contas, categorias, perfil] = await Promise.all([
    supabase
      .from("movimento")
      .select(
        "id, tipo, valor, data, conta_id, conta_destino_id, categoria_id, descricao, motivo, status, despesa_id, fatura_id, conta_fixa_id, fatura(mes_referencia, cartao_id)",
      )
      .gte("data", inicio)
      .lt("data", fim)
      .order("data", { ascending: false })
      .order("criado_em", { ascending: false })
      .returns<Movimento[]>(),
    // Também as arquivadas, para dar nome aos movimentos antigos delas.
    supabase.from("conta").select("id, nome, tipo, arquivada").order("nome"),
    supabase.from("categoria").select("id, nome").eq("tipo", "entrada").order("nome"),
    supabase.from("usuario").select("conta_principal_id").eq("id", id).maybeSingle(),
  ]);

  if (movimentos.error || contas.error || categorias.error || perfil.error) {
    return (
      <p role="alert" className="text-sm text-red-700 dark:text-red-400">
        Não deu para carregar os movimentos. Atualize a página.
      </p>
    );
  }

  const nomeDaConta = new Map(contas.data.map((c) => [c.id, c.nome]));
  const nomeDaCategoria = new Map(categorias.data.map((c) => [c.id, c.nome]));
  // Cartão de crédito não tem saldo próprio: o dinheiro dele sai no pagamento da fatura.
  const comSaldo = contas.data.filter((c) => c.tipo !== "cartao" && !c.arquivada).map(({ id, nome }) => ({ id, nome }));
  const cadastros = {
    contas: comSaldo,
    categorias: categorias.data,
    principalId: perfil.data?.conta_principal_id ?? null,
    hoje,
  };

  // Saída e estorno se editam pela despesa, o pagamento pela fatura. A
  // entrada prevista de conta fixa se confirma em Contas fixas; confirmada,
  // edita-se aqui, sempre como entrada.
  function motivoSemEdicao(m: Movimento) {
    if (m.despesa_id) return m.tipo === "estorno" ? "Edite o estorno em Despesas" : "Edite em Despesas";
    if (m.fatura_id) return "Edite em Faturas";
    if (m.status === "prevista") return "Confirme em Contas fixas";
    return null;
  }

  function valorComSinal(m: Movimento) {
    const valor = Number(m.valor);
    if (m.tipo === "saida") return `− ${formatarValor(valor)}`;
    if (m.tipo === "entrada" || m.tipo === "estorno") return `+ ${formatarValor(valor)}`;
    if (m.tipo === "ajuste") return `${valor < 0 ? "−" : "+"} ${formatarValor(Math.abs(valor))}`;
    return formatarValor(valor);
  }

  function titulo(m: Movimento) {
    if (m.tipo === "transferencia") {
      return `${nomeDaConta.get(m.conta_id) ?? "conta"} → ${m.conta_destino_id ? (nomeDaConta.get(m.conta_destino_id) ?? "conta") : "conta"}`;
    }
    if (m.tipo === "ajuste") return m.motivo ?? "Ajuste";
    if (m.fatura) return `Fatura ${nomeDaConta.get(m.fatura.cartao_id) ?? "do cartão"} de ${mesCurto(m.fatura.mes_referencia)}`;
    return m.descricao ?? (m.categoria_id ? (nomeDaCategoria.get(m.categoria_id) ?? "Entrada") : "Sem descrição");
  }

  const realizados = movimentos.data.filter((m) => m.status === "realizada");
  const soma = (tipo: Movimento["tipo"]) =>
    realizados.filter((m) => m.tipo === tipo).reduce((total, m) => total + Number(m.valor), 0);
  const resumo = [
    `Entradas ${formatarValor(soma("entrada"))}`,
    `saídas ${formatarValor(soma("saida"))}`,
    soma("estorno") > 0 ? `estornos ${formatarValor(soma("estorno"))}` : null,
  ]
    .filter(Boolean)
    .join(", ");
  const dias = [...new Set(movimentos.data.map((m) => m.data))];

  return (
    <>
      <Secao titulo="Novo movimento">
        <NovoMovimento {...cadastros} />
      </Secao>

      <Secao
        titulo={
          <span className="flex items-center justify-between gap-3">
            <Link
              href={`/movimentos?mes=${mesVizinho(mes, -1)}`}
              aria-label="Mês anterior"
              className="rounded-md px-2 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
            >
              ‹
            </Link>
            <span className="first-letter:uppercase">{nomeDoMes(mes)}</span>
            <Link
              href={`/movimentos?mes=${mesVizinho(mes, 1)}`}
              aria-label="Mês seguinte"
              className="rounded-md px-2 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
            >
              ›
            </Link>
          </span>
        }
        descricao={
          realizados.length > 0
            ? `${resumo} neste mês. Transferências e ajustes só mudam o dinheiro de lugar ou corrigem o saldo.`
            : undefined
        }
      >
        {movimentos.data.length === 0 ? (
          <p className="text-sm text-zinc-600 dark:text-zinc-400">Nenhum movimento neste mês.</p>
        ) : (
          <div className="flex flex-col gap-5">
            {dias.map((dia) => (
              <div key={dia}>
                <h3 className="text-sm font-medium text-zinc-600 dark:text-zinc-400">{diaEMes(dia)}</h3>
                <ul className="mt-1 flex flex-col divide-y divide-zinc-200 dark:divide-zinc-800">
                  {movimentos.data
                    .filter((m) => m.data === dia)
                    .map((m) => {
                      const linha = (
                        <div className="min-w-0">
                          <p className="break-words font-medium">
                            {valorComSinal(m)}
                            <span className="font-normal"> · {titulo(m)}</span>
                          </p>
                          <p className="text-sm text-zinc-600 dark:text-zinc-400">
                            {[
                              ROTULO_DO_TIPO[m.tipo],
                              m.tipo === "transferencia" ? m.descricao : nomeDaConta.get(m.conta_id),
                              m.tipo === "entrada" && m.categoria_id ? nomeDaCategoria.get(m.categoria_id) : null,
                              m.tipo === "ajuste" ? m.descricao : null,
                              m.status === "prevista" ? "Prevista" : null,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </p>
                        </div>
                      );
                      const bloqueio = motivoSemEdicao(m);
                      return (
                        <li key={m.id} className="py-3">
                          {bloqueio || m.tipo === "saida" || m.tipo === "estorno" ? (
                            <div className="flex items-start justify-between gap-3">
                              {linha}
                              <span className="shrink-0 text-xs text-zinc-500">{bloqueio}</span>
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
    </>
  );
}
