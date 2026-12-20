import { Ban, BellRing, Bot, Copy, Inbox } from "lucide-react";
import { Suspense } from "react";
import { Falha, ICONE_DA_FORMA, LINHA_COM_VALOR, Marcador, Pagina, Secao, TOM_NEUTRO, Vazio, tomDoNome, TOM_DA_COR } from "@/app/_componentes/blocos";
import { coresDoDono } from "@/lib/cores-do-dono";
import { exigirLoginCompleto } from "@/lib/acesso/sessao";
import { diasAtras, motivoDaCategoria, ultimaAuditoria } from "@/lib/caixa/auditoria";
import {
  candidatasADuplicata,
  despesaDaNotificacao,
  tituloDaNotificacao,
  valorLido,
  type Extraido,
} from "@/lib/caixa/notificacao";
import { formatarValor } from "@/lib/contas/valor";
import { dataEHora, diaEMes, hojeEmSaoPaulo } from "@/lib/datas/mes";
import { juntarDestinos } from "@/lib/contas/destinos";
import { rotuloDaForma, type Forma, type TipoDeConta } from "@/lib/despesas/formas";
import { ConferirCompra, DecidirDuvida, ResolvidaPelaIa, VerDescartada } from "./formularios";

type Notificacao = {
  id: string;
  pacote_android: string;
  texto_original: string;
  recebida_em: string;
  lida_em: string | null;
  extraido: Extraido;
  status: "nova" | "aprovada" | "descartada" | "duplicata";
  motivo: string | null;
  app_origem: { nome: string } | null;
};
type Lancada = Notificacao & {
  despesa: {
    valor: number;
    data_compra: string;
    forma: Forma;
    conta_id: string | null;
    cartao_id: string | null;
    categoria_id: string | null;
    estabelecimento: string | null;
    descricao: string | null;
  } | null;
};
type Resolvida = Notificacao & {
  decidido_em: string;
  compra: { valor: number; categoria_id: string | null } | null;
};

const CAMPOS = "id, pacote_android, texto_original, recebida_em, lida_em, extraido, status, motivo, app_origem(nome)";
// Quantas descartadas pela regra a tela mostra: as mais recentes.
const DESCARTADAS = 30;
// Por quantos dias o que a IA resolveu sozinha fica à vista.
const DIAS_DA_IA = 7;

export default function CaixaDeEntrada() {
  return (
    <Pagina
      titulo="Caixa de entrada"
      descricao="As notificações do celular passam por aqui antes de virar despesa. A regra lança só a compra clara; a IA audita o resto e pergunta só o que não tem certeza. Tudo se desfaz pelo histórico."
    >
      <Suspense fallback={<Vazio>Carregando…</Vazio>}>
        <Conteudo />
      </Suspense>
    </Pagina>
  );
}

const ERRO = <Falha>Não deu para carregar a caixa de entrada. Atualize a página.</Falha>;

function nomeDoApp(n: Notificacao) {
  return n.app_origem?.nome ?? n.pacote_android;
}

