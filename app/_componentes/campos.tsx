import { useSoLeitura } from "@/lib/app-instalavel/conexao";
import type { InputHTMLAttributes, SelectHTMLAttributes } from "react";

const estiloDoCampo =
  "rounded-md border border-zinc-300 bg-white px-3 py-2 text-base outline-none focus:border-zinc-900 focus:ring-2 focus:ring-zinc-900/20 dark:border-zinc-700 dark:bg-zinc-900 dark:focus:border-zinc-100";

export function Campo({
  rotulo,
  dica,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { rotulo: string; dica?: string }) {
  const id = props.id ?? props.name;
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-medium">
        {rotulo}
      </label>
      <input
        id={id}
        {...props}
        className={estiloDoCampo}
      />
      {dica && <p className="text-xs text-zinc-500">{dica}</p>}
    </div>
  );
}

export function Selecao({
  rotulo,
  dica,
  children,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement> & { rotulo: string; dica?: string }) {
  const id = props.id ?? props.name;
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-medium">
        {rotulo}
      </label>
      <select id={id} {...props} className={estiloDoCampo}>
        {children}
      </select>
      {dica && <p className="text-xs text-zinc-500">{dica}</p>}
    </div>
  );
}

export function Botao({ pendente, children }: { pendente: boolean; children: string }) {
  // Sem internet o botão fica desligado, mas não está esperando nada.
  const soLeitura = useSoLeitura();
  return (
    <button
      type="submit"
      disabled={pendente || soLeitura}
      className="w-full rounded-md bg-zinc-900 px-4 py-2 font-medium text-white disabled:opacity-60 dark:bg-zinc-100 dark:text-zinc-900"
    >
      {pendente && !soLeitura ? "Aguarde…" : children}
    </button>
  );
}

export function Erro({ mensagem }: { mensagem: string | null }) {
  if (!mensagem) return null;
  return (
    <p role="alert" className="text-sm text-red-700 dark:text-red-400">
      {mensagem}
    </p>
  );
}
