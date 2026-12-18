import Link from "next/link";
import { Suspense } from "react";
import { exigirLoginCompleto } from "@/lib/acesso/sessao";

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
  const { data } = await supabase.from("usuario").select("nome").eq("id", id).maybeSingle();

  return (
    <>
      <p>Olá, {data?.nome ?? "você"}. O app ainda está em construção.</p>
      <Link href="/despesas" className="text-sm underline">
        Despesas
      </Link>
      <Link href="/movimentos" className="text-sm underline">
        Movimentos
      </Link>
      <Link href="/faturas" className="text-sm underline">
        Faturas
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
