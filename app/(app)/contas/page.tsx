import { Suspense } from "react";
import { Colunas, Pagina, Secao } from "@/app/_componentes/blocos";
import { exigirLoginCompleto } from "@/lib/acesso/sessao";
import type { Destino, TipoDeConta } from "@/lib/despesas/formas";
import { InstituicaoDoApp, NovaConta, NovaInstituicao, NovoFinal, RemoverFinal, TornarPrincipal } from "./formularios";

type Tipo = Destino;
type Final = { id: string; final: string; descricao: string | null };
// Conta e cartão de crédito ficam em tabelas separadas; aqui aparecem juntos.
type Conta = {
  id: string;
  nome: string;
  tipo: Tipo;
  instituicao_id: string | null;
  dia_fechamento: number | null;
  dia_vencimento: number | null;
  conta_pagadora_id: string | null;
  cartao_final: Final[];
};

const GRUPOS: { tipo: Tipo; titulo: string }[] = [
  { tipo: "corrente", titulo: "Contas correntes" },
  { tipo: "cartao", titulo: "Cartões de crédito" },
  { tipo: "beneficio", titulo: "Benefícios" },
  { tipo: "dinheiro", titulo: "Dinheiro" },
];

export default function PaginaContas() {
  return (
    <Pagina titulo="Contas e cartões" descricao="Os bancos, as contas e os finais dos cartões que as notificações vão procurar.">
      <Suspense fallback={<p className="text-sm text-muted-foreground">Carregando…</p>}>
        <Cadastros />
      </Suspense>
    </Pagina>
  );
}

