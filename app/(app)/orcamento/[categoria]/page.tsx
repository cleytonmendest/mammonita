import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { Calendar, Tag, Undo2 } from "lucide-react";
import {
  Destaque,
  Falha,
  ICONE_DA_FORMA,
  Item,
  Marcador,
  Numero,
  Pagina,
  Secao,
  SeletorDeMes,
  TOM_DA_COR,
  Valor,
  Vazio,
} from "@/app/_componentes/blocos";
import { BarraDaCategoria } from "@/app/_componentes/orcamento";
import { Voltar } from "@/app/_componentes/voltar";
import { buttonVariants } from "@/components/ui/button";
import { exigirLoginCompleto } from "@/lib/acesso/sessao";
import { ehUuid } from "@/lib/contas/ids";
import { formatarValor } from "@/lib/contas/valor";
import { coresDoDono } from "@/lib/cores-do-dono";
import { diaEMes, hojeEmSaoPaulo, lerMes, limitesDoMes, mesCurto, nomeDoMes } from "@/lib/datas/mes";
import { rotuloDaForma, type Forma } from "@/lib/despesas/formas";
import {
  detalheDaCategoria,
  SEM_CATEGORIA,
  type ItemDaCategoria,
  type LancamentoDaCategoria,
  type Status,
} from "@/lib/painel/detalhes";
import { cn } from "@/lib/utils";

// A página de uma categoria no mês, aberta pelo Orçamento do painel: tudo o que
// contou nela (regra 13) e as contas fixas dela ainda previstas.

type Parametros = Promise<{ categoria: string }>;
type Busca = Promise<{ mes?: string | string[] }>;
type DoBanco = {
  id: string;
  tipo: "saida" | "estorno";
  status: Status;
  valor: number;
  data: string;
  forma: Forma;
  conta_id: string | null;
  cartao_id: string | null;
  fatura_id: string | null;
  descricao: string | null;
  estabelecimento: string | null;
  conta_fixa_id: string | null;
  estorno_de: string | null;
  numero_parcela: number | null;
  num_parcelas: number | null;
};
type Nome = { id: string; nome: string };

const COLUNAS =
  "id, tipo, status, valor, data, forma, conta_id, cartao_id, fatura_id, descricao, estabelecimento, conta_fixa_id, estorno_de, numero_parcela, num_parcelas";

const PILULA = cn(buttonVariants({ variant: "outline", size: "sm" }), "shrink-0 rounded-full px-3");

