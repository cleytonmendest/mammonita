import { Tag } from "lucide-react";
import { Suspense } from "react";
import { Marcador, Pagina, Secao, TOM_DA_COR } from "@/app/_componentes/blocos";
import { exigirLoginCompleto } from "@/lib/acesso/sessao";
import { formatarValor } from "@/lib/contas/valor";
import type { Cor } from "@/lib/cores";
import { EditarCategoria } from "./formularios";

type Categoria = { id: string; nome: string; tipo: "gasto" | "entrada"; orcamento_mensal: number | null; cor: Cor };

export default function PaginaCategorias() {
  return (
    <Pagina
      titulo="Categorias"
      descricao="Gastos e entradas têm categorias separadas. O orçamento mensal vale só para gastos. Cada categoria guarda a sua cor, que não muda quando outra entra, sai ou muda de nome."
    >
      <Suspense fallback={<p className="text-sm text-muted-foreground">Carregando…</p>}>
        <Lista />
      </Suspense>
    </Pagina>
  );
}

async function Lista() {
  const { supabase } = await exigirLoginCompleto();
  const { data, error } = await supabase
    .from("categoria")
    .select("id, nome, tipo, orcamento_mensal, cor")
    .order("nome")
    .returns<Categoria[]>();

  if (error) {
    return (
      <p role="alert" className="text-sm text-destructive">
        Não deu para carregar as categorias. Atualize a página.
      </p>
    );
  }

  const gastos = data.filter((c) => c.tipo === "gasto");
  const entradas = data.filter((c) => c.tipo === "entrada");
  const orcado = gastos.reduce((soma, c) => soma + (c.orcamento_mensal ?? 0), 0);

  return (
    <>
      <Secao
        titulo="Gastos"
        descricao={gastos.some((c) => c.orcamento_mensal !== null) ? `Orçamento do mês somado: ${formatarValor(orcado)}` : undefined}
      >
        <Itens categorias={gastos} vazio="Nenhuma categoria de gasto ainda." />
      </Secao>

      <Secao titulo="Entradas">
        <Itens categorias={entradas} vazio="Nenhuma categoria de entrada ainda." />
      </Secao>
    </>
  );
}

function Itens({ categorias, vazio }: { categorias: Categoria[]; vazio: string }) {
  if (categorias.length === 0) return <p className="text-sm text-muted-foreground">{vazio}</p>;
  return (
    <ul className="flex flex-col divide-y divide-border">
      {categorias.map((categoria) => (
        <li key={categoria.id} className="py-3">
          <EditarCategoria
            categoria={categoria}
            usadas={categorias.filter((c) => c.id !== categoria.id).map(({ nome, cor }) => ({ nome, cor }))}
          >
            <div className="flex min-w-0 items-center gap-3">
              <Marcador icone={Tag} tom={TOM_DA_COR[categoria.cor]} />
              <div className="min-w-0">
                <p className="break-words font-medium">{categoria.nome}</p>
                {categoria.tipo === "gasto" && (
                  <p className="text-sm text-muted-foreground">
                    {categoria.orcamento_mensal === null
                      ? "Sem orçamento"
                      : `Orçamento de ${formatarValor(categoria.orcamento_mensal)} por mês`}
                  </p>
                )}
              </div>
            </div>
          </EditarCategoria>
        </li>
      ))}
    </ul>
  );
}