async function Conteudo() {
  const { id, supabase } = await exigirLoginCompleto();
  const cores = await coresDoDono(supabase);
  const hoje = hojeEmSaoPaulo();

  const desdeAIa = diasAtras(DIAS_DA_IA);
  const [novas, lancadas, descartadas, resolvidas, contas, cartoes, categorias, perfil] = await Promise.all([
    supabase.from("notificacao").select(CAMPOS).eq("status", "nova").order("recebida_em", { ascending: false }).returns<Notificacao[]>(),
    supabase
      .from("notificacao")
      // A compra que a regra lançou: o movimento ligado à notificação.
      .select(`${CAMPOS}, despesa:movimento(valor, data_compra:data, forma, conta_id, cartao_id, categoria_id, estabelecimento, descricao)`)
      .eq("status", "aprovada")
      .eq("decidido_por", "regra")
      .order("recebida_em", { ascending: false })
      .returns<Lancada[]>(),
    supabase
      .from("notificacao")
      .select(CAMPOS)
      .in("status", ["descartada", "duplicata"])
      .eq("decidido_por", "regra")
      .order("decidido_em", { ascending: false })
      .limit(DESCARTADAS)
      .returns<Notificacao[]>(),
    supabase
      .from("notificacao")
      .select(`${CAMPOS}, decidido_em, compra:movimento(valor, categoria_id)`)
      .eq("decidido_por", "ia")
      .gte("decidido_em", desdeAIa)
      .order("decidido_em", { ascending: false })
      .returns<Resolvida[]>(),
    supabase.from("conta").select("id, nome, tipo").eq("arquivada", false).order("nome").returns<{ id: string; nome: string; tipo: TipoDeConta }[]>(),
    supabase.from("cartao").select("id, nome").eq("arquivado", false).order("nome"),
    supabase.from("categoria").select("id, nome").eq("tipo", "gasto").order("nome"),
    supabase.from("usuario").select("conta_principal_id").eq("id", id).maybeSingle(),
  ]);
  if (
    novas.error ||
    lancadas.error ||
    descartadas.error ||
    resolvidas.error ||
    contas.error ||
    cartoes.error ||
    categorias.error ||
    perfil.error
  )
    return ERRO;

  const duvidas = novas.data.filter((n) => n.lida_em !== null);
  const lendo = novas.data.length - duvidas.length;

  // A mesma compra pode ter chegado por outro app: as notificações por decidir
  // e as já lançadas dos dias em volta.
  const maisAntiga = duvidas.reduce((menor, n) => (n.recebida_em < menor ? n.recebida_em : menor), new Date().toISOString());
  const desde = new Date(Date.parse(maisAntiga) - 2 * 24 * 60 * 60 * 1000).toISOString();
  const previstaIds = duvidas.flatMap((n) => (n.extraido?.prevista_id ? [n.extraido.prevista_id] : []));
  const resolvidaIds = resolvidas.data.map((n) => n.id);
  const [outras, previstas, operacoes] = await Promise.all([
    duvidas.length > 0
      ? supabase
          .from("notificacao")
          .select(CAMPOS)
          .in("status", ["nova", "aprovada"])
          .gte("recebida_em", desde)
          .returns<Notificacao[]>()
      : { data: [] as Notificacao[], error: null },
    previstaIds.length > 0
      ? supabase
          .from("movimento")
          .select("id, conta_fixa(nome)")
          .in("id", previstaIds)
          .eq("tipo", "saida")
          .eq("status", "prevista")
          .returns<{ id: string; conta_fixa: { nome: string } | null }[]>()
      : { data: [] as { id: string; conta_fixa: { nome: string } | null }[], error: null },
    // A operação da IA em cada notificação que ela resolveu: é ela que o
    // Desfazer desfaz.
    resolvidaIds.length > 0
      ? supabase
          .from("historico")
          .select("id, registro_id")
          .eq("tabela", "notificacao")
          .eq("autor", "ia")
          .is("desfaz", null)
          .in("registro_id", resolvidaIds)
          .order("id", { ascending: false })
          .returns<{ id: number; registro_id: string }[]>()
      : { data: [] as { id: number; registro_id: string }[], error: null },
  ]);
  if (outras.error || previstas.error || operacoes.error) return ERRO;

  const destinos = juntarDestinos(contas.data, cartoes.data);
  const nomeDaConta = new Map(destinos.map((c) => [c.id, c.nome]));
  const nomeDaCategoria = new Map(categorias.data.map((c) => [c.id, c.nome]));
  const principalId = perfil.data?.conta_principal_id ?? null;
  const principal = principalId ? { id: principalId, nome: nomeDaConta.get(principalId) ?? "conta padrão" } : null;
  const cadastros = { contas: destinos, categorias: categorias.data, principal, hoje };
  const prevista = new Map(previstas.data.map((p) => [p.id, p.conta_fixa?.nome ?? "conta fixa"]));
  const operacaoDaIa = new Map<string, number>();
  for (const o of operacoes.data) if (!operacaoDaIa.has(o.registro_id)) operacaoDaIa.set(o.registro_id, o.id);
  const auditoria = ultimaAuditoria(resolvidas.data);

  function valorNaLista(n: Notificacao) {
    const valor = valorLido(n.extraido);
    return <p className="shrink-0 tabular-nums">{valor === null ? "—" : formatarValor(valor)}</p>;
  }

  return (
    <>
      {auditoria && (
        <p className="flex items-start gap-2 rounded-2xl bg-muted p-3 text-sm">
          <Bot aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span>
            Última auditoria da IA, {dataEHora(auditoria.quando)}:{" "}
            {auditoria.resolvidas === 1 ? "1 notificação resolvida" : `${auditoria.resolvidas} notificações resolvidas`}.{" "}
            {duvidas.length === 0
              ? "Nada em dúvida."
              : duvidas.length === 1
                ? "1 continua em dúvida."
                : `${duvidas.length} continuam em dúvida.`}
          </span>
        </p>
      )}

      {lendo > 0 && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <BellRing aria-hidden className="size-4" />
          {lendo === 1 ? "Uma notificação chegando" : `${lendo} notificações chegando`}: a leitura automática roda a cada poucos
          segundos. Atualize a página para ver.
        </p>
      )}

      <Secao
        titulo={`Em dúvida${duvidas.length > 0 ? ` (${duvidas.length})` : ""}`}
        descricao="Fora das somas até alguém decidir: lançar como despesa, descartar ou ligar a outra notificação da mesma compra. A IA pergunta sobre elas no chat."
      >
        {duvidas.length === 0 ? (
          <Vazio>Nenhuma notificação em dúvida.</Vazio>
        ) : (
          <ul className="flex flex-col divide-y divide-border">
            {duvidas.map((n) => {
              const previstaId = n.extraido?.prevista_id;
              const candidatas = candidatasADuplicata(n, outras.data).map((o) => ({
                id: o.id,
                nome: [
                  nomeDoApp(o),
                  tituloDaNotificacao(o),
                  valorLido(o.extraido) === null ? null : formatarValor(valorLido(o.extraido)!),
                  dataEHora(o.recebida_em),
                  o.status === "aprovada" ? "lançada" : "em dúvida",
                ]
                  .filter(Boolean)
                  .join(" · "),
              }));
              return (
                <li key={n.id} className="py-3">
                  <DecidirDuvida
                    id={n.id}
                    texto={n.texto_original}
                    motivo={n.motivo}
                    despesa={despesaDaNotificacao(n)}
                    prevista={previstaId && prevista.has(previstaId) ? { id: previstaId, nome: prevista.get(previstaId)! } : null}
                    candidatas={candidatas}
                    {...cadastros}
                  >
                    <div className="flex min-w-0 flex-1 items-start gap-3">
                      <Marcador icone={Inbox} tom={tomDoNome(nomeDoApp(n))} />
                      <div className={LINHA_COM_VALOR}>
                        <div className="min-w-0">
                          <p className="break-words">{tituloDaNotificacao(n)}</p>
                          <p className="text-sm text-muted-foreground">
                            {nomeDoApp(n)} · {dataEHora(n.recebida_em)}
                          </p>
                        </div>
                        {valorNaLista(n)}
                      </div>
                    </div>
                  </DecidirDuvida>
                </li>
              );
            })}
          </ul>
        )}
      </Secao>

      <Secao
        titulo={`Não auditadas${lancadas.data.length > 0 ? ` (${lancadas.data.length})` : ""}`}
        descricao="Compras que a regra lançou e que já entram nas somas. A IA confere na próxima auditoria; você pode conferir antes, ou desfazer se a regra errou."
      >
        {lancadas.data.length === 0 ? (
          <Vazio>Nenhuma compra esperando conferência.</Vazio>
        ) : (
          <ul className="flex flex-col divide-y divide-border">
            {lancadas.data.map((n) => {
              const d = n.despesa;
              const categoria = d?.categoria_id ? (nomeDaCategoria.get(d.categoria_id) ?? null) : null;
              const porque = motivoDaCategoria(n, d?.categoria_id ?? null, (id) => nomeDaCategoria.get(id));
              return (
                <li key={n.id} className="py-3">
                  <ConferirCompra
                    id={n.id}
                    texto={n.texto_original}
                    motivo={n.motivo}
                    categoriaId={d?.categoria_id ?? null}
                    categorias={categorias.data}
                  >
                    <div className="flex min-w-0 flex-1 items-start gap-3">
                      <Marcador icone={d ? ICONE_DA_FORMA[d.forma] : Inbox} tom={TOM_DA_COR[cores.categoria(d?.categoria_id)]} />
                      <div className={LINHA_COM_VALOR}>
                        <div className="min-w-0">
                          <p className="break-words">{d?.estabelecimento ?? d?.descricao ?? tituloDaNotificacao(n)}</p>
                          <p className="text-sm text-muted-foreground">
                            {[
                              d ? rotuloDaForma(d.forma) : null,
                              nomeDaConta.get(d?.cartao_id ?? d?.conta_id ?? ""),
                              categoria ?? "Sem categoria",
                              d ? diaEMes(d.data_compra) : null,
                              nomeDoApp(n),
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </p>
                          {porque && <p className="text-sm text-muted-foreground">{porque}</p>}
                        </div>
                        <p className="shrink-0 tabular-nums">{d ? formatarValor(Number(d.valor)) : "—"}</p>
                      </div>
                    </div>
                  </ConferirCompra>
                </li>
              );
            })}
          </ul>
        )}
      </Secao>

      <Secao
        titulo={`Resolvidas pela IA${resolvidas.data.length > 0 ? ` (${resolvidas.data.length})` : ""}`}
        descricao={`O que a IA decidiu nos últimos ${DIAS_DA_IA} dias, com o motivo. Desfazer volta a notificação e a compra ao que eram antes.`}
      >
        {resolvidas.data.length === 0 ? (
          <Vazio>A IA não resolveu nada nos últimos {DIAS_DA_IA} dias.</Vazio>
        ) : (
          <ul className="flex flex-col divide-y divide-border">
            {resolvidas.data.map((n) => {
              const categoria = n.compra?.categoria_id ? nomeDaCategoria.get(n.compra.categoria_id) : null;
              const decisao =
                n.status === "duplicata"
                  ? "Duplicata"
                  : n.status === "descartada"
                    ? "Descartada"
                    : n.status === "aprovada"
                      ? (categoria ?? "Sem categoria")
                      : "De volta à dúvida";
              const valor = n.compra ? Number(n.compra.valor) : valorLido(n.extraido);
              return (
                <li key={n.id} className="py-3">
                  <ResolvidaPelaIa texto={n.texto_original} motivo={n.motivo} historicoId={operacaoDaIa.get(n.id) ?? null}>
                    <div className="flex min-w-0 flex-1 items-start gap-3">
                      <Marcador icone={Bot} tom={TOM_NEUTRO} />
                      <div className={LINHA_COM_VALOR}>
                        <div className="min-w-0">
                          <p className="break-words">{tituloDaNotificacao(n)}</p>
                          <p className="text-sm text-muted-foreground">
                            {[decisao, nomeDoApp(n), dataEHora(n.decidido_em)].join(" · ")}
                          </p>
                          {n.motivo && <p className="line-clamp-2 text-sm text-muted-foreground">{n.motivo}</p>}
                        </div>
                        <p className="shrink-0 tabular-nums">{valor === null ? "—" : formatarValor(valor)}</p>
                      </div>
                    </div>
                  </ResolvidaPelaIa>
                </li>
              );
            })}
          </ul>
        )}
      </Secao>

      <Secao
        titulo="Descartadas pela regra"
        descricao={`Avisos, propagandas e duplicatas que a regra tirou das somas, as ${DESCARTADAS} mais recentes. O texto fica guardado, e dá para voltar para a dúvida.`}
      >
        {descartadas.data.length === 0 ? (
          <Vazio>Nada descartado pela regra ainda.</Vazio>
        ) : (
          <ul className="flex flex-col divide-y divide-border">
            {descartadas.data.map((n) => (
              <li key={n.id} className="py-3">
                <VerDescartada id={n.id} texto={n.texto_original} motivo={n.motivo}>
                  <div className="flex min-w-0 flex-1 items-start gap-3">
                    <Marcador icone={n.status === "duplicata" ? Copy : Ban} tom={TOM_NEUTRO} />
                    <div className={LINHA_COM_VALOR}>
                      <div className="min-w-0">
                        <p className="break-words">{tituloDaNotificacao(n)}</p>
                        <p className="text-sm text-muted-foreground">
                          {[nomeDoApp(n), dataEHora(n.recebida_em), n.status === "duplicata" ? "Duplicata" : n.motivo]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                      </div>
                      {valorNaLista(n)}
                    </div>
                  </div>
                </VerDescartada>
              </li>
            ))}
          </ul>
        )}
      </Secao>
    </>
  );
}
