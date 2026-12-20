import { z } from "zod";
import { mesVizinho } from "@/lib/datas/mes";
import { porcentagemDoOrcamento, situacaoDoOrcamento } from "@/lib/painel/contas";
import { dado, data, id, inicioDoMes, mes, talvez, type Contexto } from "../base";
import { ferramenta } from "../ferramenta";

// A porcentagem do limite já gasta e a situação da categoria, como no painel:
// passou (acima do limite), perto (80% ou mais) ou dentro. Sem limite, nulas.
function situacao(gasto: number | string, orcamento: number | string | null) {
  if (orcamento === null) return { porcentagem: null, situacao: null };
  return {
    porcentagem: porcentagemDoOrcamento(Number(gasto), Number(orcamento)),
    situacao: situacaoDoOrcamento(Number(gasto), Number(orcamento)),
  };
}

// Leitura: o que a IA consulta para responder, auditar e analisar. Nenhuma
// grava nada.

type Nomes = { contas: Map<string, string>; cartoes: Map<string, string>; categorias: Map<string, string> };

async function nomes(ctx: Contexto): Promise<Nomes> {
  const [contas, cartoes, categorias] = await Promise.all([
    ctx.ler.from("conta").select("id, nome"),
    ctx.ler.from("cartao").select("id, nome"),
    ctx.ler.from("categoria").select("id, nome"),
  ]);
  const mapa = (linhas: { id: string; nome: string }[]) => new Map(linhas.map((l) => [l.id, l.nome]));
  return { contas: mapa(dado(contas)), cartoes: mapa(dado(cartoes)), categorias: mapa(dado(categorias)) };
}

const COLUNAS_DO_MOVIMENTO =
  "id, tipo, status, valor, data, data_pagamento, forma, conta_id, conta_destino_id, cartao_id, fatura_id, " +
  "categoria_id, descricao, estabelecimento, parcelamento_id, numero_parcela, num_parcelas, conta_fixa_id, " +
  "mes_conta_fixa, estorno_de, motivo, saldo_inicial, criado_em";

type Movimento = {
  id: string;
  conta_id: string | null;
  conta_destino_id: string | null;
  cartao_id: string | null;
  categoria_id: string | null;
  valor: number;
  [campo: string]: unknown;
};

function comNomes(m: Movimento, n: Nomes) {
  return {
    ...m,
    conta: m.conta_id ? (n.contas.get(m.conta_id) ?? null) : null,
    conta_destino: m.conta_destino_id ? (n.contas.get(m.conta_destino_id) ?? null) : null,
    cartao: m.cartao_id ? (n.cartoes.get(m.cartao_id) ?? null) : null,
    categoria: m.categoria_id ? (n.categorias.get(m.categoria_id) ?? null) : null,
  };
}

const TIPOS = ["saida", "entrada", "transferencia", "pagamento_fatura", "estorno", "ajuste"] as const;
const STATUS = ["prevista", "a_pagar", "na_fatura", "realizada"] as const;

