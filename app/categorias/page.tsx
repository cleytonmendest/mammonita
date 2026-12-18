import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { exigirLoginCompleto } from "@/lib/acesso/sessao";
import { formatarValor } from "@/lib/contas/valor";
import { EditarCategoria, NovaCategoria } from "./formularios";

type Categoria = { id: string; nome: string; tipo: "gasto" | "entrada"; orcamento_mensal: number | null };

export default function PaginaCategorias() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-8 px-4 py-8">
      <header>
        <Link href="/" className="text-sm underline">
          Voltar ao início
        </Link>
        <h1 className="mt-3 text-2xl font-semibold">Categorias</h1>
        <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
          Gastos e entradas têm categorias separadas. O orçamento mensal vale só para gastos.
        </p>
      </header>
      <Suspense fallback={<p className="text-sm text-zinc-600 dark:text-zinc-400">Carregando…</p>}>
        <Lista />
      </Suspense>
    </main>
  );
}

function Secao({ titulo, descricao, children }: { titulo: string; descricao?: string; children: ReactNode }) {
  return (
    <section className="rounded-lg border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-950">
      <h2 className="text-lg font-semibold">{titulo}</h2>
      {descricao && <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">{descricao}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

async function Lista() {
  const { supabase } = await exigirLoginCompleto();
  const { data, error } = await supabase
    .from("categoria")
    .select("id, nome, tipo, orcamento_mensal")
    .order("nome")
    .returns<Categoria[]>();

  if (error) {
    return (
      <p role="alert" className="text-sm text-red-700 dark:text-red-400">
        Não deu para carregar as categorias. Atualize a página.
      </p>
    );
  }

  const gastos = data.filter((c) => c.tipo === "gasto");
  const entradas = data.filter((c) => c.tipo === "entrada");
  const orcado = gastos.reduce((soma, c) => soma + (c.orcamento_mensal ?? 0), 0);

  return (
    <>
      <Secao
        titulo="Gastos"
        descricao={gastos.some((c) => c.orcamento_mensal !== null) ? `Orçamento do mês somado: ${formatarValor(orcado)}` : undefined}
      >
        <Itens categorias={gastos} vazio="Nenhuma categoria de gasto ainda." />
      </Secao>

      <Secao titulo="Entradas">
        <Itens categorias={entradas} vazio="Nenhuma categoria de entrada ainda." />
      </Secao>

      <Secao titulo="Nova categoria">
        <NovaCategoria />
      </Secao>
    </>
  );
}

function Itens({ categorias, vazio }: { categorias: Categoria[]; vazio: string }) {
  if (categorias.length === 0) return <p className="text-sm text-zinc-600 dark:text-zinc-400">{vazio}</p>;
  return (
    <ul className="flex flex-col divide-y divide-zinc-200 dark:divide-zinc-800">
      {categorias.map((categoria) => (
        <li key={categoria.id} className="py-3">
          <EditarCategoria categoria={categoria}>
            <div className="min-w-0">
              <p className="break-words font-medium">{categoria.nome}</p>
              {categoria.tipo === "gasto" && (
                <p className="text-sm text-zinc-600 dark:text-zinc-400">
                  {categoria.orcamento_mensal === null
                    ? "Sem orçamento"
                    : `Orçamento de ${formatarValor(categoria.orcamento_mensal)} por mês`}
                </p>
              )}
            </div>
          </EditarCategoria>
        </li>
      ))}
    </ul>
  );
}
