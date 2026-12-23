import { Suspense, type ReactNode } from "react";
import { Falha, Pagina, Secao, Valor, Vazio } from "@/app/_componentes/blocos";
import { GraficoDaProjecao, LegendaDaProjecao, rotuloDoMes, temDiaADia } from "@/app/_componentes/projecao";
import { Voltar } from "@/app/_componentes/voltar";
import { exigirLoginCompleto } from "@/lib/acesso/sessao";
import { formatarValor, valorParaDigitar } from "@/lib/contas/valor";
import { hojeEmSaoPaulo, nomeDoMes } from "@/lib/datas/mes";
import { diaADiaDoMes, lerDiaADia, textoDaBase } from "@/lib/painel/dia-a-dia";
import {
  maiorAlivio,
  mesesDaProjecao,
  parcelamentosQueTerminam,
  projetar,
  semNadaPrevisto,
  type MesDaProjecao,
} from "@/lib/painel/projecao";
import { cn } from "@/lib/utils";

type Fatura = { fatura_id: string; cartao: string; mes_referencia: string; total: number };
type Prevista = { tipo: "entrada" | "saida"; valor: number; mes_conta_fixa: string; conta_fixa_id: string };
type Parcela = {
  parcelamento_id: string;
  numero_parcela: number;
  num_parcelas: number;
  descricao: string | null;
  estabelecimento: string | null;
  fatura_id: string;
};

export default function ProximosMeses() {
  return (
    <Pagina
      titulo="Próximos meses"
      descricao="Entradas fixas menos faturas, contas fixas e o gasto esperado do dia a dia, mês a mês."
      acoes={<Voltar href="/" rotulo="Painel" />}
    >
      <Suspense fallback={<Vazio>Carregando…</Vazio>}>
        <Conteudo />
      </Suspense>
    </Pagina>
  );
}

const ERRO = <Falha>Não deu para carregar os próximos meses. Atualize a página.</Falha>;

// "janeiro de 2027" vira "janeiro".
const soOMes = (mes: string) => nomeDoMes(mes).split(" de ")[0];
const maiuscula = (texto: string) => texto.charAt(0).toUpperCase() + texto.slice(1);

async function Conteudo() {
  const { supabase } = await exigirLoginCompleto();
  const hoje = hojeEmSaoPaulo();
  const meses = mesesDaProjecao(hoje);

  const [faturas, previstas, fixas, esperado] = await Promise.all([
    supabase.rpc("faturas_a_pagar"),
    supabase
      .from("movimento")
      .select("tipo, valor, mes_conta_fixa, conta_fixa_id")
      .eq("status", "prevista")
      .in("tipo", ["entrada", "saida"])
      .gte("mes_conta_fixa", `${meses[0]}-01`)
      .lte("mes_conta_fixa", `${meses[meses.length - 1]}-01`)
      .returns<Prevista[]>(),
    supabase.from("conta_fixa").select("id, nome"),
    lerDiaADia(supabase, hoje),
  ]);
  if (faturas.error || previstas.error || fixas.error || !esperado) return ERRO;

  const aPagar = (faturas.data as Fatura[]).map((f) => ({ ...f, total: Number(f.total) }));
  const projecao = projetar(meses, previstas.data, aPagar, (mes) => diaADiaDoMes(mes, esperado.diaADia, esperado.gastos));
  const comDiaADia = temDiaADia(projecao);
  if (semNadaPrevisto(projecao)) {
    return <Vazio>Nenhuma conta fixa nem fatura nos próximos meses.</Vazio>;
  }

  // O maior alívio, e as compras parceladas que terminam no mês antes dele.
  const alivio = maiorAlivio(projecao);
  let queTerminam: string[] = [];
  if (alivio) {
    const doMesAnterior = aPagar.filter((f) => f.mes_referencia.startsWith(alivio.anterior));
    if (doMesAnterior.length > 0) {
      const parcelas = await supabase
        .from("movimento")
        .select("parcelamento_id, numero_parcela, num_parcelas, descricao, estabelecimento, fatura_id")
        .eq("tipo", "saida")
        .not("parcelamento_id", "is", null)
        .in(
          "fatura_id",
          doMesAnterior.map((f) => f.fatura_id),
        )
        .returns<Parcela[]>();
      if (parcelas.error) return ERRO;
      queTerminam = parcelamentosQueTerminam(
        parcelas.data.map((p) => ({
          parcelamento_id: p.parcelamento_id,
          numero_parcela: p.numero_parcela,
          num_parcelas: p.num_parcelas,
          nome: p.estabelecimento || p.descricao || "Uma compra parcelada",
          mes: alivio.anterior,
        })),
        alivio.anterior,
      );
    }
  }

  const primeiro = projecao[0];
  const faturasDoPrimeiro = aPagar
    .filter((f) => f.mes_referencia.startsWith(primeiro.mes))
    .sort((a, b) => b.total - a.total);
  const nomeDaFixa = new Map(fixas.data.map((f) => [f.id, f.nome]));
  const fixasDoPrimeiro = previstas.data.filter((p) => p.mes_conta_fixa.startsWith(primeiro.mes));
  const listar = (tipo: Prevista["tipo"]) =>
    fixasDoPrimeiro
      .filter((p) => p.tipo === tipo)
      .map((p) => `${nomeDaFixa.get(p.conta_fixa_id) ?? "Conta fixa"} (${formatarValor(Number(p.valor))})`)
      .join(", ");

  return (
    <>
      <div className="@container">
        <div className="grid gap-5 @2xl:grid-cols-3">
          <Destaque titulo={`Sobra ${comDiaADia ? "estimada" : "prevista"} em ${soOMes(primeiro.mes)}`}>
            <Valor valor={primeiro.sobra} tom="fluxo" className="block text-2xl font-semibold tracking-tight" />
            <p className="mt-1 text-sm text-muted-foreground">
              {primeiro.entradas > 0 ? `de ${formatarValor(primeiro.entradas)} que entram` : "Nenhuma entrada prevista"}
            </p>
            {comDiaADia && (
              <p className="text-sm text-muted-foreground">
                Certo até agora: <Valor valor={primeiro.certo} className="font-medium text-foreground" />
              </p>
            )}
          </Destaque>
          <Destaque titulo={`Faturas em ${soOMes(primeiro.mes)}`}>
            <Valor valor={primeiro.faturas} className="block text-2xl font-semibold tracking-tight" />
            <p className="mt-1 text-sm text-muted-foreground">
              {faturasDoPrimeiro.length > 0
                ? faturasDoPrimeiro.map((f) => `${f.cartao} ${formatarValor(f.total)}`).join(" · ")
                : "Nenhuma fatura"}
            </p>
          </Destaque>
          {alivio && (
            <Destaque titulo="Maior alívio">
              <p className="text-2xl font-semibold tracking-tight">{maiuscula(soOMes(alivio.mes))}</p>
              <p className="mt-1 text-sm text-muted-foreground">
                {queTerminam.length === 0
                  ? "Faturas caem"
                  : queTerminam.length === 1
                    ? `${queTerminam[0]} termina: faturas caem`
                    : `${queTerminam[0]} e mais ${queTerminam.length - 1} terminam: faturas caem`}{" "}
                {formatarValor(alivio.queda)}
              </p>
            </Destaque>
          )}
        </div>
      </div>

      <Secao titulo="Para onde vai a entrada de cada mês">
        <LegendaDaProjecao meses={projecao} className="-mt-2 mb-5" />
        <GraficoDaProjecao meses={projecao} />
      </Secao>

      <Secao
        titulo="Mês a mês"
        descricao={
          comDiaADia
            ? "Em reais. O certo é o que já está lançado ou previsto; a sobra tira dele o dia a dia estimado."
            : "Em reais."
        }
      >
        <Tabela meses={projecao} />
        <p className="mt-4 text-sm text-muted-foreground">{textoDaBase(esperado.diaADia.base)}</p>
        {fixasDoPrimeiro.length > 0 && (
          <p className="mt-2 text-sm text-muted-foreground">
            {[
              listar("entrada") && `Entram em ${soOMes(primeiro.mes)}: ${listar("entrada")}.`,
              listar("saida") && `Contas fixas de ${soOMes(primeiro.mes)}: ${listar("saida")}.`,
            ]
              .filter(Boolean)
              .join(" ")}
          </p>
        )}
      </Secao>
    </>
  );
}

