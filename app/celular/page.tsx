import Link from "next/link";
import { Suspense } from "react";
import { TelaDeAcesso } from "@/app/_componentes/tela-de-acesso";
import { exigirLoginCompleto } from "@/lib/acesso/sessao";
import { Parear } from "./parear";
import { Revogar } from "./revogar";

const formato = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Sao_Paulo",
  dateStyle: "short",
  timeStyle: "short",
});

function quando(iso: string | null) {
  return iso ? formato.format(new Date(iso)) : "nunca";
}

export default function PaginaCelular() {
  return (
    <TelaDeAcesso
      titulo="Celular"
      descricao="O app Android captura as notificações dos bancos e manda para cá. Cada celular é pareado uma vez."
    >
      <Suspense fallback={<p className="text-sm text-zinc-600 dark:text-zinc-400">Carregando…</p>}>
        <Celulares />
      </Suspense>
      <Link href="/" className="mt-6 block text-center text-sm underline">
        Voltar ao início
      </Link>
    </TelaDeAcesso>
  );
}

async function Celulares() {
  const { supabase } = await exigirLoginCompleto();
  const { data: celulares, error } = await supabase
    .from("dispositivo")
    .select("id, nome, criado_em, ultimo_contato_em, revogado_em")
    .order("criado_em", { ascending: false });

  return (
    <div className="flex flex-col gap-6">
      {error ? (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">
          Não deu para carregar os celulares. Atualize a página.
        </p>
      ) : celulares.length === 0 ? (
        <p className="text-sm text-zinc-600 dark:text-zinc-400">Nenhum celular pareado ainda.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-zinc-200 dark:divide-zinc-800">
          {celulares.map((celular) => (
            <li key={celular.id} className="flex items-start justify-between gap-3 py-3 text-sm">
              <div>
                <p className="font-medium">{celular.nome}</p>
                <p className="text-zinc-600 dark:text-zinc-400">
                  {celular.revogado_em
                    ? `Revogado em ${quando(celular.revogado_em)}`
                    : `Último contato: ${quando(celular.ultimo_contato_em)}`}
                </p>
              </div>
              {!celular.revogado_em && <Revogar id={celular.id} nome={celular.nome} />}
            </li>
          ))}
        </ul>
      )}
      <Parear />
    </div>
  );
}
