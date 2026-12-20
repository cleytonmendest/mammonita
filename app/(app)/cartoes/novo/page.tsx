import { Suspense } from "react";
import { Falha, Pagina, Secao, Vazio } from "@/app/_componentes/blocos";
import type { CorUsada } from "@/app/_componentes/campo-de-cor";
import { Voltar } from "@/app/_componentes/voltar";
import { exigirLoginCompleto } from "@/lib/acesso/sessao";
import { FormularioDoCartao } from "../formularios";

export default function NovoCartao() {
  return (
    <Pagina
      titulo="Novo cartão"
      descricao="Cartão de crédito. O fechamento e o vencimento decidem em que fatura cai cada compra."
      acoes={<Voltar href="/cartoes" rotulo="Cartões" />}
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
  const [instituicoes, correntes, cartoes] = await Promise.all([
    supabase.from("instituicao").select("id, nome").order("nome"),
    supabase.from("conta").select("id, nome").eq("tipo", "corrente").eq("arquivada", false).order("nome"),
    supabase.from("cartao").select("nome, cor").returns<CorUsada[]>(),
  ]);
  if (instituicoes.error || correntes.error || cartoes.error) {
    return <Falha>Não deu para carregar o cadastro. Atualize a página.</Falha>;
  }
  return <FormularioDoCartao instituicoes={instituicoes.data} correntes={correntes.data} usadas={cartoes.data} />;
}
