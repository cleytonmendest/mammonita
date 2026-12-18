import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { exigirLoginCompleto } from "@/lib/acesso/sessao";
import { InstituicaoDoApp, NovaConta, NovaInstituicao, NovoFinal, RemoverFinal, TornarPrincipal } from "./formularios";

type Tipo = "corrente" | "cartao" | "beneficio" | "dinheiro";
type Final = { id: string; final: string; descricao: string | null };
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
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-8 px-4 py-8">
      <header>
        <Link href="/" className="text-sm underline">
          Voltar ao início
        </Link>
        <h1 className="mt-3 text-2xl font-semibold">Contas e cartões</h1>
        <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
          Os bancos, as contas e os finais dos cartões que as notificações vão procurar.
        </p>
      </header>
      <Suspense fallback={<p className="text-sm text-zinc-600 dark:text-zinc-400">Carregando…</p>}>
        <Cadastros />
      </Suspense>
    </main>
  );
}

function Secao({ id, titulo, descricao, children }: { id?: string; titulo: string; descricao?: string; children: ReactNode }) {
  return (
    <section id={id} className="rounded-lg border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-950">
      <h2 className="text-lg font-semibold">{titulo}</h2>
      {descricao && <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">{descricao}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

async function Cadastros() {
  const { id, supabase } = await exigirLoginCompleto();
  const [instituicoes, contas, apps, perfil] = await Promise.all([
    supabase.from("instituicao").select("id, nome").order("nome"),
    supabase
      .from("conta")
      .select("id, nome, tipo, instituicao_id, dia_fechamento, dia_vencimento, conta_pagadora_id, cartao_final(id, final, descricao)")
      .eq("arquivada", false)
      .order("nome")
      .returns<Conta[]>(),
    supabase.from("app_origem").select("id, nome, pacote_android, instituicao_id").order("nome"),
    supabase.from("usuario").select("conta_principal_id").eq("id", id).maybeSingle(),
  ]);

  if (instituicoes.error || contas.error || apps.error || perfil.error) {
    return (
      <p role="alert" className="text-sm text-red-700 dark:text-red-400">
        Não deu para carregar os cadastros. Atualize a página.
      </p>
    );
  }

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
      <Secao titulo="Contas">
        {contas.data.length === 0 ? (
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Nenhuma conta ainda. A primeira conta corrente cadastrada vira a principal, e dá para trocar depois.
          </p>
        ) : (
          <div className="flex flex-col gap-6">
            {GRUPOS.map(({ tipo, titulo }) => {
              const doGrupo = contas.data.filter((c) => c.tipo === tipo);
              if (doGrupo.length === 0) return null;
              return (
                <div key={tipo}>
                  <h3 className="text-sm font-medium text-zinc-600 dark:text-zinc-400">{titulo}</h3>
                  <ul className="mt-1 flex flex-col divide-y divide-zinc-200 dark:divide-zinc-800">
                    {doGrupo.map((conta) => (
                      <li key={conta.id} className="flex flex-col gap-3 py-3">
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <p className="font-medium">
                              {conta.nome}
                              {conta.id === principal && (
                                <span className="ml-2 rounded-full bg-zinc-900 px-2 py-0.5 text-xs font-medium text-white dark:bg-zinc-100 dark:text-zinc-900">
                                  Principal
                                </span>
                              )}
                            </p>
                            {detalhe(conta) && <p className="text-sm text-zinc-600 dark:text-zinc-400">{detalhe(conta)}</p>}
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

      <Secao titulo="Nova conta" descricao="Cada saldo de benefício é uma conta própria, porque o dinheiro de um não serve para o outro.">
        <NovaConta instituicoes={instituicoes.data} correntes={correntes} />
      </Secao>

      <Secao id="instituicoes" titulo="Instituições" descricao="Bancos e empresas de benefício. Cadastre antes das contas.">
        {instituicoes.data.length === 0 ? (
          <p className="mb-4 text-sm text-zinc-600 dark:text-zinc-400">Nenhuma instituição ainda.</p>
        ) : (
          <ul className="mb-4 flex flex-wrap gap-2">
            {instituicoes.data.map((i) => (
              <li key={i.id} className="rounded-full border border-zinc-300 px-3 py-1 text-sm dark:border-zinc-700">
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
          <p className="text-sm text-zinc-600 dark:text-zinc-400">Nenhum app cadastrado.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-zinc-200 dark:divide-zinc-800">
            {apps.data.map((app) => (
              <li key={app.id} className="flex items-start justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="font-medium">{app.nome}</p>
                  <p className="break-all text-xs text-zinc-500">{app.pacote_android}</p>
                </div>
                <InstituicaoDoApp appId={app.id} appNome={app.nome} atual={app.instituicao_id} instituicoes={instituicoes.data} />
              </li>
            ))}
          </ul>
        )}
      </Secao>
    </>
  );
}

function Finais({ conta }: { conta: Conta }) {
  const finais = [...conta.cartao_final].sort((a, b) => a.final.localeCompare(b.final));
  return (
    <div className="flex flex-col gap-2 rounded-md bg-zinc-50 p-3 dark:bg-zinc-900">
      <p className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
        {conta.tipo === "corrente" ? "Finais do cartão de débito" : "Finais do cartão"}
      </p>
      {finais.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {finais.map((f) => (
            <li
              key={f.id}
              className="flex items-center gap-1 rounded-full border border-zinc-300 bg-white py-0.5 pl-3 pr-1 text-sm dark:border-zinc-700 dark:bg-zinc-950"
            >
              <span>
                •• {f.final}
                {f.descricao && <span className="text-zinc-500"> {f.descricao}</span>}
              </span>
              <RemoverFinal finalId={f.id} final={f.final} />
            </li>
          ))}
        </ul>
      )}
      <NovoFinal contaId={conta.id} contaNome={conta.nome} />
    </div>
  );
}
