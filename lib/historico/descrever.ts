// Texto da tela de histórico: o resumo de cada operação e o que mudou em cada
// registro. Uma operação é tudo o que uma ação gravou junto (regra 34).
import { tituloDaNotificacao, type Extraido } from "@/lib/caixa/notificacao";
import { rotuloDaBandeira, type Bandeira } from "@/lib/contas/tipos";
import { formatarValor } from "@/lib/contas/valor";
import { dataCompleta, mesCurto } from "@/lib/datas/mes";
import { rotuloDaForma, type Forma } from "@/lib/despesas/formas";

export type Linha = Record<string, unknown>;
export type Registro = {
  id: number;
  tabela: string;
  registro_id: string;
  operacao: "INSERT" | "UPDATE" | "DELETE";
  antes: Linha | null;
  depois: Linha | null;
  desfaz: number | null; // a linha que este registro desfez
};
export type Autor = "voce" | "ia" | "regra";

// Nomes para mostrar no lugar dos ids. Fatura: "Latam · jan/2027".
export type Nomes = Map<string, string>;

export function rotuloDoAutor(autor: Autor): string {
  return autor === "voce" ? "Você" : autor === "ia" ? "IA" : "Automático";
}

// Completa os nomes com o que está nos próprios registros, para o que já foi
// excluído (uma categoria apagada não está mais na tabela).
export function completarNomes(nomes: Nomes, registros: Registro[]): Nomes {
  const completo = new Map(nomes);
  for (const r of registros) {
    const linha = r.depois ?? r.antes;
    if (!linha || completo.has(r.registro_id)) continue;
    if (r.tabela === "fatura") {
      const cartao = completo.get(String(linha.cartao_id)) ?? "Cartão";
      completo.set(r.registro_id, `${cartao} · ${mesCurto(String(linha.mes_referencia))}`);
    } else if (typeof linha.nome === "string") {
      completo.set(r.registro_id, linha.nome);
    }
  }
  return completo;
}

// --- Valores --------------------------------------------------------------------------

const ROTULOS: Record<string, string> = {
  valor: "valor",
  valor_total: "valor total",
  valor_estimado: "valor estimado",
  valor_alvo: "valor da meta",
  preco: "preço",
  preco_parcelado: "preço parcelado",
  parcelas_max: "parcela em até",
  prioridade: "prioridade",
  comprada_em: "comprado em",
  orcamento_mensal: "orçamento mensal",
  data_compra: "data da compra",
  data: "data",
  data_pagamento: "data do pagamento",
  vencimento: "vencimento",
  data_fechamento: "fechamento",
  mes_referencia: "mês",
  mes_conta_fixa: "mês da conta fixa",
  termina_em: "último mês",
  prazo: "prazo",
  categoria_id: "categoria",
  conta_id: "conta",
  conta_destino_id: "conta de destino",
  conta_principal_id: "conta padrão",
  conta_pagadora_id: "conta pagadora",
  cartao_id: "cartão",
  instituicao_id: "instituição",
  fatura_id: "fatura",
  conta_fixa_id: "conta fixa",
  meta_id: "meta",
  concluida_em: "concluída em",
  descricao: "descrição",
  estabelecimento: "estabelecimento",
  forma: "forma",
  status: "situação",
  tipo: "tipo",
  direcao: "tipo",
  nome: "nome",
  final: "final",
  finais: "finais",
  numero_parcela: "parcela",
  num_parcelas: "parcelas",
  dia_vencimento: "dia do vencimento",
  dia_fechamento: "dia do fechamento",
  ativa: "ativa",
  ativo: "ativo",
  arquivada: "arquivada",
  arquivado: "arquivado",
  cheque_especial: "cheque especial",
  limite: "limite",
  bandeira: "bandeira",
  fisico: "final do cartão físico",
  motivo: "motivo",
  revogado_em: "revogado em",
  pacote_android: "pacote",
};

