import Link from "next/link";
import { Plus } from "lucide-react";
import { Suspense } from "react";
import { Falha, Pagina, Secao, Vazio } from "@/app/_componentes/blocos";
import { buttonVariants } from "@/components/ui/button";
import { exigirLoginCompleto } from "@/lib/acesso/sessao";
import { sobraDepoisDaLista } from "@/lib/compras/encaixe";
import {
  detalheDoComprado,
  detalheDoItem,
  lerListaDeCompras,
  linhasDoItem,
} from "@/lib/compras/lista";
import { formatarValor } from "@/lib/contas/valor";
import { diaEMes, hojeEmSaoPaulo, nomeDoMes } from "@/lib/datas/mes";
import { textoDaBase } from "@/lib/painel/dia-a-dia";
import { cn } from "@/lib/utils";
import { ItemComprado, ItemDaCompra, type CadastrosDaCompra } from "./formularios";

// Quantos dias para trás o "Comprei" procura o lançamento da compra.
const DIAS_DO_COMPREI = 90;

type Lancamento = {
  id: string;
  data: string;
  valor: number;
  descricao: string | null;
  estabelecimento: string | null;
  num_parcelas: number | null;
};

const nomeDoLancamento = (l: Pick<Lancamento, "descricao" | "estabelecimento">) =>
  l.estabelecimento ?? l.descricao ?? "Despesa sem descrição";

export default function PaginaCompras() {
  return (
    <Pagina
      titulo="Compras planejadas"
      descricao="O que você quer comprar e em que mês cabe. A conta usa as entradas fixas, as faturas e as contas fixas dos próximos meses, menos o gasto esperado do dia a dia. Não muda o painel nem os Próximos meses."
      acoes={
        <Link href="/compras/nova" className={cn(buttonVariants(), "h-10 rounded-full px-4")}>
          <Plus aria-hidden />
          Novo item
        </Link>
      }
    >
      <Suspense fallback={<Vazio>Carregando…</Vazio>}>
        <Conteudo />
      </Suspense>
    </Pagina>
  );
}

function diasAtras(hoje: string, dias: number) {
  const data = new Date(`${hoje}T12:00:00Z`);
  data.setUTCDate(data.getUTCDate() - dias);
  return data.toISOString().slice(0, 10);
}

