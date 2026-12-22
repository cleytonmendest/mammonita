import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { CreditCard, Lock, Undo2 } from "lucide-react";
import {
  Destaque,
  Falha,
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
import { Rosca } from "@/app/_componentes/rosca";
import { Voltar } from "@/app/_componentes/voltar";
import { buttonVariants } from "@/components/ui/button";
import { exigirLoginCompleto } from "@/lib/acesso/sessao";
import { ehUuid } from "@/lib/contas/ids";
import { formatarValor } from "@/lib/contas/valor";
import { coresDoDono } from "@/lib/cores-do-dono";
import { dataCompleta, diaEMes, hojeEmSaoPaulo, lerMes, nomeDoMes } from "@/lib/datas/mes";
import { fatiasDoOrcamento } from "@/lib/painel/contas-do-mes";
import { detalheDaFatura, type ItemDaFatura, type LancamentoDaFatura } from "@/lib/painel/detalhes";
import { cn } from "@/lib/utils";

// A página da fatura de um cartão, aberta pelo cartão no painel: só esse
// cartão, a fatura que vence no mês escolhido, compra a compra. Pagar, fechar e
// mover compra continuam em Faturas, que mostra as faturas de todos os cartões.

type Parametros = Promise<{ cartao: string }>;
type Busca = Promise<{ mes?: string | string[] }>;
type Fatura = {
  id: string;
  data_fechamento: string;
  vencimento: string;
  status: "aberta" | "fechada" | "paga";
};
type DoBanco = {
  id: string;
  tipo: "saida" | "estorno";
  valor: number;
  data: string;
  descricao: string | null;
  estabelecimento: string | null;
  categoria_id: string | null;
  estorno_de: string | null;
  numero_parcela: number | null;
  num_parcelas: number | null;
};
type Limite = { cartao_id: string; limite: number | null; em_aberto: number; disponivel: number | null };

const ROTULO_DO_STATUS: Record<Fatura["status"], string> = { aberta: "Aberta", fechada: "Fechada", paga: "Paga" };
const PILULA = cn(buttonVariants({ variant: "outline", size: "sm" }), "shrink-0 rounded-full px-3");
// Duas colunas iguais no computador; uma só quando não cabem 380px em cada.
const GRADE = "grid items-start gap-5 grid-cols-[repeat(auto-fit,minmax(min(100%,380px),1fr))]";

export default function PaginaDaFatura({ params, searchParams }: { params: Parametros; searchParams: Busca }) {
  return (
    <Suspense
      fallback={
        <Pagina titulo="Fatura" acoes={<Voltar href="/" rotulo="Painel" />}>
          <Vazio>Carregando…</Vazio>
        </Pagina>
      }
    >
      <Conteudo params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function Conteudo({ params, searchParams }: { params: Parametros; searchParams: Busca }) {
  const [{ cartao: cartaoId }, { mes: pedido }] = await Promise.all([params, searchParams]);
  if (!ehUuid(cartaoId)) notFound();
  const { supabase } = await exigirLoginCompleto();
  const hoje = hojeEmSaoPaulo();
  const mes = lerMes(typeof pedido === "string" ? pedido : undefined, hoje);
  const voltar = <Voltar href={`/?mes=${mes}`} rotulo="Painel" />;
  const erro = (
    <Pagina titulo="Fatura" acoes={voltar}>
      <Falha>Não deu para carregar a fatura. Atualize a página.</Falha>
    </Pagina>
  );

  const [cartao, fatura, limites, categorias, cores] = await Promise.all([
    supabase.from("cartao").select("nome").eq("id", cartaoId).maybeSingle<{ nome: string }>(),
    // O mês da fatura é o do vencimento (regra 13).
    supabase
      .from("fatura")
      .select("id, data_fechamento, vencimento, status")
      .eq("cartao_id", cartaoId)
      .eq("mes_referencia", `${mes}-01`)
      .maybeSingle<Fatura>(),
    supabase.rpc("limites_dos_cartoes").eq("cartao_id", cartaoId),
    supabase.from("categoria").select("id, nome").eq("tipo", "gasto").returns<{ id: string; nome: string }[]>(),
    coresDoDono(supabase),
  ]);
  if (cartao.error || fatura.error || limites.error || categorias.error) return erro;
  if (!cartao.data) notFound();

  const nome = cartao.data.nome;
  const tomDoCartao = TOM_DA_COR[cores.cartao(nome)];
  const limite = (limites.data as Limite[])[0] ?? null;

  const cabecalho = (conteudo: ReactNode) => (
    <Pagina
      titulo={nome}
      marcador={<Marcador icone={CreditCard} tom={tomDoCartao} />}
      descricao="A fatura que vence no mês escolhido, compra a compra. As compras dela contam no orçamento desse mês."
      acoes={voltar}
    >
      <SeletorDeMes
        mes={mes}
        caminho={`/faturas/${cartaoId}`}
        rotulo={`Vence em ${nomeDoMes(mes)}`}
        aria="Mês do vencimento"
        className="mx-auto w-full max-w-sm"
      />
      {conteudo}
    </Pagina>
  );

  if (!fatura.data) {
    return cabecalho(
      <Secao>
        <Vazio>
          Nenhuma fatura do {nome} vence em {nomeDoMes(mes)}. A fatura aparece quando uma compra no crédito cai nela.
        </Vazio>
        {limite && <div className="mt-4 border-t border-border pt-4"><LimiteDoCartao limite={limite} /></div>}
      </Secao>,
    );
  }

  const f = fatura.data;
  const [lancamentos, pagamentos] = await Promise.all([
    supabase
      .from("movimento")
      .select("id, tipo, valor, data, descricao, estabelecimento, categoria_id, estorno_de, numero_parcela, num_parcelas")
      .in("tipo", ["saida", "estorno"])
      .eq("fatura_id", f.id)
      .returns<DoBanco[]>(),
    supabase
      .from("movimento")
      .select("data, conta_id")
      .eq("tipo", "pagamento_fatura")
      .eq("fatura_id", f.id)
      .order("data")
      .returns<{ data: string; conta_id: string | null }[]>(),
  ]);
  if (lancamentos.error || pagamentos.error) return erro;

  // O estorno pode estar numa fatura e a compra dele em outra.
  const idsDasOriginais = [...new Set(lancamentos.data.flatMap((d) => (d.estorno_de ? [d.estorno_de] : [])))];
  const pagamento = pagamentos.data[0] ?? null;
  const [originais, contaQuePagou] = await Promise.all([
    idsDasOriginais.length > 0
      ? supabase.from("movimento").select("id, descricao, estabelecimento").in("id", idsDasOriginais)
      : { data: [] as { id: string; descricao: string | null; estabelecimento: string | null }[], error: null },
    pagamento?.conta_id
      ? supabase.from("conta").select("nome").eq("id", pagamento.conta_id).maybeSingle<{ nome: string }>()
      : { data: null, error: null },
  ]);
  if (originais.error || contaQuePagou.error) return erro;

  const nomeDaCategoria = new Map(categorias.data.map((c) => [c.id, c.nome]));
  const nomeDaOriginal = new Map(originais.data.map((o) => [o.id, o.estabelecimento ?? o.descricao]));
  const detalhe = detalheDaFatura(
    lancamentos.data.map(
      (d): LancamentoDaFatura => ({
        id: d.id,
        tipo: d.tipo,
        valor: Number(d.valor),
        data: d.data,
        nome:
          d.tipo === "estorno"
            ? `Estorno de ${(d.estorno_de ? nomeDaOriginal.get(d.estorno_de) : null) ?? d.estabelecimento ?? d.descricao ?? "despesa"}`
            : (d.estabelecimento ?? d.descricao ?? "Sem descrição"),
        categoria_id: d.categoria_id,
        categoria: (d.categoria_id ? nomeDaCategoria.get(d.categoria_id) : undefined) ?? "Sem categoria",
        parcela: d.numero_parcela && d.num_parcelas ? { numero: d.numero_parcela, de: d.num_parcelas } : null,
      }),
    ),
  );

  // Como está a fatura, embaixo do total: as mesmas palavras do cartão no painel.
  const situacao =
    f.status === "paga"
      ? {
          texto: pagamento
            ? `Paga em ${diaEMes(pagamento.data)}${contaQuePagou.data ? ` · saiu de ${contaQuePagou.data.nome}` : ""}`
            : "Paga",
          tom: "text-positivo",
        }
      : f.vencimento < hoje
        ? { texto: `Venceu em ${diaEMes(f.vencimento)}`, tom: "text-negativo" }
        : { texto: `Vence em ${diaEMes(f.vencimento)}`, tom: "text-muted-foreground" };
  const podePagar = f.status !== "paga" && hoje >= f.data_fechamento;
  const fatias = fatiasDoOrcamento(detalhe.categorias);
  const corDaCategoria = (chave: string) => cores.categoria(chave === "sem-categoria" ? null : chave);

  return cabecalho(
    <>
      <div className={GRADE}>
        <Secao
          titulo="Fatura"
          descricao={`Fecha em ${dataCompleta(f.data_fechamento)} e vence em ${dataCompleta(f.vencimento)}.`}
          acao={
            <Link href={`/faturas?mes=${mes}`} className={PILULA}>
              {podePagar ? "Pagar em Faturas" : "Abrir em Faturas"}
            </Link>
          }
        >
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-0.5">
              <Valor valor={detalhe.total} tom="saldo" className="text-[22px] leading-7 font-semibold" />
              <p className={cn("flex items-center gap-1 text-[13px] leading-[18px]", situacao.tom)}>
                {f.status === "fechada" && <Lock aria-hidden className="size-3" />}
                {situacao.texto}
                {f.status !== "paga" && <span className="text-muted-foreground"> · {ROTULO_DO_STATUS[f.status]}</span>}
              </p>
            </div>
            {detalhe.itens.length > 0 && (
              <div className="grid grid-cols-[repeat(auto-fit,minmax(120px,1fr))] gap-4">
                <Numero rotulo="À vista" legenda={quantas(detalhe.aVista.quantidade, "compra", "compras")}>
                  <Valor valor={detalhe.aVista.total} />
                </Numero>
                <Numero rotulo="Parcelas" legenda={quantas(detalhe.parceladas.quantidade, "parcela", "parcelas")}>
                  <Valor valor={detalhe.parceladas.total} />
                </Numero>
                {detalhe.estornos.quantidade > 0 && (
                  <Numero rotulo="Estornos" legenda={quantas(detalhe.estornos.quantidade, "estorno", "estornos")}>
                    <Valor valor={detalhe.estornos.total} />
                  </Numero>
                )}
              </div>
            )}
            {limite && (
              <div className="border-t border-border pt-4">
                <LimiteDoCartao limite={limite} />
              </div>
            )}
          </div>
        </Secao>

        <Secao titulo="Por categoria" descricao="Onde foi o dinheiro desta fatura, com o estorno descontado na categoria dele.">
          {fatias.length === 0 ? (
            <Vazio>Nenhuma compra nesta fatura.</Vazio>
          ) : (
            <Rosca
              fatias={fatias}
              total={detalhe.total}
              rotulo="Total da fatura"
              corDa={(fatia) => (fatia.chave === "outras" ? "outras" : corDaCategoria(fatia.chave))}
            />
          )}
        </Secao>
      </div>

      <Secao titulo="Compras" descricao="Pela data da compra. A parcela traz a data da compra original.">
        {detalhe.itens.length === 0 ? (
          <Vazio>Sem compras nesta fatura.</Vazio>
        ) : (
          <div className="flex flex-col gap-4">
            <ul className="flex flex-col divide-y divide-border">
              {detalhe.itens.map((i) => (
                <li key={i.id}>
                  <Item
                    marcador={
                      <Marcador
                        icone={i.tipo === "estorno" ? Undo2 : CreditCard}
                        tom={TOM_DA_COR[corDaCategoria(i.categoria_id ?? "sem-categoria")]}
                      />
                    }
                    titulo={i.nome}
                    detalhe={detalheDo(i)}
                    valor={<Valor valor={i.naFatura} className={cn("whitespace-nowrap", i.naFatura < 0 && "text-positivo")} />}
                  />
                </li>
              ))}
            </ul>
            <Destaque className="flex items-center justify-between gap-3 text-sm">
              <p>Total da fatura</p>
              <Valor valor={detalhe.total} tom="saldo" className="font-medium" />
            </Destaque>
          </div>
        )}
      </Secao>
    </>,
  );
}

function detalheDo(i: ItemDaFatura) {
  return [diaEMes(i.data), i.categoria, i.parcela ? `parcela ${i.parcela.numero} de ${i.parcela.de}` : null]
    .filter(Boolean)
    .join(" · ");
}

// O limite do cartão (regra 38): o usado é tudo o que está em fatura sem
// pagar, parcelas futuras incluídas; o disponível é o limite menos o usado.
function LimiteDoCartao({ limite }: { limite: Limite }) {
  const valor = limite.limite === null ? null : Number(limite.limite);
  const emAberto = Number(limite.em_aberto);
  const disponivel = valor === null ? null : Number(limite.disponivel ?? valor - emAberto);
  const usado = valor === null || valor <= 0 ? null : Math.min(Math.max((emAberto / valor) * 100, 0), 100);
  return (
    <div className="flex flex-col gap-2 text-[13px] leading-[18px] text-muted-foreground tabular-nums">
      <div className="flex flex-wrap justify-between gap-x-2">
        <span>
          Usado no cartão <strong className="font-medium text-foreground">{formatarValor(emAberto)}</strong>
        </span>
        <span>{valor !== null ? `Limite ${formatarValor(valor)}` : "Sem limite"}</span>
      </div>
      {usado !== null && (
        <div
          role="img"
          aria-label={`${formatarValor(emAberto)} usados de ${formatarValor(valor!)}`}
          className="h-1.5 overflow-hidden rounded-full bg-muted"
        >
          <div className="h-full rounded-full bg-primary" style={{ width: `${usado}%` }} />
        </div>
      )}
      {disponivel !== null && (
        <span>
          Disponível{" "}
          <strong className={cn("font-medium text-foreground", disponivel < 0 && "text-negativo")}>
            {formatarValor(disponivel)}
          </strong>
          . O usado soma todas as faturas sem pagar, parcelas futuras incluídas.
        </span>
      )}
    </div>
  );
}

const quantas = (n: number, uma: string, varias: string) => `${n} ${n === 1 ? uma : varias}`;
