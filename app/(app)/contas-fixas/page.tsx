import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { LINHA_COM_VALOR, Pagina, Secao, SetasDoMes, TituloDoMes } from "@/app/_componentes/blocos";
import { exigirLoginCompleto } from "@/lib/acesso/sessao";
import { formatarValor } from "@/lib/contas/valor";
import { diaDoVencimento, type Direcao } from "@/lib/contas-fixas/ler";
import { diaEMes, hojeEmSaoPaulo, lerMes, limitesDoMes, mesCurto, mesVizinho } from "@/lib/datas/mes";
import { juntarDestinos } from "@/lib/contas/destinos";
import { rotuloDaForma, type Forma, type TipoDeConta } from "@/lib/despesas/formas";
import {
  ConfirmarEntrada,
  ConfirmarSaida,
  EditarContaFixa,
  type AcoesDaPrevista,
  type ContaFixaEditavel,
  type LancamentoSolto,
} from "./formularios";

type ContaFixa = ContaFixaEditavel;
type Despesa = {
  id: string;
  valor: number;
  data_compra: string;
  forma: Forma;
  conta_id: string | null;
  cartao_id: string | null;
  categoria_id: string | null;
  descricao: string | null;
  estabelecimento: string | null;
  status: "prevista" | "a_pagar" | "na_fatura" | "realizada"; // realizada é paga
  conta_fixa_id: string;
};
type Movimento = {
  id: string;
  valor: number;
  data: string;
  forma: Forma | null;
  conta_id: string;
  categoria_id: string | null;
  descricao: string | null;
  status: "prevista" | "realizada";
  conta_fixa_id: string;
};
type Atrasada = { conta_fixa_id: string; mes_conta_fixa: string; vencimento: string };
// Lançamento à vista do mês, sem conta fixa: pode ser o de uma prevista ("Já lancei").
type Solto = {
  id: string;
  tipo: "saida" | "entrada";
  valor: number;
  data: string;
  descricao: string | null;
  estabelecimento: string | null;
  conta_id: string | null;
  cartao_id: string | null;
};
// Quantos lançamentos o "Já lancei" mostra, dos mais perto do valor da prevista.
const SOLTOS_NA_ESCOLHA = 8;
type Busca = Promise<{ mes?: string | string[] }>;

export default function PaginaContasFixas({ searchParams }: { searchParams: Busca }) {
  return (
    <Pagina titulo="Contas fixas" descricao="Compromissos que se repetem todo mês, de saída (aluguel, escola) ou de entrada (salário). As previstas já existem até 12 meses à frente, e cada uma vira o lançamento real quando você confirma.">
      <Suspense fallback={<p className="text-sm text-muted-foreground">Carregando…</p>}>
        <Conteudo searchParams={searchParams} />
      </Suspense>
    </Pagina>
  );
}

const ERRO = (
  <p role="alert" className="text-sm text-destructive">
    Não deu para carregar as contas fixas. Atualize a página.
  </p>
);

