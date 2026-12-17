import { TelaDeAcesso } from "@/app/_componentes/tela-de-acesso";
import { FormularioSenha } from "./formulario";

export default function PaginaDefinirSenha() {
  return (
    <TelaDeAcesso titulo="Criar senha" descricao="Depois da senha, você cadastra o app autenticador.">
      <FormularioSenha />
    </TelaDeAcesso>
  );
}
