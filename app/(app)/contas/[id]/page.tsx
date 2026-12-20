import { notFound } from "next/navigation";
import { Suspense } from "react";
import { Colunas, Destaque, Falha, ICONE_DO_TIPO_DE_CONTA, Marcador, Pagina, Secao, TOM_DA_COR, Vazio, Valor } from "@/app/_componentes/blocos";
import { Voltar } from "@/app/_componentes/voltar";
import { exigirLoginCompleto } from "@/lib/acesso/sessao";
import { ehUuid } from "@/lib/contas/ids";
import { rotuloDoTipo } from "@/lib/contas/tipos";
import { formatarValor, valorParaDigitar } from "@/lib/contas/valor";
import type { Cor } from "@/lib/cores";
import type { TipoDeConta } from "@/lib/despesas/formas";
import { ArquivarConta, FormularioDaConta } from "../formularios";

type Conta = {
  id: string;
  nome: string;
  tipo: TipoDeConta;
  instituicao_id: string | null;
  cheque_especial: number;
  arquivada: boolean;
  cor: Cor;
  finais: string[];
};
type OutraConta = { nome: string; cor: Cor; instituicao_id: string | null; finais: string[]; arquivada: boolean };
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
  const [conta, saldos, inicial, perfil, instituicoes, compras, fixas, cartoes, outras] = await Promise.all([
    supabase
      .from("conta")
      .select("id, nome, tipo, instituicao_id, cheque_especial, arquivada, cor, finais")
      .eq("id", contaId)
      .maybeSingle<Conta>(),
    supabase.rpc("saldos").eq("conta_id", contaId),
    supabase.from("movimento").select("valor").eq("conta_id", contaId).eq("saldo_inicial", true).maybeSingle(),
    supabase.from("usuario").select("conta_principal_id").eq("id", id).maybeSingle(),
    supabase.from("instituicao").select("id, nome").order("nome"),
    supabase.from("movimento").select("id", { count: "exact", head: true }).in("tipo", ["saida", "estorno"]).eq("conta_id", contaId),
    supabase.from("conta_fixa").select("id", { count: "exact", head: true }).eq("conta_id", contaId),
    supabase.from("cartao").select("nome, arquivado").eq("conta_pagadora_id", contaId).order("nome"),
    supabase.from("conta").select("nome, cor, instituicao_id, finais, arquivada").neq("id", contaId).returns<OutraConta[]>(),
  ]);

  const falhou = [conta, saldos, inicial, perfil, instituicoes, compras, fixas, cartoes, outras].some((r) => r.error);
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
      marcador={<Marcador icone={ICONE_DO_TIPO_DE_CONTA[c.tipo]} tom={TOM_DA_COR[c.cor]} />}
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
              cor: c.cor,
              finais: c.finais.join(", "),
            }}
            instituicoes={instituicoes.data ?? []}
            usadas={outras.data ?? []}
            finaisDasOutras={(outras.data ?? []).filter((o) => !o.arquivada)}
            travaDoTipo={travaDoTipo}
          />
        </Secao>
      </Colunas>
    </Pagina>
  );
}
