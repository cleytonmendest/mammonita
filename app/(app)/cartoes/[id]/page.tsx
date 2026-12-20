import { notFound } from "next/navigation";
import { Suspense } from "react";
import { CreditCard } from "lucide-react";
import { Colunas, Destaque, Falha, Marcador, Pagina, Secao, TOM_DA_COR, Vazio, Valor } from "@/app/_componentes/blocos";
import type { CorUsada } from "@/app/_componentes/campo-de-cor";
import { Voltar } from "@/app/_componentes/voltar";
import { exigirLoginCompleto } from "@/lib/acesso/sessao";
import { ehUuid } from "@/lib/contas/ids";
import type { Bandeira } from "@/lib/contas/tipos";
import { valorParaDigitar } from "@/lib/contas/valor";
import type { Cor } from "@/lib/cores";
import { ArquivarCartao, FormularioDoCartao } from "../formularios";

type Cartao = {
  id: string;
  nome: string;
  instituicao_id: string | null;
  bandeira: Bandeira | null;
  limite: number | null;
  dia_fechamento: number;
  dia_vencimento: number;
  conta_pagadora_id: string | null;
  arquivado: boolean;
  finais: string[];
  cor: Cor;
};
type Limite = { cartao_id: string; limite: number | null; em_aberto: number; disponivel: number | null };
type Parametros = Promise<{ id: string }>;

export default function EditarCartao({ params }: { params: Parametros }) {
  return (
    <Suspense
      fallback={
        <Pagina titulo="Cartão" acoes={<Voltar href="/cartoes" rotulo="Cartões" />}>
          <Vazio>Carregando…</Vazio>
        </Pagina>
      }
    >
      <Conteudo params={params} />
    </Suspense>
  );
}

async function Conteudo({ params }: { params: Parametros }) {
  const { id: cartaoId } = await params;
  if (!ehUuid(cartaoId)) notFound();
  const { supabase } = await exigirLoginCompleto();
  const [cartao, limites, instituicoes, contas, outros] = await Promise.all([
    supabase
      .from("cartao")
      .select(
        "id, nome, instituicao_id, bandeira, limite, dia_fechamento, dia_vencimento, conta_pagadora_id, arquivado, finais, cor",
      )
      .eq("id", cartaoId)
      .maybeSingle<Cartao>(),
    supabase.rpc("limites_dos_cartoes").eq("cartao_id", cartaoId),
    supabase.from("instituicao").select("id, nome").order("nome"),
    supabase.from("conta").select("id, nome, arquivada").eq("tipo", "corrente").order("nome"),
    supabase.from("cartao").select("nome, cor").neq("id", cartaoId).returns<CorUsada[]>(),
  ]);
  if (cartao.error || limites.error || instituicoes.error || contas.error || outros.error) {
    return (
      <Pagina titulo="Cartão" acoes={<Voltar href="/cartoes" rotulo="Cartões" />}>
        <Falha>Não deu para carregar o cartão. Atualize a página.</Falha>
      </Pagina>
    );
  }
  if (!cartao.data) notFound();

  const k = cartao.data;
  const limite = (limites.data as Limite[])[0];
  const emAberto = Number(limite?.em_aberto ?? 0);
  // A conta arquivada que ainda paga este cartão continua na lista, para não
  // trocar sem querer ao salvar.
  const correntes = contas.data
    .filter((c) => !c.arquivada || c.id === k.conta_pagadora_id)
    .map((c) => ({ id: c.id, nome: c.arquivada ? `${c.nome} (arquivada)` : c.nome }));

  return (
    <Pagina
      titulo={k.nome}
      marcador={<Marcador icone={CreditCard} tom={TOM_DA_COR[k.cor]} />}
      descricao={k.arquivado ? "Cartão de crédito · arquivado" : "Cartão de crédito"}
      acoes={<Voltar href="/cartoes" rotulo="Cartões" />}
    >
      <Colunas
        lateral={
          <>
            <Secao titulo="Limite" descricao="Desconta tudo o que está em fatura sem pagar, parcelas futuras incluídas.">
              {k.limite == null ? (
                <>
                  <p className="text-sm text-muted-foreground">Sem limite informado.</p>
                  <p className="mt-2 text-sm">
                    Em aberto: <Valor valor={emAberto} className="font-medium" />
                  </p>
                </>
              ) : (
                <>
                  <p className="text-sm text-muted-foreground">Disponível</p>
                  <Valor valor={Number(limite?.disponivel ?? k.limite)} tom="saldo" className="block text-3xl font-semibold tracking-tight" />
                  <Destaque className="mt-3 flex flex-col gap-1 text-sm">
                    <p className="flex justify-between gap-3">
                      <span className="text-muted-foreground">Limite</span>
                      <Valor valor={Number(k.limite)} />
                    </p>
                    <p className="flex justify-between gap-3">
                      <span className="text-muted-foreground">Em aberto</span>
                      <Valor valor={emAberto} />
                    </p>
                  </Destaque>
                </>
              )}
            </Secao>

            <Secao
              titulo={k.arquivado ? "Arquivado" : "Arquivar"}
              descricao={
                k.arquivado
                  ? "Fora das listas de escolha. Reative para voltar a usar."
                  : "Tira o cartão das listas de escolha. As faturas continuam, e a que falta pagar fica em Faturas."
              }
            >
              <ArquivarCartao cartaoId={k.id} nome={k.nome} arquivado={k.arquivado} />
            </Secao>
          </>
        }
      >
        <Secao titulo="Dados do cartão">
          <FormularioDoCartao
            cartao={{
              id: k.id,
              nome: k.nome,
              instituicao_id: k.instituicao_id,
              bandeira: k.bandeira,
              limite: k.limite == null ? "" : valorParaDigitar(Number(k.limite)),
              dia_fechamento: k.dia_fechamento,
              dia_vencimento: k.dia_vencimento,
              conta_pagadora_id: k.conta_pagadora_id,
              finais: k.finais.join(", "),
              cor: k.cor,
            }}
            instituicoes={instituicoes.data}
            correntes={correntes}
            usadas={outros.data}
          />
        </Secao>
      </Colunas>
    </Pagina>
  );
}
