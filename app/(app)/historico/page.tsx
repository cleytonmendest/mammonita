import Link from "next/link";
import { Suspense } from "react";
import { Pagina } from "@/app/_componentes/blocos";
import { exigirLoginCompleto } from "@/lib/acesso/sessao";
import { dataEHora, mesCurto } from "@/lib/datas/mes";
import {
  completarNomes,
  descreverRegistro,
  rotuloDoAutor,
  tituloDaOperacao,
  type Autor,
  type Nomes,
  type Registro,
} from "@/lib/historico/descrever";
import { Desfazer } from "./formularios";

type Operacao = {
  historico_id: number;
  feito_em: string;
  autor: Autor;
  motivo: string | null;
  registros: Registro[];
  desfaz_id: number | null;
  desfeitos: Registro[] | null;
  desfeita_em: string | null;
  bloqueio: string | null;
};
type Busca = Promise<{ antes?: string | string[] }>;

const POR_PAGINA = 30;

export default function PaginaHistorico({ searchParams }: { searchParams: Busca }) {
  return (
    <Pagina titulo="Histórico" descricao="Tudo o que foi gravado, da operação mais recente para a mais antiga. Desfazer volta cada registro a como era antes, e só é possível quando nada feito depois depende da operação.">
      <Suspense fallback={<p className="text-sm text-muted-foreground">Carregando…</p>}>
        <Conteudo searchParams={searchParams} />
      </Suspense>
    </Pagina>
  );
}

const ERRO = (
  <p role="alert" className="text-sm text-destructive">
    Não deu para carregar o histórico. Atualize a página.
  </p>
);

// A hora da URL, se for uma data válida.
function lerAntes(texto: string | string[] | undefined): string | null {
  if (typeof texto !== "string" || Number.isNaN(Date.parse(texto))) return null;
  return texto;
}

async function Conteudo({ searchParams }: { searchParams: Busca }) {
  const { antes: pedido } = await searchParams;
  const antes = lerAntes(pedido);
  const { supabase } = await exigirLoginCompleto();

  const [operacoes, contas, cartoes, categorias, faturas, fixas, instituicoes, metas] = await Promise.all([
    supabase.rpc("operacoes_do_historico", { antes_de: antes, limite: POR_PAGINA }),
    supabase.from("conta").select("id, nome"),
    supabase.from("cartao").select("id, nome"),
    supabase.from("categoria").select("id, nome"),
    supabase.from("fatura").select("id, cartao_id, mes_referencia"),
    supabase.from("conta_fixa").select("id, nome"),
    supabase.from("instituicao").select("id, nome"),
    supabase.from("meta").select("id, nome"),
  ]);
  if (operacoes.error || contas.error || cartoes.error || categorias.error || faturas.error || fixas.error || instituicoes.error || metas.error) {
    return ERRO;
  }

  // O cliente não tem os tipos do banco: a função de leitura volta como lista.
  const lista = operacoes.data as Operacao[];
  const base: Nomes = new Map(
    [...contas.data, ...cartoes.data, ...categorias.data, ...fixas.data, ...instituicoes.data, ...metas.data].map((l) => [
      l.id,
      l.nome,
    ]),
  );
  for (const f of faturas.data) {
    base.set(f.id, `${base.get(f.cartao_id) ?? "Cartão"} · ${mesCurto(f.mes_referencia)}`);
  }
  const nomes = completarNomes(
    base,
    lista.flatMap((op) => [...op.registros, ...(op.desfeitos ?? [])]),
  );

  return (
    <>
      {antes && (
        <Link href="/historico" className="text-sm underline">
          Voltar às mais recentes
        </Link>
      )}
      {lista.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {antes ? "Nenhuma operação mais antiga." : "Nada gravado ainda."}
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-border rounded-3xl border border-black/5 bg-card px-5 md:px-6 dark:border-transparent">
          {lista.map((op) => {
            const { titulo, desfaz } = tituloDaOperacao(op, nomes);
            return (
              <li key={op.historico_id} className="flex flex-col gap-2 py-4">
                <div className="min-w-0">
                  <p className="break-words font-medium">{titulo}</p>
                  <p className="text-sm text-muted-foreground">
                    {dataEHora(op.feito_em)} · {rotuloDoAutor(op.autor)}
                    {op.motivo && ` · ${op.motivo}`}
                  </p>
                  {op.desfeita_em && (
                    <p className="text-sm text-aviso">
                      Desfeita em {dataEHora(op.desfeita_em)}
                    </p>
                  )}
                </div>
                <details className="text-sm">
                  <summary className="cursor-pointer text-muted-foreground underline">
                    {op.registros.length === 1 ? "Ver o registro" : `Ver os ${op.registros.length} registros`}
                  </summary>
                  <ul className="mt-2 flex flex-col gap-2">
                    {op.registros.map((r) => {
                      const detalhe = descreverRegistro(r, nomes);
                      return (
                        <li key={r.id} className="break-words">
                          <p>{detalhe.titulo}</p>
                          {detalhe.mudancas.length > 0 && (
                            <ul className="mt-0.5 text-muted-foreground">
                              {detalhe.mudancas.map((m) => (
                                <li key={m}>{m}</li>
                              ))}
                            </ul>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </details>
                {op.bloqueio === null ? (
                  <Desfazer historicoId={op.historico_id} refazer={desfaz} />
                ) : (
                  !op.desfeita_em && <p className="text-sm text-muted-foreground">{op.bloqueio}</p>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {lista.length === POR_PAGINA && (
        <Link
          href={`/historico?antes=${encodeURIComponent(lista[lista.length - 1].feito_em)}`}
          className="self-start text-sm underline"
        >
          Ver mais antigas
        </Link>
      )}
    </>
  );
}
