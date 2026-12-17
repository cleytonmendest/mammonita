import { TelaDeAcesso } from "@/app/_componentes/tela-de-acesso";
import { CadastroDoAutenticador } from "./cadastro";

export default function PaginaCadastrarAutenticador() {
  return (
    <TelaDeAcesso
      titulo="Cadastrar app autenticador"
      descricao="O Mammonita pede um código do app autenticador a cada login. Funciona com Google Authenticator, Microsoft Authenticator, 1Password e outros."
    >
      <CadastroDoAutenticador />
    </TelaDeAcesso>
  );
}