const DINHEIRO = new Set([
  "valor", "valor_total", "valor_estimado", "valor_alvo", "orcamento_mensal", "cheque_especial", "limite", "preco", "preco_parcelado",
]);
const DATAS = new Set(["data_compra", "data", "data_pagamento", "vencimento", "data_fechamento", "prazo", "concluida_em", "comprada_em"]);
const MESES = new Set(["mes_referencia", "mes_conta_fixa", "termina_em"]);
const IDS = new Set([
  "categoria_id", "conta_id", "conta_destino_id", "conta_principal_id", "conta_pagadora_id", "cartao_id",
  "instituicao_id", "fatura_id", "conta_fixa_id", "meta_id",
]);
const PRIORIDADES: Record<string, string> = { alta: "alta", media: "média", baixa: "baixa" };
const SITUACOES: Record<string, string> = {
  prevista: "prevista",
  a_pagar: "a pagar",
  na_fatura: "na fatura",
  paga: "paga",
  aberta: "aberta",
  fechada: "fechada",
  realizada: "realizada",
};
const TIPOS: Record<string, string> = {
  saida: "saída",
  entrada: "entrada",
  transferencia: "transferência",
  estorno: "estorno",
  ajuste: "ajuste",
  pagamento_fatura: "pagamento de fatura",
  guardar_meta: "guardar na meta",
  tirar_meta: "tirar da meta",
  corrente: "corrente",
  cartao: "cartão",
  poupanca: "poupança",
  dinheiro: "dinheiro",
  gasto: "gasto",
};

// A compra e o estorno são movimentos de saída e de estorno. As operações de
// antes da tabela única gravaram a compra na tabela despesa.
export function ehCompra(tabela: string, linha: Linha): boolean {
  return tabela === "despesa" || (tabela === "movimento" && (linha.tipo === "saida" || linha.tipo === "estorno"));
}

// A linha diz de quem é o campo: a compra realizada aparece como paga.
export function formatarCampo(campo: string, valor: unknown, nomes: Nomes, linha?: Linha): string {
  if (valor === null || valor === undefined || valor === "") return "vazio";
  if (typeof valor === "boolean") return valor ? "sim" : "não";
  if (Array.isArray(valor)) return valor.length > 0 ? valor.join(", ") : "vazio";
  const texto = String(valor);
  if (DINHEIRO.has(campo)) return formatarValor(Number(valor));
  if (DATAS.has(campo)) return dataCompleta(texto.slice(0, 10));
  if (MESES.has(campo)) return mesCurto(texto.slice(0, 10));
  if (IDS.has(campo)) return nomes.get(texto) ?? "(excluído)";
  if (campo === "status") {
    if (texto === "realizada" && linha && ehCompra("movimento", linha)) return "paga";
    return SITUACOES[texto] ?? texto;
  }
  if (campo === "forma") return rotuloDaForma(texto as Forma);
  if (campo === "tipo" || campo === "direcao") return TIPOS[texto] ?? texto;
  if (campo === "bandeira") return rotuloDaBandeira(texto as Bandeira);
  if (campo === "prioridade") return PRIORIDADES[texto] ?? texto;
  if (campo === "parcelas_max") return `${texto}×`;
  if (campo === "revogado_em") return dataCompleta(texto.slice(0, 10));
  return texto;
}

// O que mudou numa edição, como "valor: R$ 100,00 → R$ 120,00". Só os campos
// que a pessoa reconhece; os internos (ids, dono, datas de criação) ficam fora.
export function mudancas(antes: Linha, depois: Linha, nomes: Nomes): string[] {
  return Object.keys(ROTULOS)
    .filter((campo) => campo in antes && JSON.stringify(antes[campo]) !== JSON.stringify(depois[campo]))
    .map(
      (campo) =>
        `${ROTULOS[campo]}: ${formatarCampo(campo, antes[campo], nomes, antes)} → ${formatarCampo(campo, depois[campo], nomes, depois)}`,
    );
}

// --- Registros ---------------------------------------------------------------------------

const ENTIDADES: Record<string, { nome: string; feminino: boolean }> = {
  // despesa e parcelamento: só nas operações de antes da tabela única.
  despesa: { nome: "Despesa", feminino: true },
  movimento: { nome: "Movimento", feminino: false },
  fatura: { nome: "Fatura", feminino: true },
  parcelamento: { nome: "Compra parcelada", feminino: true },
  conta_fixa: { nome: "Conta fixa", feminino: true },
  conta: { nome: "Conta", feminino: true },
  cartao: { nome: "Cartão", feminino: false },
  categoria: { nome: "Categoria", feminino: true },
  // Os finais viraram uma coluna do cartão: a tabela fica aqui só para as
  // operações antigas do histórico.
  cartao_final: { nome: "Final do cartão", feminino: false },
  instituicao: { nome: "Instituição", feminino: true },
  app_origem: { nome: "App de origem", feminino: false },
  usuario: { nome: "Perfil", feminino: false },
  dispositivo: { nome: "Celular", feminino: false },
  notificacao: { nome: "Notificação", feminino: true },
  meta: { nome: "Meta", feminino: true },
  compra_planejada: { nome: "Item da lista de compras", feminino: false },
};

