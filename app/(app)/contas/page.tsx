import Link from "next/link";
import { Plus } from "lucide-react";
import { Suspense } from "react";
import { Falha, ICONE_DO_TIPO_DE_CONTA, Item, Marcador, Pagina, Secao, Vazio, Valor, TOM_DA_COR } from "@/app/_componentes/blocos";
import { coresDoDono } from "@/lib/cores-do-dono";
import { buttonVariants } from "@/components/ui/button";
import { exigirLoginCompleto } from "@/lib/acesso/sessao";
import { TIPOS_DE_CONTA } from "@/lib/contas/tipos";
import { formatarValor } from "@/lib/contas/valor";
import type { TipoDeConta } from "@/lib/despesas/formas";
import { cn } from "@/lib/utils";
import { InstituicaoDoApp, NovaInstituicao } from "./formularios";

type Conta = {
  id: string;
  nome: string;
  tipo: TipoDeConta;
  instituicao_id: string | null;
  cheque_especial: number;
  arquivada: boolean;
  finais: string[];
};
type Saldo = { conta_id: string; saldo: number };

export default function PaginaContas() {
  return (
    <Pagina
      titulo="Contas"
      descricao="Onde o dinheiro está: contas correntes, poupanças e dinheiro em espécie."
      acoes={
        <Link href="/contas/nova" className={cn(buttonVariants(), "h-10 rounded-full px-4")}>
          <Plus aria-hidden />
          Nova conta
        </Link>
      }
    >
      <Suspense fallback={<Vazio>Carregando…</Vazio>}>
        <Cadastros />
      </Suspense>
    </Pagina>
  );
}

async function Cadastros() {
  const { id, supabase } = await exigirLoginCompleto();
  const cores = await coresDoDono(supabase);
  const [instituicoes, contas, saldos, apps, perfil] = await Promise.all([
    supabase.from("instituicao").select("id, nome").order("nome"),
    supabase
      .from("conta")
      .select("id, nome, tipo, instituicao_id, cheque_especial, arquivada, finais")
      .order("nome")
      .returns<Conta[]>(),
    supabase.rpc("saldos"),
    supabase.from("app_origem").select("id, nome, pacote_android, instituicao_id").order("nome"),
    supabase.from("usuario").select("conta_principal_id").eq("id", id).maybeSingle(),
  ]);

  if (instituicoes.error || contas.error || saldos.error || apps.error || perfil.error) {
    return <Falha>Não deu para carregar as contas. Atualize a página.</Falha>;
  }

  const padrao = perfil.data?.conta_principal_id ?? null;
  const nomeDaInstituicao = new Map(instituicoes.data.map((i) => [i.id, i.nome]));
  const saldoDa = new Map((saldos.data as Saldo[]).map((s) => [s.conta_id, Number(s.saldo)]));
  const ativas = contas.data.filter((c) => !c.arquivada);
  const arquivadas = contas.data.filter((c) => c.arquivada);

  function Linha({ conta }: { conta: Conta }) {
    const saldo = saldoDa.get(conta.id) ?? 0;
    const cheque = Number(conta.cheque_especial);
    const detalhe = [
      conta.instituicao_id ? nomeDaInstituicao.get(conta.instituicao_id) : null,
      conta.finais.length > 0 ? conta.finais.map((f) => `•• ${f}`).join(" ") : null,
      cheque > 0 ? `cheque especial de ${formatarValor(cheque)}` : null,
    ]
      .filter(Boolean)
      .join(" · ");
    return (
      <Link href={`/contas/${conta.id}`} className="-mx-2 block rounded-2xl px-2 transition-colors hover:bg-muted">
        <Item
          marcador={<Marcador icone={ICONE_DO_TIPO_DE_CONTA[conta.tipo]} tom={TOM_DA_COR[cores.conta(conta.nome)]} />}
          titulo={
            <>
              {conta.nome}
              {conta.id === padrao && (
                <span className="ml-2 rounded-full bg-primary px-2 py-0.5 text-xs font-medium text-primary-foreground">
                  Padrão
                </span>
              )}
            </>
          }
          detalhe={detalhe || undefined}
          valor={<Valor valor={saldo} tom="saldo" />}
          abaixoDoValor={
            saldo < 0
              ? cheque > 0
                ? `usando o cheque especial · disponível ${formatarValor(saldo + cheque)}`
                : "saldo negativo"
              : cheque > 0
                ? `disponível ${formatarValor(saldo + cheque)}`
                : undefined
          }
        />
      </Link>
    );
  }

  return (
    <>
      <Secao titulo="Suas contas" descricao="O saldo de hoje, pela soma dos movimentos realizados. Toque numa conta para editar.">
        {ativas.length === 0 ? (
          <Vazio>Nenhuma conta ainda. A primeira conta corrente cadastrada vira a padrão, e dá para trocar depois.</Vazio>
        ) : (
          <div className="flex flex-col gap-5">
            {TIPOS_DE_CONTA.map(({ tipo, grupo }) => {
              const doGrupo = ativas.filter((c) => c.tipo === tipo);
              if (doGrupo.length === 0) return null;
              return (
                <div key={tipo}>
                  <h3 className="text-sm font-medium text-muted-foreground">{grupo}</h3>
                  <ul className="mt-1 flex flex-col">
                    {doGrupo.map((conta) => (
                      <li key={conta.id}>
                        <Linha conta={conta} />
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>
        )}
      </Secao>

      {arquivadas.length > 0 && (
        <Secao titulo="Arquivadas" descricao="Fora das listas de escolha. O que já foi lançado nelas continua aparecendo.">
          <ul className="flex flex-col">
            {arquivadas.map((conta) => (
              <li key={conta.id}>
                <Linha conta={conta} />
              </li>
            ))}
          </ul>
        </Secao>
      )}

      <Secao id="instituicoes" titulo="Instituições" descricao="Bancos e empresas de benefício.">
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
        descricao="A instituição de cada app liga a notificação às contas e aos cartões daquele banco. O Google Wallet atende vários bancos e fica sem instituição."
      >
        {apps.data.length === 0 ? (
          <Vazio>Nenhum app cadastrado.</Vazio>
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
    </>
  );
}
