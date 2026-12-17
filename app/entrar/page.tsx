import { Suspense } from "react";
import { TelaDeAcesso } from "@/app/_componentes/tela-de-acesso";
import { FormularioEntrar } from "./formulario";

export default function PaginaEntrar({ searchParams }: PageProps<"/entrar">) {
  return (
    <TelaDeAcesso titulo="Entrar" descricao="Use o e-mail do seu convite e a sua senha.">
      <Suspense fallback={null}>
        <AvisoDoLink searchParams={searchParams} />
      </Suspense>
      <FormularioEntrar />
    </TelaDeAcesso>
  );
}

async function AvisoDoLink({ searchParams }: Pick<PageProps<"/entrar">, "searchParams">) {
  const { erro } = await searchParams;
  if (erro !== "link") return null;
  return (
    <p role="alert" className="mb-4 text-sm text-red-700 dark:text-red-400">
      O link do convite expirou ou já foi usado. Peça um convite novo.
    </p>
  );
}
