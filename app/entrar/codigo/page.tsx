import { TelaDeAcesso } from "@/app/_componentes/tela-de-acesso";
import { FormularioCodigo } from "./formulario";

export default function PaginaCodigo() {
  return (
    <TelaDeAcesso
      titulo="Código do autenticador"
      descricao="Abra o app autenticador no celular e digite o código de 6 números do Mammonita."
    >
      <FormularioCodigo />
      <form action="/sair" method="post" className="mt-4 text-center">
        <button type="submit" className="text-sm text-zinc-600 underline dark:text-zinc-400">
          Entrar com outra conta
        </button>
      </form>
    </TelaDeAcesso>
  );
}
