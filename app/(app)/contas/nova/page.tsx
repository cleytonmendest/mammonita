import { Suspense } from "react";
import { Falha, Pagina, Secao, Vazio } from "@/app/_componentes/blocos";
import { Voltar } from "@/app/_componentes/voltar";
import { exigirLoginCompleto } from "@/lib/acesso/sessao";
import { FormularioDaConta } from "../formularios";

export default function NovaConta() {
  return (
    <Pagina
      titulo="Nova conta"
      descricao="Conta corrente, poupança ou dinheiro em espécie. Cartão de crédito fica em Cartões."
      acoes={<Voltar href="/contas" rotulo="Contas" />}
    >
      <Secao className="max-w-xl">
        <Suspense fallback={<Vazio>Carregando…</Vazio>}>
          <Formulario />
        </Suspense>
      </Secao>
    </Pagina>
  );
}

async function Formulario() {
  const { supabase } = await exigirLoginCompleto();
  const instituicoes = await supabase.from("instituicao").select("id, nome").order("nome");
  if (instituicoes.error) return <Falha>Não deu para carregar as instituições. Atualize a página.</Falha>;
  return <FormularioDaConta instituicoes={instituicoes.data} />;
}
