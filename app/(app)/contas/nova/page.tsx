import { Suspense } from "react";
import { Falha, Pagina, Secao, Vazio } from "@/app/_componentes/blocos";
import { Voltar } from "@/app/_componentes/voltar";
import { exigirLoginCompleto } from "@/lib/acesso/sessao";
import type { Cor } from "@/lib/cores";
import { FormularioDaConta } from "../formularios";

type OutraConta = { nome: string; cor: Cor; instituicao_id: string | null; finais: string[]; arquivada: boolean };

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
  const [instituicoes, contas] = await Promise.all([
    supabase.from("instituicao").select("id, nome").order("nome"),
    supabase.from("conta").select("nome, cor, instituicao_id, finais, arquivada").returns<OutraConta[]>(),
  ]);
  if (instituicoes.error || contas.error) return <Falha>Não deu para carregar as instituições. Atualize a página.</Falha>;
  return (
    <FormularioDaConta
      instituicoes={instituicoes.data}
      usadas={contas.data}
      finaisDasOutras={contas.data.filter((c) => !c.arquivada)}
    />
  );
}
