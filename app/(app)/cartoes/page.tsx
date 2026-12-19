import Link from "next/link";
import { CreditCard, Plus } from "lucide-react";
import { Suspense } from "react";
import { Falha, Item, Marcador, Pagina, Secao, Vazio, Valor, TOM_DA_COR } from "@/app/_componentes/blocos";
import { coresDoDono } from "@/lib/cores-do-dono";
import { buttonVariants } from "@/components/ui/button";
import { exigirLoginCompleto } from "@/lib/acesso/sessao";
import { rotuloDaBandeira, type Bandeira } from "@/lib/contas/tipos";
import { formatarValor } from "@/lib/contas/valor";
import { cn } from "@/lib/utils";

type Cartao = {
  id: string;
  nome: string;
  instituicao_id: string | null;
  bandeira: Bandeira | null;
  dia_fechamento: number;
  dia_vencimento: number;
  conta_pagadora_id: string | null;
  arquivado: boolean;
  finais: string[];
};
type Limite = { cartao_id: string; limite: number | null; em_aberto: number; disponivel: number | null };

export default function PaginaCartoes() {
  return (
    <Pagina
      titulo="Cartões"
      descricao="Os cartões de crédito: não têm saldo, têm faturas, pagas por uma conta corrente."
      acoes={
        <Link href="/cartoes/novo" className={cn(buttonVariants(), "h-10 rounded-full px-4")}>
          <Plus aria-hidden />
          Novo cartão
        </Link>
      }
    >
      <Suspense fallback={<Vazio>Carregando…</Vazio>}>
        <Lista />
      </Suspense>
    </Pagina>
  );
}

async function Lista() {
  const { supabase } = await exigirLoginCompleto();
  const cores = await coresDoDono(supabase);
  const [cartoes, limites, instituicoes, contas] = await Promise.all([
    supabase
      .from("cartao")
      .select("id, nome, instituicao_id, bandeira, dia_fechamento, dia_vencimento, conta_pagadora_id, arquivado, finais")
      .order("nome")
      .returns<Cartao[]>(),
    supabase.rpc("limites_dos_cartoes"),
    supabase.from("instituicao").select("id, nome"),
    supabase.from("conta").select("id, nome"),
  ]);
  if (cartoes.error || limites.error || instituicoes.error || contas.error) {
    return <Falha>Não deu para carregar os cartões. Atualize a página.</Falha>;
  }

  const limiteDo = new Map((limites.data as Limite[]).map((l) => [l.cartao_id, l]));
  const nomeDaInstituicao = new Map(instituicoes.data.map((i) => [i.id, i.nome]));
  const nomeDaConta = new Map(contas.data.map((c) => [c.id, c.nome]));
  const ativos = cartoes.data.filter((k) => !k.arquivado);
  const arquivados = cartoes.data.filter((k) => k.arquivado);

  function Linha({ cartao }: { cartao: Cartao }) {
    const limite = limiteDo.get(cartao.id);
    const pagadora = cartao.conta_pagadora_id ? nomeDaConta.get(cartao.conta_pagadora_id) : null;
    const detalhe = [
      cartao.instituicao_id ? nomeDaInstituicao.get(cartao.instituicao_id) : null,
      cartao.bandeira ? rotuloDaBandeira(cartao.bandeira) : null,
      cartao.finais.length > 0 ? cartao.finais.map((f) => `•• ${f}`).join(" ") : null,
      `fecha dia ${cartao.dia_fechamento}, vence dia ${cartao.dia_vencimento}`,
      `paga pela ${pagadora ?? "conta padrão"}`,
    ]
      .filter(Boolean)
      .join(" · ");
    const emAberto = Number(limite?.em_aberto ?? 0);
    const temLimite = limite?.limite != null;
    return (
      <Link href={`/cartoes/${cartao.id}`} className="-mx-2 block rounded-2xl px-2 transition-colors hover:bg-muted">
        <Item
          marcador={<Marcador icone={CreditCard} tom={TOM_DA_COR[cores.cartao(cartao.nome)]} />}
          titulo={cartao.nome}
          detalhe={detalhe}
          valor={<Valor valor={temLimite ? Number(limite?.disponivel) : emAberto} tom={temLimite ? "saldo" : "neutro"} />}
          abaixoDoValor={
            temLimite ? `disponível de ${formatarValor(Number(limite?.limite))}` : emAberto > 0 ? "em aberto" : "nada em aberto"
          }
        />
      </Link>
    );
  }

  return (
    <>
      <Secao
        titulo="Seus cartões"
        descricao="O limite disponível desconta tudo o que está em fatura sem pagar, parcelas futuras incluídas. Toque num cartão para editar."
      >
        {ativos.length === 0 ? (
          <Vazio>Nenhum cartão ainda.</Vazio>
        ) : (
          <ul className="flex flex-col">
            {ativos.map((cartao) => (
              <li key={cartao.id}>
                <Linha cartao={cartao} />
              </li>
            ))}
          </ul>
        )}
      </Secao>

      {arquivados.length > 0 && (
        <Secao titulo="Arquivados" descricao="Fora das listas de escolha. A fatura que falta pagar continua em Faturas.">
          <ul className="flex flex-col">
            {arquivados.map((cartao) => (
              <li key={cartao.id}>
                <Linha cartao={cartao} />
              </li>
            ))}
          </ul>
        </Secao>
      )}
    </>
  );
}
