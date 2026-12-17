import type { ReactNode } from "react";

export function TelaDeAcesso({
  titulo,
  descricao,
  children,
}: {
  titulo: string;
  descricao?: ReactNode;
  children: ReactNode;
}) {
  return (
    <main className="flex flex-1 items-center justify-center p-4">
      <section className="w-full max-w-sm rounded-lg border border-zinc-200 bg-white p-6 dark:border-zinc-800 dark:bg-zinc-950">
        <h1 className="text-xl font-semibold">{titulo}</h1>
        {descricao && <div className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">{descricao}</div>}
        <div className="mt-6">{children}</div>
      </section>
    </main>
  );
}