function valorDe(linha: Linha): number {
  return Number(linha.valor ?? linha.valor_total ?? linha.valor_estimado ?? 0);
}

// O nome do movimento pelo tipo: a compra é a despesa, como na tela.
function entidadeDo(tabela: string, linha: Linha): { nome: string; feminino: boolean } {
  if (linha.estorno_de) return { nome: "Estorno", feminino: false };
  if (tabela === "movimento" && linha.tipo === "saida") return { nome: "Despesa", feminino: true };
  if (tabela === "movimento" && linha.tipo === "pagamento_fatura") return { nome: "Pagamento de fatura", feminino: false };
  return ENTIDADES[tabela] ?? { nome: tabela, feminino: false };
}

// Como reconhecer o registro: a descrição, o nome ou a fatura.
function quem(tabela: string, linha: Linha, registroId: string, nomes: Nomes): string {
  if (tabela === "fatura") return nomes.get(registroId) ?? "fatura";
  // O saldo inicial se reconhece pela conta, não pela descrição, que é sempre a mesma.
  if (tabela === "movimento" && linha.saldo_inicial === true) return formatarCampo("conta_id", linha.conta_id, nomes);
  // O lançamento da meta se reconhece pela meta e pela conta de onde sai ou para onde volta.
  if (tabela === "movimento" && linha.meta_id) {
    const meta = formatarCampo("meta_id", linha.meta_id, nomes);
    const conta = formatarCampo("conta_id", linha.conta_id, nomes);
    return linha.tipo === "guardar_meta" ? `${conta} → ${meta}` : linha.tipo === "tirar_meta" ? `${meta} → ${conta}` : meta;
  }
  if (tabela === "despesa" || tabela === "movimento") {
    const texto = linha.descricao ?? linha.estabelecimento;
    if (typeof texto === "string" && texto) return texto;
    if (linha.conta_fixa_id) return nomes.get(String(linha.conta_fixa_id)) ?? "conta fixa";
    if (tabela === "movimento" && linha.tipo === "pagamento_fatura") return formatarCampo("fatura_id", linha.fatura_id, nomes);
    if (!ehCompra(tabela, linha)) {
      const conta = formatarCampo("conta_id", linha.conta_id, nomes);
      return linha.tipo === "transferencia" ? `${conta} → ${formatarCampo("conta_id", linha.conta_destino_id, nomes)}` : conta;
    }
    return linha.categoria_id ? (nomes.get(String(linha.categoria_id)) ?? "sem descrição") : "sem descrição";
  }
  if (tabela === "parcelamento") return String(linha.descricao ?? linha.estabelecimento ?? "compra parcelada");
  if (tabela === "cartao_final") return `final ${String(linha.final)}`;
  if (tabela === "usuario") return String(linha.nome ?? "perfil");
  if (tabela === "notificacao") {
    return tituloDaNotificacao({ texto_original: String(linha.texto_original ?? ""), extraido: (linha.extraido ?? null) as Extraido });
  }
  return typeof linha.nome === "string" ? linha.nome : (nomes.get(registroId) ?? "");
}

function comValor(tabela: string, linha: Linha): string {
  if (!["despesa", "movimento", "parcelamento", "conta_fixa"].includes(tabela)) return "";
  return ` · ${formatarValor(Math.abs(valorDe(linha)))}`;
}

export type Detalhe = { titulo: string; mudancas: string[] };