function Destaque({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <Secao className="h-full">
      <p className="mb-1 text-sm text-muted-foreground">{titulo}</p>
      {children}
    </Secao>
  );
}

// Os valores vão sem o "R$", para as sete colunas caberem no computador; no
// celular a tabela rola para o lado.
function Tabela({ meses }: { meses: MesDaProjecao[] }) {
  // Sem o dia a dia, o certo é a própria sobra.
  const comDiaADia = temDiaADia(meses);
  return (
    <div className="-mx-1 overflow-x-auto px-1">
      <table className="w-full min-w-[36rem] text-sm whitespace-nowrap tabular-nums">
        <thead>
          <tr className="text-muted-foreground">
            <th scope="col" className="py-2 pr-3 text-left font-medium">
              Mês
            </th>
            <th scope="col" className="px-3 py-2 text-right font-medium">
              Entradas
            </th>
            <th scope="col" className="px-3 py-2 text-right font-medium">
              Faturas
            </th>
            <th scope="col" className="px-3 py-2 text-right font-medium">
              Contas fixas
            </th>
            {comDiaADia && (
              <>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  Certo
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  Dia a dia
                </th>
              </>
            )}
            <th scope="col" className="py-2 pl-3 text-right font-medium">
              Sobra
            </th>
          </tr>
        </thead>
        <tbody>
          {meses.map((m) => (
            <tr key={m.mes} className="border-t border-border">
              <th scope="row" className="py-2.5 pr-3 text-left font-normal">
                {maiuscula(rotuloDoMes(m.mes))}
              </th>
              <td className="px-3 py-2.5 text-right">{valorParaDigitar(m.entradas)}</td>
              <td className="px-3 py-2.5 text-right">{valorParaDigitar(m.faturas)}</td>
              <td className="px-3 py-2.5 text-right">{valorParaDigitar(m.contasFixas)}</td>
              {comDiaADia && (
                <>
                  <td className="px-3 py-2.5 text-right">{valorParaDigitar(m.certo)}</td>
                  <td className="px-3 py-2.5 text-right">{valorParaDigitar(m.diaADia)}</td>
                </>
              )}
              <td
                className={cn("py-2.5 pl-3 text-right font-medium", m.sobra < 0 ? "text-negativo" : m.sobra > 0 && "text-positivo")}
              >
                {valorParaDigitar(m.sobra)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
