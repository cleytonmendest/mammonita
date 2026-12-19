import { notFound } from "next/navigation";
import { Suspense } from "react";
import { Colunas, Destaque, Falha, Pagina, Secao, Vazio, Valor } from "@/app/_componentes/blocos";
import { Voltar } from "@/app/_componentes/voltar";
import { exigirLoginCompleto } from "@/lib/acesso/sessao";
import { ehUuid } from "@/lib/contas/ids";
import { rotuloDoTipo } from "@/lib/contas/tipos";
import { formatarValor, valorParaDigitar } from "@/lib/contas/valor";
import type { TipoDeConta } from "@/lib/despesas/formas";
import { ArquivarConta, FormularioDaConta, ListaDeFinais } from "../formularios";

type Conta = {
  id: string;
  nome: string;
  tipo: TipoDeConta;
  instituicao_id: string | null;
  cheque_especial: number;
  arquivada: boolean;
  cartao_final: { id: string; final: string; descricao: string | null }[];
};
type Parametros = Promise<{ id: string }>;

export default function EditarConta({ params }: { params: Parametros }) {
  return (
    <Suspense
      fallback={
        <Pagina titulo="Conta" acoes={<Voltar href="/contas" rotulo="Contas" />}>
          <Vazio>Carregando…</Vazio>
        </Pagina>
      }
    >
      <Conteudo params={params} />
    </Suspense>
  );
}

async function Conteudo({ params }: { params: Parametros }) {
  const { id: contaId } = await params;
  if (!ehUuid(contaId)) notFound();
  const { id, supabase } = await exigirLoginCompleto();
  const [conta, saldos, inicial, perfil, instituicoes, compras, fixas, cartoes] = await Promise.all([
    supabase
      .from("conta")
      .select("id, nome, tipo, instituicao_id, cheque_especial, arquivada, cartao_final(id, final, descricao)")
      .eq("id", contaId)
      .maybeSingle<Conta>(),
    supabase.rpc("saldos").eq("conta_id", contaId),
    supabase.from("movimento").select("valor").eq("conta_id", contaId).eq("saldo_inicial", true).maybeSingle(),
    supabase.from("usuario").select("conta_principal_id").eq("id", id).maybeSingle(),
    supabase.from("instituicao").select("id, nome").order("nome"),
    supabase.from("despesa").select("id", { count: "exact", head: true }).eq("conta_id", contaId),
    supabase.from("conta_fixa").select("id", { count: "exact", head: true }).eq("conta_id", contaId),
    supabase.from("cartao").select("nome, arquivado").eq("conta_pagadora_id", contaId).order("nome"),
  ]);

  const falhou = [conta, saldos, inicial, perfil, instituicoes, compras, fixas, cartoes].some((r) => r.error);
  if (falhou) {
    return (
      <Pagina titulo="Conta" acoes={<Voltar href="/contas" rotulo="Contas" />}>
        <Falha>Não deu para carregar a conta. Atualize a página.</Falha>
      </Pagina>
    );
  }
  if (!conta.data) notFound();

  const c = conta.data;
  const padrao = perfil.data?.conta_principal_id === c.id;
  const saldo = Number((saldos.data as { saldo: number }[] | null)?.[0]?.saldo ?? 0);
  const cheque = Number(c.cheque_especial);
  const pagadoraDe = cartoes.data ?? [];

  // O que impede trocar o tipo, na ordem em que o banco confere.
  const travaDoTipo =
    (compras.count ?? 0) > 0
      ? "O tipo não muda: esta conta tem compras lançadas."
      : (fixas.count ?? 0) > 0
        ? "O tipo não muda: esta conta tem contas fixas."
        : padrao
          ? "A conta padrão é sempre corrente. Para mudar o tipo, marque outra conta como padrão."
          : pagadoraDe.length > 0
            ? `O tipo não muda: esta conta paga a fatura do cartão ${pagadoraDe[0].nome}. Troque a conta do cartão antes.`
            : null;
  const pagaCartaoAtivo = pagadoraDe.find((k) => !k.arquivado);
  const travaDoArquivo = padrao
    ? "A conta padrão não se arquiva. Marque outra conta como padrão antes."
    : pagaCartaoAtivo
      ? `Esta conta paga a fatura do cartão ${pagaCartaoAtivo.nome}. Troque a conta do cartão antes de arquivar.`
      : null;

  return (
    <Pagina
      titulo={c.nome}
      descricao={[rotuloDoTipo(c.tipo), padrao ? "conta padrão" : null, c.arquivada ? "arquivada" : null].filter(Boolean).join(" · ")}
      acoes={<Voltar href="/contas" rotulo="Contas" />}
    >
      <Colunas
        lateral={
          <>
            <Secao titulo="Saldo de hoje">
              <Valor valor={saldo} tom="saldo" className="block text-3xl font-semibold tracking-tight" />
              {cheque > 0 && (
                <Destaque className="mt-3 flex flex-col gap-1 text-sm">
                  <p className="flex justify-between gap-3">
                    <span className="text-muted-foreground">Cheque especial</span>
                    <Valor valor={cheque} />
                  </p>
                  <p className="flex justify-between gap-3 font-medium">
                    <span>Disponível</span>
                    <Valor valor={saldo + cheque} tom="saldo" />
                  </p>
                </Destaque>
              )}
              {saldo < 0 && (
                <p role="status" className="mt-3 text-sm text-aviso">
                  {cheque > 0
                    ? `Saldo negativo: usando ${formatarValor(Math.min(-saldo, cheque))} do cheque especial.`
                    : "Saldo negativo."}
                </p>
              )}
            </Secao>

            {(c.tipo === "corrente" || c.cartao_final.length > 0) && (
              <Secao
                titulo="Finais do cartão de débito"
                descricao="Os 4 últimos dígitos que aparecem nas notificações de compra no débito desta conta."
              >
                <ListaDeFinais de="conta" id={c.id} nome={c.nome} finais={c.cartao_final} />
              </Secao>
            )}

            <Secao
              titulo={c.arquivada ? "Arquivada" : "Arquivar"}
              descricao={
                c.arquivada
                  ? "Fora das listas de escolha. Reative para voltar a usar."
                  : "Tira a conta das listas de escolha. O que já foi lançado nela continua aparecendo."
              }
            >
              <ArquivarConta contaId={c.id} nome={c.nome} arquivada={c.arquivada} trava={travaDoArquivo} />
            </Secao>
          </>
        }
      >
        <Secao titulo="Dados da conta">
          <FormularioDaConta
            conta={{
              id: c.id,
              nome: c.nome,
              tipo: c.tipo,
              instituicao_id: c.instituicao_id,
              cheque_especial: cheque > 0 ? valorParaDigitar(cheque) : "",
              saldo_inicial: inicial.data ? valorParaDigitar(Number(inicial.data.valor)) : "",
              padrao,
            }}
            instituicoes={instituicoes.data ?? []}
            travaDoTipo={travaDoTipo}
          />
        </Secao>
      </Colunas>
    </Pagina>
  );
}