async function Conteudo({ searchParams }: { searchParams: Busca }) {
  const { mes: pedido } = await searchParams;
  const { id, supabase } = await exigirLoginCompleto();
  const hoje = hojeEmSaoPaulo();
  const mes = lerMes(typeof pedido === "string" ? pedido : undefined, hoje);
  const primeiroDia = `${mes}-01`;
  const { fim: inicioDoProximo } = limitesDoMes(mes);

  const [fixas, despesas, movimentos, despesasAtrasadas, entradasAtrasadas, soltos, contas, cartoes, categorias, perfil] =
    await Promise.all([
      supabase
        .from("conta_fixa")
        .select("id, nome, direcao, valor_estimado, dia_vencimento, categoria_id, forma, conta_id, cartao_id, ativa, termina_em")
        .order("nome")
        .returns<ContaFixa[]>(),
      supabase
        .from("movimento")
        .select("id, valor, data_compra:data, forma, conta_id, cartao_id, categoria_id, descricao, estabelecimento, status, conta_fixa_id")
        .eq("tipo", "saida")
        .eq("mes_conta_fixa", primeiroDia)
        .returns<Despesa[]>(),
      supabase
        .from("movimento")
        .select("id, valor, data, forma, conta_id, categoria_id, descricao, status, conta_fixa_id")
        .eq("tipo", "entrada")
        .eq("mes_conta_fixa", primeiroDia)
        .returns<Movimento[]>(),
      // O alerta da regra 20: prevista que passou do vencimento, de qualquer mês.
      supabase
        .from("movimento")
        .select("conta_fixa_id, mes_conta_fixa, vencimento:data")
        .eq("tipo", "saida")
        .eq("status", "prevista")
        .lt("data", hoje)
        .returns<Atrasada[]>(),
      supabase
        .from("movimento")
        .select("conta_fixa_id, mes_conta_fixa, vencimento:data")
        .eq("tipo", "entrada")
        .eq("status", "prevista")
        .lt("data", hoje)
        .returns<Atrasada[]>(),
      supabase
        .from("movimento")
        .select("id, tipo, valor, data, descricao, estabelecimento, conta_id, cartao_id")
        .in("tipo", ["saida", "entrada"])
        .neq("status", "prevista")
        .is("conta_fixa_id", null)
        .is("parcelamento_id", null)
        .gte("data", primeiroDia)
        .lt("data", inicioDoProximo)
        .returns<Solto[]>(),
      // Também as arquivadas, para dar nome aos lançamentos antigos.
      supabase.from("conta").select("id, nome, tipo, arquivada").order("nome"),
      supabase.from("cartao").select("id, nome, arquivado").order("nome"),
      supabase.from("categoria").select("id, nome, tipo").order("nome"),
      supabase.from("usuario").select("conta_principal_id").eq("id", id).maybeSingle(),
    ]);
  if (
    fixas.error ||
    despesas.error ||
    movimentos.error ||
    despesasAtrasadas.error ||
    entradasAtrasadas.error ||
    soltos.error ||
    contas.error ||
    cartoes.error ||
    categorias.error ||
    perfil.error
  ) {
    return ERRO;
  }

  const soltosDoMes = soltos.data;
  const fixa = new Map(fixas.data.map((f) => [f.id, f]));
  const nomeDaConta = new Map([...contas.data, ...cartoes.data].map((c) => [c.id, c.nome]));
  const nomeDaCategoria = new Map(categorias.data.map((c) => [c.id, c.nome]));
  const abertas = juntarDestinos(
    contas.data.filter((c) => !c.arquivada).map(({ id, nome, tipo }) => ({ id, nome, tipo: tipo as TipoDeConta })),
    cartoes.data.filter((c) => !c.arquivado),
  );
  const principalId = perfil.data?.conta_principal_id ?? null;
  const principal = principalId ? { id: principalId, nome: nomeDaConta.get(principalId) ?? "conta padrão" } : null;
  const gastos = categorias.data.filter((c) => c.tipo === "gasto").map(({ id, nome }) => ({ id, nome }));
  const entradas = categorias.data.filter((c) => c.tipo === "entrada").map(({ id, nome }) => ({ id, nome }));
  const cadastrosDaDespesa = { contas: abertas, categorias: gastos, principal, hoje };
  const cadastrosDoMovimento = {
    contas: abertas.flatMap(({ id, nome, tipo }) => (tipo === "cartao" ? [] : [{ id, nome, tipo }])),
    categorias: entradas,
    principalId,
    hoje,
  };
  const cadastrosDaContaFixa = { contas: abertas, gastos, entradas, principal };

  const atrasadas = [...despesasAtrasadas.data, ...entradasAtrasadas.data].sort((a, b) =>
    a.vencimento.localeCompare(b.vencimento),
  );

  // Os lançamentos das contas fixas neste mês, pela data.
  const doMes = [
    ...despesas.data.map((d) => ({ tipo: "saida" as const, data: d.data_compra, despesa: d })),
    ...movimentos.data.map((m) => ({ tipo: "entrada" as const, data: m.data, movimento: m })),
  ].sort((a, b) => a.data.localeCompare(b.data));
  const comLancamento = new Set([...despesas.data, ...movimentos.data].map((l) => l.conta_fixa_id));
  const semLancamento = fixas.data.filter(
    (f) => f.ativa && !comLancamento.has(f.id) && (f.termina_em === null || f.termina_em >= primeiroDia),
  );
  const mesAtual = hoje.slice(0, 7);
  // As previstas existem do mês atual até 11 meses à frente.
  const ultimoMes = mesVizinho(mesAtual, 11);
  const rotulo = mes > mesAtual ? "Editar" : "Confirmar";

  // Mudar a prevista usa o formulário da conta fixa, com os dados daquele mês.
  function acoesDaPrevista(
    f: ContaFixa | undefined,
    mudado: Pick<ContaFixaEditavel, "valor_estimado" | "categoria_id" | "forma" | "conta_id" | "cartao_id">,
    data: string,
  ): AcoesDaPrevista | undefined {
    if (!f) return undefined;
    return {
      prevista: {
        ...f,
        ...mudado,
        valor_estimado: Number(mudado.valor_estimado),
        dia_vencimento: diaDoVencimento(f.dia_vencimento, data),
        direcao: f.direcao as Direcao,
      },
      cadastros: cadastrosDaContaFixa,
    };
  }

  // Os lançamentos deste mês que podem ser o da prevista, do valor mais perto ao
  // mais longe.
  function lancamentosPara(tipo: "saida" | "entrada", valor: number): LancamentoSolto[] {
    return soltosDoMes
      .filter((l) => l.tipo === tipo)
      .sort((a, b) => Math.abs(Number(a.valor) - valor) - Math.abs(Number(b.valor) - valor) || a.data.localeCompare(b.data))
      .slice(0, SOLTOS_NA_ESCOLHA)
      .map((l) => ({
        id: l.id,
        data: l.data,
        valor: Number(l.valor),
        nome: l.descricao ?? l.estabelecimento ?? (tipo === "entrada" ? "Entrada" : "Despesa"),
        onde: nomeDaConta.get(l.cartao_id ?? l.conta_id ?? "") ?? null,
      }));
  }

  function prazo(vencimento: string) {
    return vencimento < hoje ? (
      <span className="font-medium text-destructive">Venceu em {diaEMes(vencimento)} e não chegou</span>
    ) : (
      <span>Vence em {diaEMes(vencimento)}</span>
    );
  }

  function linha(valor: number, nome: string, detalhes: ReactNode, prevista: boolean) {
    return (
      <div className={LINHA_COM_VALOR}>
        <div className="min-w-0">
          <p className="break-words">{nome}</p>
          <p className="text-sm text-muted-foreground">
            {prevista && "Prevista · "}
            {detalhes}
          </p>
        </div>
        <p className="shrink-0 tabular-nums">{formatarValor(Number(valor))}</p>
      </div>
    );
  }

  function saida(d: Despesa) {
    const f = fixa.get(d.conta_fixa_id);
    const nome = f?.nome ?? d.descricao ?? "Conta fixa";
    if (d.status === "prevista") {
      return (
        <ConfirmarSaida
          despesa={{ ...d, valor: Number(d.valor), pago_em: null }}
          contaFixaId={d.conta_fixa_id}
          mes={primeiroDia}
          rotulo={rotulo}
          acoes={acoesDaPrevista(
            f,
            {
              valor_estimado: d.valor,
              categoria_id: d.categoria_id ?? f?.categoria_id ?? "",
              forma: d.forma,
              conta_id: d.conta_id,
              cartao_id: d.cartao_id,
            },
            d.data_compra,
          )}
          lancamentos={lancamentosPara("saida", Number(d.valor))}
          {...cadastrosDaDespesa}
        >
          {linha(d.valor, nome, prazo(d.data_compra), true)}
        </ConfirmarSaida>
      );
    }
    const situacao = d.status === "a_pagar" ? "a pagar" : d.status === "na_fatura" ? "na fatura" : "paga";
    return (
      <div className="flex items-start justify-between gap-3">
        {linha(
          d.valor,
          nome,
          [
            `Confirmada em ${diaEMes(d.data_compra)}`,
            rotuloDaForma(d.forma),
            nomeDaConta.get(d.cartao_id ?? d.conta_id ?? ""),
            situacao,
          ]
            .filter(Boolean)
            .join(" · "),
          false,
        )}
        <Link href={`/despesas?mes=${d.data_compra.slice(0, 7)}`} className="shrink-0 text-xs text-muted-foreground underline">
          Edite em Despesas
        </Link>
      </div>
    );
  }

  function entrada(m: Movimento) {
    const f = fixa.get(m.conta_fixa_id);
    const nome = f?.nome ?? m.descricao ?? "Conta fixa";
    if (m.status === "prevista") {
      // Conta fixa sem conta segue a principal do momento (regra 12).
      const conta = f?.conta_id ?? principalId ?? m.conta_id;
      return (
        <ConfirmarEntrada
          movimento={{
            id: m.id,
            tipo: "entrada",
            valor: Number(m.valor),
            data: m.data,
            conta_id: conta,
            conta_destino_id: null,
            categoria_id: m.categoria_id,
            descricao: m.descricao,
            motivo: null,
            forma: m.forma,
          }}
          contaFixaId={m.conta_fixa_id}
          mes={primeiroDia}
          rotulo={rotulo}
          acoes={acoesDaPrevista(
            f,
            {
              valor_estimado: m.valor,
              categoria_id: m.categoria_id ?? f?.categoria_id ?? "",
              forma: m.forma,
              // Na conta padrão do momento, a prevista continua sem conta própria.
              conta_id: f?.conta_id === null && m.conta_id === principalId ? null : m.conta_id,
              cartao_id: null,
            },
            m.data,
          )}
          lancamentos={lancamentosPara("entrada", Number(m.valor))}
          {...cadastrosDoMovimento}
        >
          {linha(m.valor, nome, prazo(m.data), true)}
        </ConfirmarEntrada>
      );
    }
    return (
      <div className="flex items-start justify-between gap-3">
        {linha(
          m.valor,
          nome,
          [`Recebida em ${diaEMes(m.data)}`, m.forma ? rotuloDaForma(m.forma) : null, nomeDaConta.get(m.conta_id)]
            .filter(Boolean)
            .join(" · "),
          false,
        )}
        <Link href={`/movimentos?mes=${m.data.slice(0, 7)}`} className="shrink-0 text-xs text-muted-foreground underline">
          Edite em Movimentos
        </Link>
      </div>
    );
  }

  function resumoDaFixa(f: ContaFixa) {
    const conta = f.cartao_id || f.conta_id ? nomeDaConta.get(f.cartao_id ?? f.conta_id ?? "") : "conta padrão";
    return (
      <div className={LINHA_COM_VALOR}>
        <div className="min-w-0">
          <p className="break-words">{f.nome}</p>
          <p className="text-sm text-muted-foreground">
            {[
              f.direcao === "saida" ? "Saída" : "Entrada",
              `todo dia ${f.dia_vencimento}`,
              f.forma ? rotuloDaForma(f.forma) : null,
              conta,
              nomeDaCategoria.get(f.categoria_id),
              f.termina_em ? `${f.termina_em < `${mesAtual}-01` ? "terminou em" : "até"} ${mesCurto(f.termina_em)}` : null,
              f.ativa ? null : "Desativada",
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        <p className="shrink-0 tabular-nums">{formatarValor(Number(f.valor_estimado))}</p>
      </div>
    );
  }

  return (
    <>
      {atrasadas.length > 0 && (
        <div
          role="status"
          className="rounded-3xl bg-aviso/10 p-4 text-sm"
        >
          <p className="font-medium">
            {atrasadas.length === 1 ? "Uma conta fixa venceu" : `${atrasadas.length} contas fixas venceram`} sem
            lançamento:
          </p>
          <ul className="mt-1 flex flex-col gap-0.5">
            {atrasadas.map((a) => (
              <li key={`${a.conta_fixa_id}-${a.mes_conta_fixa}`}>
                <Link href={`/contas-fixas?mes=${a.mes_conta_fixa.slice(0, 7)}`} className="underline">
                  {fixa.get(a.conta_fixa_id)?.nome ?? "Conta fixa"}, venceu em {diaEMes(a.vencimento)}
                </Link>
              </li>
            ))}
          </ul>
          <p className="mt-2">Confirme quando chegar, ou apague se não vai ter neste mês.</p>
        </div>
      )}

      <Secao
        titulo={<TituloDoMes mes={mes} />}
        acao={<SetasDoMes mes={mes} caminho="/contas-fixas" />}
        descricao={
          doMes.length > 0
            ? "Confirme cada prevista com o valor e a data reais: ela vira a despesa ou a entrada de verdade. Ao mudar ou apagar, escolha se vale só para este mês, para os próximos ou para todos."
            : undefined
        }
      >
        {doMes.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {mes > ultimoMes
              ? `As previstas de ${mesCurto(primeiroDia)} nascem no dia 1º de ${mesCurto(`${mesVizinho(mes, -11)}-01`)}, 12 meses antes.`
              : "Nenhuma prevista ou lançamento de conta fixa neste mês."}
          </p>
        ) : (
          <ul className="flex flex-col divide-y divide-border">
            {doMes.map((l) => (
              <li key={l.tipo === "saida" ? l.despesa.id : l.movimento.id} className="py-3">
                {l.tipo === "saida" ? saida(l.despesa) : entrada(l.movimento)}
              </li>
            ))}
          </ul>
        )}
        {mes <= ultimoMes && doMes.length > 0 && semLancamento.length > 0 && (
          <p className="mt-3 text-sm text-muted-foreground">
            Sem prevista neste mês: {semLancamento.map((f) => f.nome).join(", ")}. Foi apagada, ou a conta fixa começou
            depois.
          </p>
        )}
      </Secao>

      <Secao titulo="Suas contas fixas">
        {fixas.data.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nenhuma conta fixa ainda.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-border">
            {fixas.data.map((f) => (
              <li key={f.id} className="py-3">
                <EditarContaFixa
                  contaFixa={{ ...f, valor_estimado: Number(f.valor_estimado), direcao: f.direcao as Direcao }}
                  {...cadastrosDaContaFixa}
                >
                  {resumoDaFixa(f)}
                </EditarContaFixa>
              </li>
            ))}
          </ul>
        )}
      </Secao>
    </>
  );
}