async function Cadastros() {
  const { id, supabase } = await exigirLoginCompleto();
  const [instituicoes, soContas, cartoes, apps, perfil] = await Promise.all([
    supabase.from("instituicao").select("id, nome").order("nome"),
    supabase
      .from("conta")
      .select("id, nome, tipo, instituicao_id, cartao_final(id, final, descricao)")
      .eq("arquivada", false)
      .order("nome")
      .returns<(Pick<Conta, "id" | "nome" | "instituicao_id" | "cartao_final"> & { tipo: TipoDeConta })[]>(),
    supabase
      .from("cartao")
      .select("id, nome, instituicao_id, dia_fechamento, dia_vencimento, conta_pagadora_id, cartao_final(id, final, descricao)")
      .eq("arquivado", false)
      .order("nome")
      .returns<Omit<Conta, "tipo">[]>(),
    supabase.from("app_origem").select("id, nome, pacote_android, instituicao_id").order("nome"),
    supabase.from("usuario").select("conta_principal_id").eq("id", id).maybeSingle(),
  ]);

  if (instituicoes.error || soContas.error || cartoes.error || apps.error || perfil.error) {
    return (
      <p role="alert" className="text-sm text-destructive">
        Não deu para carregar os cadastros. Atualize a página.
      </p>
    );
  }

  const contas = {
    data: [
      ...soContas.data.map((c): Conta => ({ ...c, dia_fechamento: null, dia_vencimento: null, conta_pagadora_id: null })),
      ...cartoes.data.map((k): Conta => ({ ...k, tipo: "cartao" })),
    ],
  };
  const principal = perfil.data?.conta_principal_id ?? null;
  const nomeDaInstituicao = new Map(instituicoes.data.map((i) => [i.id, i.nome]));
  const nomeDaConta = new Map(contas.data.map((c) => [c.id, c.nome]));
  const correntes = contas.data.filter((c) => c.tipo === "corrente").map(({ id, nome }) => ({ id, nome }));

  function detalhe(conta: Conta) {
    const partes = [conta.instituicao_id ? nomeDaInstituicao.get(conta.instituicao_id) : null];
    if (conta.tipo === "cartao") {
      partes.push(`fecha dia ${conta.dia_fechamento}, vence dia ${conta.dia_vencimento}`);
      const pagadora = conta.conta_pagadora_id ? nomeDaConta.get(conta.conta_pagadora_id) : null;
      partes.push(`fatura paga pela ${pagadora ?? "conta principal"}`);
    }
    return partes.filter(Boolean).join(" · ");
  }

  return (
    <>
      <Colunas
        lateral={
          <Secao titulo="Nova conta" descricao="Cada saldo de benefício é uma conta própria, porque o dinheiro de um não serve para o outro.">
            <NovaConta instituicoes={instituicoes.data} correntes={correntes} />
          </Secao>
        }
      >
        <Secao titulo="Contas">
          {contas.data.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Nenhuma conta ainda. A primeira conta corrente cadastrada vira a principal, e dá para trocar depois.
            </p>
          ) : (
            <div className="flex flex-col gap-6">
              {GRUPOS.map(({ tipo, titulo }) => {
                const doGrupo = contas.data.filter((c) => c.tipo === tipo);
                if (doGrupo.length === 0) return null;
                return (
                  <div key={tipo}>
                    <h3 className="text-sm font-medium text-muted-foreground">{titulo}</h3>
                    <ul className="mt-1 flex flex-col divide-y divide-border">
                      {doGrupo.map((conta) => (
                        <li key={conta.id} className="flex flex-col gap-3 py-3">
                          <div className="flex items-start justify-between gap-3">
                            <div>
                              <p className="font-medium">
                                {conta.nome}
                                {conta.id === principal && (
                                  <span className="ml-2 rounded-full bg-primary px-2 py-0.5 text-xs font-medium text-primary-foreground">
                                    Principal
                                  </span>
                                )}
                              </p>
                              {detalhe(conta) && <p className="text-sm text-muted-foreground">{detalhe(conta)}</p>}
                            </div>
                            {conta.tipo === "corrente" && conta.id !== principal && <TornarPrincipal contaId={conta.id} />}
                          </div>
                          {conta.tipo !== "dinheiro" && <Finais conta={conta} />}
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </div>
          )}
        </Secao>

        <Secao id="instituicoes" titulo="Instituições" descricao="Bancos e empresas de benefício. Cadastre antes das contas.">
          {instituicoes.data.length === 0 ? (
            <p className="mb-4 text-sm text-muted-foreground">Nenhuma instituição ainda.</p>
          ) : (
            <ul className="mb-4 flex flex-wrap gap-2">
              {instituicoes.data.map((i) => (
                <li key={i.id} className="rounded-full bg-muted px-3 py-1 text-sm">
                  {i.nome}
                </li>
              ))}
            </ul>
          )}
          <NovaInstituicao />
        </Secao>

        <Secao
          titulo="Apps do celular"
          descricao="A instituição de cada app liga a notificação às contas daquele banco. O Google Wallet atende vários bancos e fica sem instituição."
        >
          {apps.data.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nenhum app cadastrado.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-border">
              {apps.data.map((app) => (
                <li key={app.id} className="flex items-start justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className="font-medium">{app.nome}</p>
                    <p className="break-all text-xs text-muted-foreground">{app.pacote_android}</p>
                  </div>
                  <InstituicaoDoApp appId={app.id} appNome={app.nome} atual={app.instituicao_id} instituicoes={instituicoes.data} />
                </li>
              ))}
            </ul>
          )}
        </Secao>
      </Colunas>
    </>
  );
}

function Finais({ conta }: { conta: Conta }) {
  const finais = [...conta.cartao_final].sort((a, b) => a.final.localeCompare(b.final));
  return (
    <div className="flex flex-col gap-2 rounded-2xl bg-muted p-3">
      <p className="text-xs font-medium text-muted-foreground">
        {conta.tipo === "corrente" ? "Finais do cartão de débito" : "Finais do cartão"}
      </p>
      {finais.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {finais.map((f) => (
            <li
              key={f.id}
              className="flex items-center gap-1 rounded-full bg-card py-0.5 pl-3 pr-1 text-sm"
            >
              <span>
                •• {f.final}
                {f.descricao && <span className="text-muted-foreground"> {f.descricao}</span>}
              </span>
              <RemoverFinal finalId={f.id} final={f.final} />
            </li>
          ))}
        </ul>
      )}
      <NovoFinal onde={conta.tipo === "cartao" ? "cartao" : "conta"} contaId={conta.id} contaNome={conta.nome} />
    </div>
  );
}
