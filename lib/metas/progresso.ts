import { formatarValor } from "@/lib/contas/valor";
import { dataCompleta, mesCurto } from "@/lib/datas/mes";

// Uma linha de public.metas_com_progresso(), com os números já convertidos.
export type MetaComProgresso = {
  meta_id: string;
  nome: string;
  descricao: string | null;
  valor_alvo: number;
  prazo: string | null;
  concluida_em: string | null;
  guardado: number;
  falta: number;
  guardado_no_mes: number;
  ritmo: number;
  meses_ate_prazo: number | null;
  por_mes: number | null;
  mes_previsto: string | null;
  atingida_em: string | null;
  maior_guardado: number;
  tem_lancamentos: boolean;
};

const NUMEROS = [
  "valor_alvo",
  "guardado",
  "falta",
  "guardado_no_mes",
  "ritmo",
  "por_mes",
  "maior_guardado",
] as const satisfies readonly (keyof MetaComProgresso)[];

// O Supabase devolve numeric como texto: converte os valores.
export function lerMetas(linhas: Record<string, unknown>[]): MetaComProgresso[] {
  return linhas.map((linha) => {
    const meta = { ...linha } as Record<string, unknown>;
    for (const campo of NUMEROS) meta[campo] = meta[campo] === null ? null : Number(meta[campo]);
    return meta as MetaComProgresso;
  });
}

// Quanto da meta já tem, em porcentagem inteira. Só mostra 100% quando chegou:
// R$ 9.999 de R$ 10.000 ainda são 99%.
export function porcentagem(guardado: number, alvo: number): number {
  const pct = Math.round((guardado / alvo) * 100);
  return guardado < alvo ? Math.min(Math.max(pct, 0), 99) : pct;
}

// Meses de um mês ao outro, como "2028-12" a "2031-04": 28.
export function mesesEntre(de: string, ate: string): number {
  const [a1, m1] = de.split("-").map(Number);
  const [a2, m2] = ate.split("-").map(Number);
  return a2 * 12 + m2 - (a1 * 12 + m1);
}

function meses(n: number) {
  return n === 1 ? "1 mês" : `${n} meses`;
}

export type Tom = "texto" | "suave" | "ok" | "alerta";
export type LinhaDaMeta = { texto: string; tom: Tom; icone?: "ok" | "alerta" | "ritmo" };

// O que o cartão da meta ativa diz embaixo da barra.
export function linhasDaMeta(meta: MetaComProgresso): LinhaDaMeta[] {
  if (meta.falta <= 0) {
    return [
      {
        texto: meta.atingida_em ? `Atingiu a meta em ${dataCompleta(meta.atingida_em)}.` : "Atingiu a meta.",
        tom: "ok",
        icone: "ok",
      },
      {
        texto: "Concluir tira a meta das ativas. O dinheiro fica nela até você tirar. Para continuar juntando, edite o alvo.",
        tom: "suave",
      },
    ];
  }

  const linhas: LinhaDaMeta[] = [{ texto: `Faltam ${formatarValor(meta.falta)}.`, tom: "texto" }];
  if (meta.prazo) {
    if (meta.por_mes !== null && meta.meses_ate_prazo) {
      linhas.push({
        texto:
          meta.meses_ate_prazo === 1
            ? `Para chegar no prazo: guardar ${formatarValor(meta.por_mes)} ainda neste mês.`
            : `Para chegar no prazo: guardar ${formatarValor(meta.por_mes)} por mês, por ${meses(meta.meses_ate_prazo)}.`,
        tom: "suave",
      });
    } else {
      linhas.push({ texto: `O prazo era ${mesCurto(meta.prazo)}.`, tom: "alerta", icone: "alerta" });
    }
  }

  if (meta.ritmo <= 0 || !meta.mes_previsto) {
    // A meta recém-criada ainda não tem ritmo nenhum para mostrar.
    if (meta.tem_lancamentos) linhas.push({ texto: "Nos últimos 3 meses, a meta não cresceu.", tom: "suave" });
    return linhas;
  }
  const ritmo = `No ritmo dos últimos 3 meses, ${formatarValor(meta.ritmo)} por mês, chega em ${mesCurto(meta.mes_previsto)}`;
  if (!meta.prazo) {
    linhas.push({ texto: `${ritmo}.`, tom: "suave", icone: "ritmo" });
    return linhas;
  }
  const atraso = mesesEntre(meta.prazo.slice(0, 7), meta.mes_previsto.slice(0, 7));
  linhas.push(
    atraso <= 0
      ? { texto: `${ritmo}, no prazo.`, tom: "ok", icone: "ok" }
      : { texto: `${ritmo}, ${meses(atraso)} depois do prazo.`, tom: "alerta", icone: "alerta" },
  );
  return linhas;
}

// "Até jul/2027 · módulos 3 e 4" ou "Sem prazo".
export function detalheDaMeta(meta: Pick<MetaComProgresso, "prazo" | "descricao">): string {
  return [meta.prazo ? `Até ${mesCurto(meta.prazo)}` : "Sem prazo", meta.descricao].filter(Boolean).join(" · ");
}

// A prévia do painel de editar quando o alvo muda: a porcentagem de antes e a
// de depois, e o que a meta passa a dizer.
export function previaDoAlvo({
  guardado,
  alvoAntes,
  alvoDepois,
  prazo,
  hoje,
}: {
  guardado: number;
  alvoAntes: number;
  alvoDepois: number;
  prazo: string | null; // "2027-07"
  hoje: string;
}): { antes: number; depois: number; nota: string } {
  const antes = porcentagem(guardado, alvoAntes);
  const depois = porcentagem(guardado, alvoDepois);
  if (alvoDepois <= guardado) {
    return { antes, depois, nota: "Com este alvo, a meta já está atingida." };
  }
  const falta = alvoDepois - guardado;
  const restam = prazo ? mesesEntre(hoje.slice(0, 7), prazo) + 1 : 0;
  const plano =
    restam > 0 ? `, guardar ${formatarValor(Math.round((falta / restam) * 100) / 100)} por mês até ${mesCurto(`${prazo}-01`)}` : "";
  const nota =
    alvoAntes <= guardado
      ? `Volta a ficar em andamento: ${formatarValor(guardado)} de ${formatarValor(alvoDepois)}${plano}.`
      : `Faltam ${formatarValor(falta)}${plano}.`;
  return { antes, depois, nota };
}
