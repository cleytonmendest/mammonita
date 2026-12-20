"use server";

import { refresh } from "next/cache";
import type { PostgrestError } from "@supabase/supabase-js";
import type { EstadoDoFormulario as Estado } from "@/app/_componentes/estado-do-formulario";
import { exigirLoginCompleto } from "@/lib/acesso/sessao";
import { lerAlcance, lerContaFixa } from "@/lib/contas-fixas/ler";

const FALHOU = "Não deu para salvar agora. Atualize a página e tente de novo.";
const OK: Estado = { erro: null, ok: true };

function erroDoBanco(erro: PostgrestError): Estado {
  // As funções do banco já respondem em português quando a pessoa pode corrigir.
  if (erro.code === "22023" || erro.code === "P0002") return { erro: `${erro.message}.` };
  if (erro.code === "23503") {
    return { erro: "A conta ou a categoria escolhida não serve para esta conta fixa. Atualize a página e confira." };
  }
  return { erro: FALHOU };
}

// Cadastra (contaFixaId vazio) ou edita uma conta fixa. As previstas dos 12
// meses nascem, acompanham a edição ou somem ao desativar, pela função do banco.
export async function salvarContaFixa(contaFixaId: string | null, _anterior: Estado, dados: FormData): Promise<Estado> {
  const lido = lerContaFixa(dados);
  if ("erro" in lido) return { erro: lido.erro };

  const { supabase } = await exigirLoginCompleto();
  // Só manda a escolha quando é começar neste mês: sem ela, começa no próximo.
  const { error } = await supabase.rpc("salvar_conta_fixa", {
    conta_fixa_id: contaFixaId,
    ...lido.contaFixa,
    ...(lido.comecaNesteMes ? { incluir_mes_atual: true } : {}),
  });
  if (error) return erroDoBanco(error);
  refresh();
  return OK;
}

export async function excluirContaFixa(contaFixaId: string): Promise<Estado> {
  const { supabase } = await exigirLoginCompleto();
  const { error } = await supabase.rpc("excluir_conta_fixa", { conta_fixa_id: contaFixaId });
  if (error) return erroDoBanco(error);
  refresh();
  return OK;
}

// Muda a prevista de um mês: só ela, ela e as dos meses seguintes, ou todas.
// Nos dois últimos, a conta fixa muda junto.
export async function editarPrevista(
  contaFixaId: string,
  mes: string,
  _anterior: Estado,
  dados: FormData,
): Promise<Estado> {
  const alcance = lerAlcance(dados);
  if (!alcance) return { erro: "Escolha se a mudança vale só para este mês, para este e os próximos ou para todos." };
  const lido = lerContaFixa(dados);
  if ("erro" in lido) return { erro: lido.erro };
  const { nome, valor_estimado, dia_vencimento, categoria_id, forma, conta_id, cartao_id } = lido.contaFixa;

  const { supabase } = await exigirLoginCompleto();
  const { error } = await supabase.rpc("editar_prevista", {
    conta_fixa_id: contaFixaId,
    mes,
    alcance,
    nome,
    valor: valor_estimado,
    dia_vencimento,
    categoria_id,
    forma,
    conta_id,
    cartao_id,
  });
  if (error) return erroDoBanco(error);
  refresh();
  return OK;
}

// Apaga a prevista de um mês: só ela (não volta), ela e as seguintes (a conta
// fixa termina no mês anterior) ou todas (a conta fixa é desativada ou excluída).
export async function apagarPrevista(
  contaFixaId: string,
  mes: string,
  _anterior: Estado,
  dados: FormData,
): Promise<Estado> {
  const alcance = lerAlcance(dados);
  if (!alcance) return { erro: "Escolha se apaga só este mês, este e os próximos ou todos." };

  const { supabase } = await exigirLoginCompleto();
  const { error } = await supabase.rpc("apagar_prevista", { conta_fixa_id: contaFixaId, mes, alcance });
  if (error) return erroDoBanco(error);
  refresh();
  return OK;
}

// "Já lancei": o lançamento já feito no mês passa a ser o daquele mês da conta
// fixa, e a prevista sai. Dá para desfazer no Histórico.
export async function ligarAPrevista(
  contaFixaId: string,
  mes: string,
  _anterior: Estado,
  dados: FormData,
): Promise<Estado> {
  const movimento = String(dados.get("movimento") ?? "");
  if (!movimento) return { erro: "Escolha o lançamento que já é desta conta." };

  const { supabase } = await exigirLoginCompleto();
  const { error } = await supabase.rpc("ligar_a_prevista", { conta_fixa_id: contaFixaId, mes, movimento_id: movimento });
  if (error) return erroDoBanco(error);
  refresh();
  return OK;
}
