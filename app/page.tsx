import Link from "next/link";
import { Suspense } from "react";
import { exigirLoginCompleto } from "@/lib/acesso/sessao";
import { hojeEmSaoPaulo } from "@/lib/datas/mes";

export default function Inicio() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
      <h1 className="text-2xl font-semibold">Mammonita</h1>
      <Suspense fallback={<p className="text-zinc-600 dark:text-zinc-400">Carregando…</p>}>
        <Saudacao />
      </Suspense>
    </main>
  );
}

async function Saudacao() {
  const { id, supabase } = await exigirLoginCompleto();
  const hoje = hojeEmSaoPaulo();
  // O alerta da regra 20: prevista de conta fixa que passou do vencimento.
  const [{ data }, saidas, entradas] = await Promise.all([
    supabase.from("usuario").select("nome").eq("id", id).maybeSingle(),
    supabase.from("despesa").select("id", { count: "exact", head: true }).eq("status", "prevista").lt("data_compra", hoje),
    supabase.from("movimento").select("id", { count: "exact", head: true }).eq("status", "prevista").lt("data", hoje),
  ]);
  const atrasadas = (saidas.count ?? 0) + (entradas.count ?? 0);

  return (
    <>
      <p>Olá, {data?.nome ?? "você"}. O app ainda está em construção.</p>
      {atrasadas > 0 && (
        <Link
          href="/contas-fixas"
          className="rounded-md border border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100"
        >
          {atrasadas === 1 ? "Uma conta fixa venceu" : `${atrasadas} contas fixas venceram`} sem lançamento. Confira.
        </Link>
      )}
      <Link href="/despesas" className="text-sm underline">
        Despesas
      </Link>
      <Link href="/movimentos" className="text-sm underline">
        Movimentos
      </Link>
      <Link href="/faturas" className="text-sm underline">
        Faturas
      </Link>
      <Link href="/contas-fixas" className="text-sm underline">
        Contas fixas
      </Link>
      <Link href="/contas" className="text-sm underline">
        Contas e cartões
      </Link>
      <Link href="/categorias" className="text-sm underline">
        Categorias
      </Link>
      <Link href="/celular" className="text-sm underline">
        Celular
      </Link>
      <Link href="/mfa/cadastrar" className="text-sm underline">
        Cadastrar outro autenticador
      </Link>
      <form action="/sair" method="post">
        <button type="submit" className="rounded-md border border-zinc-300 px-4 py-2 text-sm dark:border-zinc-700">
          Sair
        </button>
      </form>
    </>
  );
}
