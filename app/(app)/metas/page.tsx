import Link from "next/link";
import { Plus } from "lucide-react";
import { Suspense } from "react";
import { Falha, Pagina, Secao, Vazio } from "@/app/_componentes/blocos";
import { buttonVariants } from "@/components/ui/button";
import { exigirLoginCompleto } from "@/lib/acesso/sessao";
import { formatarValor } from "@/lib/contas/valor";
import { coresSemRepetir } from "@/lib/cores";
import { hojeEmSaoPaulo, nomeDoMes } from "@/lib/datas/mes";
import { lerMetas } from "@/lib/metas/progresso";
import { cn } from "@/lib/utils";
import { CartaoDaMeta, MetaConcluida, type CadastrosDaMeta } from "./formularios";

type Saldo = { conta_id: string; nome: string; arquivada: boolean; saldo: number };

// A mesma grade do painel: os cartões lado a lado no computador largo.
const GRADE = "grid items-start gap-5 grid-cols-[repeat(auto-fit,minmax(min(100%,380px),1fr))]";

export default function PaginaMetas() {
  return (
    <Pagina
      titulo="Metas"
      descricao="Dinheiro separado para um objetivo, esteja onde estiver. Guardar tira do saldo de uma conta e põe na meta; tirar devolve para uma conta."
      acoes={
        <Link href="/metas/nova" className={cn(buttonVariants(), "h-10 rounded-full px-4")}>
          <Plus aria-hidden />
          Nova meta
        </Link>
      }
    >
      <Suspense fallback={<Vazio>Carregando…</Vazio>}>
        <Conteudo />
      </Suspense>
    </Pagina>
  );
}

async function Conteudo() {
  const { id, supabase } = await exigirLoginCompleto();
  const hoje = hojeEmSaoPaulo();
  const [metas, saldos, perfil] = await Promise.all([
    supabase.rpc("metas_com_progresso"),
    supabase.rpc("saldos"),
    supabase.from("usuario").select("conta_principal_id").eq("id", id).maybeSingle(),
  ]);
  if (metas.error || saldos.error || perfil.error) {
    return <Falha>Não deu para carregar as metas. Atualize a página.</Falha>;
  }

  const lista = lerMetas(metas.data);
  if (lista.length === 0) {
    return (
      <Secao>
        <div className="flex flex-col items-start gap-3">
          <Vazio>
            Nenhuma meta ainda. Crie uma para separar dinheiro para um objetivo, como uma viagem ou a reserva de emergência.
          </Vazio>
          <Link href="/metas/nova" className={cn(buttonVariants({ variant: "outline" }), "h-10 rounded-full px-4")}>
            Criar a primeira meta
          </Link>
        </div>
      </Secao>
    );
  }

  const cadastros: CadastrosDaMeta = {
    contas: (saldos.data as Saldo[])
      .filter((s) => !s.arquivada)
      .map((s) => ({ id: s.conta_id, nome: s.nome, saldo: Number(s.saldo) })),
    principalId: perfil.data?.conta_principal_id ?? null,
    hoje,
  };
  const ativas = lista.filter((m) => !m.concluida_em);
  const concluidas = lista.filter((m) => m.concluida_em);
  const cor = coresSemRepetir(lista.map((m) => m.nome));
  const emMetas = lista.reduce((total, m) => total + m.guardado, 0);
  const noMes = lista.reduce((total, m) => total + m.guardado_no_mes, 0);

  return (
    <>
      <Secao>
        <div className="flex flex-wrap items-end gap-x-10 gap-y-4">
          <div>
            <p className="text-sm text-muted-foreground">Em metas</p>
            <p className="text-4xl font-semibold tracking-tight tabular-nums">{formatarValor(emMetas)}</p>
            <p className="text-xs text-muted-foreground">Fora do saldo das contas</p>
          </div>
          <div>
            <p className="text-sm text-muted-foreground">Guardado em {nomeDoMes(hoje.slice(0, 7)).split(" ")[0]}</p>
            <p className="text-xl font-medium tabular-nums">{formatarValor(noMes)}</p>
          </div>
          <div>
            <p className="text-sm text-muted-foreground">Metas ativas</p>
            <p className="text-xl font-medium tabular-nums">{ativas.length}</p>
          </div>
        </div>
      </Secao>

      {ativas.length > 0 && (
        <div className={GRADE}>
          {ativas.map((m) => (
            <CartaoDaMeta key={m.meta_id} meta={m} cor={cor.get(m.nome) ?? "neutro"} {...cadastros} />
          ))}
        </div>
      )}

      {concluidas.length > 0 && (
        <Secao
          titulo="Concluídas"
          descricao="Saem das ativas. O que ainda está numa meta concluída continua fora do saldo até você tirar."
        >
          <ul className="flex flex-col divide-y divide-border">
            {concluidas.map((m) => (
              <MetaConcluida key={m.meta_id} meta={m} {...cadastros} />
            ))}
          </ul>
        </Secao>
      )}
    </>
  );
}
