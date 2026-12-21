import { Pagina, Secao } from "@/app/_componentes/blocos";
import { Voltar } from "@/app/_componentes/voltar";
import { FormularioDaMeta } from "../formularios";

export default function NovaMeta() {
  return (
    <Pagina
      titulo="Nova meta"
      descricao="Quanto você quer juntar e, se quiser, até quando. O dinheiro entra na meta quando você guarda."
      acoes={<Voltar href="/metas" rotulo="Metas" />}
    >
      <Secao className="max-w-xl">
        <FormularioDaMeta />
      </Secao>
    </Pagina>
  );
}