async function Conteudo() {
  const { supabase } = await exigirLoginCompleto();
  const hoje = hojeEmSaoPaulo();
  const [lista, categorias, metas, recentes] = await Promise.all([
    lerListaDeCompras(supabase, hoje),
    supabase.from("categoria").select("id, nome").eq("tipo", "gasto").order("nome"),
    supabase.from("meta").select("id, nome").is("concluida_em", null).order("nome"),
    supabase
      .from("movimento")
      .select("id, data, valor, descricao, estabelecimento, num_parcelas")
      .eq("tipo", "saida")
      .neq("status", "prevista")
      .or("numero_parcela.is.null,numero_parcela.eq.1")
      .gte("data", diasAtras(hoje, DIAS_DO_COMPREI))
      .order("data", { ascending: false })
      .order("criado_em", { ascending: false })
      .returns<Lancamento[]>(),
  ]);
  if (!lista || categorias.error || metas.error || recentes.error) {
    return <Falha>Não deu para carregar a lista de compras. Atualize a página.</Falha>;
  }

  const ligados = lista.comprados.map((c) => c.movimento_id).filter((id): id is string => id !== null);
  const doComprado = ligados.length
    ? await supabase.from("movimento").select("id, descricao, estabelecimento").in("id", ligados)
    : { data: [], error: null };
  if (doComprado.error) return <Falha>Não deu para carregar a lista de compras. Atualize a página.</Falha>;
  const nomeDoLigado = new Map(
    (doComprado.data as Pick<Lancamento, "id" | "descricao" | "estabelecimento">[]).map((l) => [l.id, nomeDoLancamento(l)]),
  );

  const nomeDaCategoria = new Map(categorias.data.map((c) => [c.id, c.nome]));
  const cadastros: CadastrosDaCompra = {
    categorias: categorias.data,
    metas: metas.data,
    lancamentos: recentes.data
      .filter((l) => !ligados.includes(l.id))
      .map((l) => ({
        id: l.id,
        rotulo: `${diaEMes(l.data)} · ${nomeDoLancamento(l)} · ${formatarValor(Number(l.valor))}${l.num_parcelas ? ` (1 de ${l.num_parcelas})` : ""}`,
      })),
    hoje,
  };

  if (lista.encaixes.length === 0 && lista.comprados.length === 0) {
    return (
      <Secao>
        <div className="flex flex-col items-start gap-3">
          <Vazio>
            Nenhum item ainda. Ponha na lista o que você quer comprar, com o preço, e a conta mostra em que mês cabe, à vista ou
            parcelado.
          </Vazio>
          <Link href="/compras/nova" className={cn(buttonVariants({ variant: "outline" }), "h-10 rounded-full px-4")}>
            Pôr o primeiro item
          </Link>
        </div>
      </Secao>
    );
  }

  const ultimoMes = lista.sobras[lista.sobras.length - 1].mes;
  const naLista = lista.encaixes.reduce((total, e) => total + e.item.preco, 0);
  const cabem = lista.encaixes.filter((e) => e.tipo !== "nao_cabe").length;
  const depois = sobraDepoisDaLista(lista.sobras, lista.encaixes);

  return (
    <>
      <Secao>
        <div className="flex flex-wrap items-end gap-x-10 gap-y-4">
          <div>
            <p className="text-sm text-muted-foreground">Na lista</p>
            <p className="text-4xl font-semibold tracking-tight tabular-nums">{formatarValor(naLista)}</p>
            <p className="text-xs text-muted-foreground">Somando o preço à vista</p>
          </div>
          <div>
            <p className="text-sm text-muted-foreground">Cabem até {nomeDoMes(ultimoMes)}</p>
            <p className="text-xl font-medium tabular-nums">
              {cabem} de {lista.encaixes.length}
            </p>
          </div>
        </div>
        <p className="mt-4 text-sm text-muted-foreground">{textoDaBase(lista.base)}</p>
      </Secao>

      {lista.encaixes.length > 0 && (
        <Secao
          titulo="A comprar"
          descricao="Na ordem em que cabem. Quem tem prazo escolhe o mês primeiro; depois vale a prioridade. Cada item usa o que sobrou dos anteriores."
        >
          <ul className="flex flex-col divide-y divide-border">
            {lista.encaixes.map((e) => (
              <ItemDaCompra
                key={e.item.id}
                item={e.item}
                detalhe={detalheDoItem(e.item, e.item.categoria_id ? (nomeDaCategoria.get(e.item.categoria_id) ?? null) : null)}
                linhas={linhasDoItem(e, ultimoMes, e.item.meta_id ? (lista.metas.get(e.item.meta_id) ?? null) : null)}
                {...cadastros}
              />
            ))}
          </ul>
        </Secao>
      )}

      <Secao
        titulo="Sobra por mês"
        descricao="Entradas fixas menos faturas, contas fixas e o gasto esperado do dia a dia; e quanto fica depois dos itens que cabem."
      >
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-muted-foreground">
                <th className="py-2 pr-3 font-normal">Mês</th>
                <th className="hidden py-2 pr-3 text-right font-normal sm:table-cell">Dia a dia</th>
                <th className="py-2 pr-3 text-right font-normal">Sobra</th>
                <th className="py-2 text-right font-normal">Depois da lista</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {lista.sobras.map((s) => (
                <tr key={s.mes}>
                  <td className="py-2 pr-3">
                    <span className="block first-letter:uppercase">{nomeDoMes(s.mes)}</span>
                    <span className="block text-xs text-muted-foreground tabular-nums sm:hidden">
                      dia a dia {formatarValor(s.diaADia / 100)}
                    </span>
                  </td>
                  <td className="hidden py-2 pr-3 text-right tabular-nums text-muted-foreground sm:table-cell">
                    {formatarValor(s.diaADia / 100)}
                  </td>
                  <td className={cn("py-2 pr-3 text-right tabular-nums", s.sobra < 0 && "text-negativo")}>
                    {formatarValor(s.sobra / 100)}
                  </td>
                  <td className={cn("py-2 text-right tabular-nums", (depois.get(s.mes) ?? 0) < 0 && "text-negativo")}>
                    {formatarValor((depois.get(s.mes) ?? 0) / 100)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Secao>

      {lista.comprados.length > 0 && (
        <Secao titulo="Comprados" descricao="Saem da conta da lista. Se o lançamento ligado for excluído, o item volta para a lista.">
          <ul className="flex flex-col divide-y divide-border">
            {lista.comprados.map((c) => (
              <ItemComprado
                key={c.id}
                item={c}
                detalhe={detalheDoComprado(c, c.movimento_id ? (nomeDoLigado.get(c.movimento_id) ?? null) : null)}
              />
            ))}
          </ul>
        </Secao>
      )}
    </>
  );
}