export function descreverRegistro(r: Registro, nomes: Nomes): Detalhe {
  const linha = (r.depois ?? r.antes ?? {}) as Linha;
  const entidade = entidadeDo(r.tabela, linha);
  const o = entidade.feminino ? "a" : "o";
  const nome = entidade.nome;
  const verbo =
    r.operacao === "INSERT"
      ? r.tabela === "despesa" || r.tabela === "movimento" ? `lançad${o}` : `criad${o}`
      : r.operacao === "DELETE" ? `excluíd${o}` : `alterad${o}`;
  const alvo = quem(r.tabela, linha, r.registro_id, nomes);
  const titulo = `${nome} ${verbo}${alvo ? `: ${alvo}` : ""}${r.operacao === "UPDATE" ? "" : comValor(r.tabela, linha)}`;
  return {
    titulo,
    mudancas: r.operacao === "UPDATE" && r.antes && r.depois ? mudancas(r.antes, r.depois, nomes) : [],
  };
}

// --- Resumo da operação ----------------------------------------------------------------------

function mudou(r: Registro, campo: string): boolean {
  return JSON.stringify(r.antes?.[campo]) !== JSON.stringify(r.depois?.[campo]);
}

function so(r: Registro, campos: string[]): boolean {
  return Object.keys(ROTULOS).every((campo) => campos.includes(campo) || !mudou(r, campo));
}

