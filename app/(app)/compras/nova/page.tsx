import { Suspense } from "react";
import { Falha, Pagina, Secao, Vazio } from "@/app/_componentes/blocos";
import { Voltar } from "@/app/_componentes/voltar";
import { exigirLoginCompleto } from "@/lib/acesso/sessao";
import { FormularioDaCompra } from "../formularios";

export default function NovaCompra() {
  return (
    <Pagina
      titulo="Novo item"
      descricao="O que você quer comprar e quanto custa. A lista mostra em que mês cabe, à vista ou parcelado."
      acoes={<Voltar href="/compras" rotulo="Compras" />}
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
  const [categorias, metas] = await Promise.all([
    supabase.from("categoria").select("id, nome").eq("tipo", "gasto").order("nome"),
    supabase.from("meta").select("id, nome").is("concluida_em", null).order("nome"),
  ]);
  if (categorias.error || metas.error) {
    return <Falha>Não deu para carregar as categorias e as metas. Atualize a página.</Falha>;
  }
  return <FormularioDaCompra categorias={categorias.data} metas={metas.data} />;
}
