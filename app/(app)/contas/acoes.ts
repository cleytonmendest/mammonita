"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import type { PostgrestError } from "@supabase/supabase-js";
import type { EstadoDoFormulario as Estado } from "@/app/_componentes/estado-do-formulario";
import { exigirLoginCompleto } from "@/lib/acesso/sessao";
import { lerTipoDeConta } from "@/lib/contas/tipos";
import { lerFinais, lerValor } from "@/lib/contas/valor";
import { lerCor, type Cor } from "@/lib/cores";
import type { TipoDeConta } from "@/lib/despesas/formas";
import { MAXIMO, textoLongo } from "@/lib/formularios/tamanho";

const FALHOU = "Não deu para salvar agora. Atualize a página e tente de novo.";
const OK: Estado = { erro: null, ok: true };

function campo(dados: FormData, nome: string) {
  return String(dados.get(nome) ?? "").trim();
}

// Os erros que a pessoa consegue corrigir viram uma frase; o resto, a genérica.
// As mensagens 22023 vêm das funções do banco, já em português.
function erroDoBanco(erro: PostgrestError, frases: Partial<Record<string, string>>): Estado {
  if (erro.code === "22023") return { erro: erro.message };
  return { erro: frases[erro.code] ?? FALHOU };
}

// Campo de valor que pode ficar vazio: null. Undefined quando não é um valor.
function valorOpcional(texto: string): number | null | undefined {
  if (!texto) return null;
  return lerValor(texto) ?? undefined;
}

type DadosDaConta = {
  nome: string;
  tipo: TipoDeConta;
  instituicao: string | null;
  cheque: number;
  saldo: number | null;
  padrao: boolean;
  cor: Cor | null;
  finais: string[];
};

function lerConta(dados: FormData): DadosDaConta | Estado {
  const nome = campo(dados, "nome");
  const tipo = lerTipoDeConta(campo(dados, "tipo"));
  if (!nome) return { erro: "Dê um nome à conta." };
  const longo = textoLongo(["Nome", nome, MAXIMO.cadastro]);
  if (longo) return { erro: longo };
  if (!tipo) return { erro: "Escolha o tipo da conta." };

  const saldo = valorOpcional(campo(dados, "saldo_inicial"));
  if (saldo === undefined) return { erro: "Saldo inicial inválido. Escreva como 1.234,56." };
  // Só a corrente tem cheque especial, e o dinheiro em espécie não tem banco.
  const cheque = tipo === "corrente" ? valorOpcional(campo(dados, "cheque_especial")) : 0;
  if (cheque === undefined || (cheque !== null && cheque < 0)) {
    return { erro: "Cheque especial inválido. Escreva o limite como 1.000,00, ou deixe vazio." };
  }
  const cor = lerCor(campo(dados, "cor"));
  if (cor === undefined) return { erro: "Escolha uma das cores." };
  // Fora da corrente o campo só aparece na conta que ainda tem finais; vazio,
  // nenhum. O banco recusa finais fora da corrente.
  const finais = lerFinais(campo(dados, "finais"));
  if (finais === null) {
    return { erro: "Cada final tem 4 dígitos, como aparece na notificação. Separe um do outro por vírgula." };
  }
  return {
    nome,
    tipo,
    instituicao: tipo === "dinheiro" ? null : campo(dados, "instituicao") || null,
    cheque: cheque ?? 0,
    saldo,
    padrao: tipo === "corrente" && dados.get("padrao") === "on",
    cor,
    finais,
  };
}

export async function criarConta(_anterior: Estado, dados: FormData): Promise<Estado> {
  const conta = lerConta(dados);
  if ("erro" in conta) return conta;

  const { supabase } = await exigirLoginCompleto();
  const { error } = await supabase.rpc("criar_conta", {
    nome: conta.nome,
    tipo: conta.tipo,
    instituicao_id: conta.instituicao,
    saldo_inicial: conta.saldo,
    cheque_especial: conta.cheque,
    padrao: conta.padrao,
    cor: conta.cor,
    finais: conta.finais,
  });
  if (error) return erroDoBanco(error, { "23505": "Já existe uma conta com esse nome." });
  redirect("/contas");
}

export async function editarConta(contaId: string, _anterior: Estado, dados: FormData): Promise<Estado> {
  const conta = lerConta(dados);
  if ("erro" in conta) return conta;

  const { supabase } = await exigirLoginCompleto();
  const { error } = await supabase.rpc("editar_conta", {
    conta_id: contaId,
    nome: conta.nome,
    tipo: conta.tipo,
    instituicao_id: conta.instituicao,
    cheque_especial: conta.cheque,
    // Vazio na tela é sem saldo inicial: zero apaga o ajuste.
    saldo_inicial: conta.saldo ?? 0,
    padrao: conta.padrao,
    cor: conta.cor,
    finais: conta.finais,
  });
  if (error) {
    return erroDoBanco(error, {
      "23505": "Já existe uma conta com esse nome.",
      P0002: "Essa conta não existe mais. Atualize a página.",
    });
  }
  refresh();
  return OK;
}

// Arquivar tira a conta das listas de escolha; o que já foi lançado continua.
export async function arquivarConta(contaId: string, arquivar: boolean): Promise<Estado> {
  const { supabase } = await exigirLoginCompleto();
  const { data, error } = await supabase.from("conta").update({ arquivada: arquivar }).eq("id", contaId).select("id");
  if (error) return erroDoBanco(error, {});
  if (data.length === 0) return { erro: "Essa conta não existe mais. Atualize a página." };
  refresh();
  return OK;
}

export async function criarInstituicao(_anterior: Estado, dados: FormData): Promise<Estado> {
  const nome = campo(dados, "nome");
  if (!nome) return { erro: "Dê um nome à instituição." };
  const longo = textoLongo(["Nome", nome, MAXIMO.cadastro]);
  if (longo) return { erro: longo };

  const { supabase } = await exigirLoginCompleto();
  const { error } = await supabase.from("instituicao").insert({ nome });
  if (error) return erroDoBanco(error, { "23505": "Essa instituição já está cadastrada." });
  refresh();
  return OK;
}

export async function ligarApp(appId: string, _anterior: Estado, dados: FormData): Promise<Estado> {
  const instituicao = campo(dados, "instituicao") || null;
  const { supabase } = await exigirLoginCompleto();
  const { error } = await supabase.from("app_origem").update({ instituicao_id: instituicao }).eq("id", appId);
  if (error) return erroDoBanco(error, { "23503": "Essa instituição não existe mais. Atualize a página." });
  refresh();
  return OK;
}