export const leitura = [
  ferramenta({
    nome: "ver_cadastros",
    titulo: "Ver cadastros",
    descricao:
      "Tudo o que está cadastrado, com os ids que as outras ferramentas pedem: contas (com saldo e o disponível com o cheque especial), " +
      "cartões (com limite, em aberto e finais), categorias (gasto ou entrada, com orçamento mensal), contas fixas, metas, " +
      "instituições e os apps que mandam notificação. Conta, cartão e categoria trazem a cor do marcador nas telas. " +
      "Comece por aqui antes de lançar ou editar.",
    entrada: z.object({}),
    escreve: false,
    rodar: async (ctx) => {
      const [perfil, saldos, contas, cartoes, limites, categorias, contasFixas, metas, instituicoes, apps] =
        await Promise.all([
          ctx.ler.from("usuario").select("nome, conta_principal_id").maybeSingle(),
          ctx.ler.rpc("saldos"),
          ctx.ler.from("conta").select("id, nome, tipo, instituicao_id, cheque_especial, arquivada, cor").order("nome"),
          ctx.ler
            .from("cartao")
            .select("id, nome, instituicao_id, bandeira, limite, dia_fechamento, dia_vencimento, conta_pagadora_id, finais, arquivado, cor")
            .order("nome"),
          ctx.ler.rpc("limites_dos_cartoes"),
          ctx.ler.from("categoria").select("id, nome, tipo, orcamento_mensal, cor").order("tipo").order("nome"),
          ctx.ler
            .from("conta_fixa")
            .select("id, nome, direcao, valor_estimado, dia_vencimento, categoria_id, forma, conta_id, cartao_id, ativa, termina_em")
            .order("nome"),
          ctx.ler.from("meta").select("id, nome, valor_alvo, prazo, descricao").order("nome"),
          ctx.ler.from("instituicao").select("id, nome").order("nome"),
          ctx.ler.from("app_origem").select("id, nome, pacote_android, instituicao_id, ativo").order("nome"),
        ]);
      type Saldo = { conta_id: string; saldo: number; disponivel: number };
      type Limite = { cartao_id: string; em_aberto: number; disponivel: number };
      const saldoPorConta = new Map((dado(saldos) as Saldo[]).map((s) => [s.conta_id, s]));
      const limitePorCartao = new Map((dado(limites) as Limite[]).map((l) => [l.cartao_id, l]));
      const eu = talvez(perfil);
      const principal = eu?.conta_principal_id ?? null;
      return {
        hoje: ctx.hoje,
        nome: eu?.nome ?? null,
        conta_principal_id: principal,
        contas: dado(contas).map((c) => ({
          ...c,
          principal: c.id === principal,
          saldo: saldoPorConta.get(c.id)?.saldo ?? null,
          disponivel: saldoPorConta.get(c.id)?.disponivel ?? null,
        })),
        cartoes: dado(cartoes).map((c) => ({
          ...c,
          em_aberto: limitePorCartao.get(c.id)?.em_aberto ?? null,
          disponivel: limitePorCartao.get(c.id)?.disponivel ?? null,
        })),
        categorias: dado(categorias),
        contas_fixas: dado(contasFixas),
        metas: dado(metas),
        instituicoes: dado(instituicoes),
        apps_de_origem: dado(apps),
      };
    },
  }),

  ferramenta({
    nome: "resumo_do_mes",
    titulo: "Resumo do mês",
    descricao:
      "O painel de um mês: saldo de cada conta, orçamento por categoria (gasto, previsto e, nas que têm limite, a porcentagem " +
      "gasta e a situação: passou, perto ou dentro), entradas e saídas do mês, faturas a pagar e limite dos cartões. " +
      "No crédito, a compra conta no orçamento do mês do vencimento da fatura.",
    entrada: z.object({ mes: mes().optional().describe("AAAA-MM; sem ele, o mês de hoje") }),
    escreve: false,
    rodar: async (ctx, { mes: pedido }) => {
      const alvo = inicioDoMes(pedido ?? ctx.hoje.slice(0, 7));
      const [saldos, orcamento, fluxo, faturas, limites] = await Promise.all([
        ctx.ler.rpc("saldos"),
        ctx.ler.rpc("orcamento_do_mes", { mes: alvo }),
        ctx.ler.rpc("fluxo_do_mes", { mes: alvo }),
        ctx.ler.rpc("faturas_a_pagar"),
        ctx.ler.rpc("limites_dos_cartoes"),
      ]);
      return {
        mes: alvo.slice(0, 7),
        saldos: dado(saldos),
        orcamento: (dado(orcamento) as { gasto: number; orcamento: number | null }[]).map((l) => ({
          ...l,
          ...situacao(l.gasto, l.orcamento),
        })),
        fluxo: dado(fluxo)?.[0] ?? null,
        faturas_a_pagar: dado(faturas),
        limites_dos_cartoes: dado(limites),
      };
    },
  }),

  ferramenta({
    nome: "buscar_movimentos",
    titulo: "Buscar movimentos",
    descricao:
      "Lista movimentos com filtros: compras (saida), entradas, transferências, pagamentos de fatura, estornos e ajustes, " +
      "inclusive as previstas das contas fixas e as parcelas futuras. Filtra pela data do movimento (na compra, a data da compra). " +
      "Sem datas, o mês de hoje. Devolve os nomes de conta, cartão e categoria junto dos ids, a quantidade e a soma dos valores listados.",
    entrada: z.object({
      desde: data().optional(),
      ate: data().optional(),
      tipos: z.array(z.enum(TIPOS)).optional(),
      status: z.array(z.enum(STATUS)).optional(),
      conta_id: id().optional(),
      cartao_id: id().optional(),
      categoria_id: id().optional(),
      fatura_id: id().optional(),
      parcelamento_id: id().optional().describe("As parcelas de uma compra parcelada"),
      conta_fixa_id: id().optional(),
      texto: z.string().trim().min(1).max(80).optional().describe("Procura na descrição e no estabelecimento"),
      limite: z.number().int().min(1).max(500).default(100),
    }),
    escreve: false,
    rodar: async (ctx, f) => {
      const semDatas = !f.desde && !f.ate && !f.fatura_id && !f.parcelamento_id;
      const desde = f.desde ?? (semDatas ? inicioDoMes(ctx.hoje.slice(0, 7)) : undefined);
      const ate = f.ate ?? (semDatas ? ctx.hoje : undefined);

      let consulta = ctx.ler.from("movimento").select(COLUNAS_DO_MOVIMENTO, { count: "exact" });
      if (desde) consulta = consulta.gte("data", desde);
      if (ate) consulta = consulta.lte("data", ate);
      if (f.tipos?.length) consulta = consulta.in("tipo", f.tipos);
      if (f.status?.length) consulta = consulta.in("status", f.status);
      if (f.conta_id) consulta = consulta.or(`conta_id.eq.${f.conta_id},conta_destino_id.eq.${f.conta_id}`);
      if (f.cartao_id) consulta = consulta.eq("cartao_id", f.cartao_id);
      if (f.categoria_id) consulta = consulta.eq("categoria_id", f.categoria_id);
      if (f.fatura_id) consulta = consulta.eq("fatura_id", f.fatura_id);
      if (f.parcelamento_id) consulta = consulta.eq("parcelamento_id", f.parcelamento_id);
      if (f.conta_fixa_id) consulta = consulta.eq("conta_fixa_id", f.conta_fixa_id);
      if (f.texto) {
        // A sintaxe do filtro "or" do PostgREST usa vírgula e parênteses.
        const termo = f.texto.replace(/[,()*%\\]/g, " ").trim();
        if (termo) consulta = consulta.or(`descricao.ilike.*${termo}*,estabelecimento.ilike.*${termo}*`);
      }
      const resultado = await consulta
        .order("data", { ascending: false })
        .order("criado_em", { ascending: false })
        .limit(f.limite);
      const linhas = dado(resultado) as unknown as Movimento[];
      const n = await nomes(ctx);
      return {
        periodo: { desde: desde ?? null, ate: ate ?? null },
        encontrados: resultado.count ?? linhas.length,
        listados: linhas.length,
        soma_dos_listados: Math.round(linhas.reduce((s, m) => s + Number(m.valor), 0) * 100) / 100,
        movimentos: linhas.map((m) => comNomes(m, n)),
      };
    },
  }),

  ferramenta({
    nome: "gastos_por_categoria",
    titulo: "Gastos por categoria, mês a mês",
    descricao:
      "Quanto foi gasto em cada categoria em cada mês, com o orçamento e o previsto, pela mesma conta do painel. " +
      "Nas categorias com limite, cada mês traz a porcentagem gasta e a situação (passou, perto ou dentro). " +
      "Serve para comparar meses, achar gasto fora do normal e planejar.",
    entrada: z.object({
      meses: z.number().int().min(1).max(24).default(6),
      ate: mes().optional().describe("AAAA-MM do último mês; sem ele, o mês de hoje"),
    }),
    escreve: false,
    rodar: async (ctx, { meses, ate }) => {
      const ultimo = ate ?? ctx.hoje.slice(0, 7);
      const lista = Array.from({ length: meses }, (_, i) => mesVizinho(ultimo, i - meses + 1));
      const porMes = await Promise.all(lista.map((m) => ctx.ler.rpc("orcamento_do_mes", { mes: inicioDoMes(m) })));
      type Linha = { categoria_id: string; nome: string; orcamento: number | null; gasto: number; previsto: number };
      const categorias = new Map<string, { categoria_id: string; nome: string; orcamento: number | null; por_mes: Record<string, { gasto: number; previsto: number } & ReturnType<typeof situacao>> }>();
      porMes.forEach((r, i) => {
        for (const linha of dado(r) as Linha[]) {
          const atual = categorias.get(linha.categoria_id) ?? {
            categoria_id: linha.categoria_id,
            nome: linha.nome,
            orcamento: linha.orcamento,
            por_mes: {},
          };
          atual.por_mes[lista[i]] = { gasto: linha.gasto, previsto: linha.previsto, ...situacao(linha.gasto, linha.orcamento) };
          categorias.set(linha.categoria_id, atual);
        }
      });
      return { meses: lista, categorias: [...categorias.values()] };
    },
  }),

  ferramenta({
    nome: "ver_faturas",
    titulo: "Ver faturas",
    descricao:
      "As faturas dos cartões de um mês de referência (o mês do vencimento), com status, datas, total, pagamentos e as compras " +
      "e estornos de cada uma. Com fatura_id, só ela. Sem mês, o mês de hoje.",
    entrada: z.object({
      mes: mes().optional(),
      cartao_id: id().optional(),
      fatura_id: id().optional(),
    }),
    escreve: false,
    rodar: async (ctx, { mes: pedido, cartao_id, fatura_id }) => {
      let consulta = ctx.ler
        .from("fatura")
        .select("id, cartao_id, mes_referencia, data_fechamento, vencimento, status");
      if (fatura_id) consulta = consulta.eq("id", fatura_id);
      else consulta = consulta.eq("mes_referencia", inicioDoMes(pedido ?? ctx.hoje.slice(0, 7)));
      if (cartao_id) consulta = consulta.eq("cartao_id", cartao_id);
      const faturas = dado(await consulta.order("vencimento"));
      const ids = faturas.map((f) => f.id);
      const [itens, pagamentos, n] = await Promise.all([
        ctx.ler
          .from("movimento")
          .select("id, tipo, fatura_id, valor, data, descricao, estabelecimento, categoria_id, estorno_de, parcelamento_id, numero_parcela, num_parcelas, status")
          .in("tipo", ["saida", "estorno"])
          .in("fatura_id", ids)
          .order("data"),
        ctx.ler.from("movimento").select("id, fatura_id, conta_id, data, valor").eq("tipo", "pagamento_fatura").in("fatura_id", ids),
        nomes(ctx),
      ]);
      const compras = dado(itens);
      const pagos = dado(pagamentos);
      return faturas.map((f) => {
        const daFatura = compras.filter((c) => c.fatura_id === f.id);
        const total = daFatura.reduce((s, c) => s + (c.tipo === "estorno" ? -Number(c.valor) : Number(c.valor)), 0);
        return {
          ...f,
          cartao: n.cartoes.get(f.cartao_id) ?? null,
          total: Math.round(total * 100) / 100,
          pagamentos: pagos
            .filter((p) => p.fatura_id === f.id)
            .map((p) => ({ ...p, conta: n.contas.get(p.conta_id) ?? null })),
          compras: daFatura.map((c) => ({
            ...c,
            categoria: c.categoria_id ? (n.categorias.get(c.categoria_id) ?? null) : null,
          })),
        };
      });
    },
  }),

  ferramenta({
    nome: "ver_caixa_de_entrada",
    titulo: "Ver caixa de entrada",
    descricao:
      "As notificações do celular para auditar: as em dúvida (a regra não soube lançar), as compras que a regra lançou e " +
      "ainda não foram conferidas (com o lançamento), e as que a regra descartou ou marcou como duplicata (as 30 mais recentes).",
    entrada: z.object({}),
    escreve: false,
    rodar: async (ctx) => {
      const CAMPOS =
        "id, pacote_android, texto_original, recebida_em, lida_em, classificacao, status, extraido, motivo, duplicata_de, movimento_id, app_origem(nome)";
      const [novas, lancadas, descartadas] = await Promise.all([
        ctx.ler.from("notificacao").select(CAMPOS).eq("status", "nova").order("recebida_em", { ascending: false }),
        ctx.ler
          .from("notificacao")
          .select(`${CAMPOS}, lancamento:movimento(id, valor, data, forma, conta_id, cartao_id, categoria_id, estabelecimento, descricao, status)`)
          .eq("status", "aprovada")
          .eq("decidido_por", "regra")
          .order("recebida_em", { ascending: false }),
        ctx.ler
          .from("notificacao")
          .select(CAMPOS)
          .in("status", ["descartada", "duplicata"])
          .eq("decidido_por", "regra")
          .order("decidido_em", { ascending: false })
          .limit(30),
      ]);
      const todas = dado(novas);
      return {
        em_duvida: todas.filter((x) => x.lida_em !== null),
        ainda_sendo_lidas: todas.filter((x) => x.lida_em === null).length,
        lancadas_pela_regra_a_conferir: dado(lancadas),
        descartadas_pela_regra: dado(descartadas),
      };
    },
  }),

  ferramenta({
    nome: "ver_historico",
    titulo: "Ver histórico",
    descricao:
      "As últimas operações, de quem quer que seja (você, a IA ou a regra), com o motivo, os registros mudados e se ainda dá para " +
      "desfazer. Use o historico_id em desfazer_operacao.",
    entrada: z.object({
      antes_de: z.string().datetime({ offset: true }).optional().describe("Para paginar: o feito_em da última operação vista"),
      limite: z.number().int().min(1).max(100).default(30),
    }),
    escreve: false,
    rodar: async (ctx, { antes_de, limite }) =>
      dado(await ctx.ler.rpc("operacoes_do_historico", { antes_de: antes_de ?? null, limite })),
  }),
];