export default function PaginaDaCategoria({ params, searchParams }: { params: Parametros; searchParams: Busca }) {
  return (
    <Suspense
      fallback={
        <Pagina titulo="Categoria" acoes={<Voltar href="/" rotulo="Painel" />}>
          <Vazio>Carregando…</Vazio>
        </Pagina>
      }
    >
      <Conteudo params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function Conteudo({ params, searchParams }: { params: Parametros; searchParams: Busca }) {
  const [{ categoria: chave }, { mes: pedido }] = await Promise.all([params, searchParams]);
  const semCategoria = chave === SEM_CATEGORIA;
  if (!semCategoria && !ehUuid(chave)) notFound();
  const { supabase } = await exigirLoginCompleto();
  const hoje = hojeEmSaoPaulo();
  const mes = lerMes(typeof pedido === "string" ? pedido : undefined, hoje);
  const { inicio, fim } = limitesDoMes(mes);
  const primeiroDia = `${mes}-01`;
  const voltar = <Voltar href={`/?mes=${mes}#orcamento`} rotulo="Painel" />;
  const erro = (
    <Pagina titulo="Categoria" acoes={voltar}>
      <Falha>Não deu para carregar a categoria. Atualize a página.</Falha>
    </Pagina>
  );

  // As compras e os estornos da categoria, ou os sem categoria.
  const daCategoria = () => {
    const busca = supabase.from("movimento").select(COLUNAS).in("tipo", ["saida", "estorno"]);
    return semCategoria ? busca.is("categoria_id", null) : busca.eq("categoria_id", chave);
  };

  const [categoria, faturas, foraDaFatura, previstas, contas, cartoes, fixas, cores] = await Promise.all([
    semCategoria
      ? { data: null, error: null }
      : supabase
          .from("categoria")
          .select("nome, tipo, orcamento_mensal")
          .eq("id", chave)
          .maybeSingle<{ nome: string; tipo: "gasto" | "entrada"; orcamento_mensal: number | null }>(),
    // Regra 13: no crédito, a compra conta no mês da fatura.
    supabase.from("fatura").select("id, cartao_id").eq("mes_referencia", primeiroDia).returns<{ id: string; cartao_id: string }[]>(),
    // Fora do crédito, pela data da compra.
    daCategoria().is("fatura_id", null).neq("status", "prevista").gte("data", inicio).lt("data", fim).returns<DoBanco[]>(),
    // A prevista, pelo mês da conta fixa.
    daCategoria()
      .eq("status", "prevista")
      .or(`mes_conta_fixa.eq.${primeiroDia},and(mes_conta_fixa.is.null,data.gte.${inicio},data.lt.${fim})`)
      .returns<DoBanco[]>(),
    // Também as arquivadas, para dar nome aos lançamentos antigos delas.
    supabase.from("conta").select("id, nome").returns<Nome[]>(),
    supabase.from("cartao").select("id, nome").returns<Nome[]>(),
    supabase.from("conta_fixa").select("id, nome").returns<Nome[]>(),
    coresDoDono(supabase),
  ]);
  if (categoria.error || faturas.error || foraDaFatura.error || previstas.error || contas.error || cartoes.error || fixas.error) {
    return erro;
  }
  if (!semCategoria && (!categoria.data || categoria.data.tipo !== "gasto")) notFound();

  const idsDasFaturas = faturas.data.map((f) => f.id);
  const naFatura =
    idsDasFaturas.length > 0
      ? await daCategoria().in("fatura_id", idsDasFaturas).neq("status", "prevista").returns<DoBanco[]>()
      : { data: [] as DoBanco[], error: null };
  if (naFatura.error) return erro;

  const todos = [...foraDaFatura.data, ...naFatura.data, ...previstas.data];
  // O estorno leva o nome da compra que ele devolve, que pode ser de outro mês.
  const idsDasOriginais = [...new Set(todos.flatMap((m) => (m.estorno_de ? [m.estorno_de] : [])))];
  const originais =
    idsDasOriginais.length > 0
      ? await supabase.from("movimento").select("id, descricao, estabelecimento").in("id", idsDasOriginais)
      : { data: [] as { id: string; descricao: string | null; estabelecimento: string | null }[], error: null };
  if (originais.error) return erro;

  const nomeDaConta = new Map(contas.data.map((c) => [c.id, c.nome]));
  const nomeDoCartao = new Map(cartoes.data.map((c) => [c.id, c.nome]));
  const nomeDaFixa = new Map(fixas.data.map((f) => [f.id, f.nome]));
  const nomeDaOriginal = new Map(originais.data.map((o) => [o.id, o.estabelecimento ?? o.descricao]));
  const faturaPorId = new Map(faturas.data.map((f) => [f.id, f]));

  const nomeDe = (m: DoBanco) => {
    if (m.tipo === "estorno") {
      const original = (m.estorno_de ? nomeDaOriginal.get(m.estorno_de) : null) ?? m.estabelecimento ?? m.descricao;
      return original ? `Estorno de ${original}` : "Estorno";
    }
    return (
      m.estabelecimento ??
      m.descricao ??
      (m.conta_fixa_id ? nomeDaFixa.get(m.conta_fixa_id) : undefined) ??
      "Despesa sem descrição"
    );
  };
  const lancamentos: LancamentoDaCategoria[] = todos.map((m) => {
    const fatura = m.fatura_id ? faturaPorId.get(m.fatura_id) : undefined;
    return {
      id: m.id,
      tipo: m.tipo,
      status: m.status,
      valor: Number(m.valor),
      data: m.data,
      forma: m.forma,
      nome: nomeDe(m),
      fatura: fatura ? { mes: primeiroDia, cartao: nomeDoCartao.get(fatura.cartao_id) ?? "Cartão" } : null,
      conta: m.conta_id ? (nomeDaConta.get(m.conta_id) ?? null) : null,
      parcela: m.numero_parcela && m.num_parcelas ? { numero: m.numero_parcela, de: m.num_parcelas } : null,
    };
  });
  const detalhe = detalheDaCategoria(lancamentos);

  const nome = categoria.data?.nome ?? "Sem categoria";
  const limite = categoria.data?.orcamento_mensal == null ? null : Number(categoria.data.orcamento_mensal);
  const nomeCurtoDoMes = nomeDoMes(mes).split(" de ")[0];
  const tomDaCategoria = TOM_DA_COR[cores.categoria(semCategoria ? null : chave)];

  // O detalhe de cada lançamento: quando, como e, no crédito, em que fatura.
  function detalheDo(i: ItemDaCategoria) {
    const parcela = i.parcela ? `parcela ${i.parcela.numero} de ${i.parcela.de}` : null;
    if (i.fatura) {
      return [
        `${i.tipo === "estorno" ? "Estorno em" : "Compra em"} ${diaEMes(i.data)}`,
        `Fatura ${i.fatura.cartao} de ${mesCurto(i.fatura.mes)}`,
        parcela,
      ]
        .filter(Boolean)
        .join(" · ");
    }
    return [diaEMes(i.data), rotuloDaForma(i.forma), i.conta, i.status === "a_pagar" ? "a pagar" : null, parcela]
      .filter(Boolean)
      .join(" · ");
  }
  function marcadorDo(i: ItemDaCategoria) {
    const tom = i.fatura
      ? TOM_DA_COR[cores.cartao(i.fatura.cartao)]
      : i.conta
        ? TOM_DA_COR[cores.conta(i.conta)]
        : undefined;
    return <Marcador icone={i.tipo === "estorno" ? Undo2 : ICONE_DA_FORMA[i.forma]} tom={tom} />;
  }

  return (
    <Pagina
      titulo={nome}
      marcador={<Marcador icone={Tag} tom={tomDaCategoria} />}
      descricao="O que contou nesta categoria no mês. No crédito, a compra conta no mês do vencimento da fatura, e o estorno desconta no mês em que cai."
      acoes={voltar}
    >
      <SeletorDeMes mes={mes} caminho={`/orcamento/${chave}`} className="mx-auto w-full max-w-sm" />

      <Secao
        acao={
          !semCategoria && (
            <Link href="/categorias" className={PILULA}>
              {limite === null ? "Definir limite" : "Mudar limite"}
            </Link>
          )
        }
        titulo={`Gasto em ${nomeCurtoDoMes}`}
      >
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-0.5">
            <Valor valor={detalhe.total} tom="saldo" className="block text-[22px] leading-7 font-semibold" />
            {(detalhe.pelaFatura.quantidade === 0 || detalhe.daConta.quantidade === 0) && (
              <p className="text-[13px] leading-[18px] text-muted-foreground">
                {detalhe.itens.length === 0
                  ? "Nenhum lançamento no mês"
                  : `${quantas(detalhe.itens.length, "lançamento", "lançamentos")}, ${
                      detalhe.daConta.quantidade === 0 ? "pelo cartão" : "direto da conta"
                    }`}
              </p>
            )}
          </div>
          {/* Os dois caminhos só aparecem quando o mês teve os dois. */}
          {detalhe.pelaFatura.quantidade > 0 && detalhe.daConta.quantidade > 0 && (
            <div className="grid grid-cols-2 gap-4">
              <Numero rotulo="Pelo cartão" legenda={quantas(detalhe.pelaFatura.quantidade, "lançamento", "lançamentos")}>
                <Valor valor={detalhe.pelaFatura.total} />
              </Numero>
              <Numero rotulo="Direto da conta" legenda={quantas(detalhe.daConta.quantidade, "lançamento", "lançamentos")}>
                <Valor valor={detalhe.daConta.total} />
              </Numero>
            </div>
          )}
          {limite !== null && (
            <BarraDaCategoria linha={{ nome, gasto: detalhe.total, previsto: detalhe.previsto, orcamento: limite }} />
          )}
        </div>
      </Secao>

      <Secao titulo="Lançamentos" descricao="Do maior para o menor. O estorno desconta.">
        {detalhe.itens.length === 0 ? (
          <Vazio>
            Nada contou em {nome} em {nomeDoMes(mes)}.
          </Vazio>
        ) : (
          <ul className="flex flex-col divide-y divide-border">
            {detalhe.itens.map((i) => (
              <li key={i.id}>
                <Item
                  marcador={marcadorDo(i)}
                  titulo={i.nome}
                  detalhe={detalheDo(i)}
                  valor={<Valor valor={i.noMes} className={cn("whitespace-nowrap", i.noMes < 0 && "text-positivo")} />}
                />
              </li>
            ))}
          </ul>
        )}
      </Secao>

      {detalhe.previstas.length > 0 && (
        <Secao
          titulo="Previsto"
          descricao="Contas fixas desta categoria ainda sem lançamento. Ficam fora do gasto até você confirmar."
          acao={
            <Link href={`/contas-fixas?mes=${mes}`} className={PILULA}>
              Confirmar em Contas fixas
            </Link>
          }
        >
          <ul className="flex flex-col divide-y divide-border">
            {detalhe.previstas.map((p) => {
              const venceu = p.data < hoje;
              return (
                <li key={p.id}>
                  <Item
                    marcador={<Marcador icone={Calendar} />}
                    titulo={p.nome}
                    detalhe={
                      <span className={venceu ? "font-medium text-negativo" : undefined}>
                        {venceu ? `Venceu em ${diaEMes(p.data)}` : `Vence em ${diaEMes(p.data)}`}
                      </span>
                    }
                    valor={<Valor valor={Number(p.valor)} className="whitespace-nowrap" />}
                  />
                </li>
              );
            })}
          </ul>
          <Destaque className="mt-3 flex items-center justify-between gap-3 text-sm">
            <p>Previsto no mês</p>
            <span className="font-medium tabular-nums">{formatarValor(detalhe.previsto)}</span>
          </Destaque>
        </Secao>
      )}
    </Pagina>
  );
}

const quantas = (n: number, uma: string, varias: string) => `${n} ${n === 1 ? uma : varias}`;
