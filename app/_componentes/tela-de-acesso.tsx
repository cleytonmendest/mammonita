import Image from "next/image";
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
      <section className="w-full max-w-sm rounded-3xl border border-black/5 bg-card p-6 dark:border-transparent">
        <Image src="/icones/192.png" alt="" width={40} height={40} className="mb-5 rounded-xl" />
        <h1 className="text-xl font-semibold tracking-tight">{titulo}</h1>
        {descricao && <div className="mt-2 text-sm text-muted-foreground">{descricao}</div>}
        <div className="mt-6">{children}</div>
      </section>
    </main>
  );
}