export function resumoDaOperacao(registros: Registro[], nomes: Nomes): string {
  const de = (tabela: string) => registros.filter((r) => r.tabela === tabela);
  const linha = (r: Registro) => (r.depois ?? r.antes ?? {}) as Linha;
  const valor = (r: Registro) => formatarValor(Math.abs(valorDe(linha(r))));

  // A compra: o movimento de saída ou de estorno, ou a despesa nas operações
  // antigas.
  const compras = registros.filter((r) => ehCompra(r.tabela, linha(r)));

  // Caixa de entrada: a leitura automática e as decisões sobre a notificação.
  // As notificações ligadas a ela só acompanham (a despesa, a duplicata). A
  // mesma notificação pode mudar duas vezes na leitura (lida, depois ligada
  // como duplicata): vale a última mudança.
  const ultima = new Map<string, Registro>();
  for (const r of de("notificacao")) {
    if (r.operacao === "UPDATE" && (mudou(r, "status") || mudou(r, "lida_em") || mudou(r, "decidido_por"))) ultima.set(r.registro_id, r);
  }
  const decididas = [...ultima.values()];
  if (decididas.length > 1) {
    const quantas = (status: string, um: string, varios: string) => {
      const n = decididas.filter((r) => r.depois?.status === status).length;
      return n === 0 ? null : `${n} ${n === 1 ? um : varios}`;
    };
    const partes = [
      quantas("aprovada", "lançada", "lançadas"),
      quantas("descartada", "descartada", "descartadas"),
      quantas("duplicata", "duplicata", "duplicatas"),
      quantas("nova", "em dúvida", "em dúvida"),
    ].filter(Boolean);
    return `Leitura de ${decididas.length} notificações: ${partes.join(", ")}`;
  }
  const decidida = decididas[0];
  if (decidida) {
    const alvo = quem("notificacao", linha(decidida), decidida.registro_id, nomes);
    const antes = decidida.antes?.status;
    const depois = decidida.depois?.status;
    const despesa = compras[0];
    if (depois === "nova" && antes !== "nova") return `Notificação reaberta: ${alvo}`;
    if (depois === "nova") return `Notificação em dúvida: ${alvo}`;
    if (depois === "aprovada" && antes === "nova" && despesa) {
      const compra = `${quem(despesa.tabela, linha(despesa), despesa.registro_id, nomes)} · ${valor(despesa)}`;
      if (despesa.operacao === "UPDATE" && despesa.antes?.status === "prevista") return `Conta fixa confirmada pela notificação: ${compra}`;
      return `Compra lançada da notificação: ${compra}`;
    }
    if (depois === "aprovada" && antes === "aprovada") return `Compra conferida: ${alvo}`;
    if (depois === "descartada") return `Notificação descartada: ${alvo}`;
    if (depois === "duplicata") return `Notificação marcada como duplicata: ${alvo}`;
    return `Notificação alterada: ${alvo}`;
  }

  // Fatura: pagar, desfazer o pagamento, fechar, corrigir as datas.
  for (const f of de("fatura").filter((r) => r.operacao === "UPDATE")) {
    const fatura = nomes.get(f.registro_id) ?? "fatura";
    const antes = f.antes?.status;
    const depois = f.depois?.status;
    if (depois === "paga" && antes !== "paga") {
      const pagamento = de("movimento").find(
        (m) => m.operacao === "INSERT" && m.depois?.tipo === "pagamento_fatura" && m.depois?.fatura_id === f.registro_id,
      );
      return `Fatura paga: ${fatura}${pagamento ? ` · ${valor(pagamento)}` : ""}`;
    }
    if (antes === "paga" && depois !== "paga") return `Pagamento da fatura desfeito: ${fatura}`;
    if (antes === "aberta" && depois === "fechada") return `Fatura fechada: ${fatura}`;
    if (mudou(f, "vencimento") || mudou(f, "data_fechamento")) return `Datas da fatura corrigidas: ${fatura}`;
  }

  // A compra parcelada: as parcelas são movimentos do mesmo grupo. Lançar,
  // excluir e editar a compra inteira mexem em várias; mexer numa parcela só
  // fica com o resumo da despesa, mais abaixo.
  const parcelas = de("movimento").filter((r) => linha(r).parcelamento_id);
  if (parcelas.length > 1) {
    const primeira = [...parcelas].sort((a, b) => Number(linha(a).numero_parcela) - Number(linha(b).numero_parcela))[0];
    const alvo = quem("movimento", linha(primeira), primeira.registro_id, nomes);
    if (parcelas.every((r) => r.operacao === "INSERT")) {
      const total = parcelas.reduce((soma, r) => soma + Math.abs(valorDe(linha(r))), 0);
      return `Compra parcelada lançada: ${alvo} · ${formatarValor(total)} em ${String(linha(primeira).num_parcelas ?? parcelas.length)}x`;
    }
    if (parcelas.every((r) => r.operacao === "DELETE")) return `Compra parcelada excluída: ${alvo}`;
    if (parcelas.every((r) => r.operacao === "UPDATE" && so(r, ["fatura_id", "status"]))) return `Compra movida de fatura: ${alvo}`;
    return `Compra parcelada editada: ${alvo}`;
  }
  const parcelamento = de("parcelamento")[0];
  if (parcelamento) {
    const l = linha(parcelamento);
    const alvo = quem("parcelamento", l, parcelamento.registro_id, nomes);
    if (parcelamento.operacao === "INSERT") {
      return `Compra parcelada lançada: ${alvo} · ${valor(parcelamento)} em ${String(l.num_parcelas)}x`;
    }
    return parcelamento.operacao === "DELETE" ? `Compra parcelada excluída: ${alvo}` : `Compra parcelada editada: ${alvo}`;
  }

  const contaFixa = de("conta_fixa").find((r) => r.operacao !== "UPDATE" || !so(r, []));
  if (contaFixa) {
    const alvo = String(linha(contaFixa).nome);
    if (contaFixa.operacao === "INSERT") return `Conta fixa criada: ${alvo}`;
    if (contaFixa.operacao === "DELETE") return `Conta fixa excluída: ${alvo}`;
    if (contaFixa.antes?.ativa === true && contaFixa.depois?.ativa === false) return `Conta fixa desativada: ${alvo}`;
    if (contaFixa.antes?.ativa === false && contaFixa.depois?.ativa === true) return `Conta fixa reativada: ${alvo}`;
    // Apagar uma prevista "e as próximas" só muda o último mês.
    if (so(contaFixa, ["termina_em"])) {
      const fim = contaFixa.depois?.termina_em;
      return fim ? `Conta fixa vai até ${mesCurto(String(fim))}: ${alvo}` : `Conta fixa sem último mês: ${alvo}`;
    }
    return `Conta fixa editada: ${alvo}`;
  }

  // Criar ou excluir uma conta grava junto o saldo inicial e, na primeira, a
  // conta principal: o resumo é a conta.
  const contaNova = de("conta").find((r) => r.operacao !== "UPDATE");
  if (contaNova) {
    return `Conta ${contaNova.operacao === "INSERT" ? "criada" : "excluída"}: ${String(linha(contaNova).nome)}`;
  }
  const cartaoNovo = de("cartao").find((r) => r.operacao !== "UPDATE");
  if (cartaoNovo) {
    return `Cartão ${cartaoNovo.operacao === "INSERT" ? "criado" : "excluído"}: ${String(linha(cartaoNovo).nome)}`;
  }

  // A edição da conta grava junto o saldo inicial, que é um ajuste: o resumo é
  // a conta. O arquivar fica com o resumo próprio, mais abaixo.
  const contaEditada = de("conta").find((r) => r.operacao === "UPDATE" && !mudou(r, "arquivada"));
  if (contaEditada) return `Conta editada: ${String(linha(contaEditada).nome)}`;

  // "Já lancei": o lançamento solto passa a ser o do mês da conta fixa, e a
  // prevista daquele mês sai na mesma operação (issue #28).
  const ligado = de("movimento").find(
    (r) => r.operacao === "UPDATE" && !r.antes?.conta_fixa_id && Boolean(r.depois?.conta_fixa_id),
  );
  if (ligado) {
    const fixa = nomes.get(String(ligado.depois?.conta_fixa_id)) ?? "conta fixa";
    return `Lançamento ligado à conta fixa: ${fixa} · ${valor(ligado)}`;
  }

  for (const tabela of ["despesa", "movimento"]) {
    const r = de(tabela)[0];
    if (!r) continue;
    const l = linha(r);
    const alvo = quem(tabela, l, r.registro_id, nomes);
    const prevista = r.antes?.status === "prevista" || r.depois?.status === "prevista";
    if (r.operacao === "UPDATE" && r.antes?.status === "prevista" && r.depois?.status !== "prevista") {
      return `Conta fixa confirmada: ${alvo} · ${valor(r)}`;
    }
    if (prevista && r.operacao === "INSERT") return `Prevista gerada: ${alvo} · ${valor(r)}`;
    if (prevista && r.operacao === "DELETE") return `Prevista apagada: ${alvo}`;
    if (prevista && r.operacao === "UPDATE") return `Prevista editada: ${alvo} · ${valor(r)}`;
    if (ehCompra(tabela, l)) {
      const estorno = Boolean(l.estorno_de) || l.tipo === "estorno";
      const nome = estorno ? "Estorno" : "Despesa";
      if (r.operacao === "INSERT") return `${nome} lançad${estorno ? "o" : "a"}: ${alvo} · ${valor(r)}`;
      if (r.operacao === "DELETE") return `${nome} excluíd${estorno ? "o" : "a"}: ${alvo} · ${valor(r)}`;
      if (so(r, ["fatura_id", "status"]) && mudou(r, "fatura_id")) return `Compra movida de fatura: ${alvo}`;
      return `${nome} editad${estorno ? "o" : "a"}: ${alvo}`;
    }
    const tipo = String(l.tipo);
    if (l.meta_id) {
      const meta = formatarCampo("meta_id", l.meta_id, nomes);
      if (r.operacao === "DELETE") return `Lançamento da meta excluído: ${meta} · ${valor(r)}`;
      if (r.operacao === "UPDATE") return `Lançamento da meta editado: ${meta}`;
      const acao = tipo === "guardar_meta" ? "Guardado na meta" : tipo === "tirar_meta" ? "Tirado da meta" : "Ajuste da meta";
      return `${acao}: ${meta} · ${valor(r)}`;
    }
    const nome =
      tipo === "transferencia"
        ? "Transferência"
        : tipo === "ajuste"
          ? l.saldo_inicial
            ? "Saldo inicial"
            : "Ajuste de saldo"
          : tipo === "entrada"
            ? "Entrada"
            : tipo === "pagamento_fatura"
              ? "Pagamento de fatura"
              : "Movimento";
    const feminino = ["Transferência", "Entrada"].includes(nome);
    const o = feminino ? "a" : "o";
    if (r.operacao === "INSERT") return `${nome} lançad${o}: ${alvo} · ${valor(r)}`;
    if (r.operacao === "DELETE") return `${nome} excluíd${o}: ${alvo} · ${valor(r)}`;
    return `${nome} editad${o}: ${alvo}`;
  }

  const usuario = de("usuario").find((r) => r.operacao === "UPDATE");
  if (usuario && mudou(usuario, "conta_principal_id")) {
    return `Conta padrão trocada: ${formatarCampo("conta_principal_id", usuario.antes?.conta_principal_id, nomes)} → ${formatarCampo("conta_principal_id", usuario.depois?.conta_principal_id, nomes)}`;
  }

  const notificacoes = de("notificacao").filter((r) => r.operacao === "INSERT");
  if (notificacoes.length > 0) {
    return notificacoes.length === 1 ? "Notificação recebida do celular" : `${notificacoes.length} notificações recebidas do celular`;
  }

  const celular = de("dispositivo")[0];
  if (celular) {
    const alvo = String(linha(celular).nome);
    if (celular.operacao === "INSERT") return `Celular pareado: ${alvo}`;
    if (celular.depois?.revogado_em && !celular.antes?.revogado_em) return `Celular revogado: ${alvo}`;
  }

  const conta = de("conta")[0];
  if (conta) {
    const nome = String(linha(conta).nome);
    if (conta.antes?.arquivada === false && conta.depois?.arquivada === true) return `Conta arquivada: ${nome}`;
    if (conta.antes?.arquivada === true && conta.depois?.arquivada === false) return `Conta reativada: ${nome}`;
    return `Conta editada: ${nome}`;
  }
  const cartao = de("cartao")[0];
  if (cartao) {
    const nome = String(linha(cartao).nome);
    if (cartao.antes?.arquivado === false && cartao.depois?.arquivado === true) return `Cartão arquivado: ${nome}`;
    if (cartao.antes?.arquivado === true && cartao.depois?.arquivado === false) return `Cartão reativado: ${nome}`;
    return `Cartão editado: ${nome}`;
  }

  // A lista de compras. Excluir a categoria ou a meta solta o item na mesma
  // operação, antes de excluir: aí o resumo é a exclusão.
  const excluida = registros.find((r) => r.operacao === "DELETE" && ["categoria", "meta"].includes(r.tabela));
  const compra = de("compra_planejada")[0];
  if (compra && !excluida) {
    const nome = String(linha(compra).nome);
    if (compra.operacao === "INSERT") return `Item posto na lista de compras: ${nome}`;
    if (compra.operacao === "DELETE") return `Item tirado da lista de compras: ${nome}`;
    if (de("meta").some((r) => r.operacao === "INSERT")) return `Meta criada para a compra: ${nome}`;
    if (!compra.antes?.comprada_em && compra.depois?.comprada_em) return `Compra feita: ${nome}`;
    if (compra.antes?.comprada_em && !compra.depois?.comprada_em) return `Item de volta à lista de compras: ${nome}`;
    return `Item da lista de compras editado: ${nome}`;
  }
  if (excluida?.tabela === "categoria") return descreverRegistro(excluida, nomes).titulo;

  const meta = de("meta")[0];
  if (meta) {
    const nome = String(linha(meta).nome);
    if (meta.operacao === "INSERT") return `Meta criada: ${nome}`;
    if (meta.operacao === "DELETE") return `Meta excluída: ${nome}`;
    if (!meta.antes?.concluida_em && meta.depois?.concluida_em) return `Meta concluída: ${nome}`;
    if (meta.antes?.concluida_em && !meta.depois?.concluida_em) return `Meta reaberta: ${nome}`;
    return `Meta editada: ${nome}`;
  }

  // O resto: o primeiro registro, como nos detalhes.
  const primeiro = registros[0];
  return primeiro ? descreverRegistro(primeiro, nomes).titulo : "Operação vazia";
}

// O título da operação na lista. O desfazer leva o resumo do que desfez; o
// desfazer de um desfazer refaz, e o resumo é o dos próprios registros.
export type Operacao = { registros: Registro[]; desfaz_id: number | null; desfeitos: Registro[] | null };

export function tituloDaOperacao(op: Operacao, nomes: Nomes): { titulo: string; refaz: boolean; desfaz: boolean } {
  const desfeitos = op.desfeitos ?? [];
  if (op.desfaz_id === null || desfeitos.length === 0) {
    return { titulo: resumoDaOperacao(op.registros, nomes), refaz: false, desfaz: false };
  }
  if (desfeitos.some((r) => r.desfaz !== null)) {
    return { titulo: `Refez: ${resumoDaOperacao(op.registros, nomes)}`, refaz: true, desfaz: false };
  }
  return { titulo: `Desfez: ${resumoDaOperacao(desfeitos, nomes)}`, refaz: false, desfaz: true };
}
