// Lê o texto de uma notificação capturada no celular e diz o que ele é
// (pipeline de notificações, itens 2 a 4). Função pura, testada em ler.test.ts.
//
// Só vira compra o texto que bate com um modelo conhecido do app de origem: um
// valor em R$ num texto qualquer, como uma oferta de celular "em até 21x",
// nunca vira gasto. O resto passa pelo filtro 1 (descarte claro) e, se não for
// claramente descarte, fica em dúvida. Quem decide a conta e lança é o banco,
// que confere de novo o que sai daqui (aplicar_leitura).

export type FormaLida = "credito" | "debito";

export type Compra = {
  tipo: "compra";
  modelo: string; // qual modelo reconheceu o texto
  valor: string; // "1234.56", para o banco ler sem arredondar
  estabelecimento: string | null;
  final: string | null; // 4 dígitos do cartão, quando o texto traz
  forma: FormaLida | null; // vazio no Google Wallet, que não diz
  carteira: boolean; // Google Wallet: nunca lança sozinho
  cartao?: string; // nome do cartão no Google Wallet
};

export type Leitura =
  | Compra
  | { tipo: "descarte"; motivo: string }
  // valor: o primeiro valor em R$ do texto, só para já vir no formulário de
  // lançar. Nunca lança nada sozinho.
  | { tipo: "desconhecido"; motivo: string; valor?: string };

export const PACOTE_WALLET = "com.google.android.apps.walletnfcrel";

// R$ 1.234,56 · R$ 12,34 · R$12,34 (o iFood e o Wallet usam espaço inquebrável).
const VALOR = String.raw`R\$\s*((?:\d{1,3}(?:\.\d{3})+|\d+),\d{2})`;

function paraValor(texto: string) {
  return texto.replace(/\./g, "").replace(",", ".");
}

type Modelo = {
  nome: string;
  pacote: string;
  padrao: RegExp;
  ler: (m: RegExpMatchArray) => Omit<Compra, "tipo" | "modelo">;
};

// Um modelo por texto real que já chegou. Todo texto real novo vira caso de
// teste (pipeline, item 11) antes de virar modelo.
const MODELOS: Modelo[] = [
  {
    // Compra aprovada
    // Compra de R$ 12,34 aprovada em LOJA.
    // O saldo do benefício é uma conta corrente própria: a compra é débito nela.
    nome: "ifood-compra",
    pacote: "br.com.ifood.benefits",
    padrao: new RegExp(String.raw`^Compra aprovada\nCompra de ${VALOR} aprovada em (.+?)\.?$`),
    ler: (m) => ({ valor: paraValor(m[1]), estabelecimento: m[2], final: null, forma: "debito", carteira: false }),
  },
  {
    // LOJA
    // R$ 12,34 com iFood Benefícios ••1234
    // O nome do cartão termina na última letra antes dos pontos: com (.+?), um
    // texto só de pontos levava segundos para ser recusado.
    nome: "wallet-compra",
    pacote: PACOTE_WALLET,
    padrao: new RegExp(String.raw`^(.+)\n${VALOR} com (.*[^\s•])\s*•+\s*(\d{4})$`),
    ler: (m) => ({
      valor: paraValor(m[2]),
      estabelecimento: m[1],
      final: m[4],
      forma: null,
      carteira: true,
      cartao: m[3],
    }),
  },
  {
    // Compra no crédito aprovada
    // Compra de R$ 12,34 APROVADA em LOJA para o cartão com final 1234.
    nome: "nubank-credito",
    pacote: "com.nu.production",
    padrao: new RegExp(
      String.raw`^Compra no crédito aprovada\nCompra de ${VALOR} APROVADA em (.+) para o cartão com final (\d{4})\.?$`,
    ),
    ler: (m) => ({ valor: paraValor(m[1]), estabelecimento: m[2], final: m[3], forma: "credito", carteira: false }),
  },
  {
    // Compra no débito aprovada
    // Compra de R$ 12,34 em LOJA
    // Sem final: a compra sai da conta corrente do Nubank, a instituição do app.
    nome: "nubank-debito",
    pacote: "com.nu.production",
    padrao: new RegExp(String.raw`^Compra no débito aprovada\nCompra de ${VALOR} em (.+?)\.?$`),
    ler: (m) => ({ valor: paraValor(m[1]), estabelecimento: m[2], final: null, forma: "debito", carteira: false }),
  },
];

function semAcento(texto: string) {
  return texto.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

function tem(texto: string, padrao: RegExp) {
  return padrao.test(texto);
}

const DUVIDA_TRANSACAO = "Parece uma transação, mas o texto não bate com nenhum modelo conhecido deste app.";
const DUVIDA = "O texto não bate com nenhum modelo conhecido deste app.";

// Filtro 1: só o que é claramente descarte. Na dúvida, dúvida.
function filtro1(texto: string): Leitura {
  const t = semAcento(texto);

  const primeiro = texto.match(new RegExp(VALOR));
  if (!primeiro) return { tipo: "descarte", motivo: "Sem valor em R$." };
  const duvida = (motivo: string): Leitura => ({ tipo: "desconhecido", motivo, valor: paraValor(primeiro[1]) });

  if (tem(t, /\b(negad[ao]|recusad[ao]|nao autorizad[ao]|nao aprovad[ao]|bloquead[ao])\b/)) {
    return { tipo: "descarte", motivo: "Compra recusada ou bloqueada." };
  }
  if (
    tem(t, /\bpre-?aprovad[ao]s?\b/) ||
    (tem(t, /\bemprestimo\b/) && tem(t, /\b(disponive(l|is)|simul[ae]|contrate|oferta|ate r\$)/))
  ) {
    return { tipo: "descarte", motivo: "Oferta de empréstimo ou crédito pré-aprovado." };
  }
  if (
    tem(t, /\bfatura\b/) &&
    tem(t, /\b(fechou|fechad[ao]|disponivel|vence|vencimento)\b/) &&
    !tem(t, /\b(pag[ao]|recebid[ao]|recebemos|confirmad[ao])\b/)
  ) {
    return { tipo: "descarte", motivo: "Aviso de fatura." };
  }
  if (tem(t, /\bagendad[ao]|\bagendamento\b/) && !tem(t, /\b(realizad[ao]|efetivad[ao]|enviad[ao]|concluid[ao]|debitad[ao]|pag[ao])\b/)) {
    return { tipo: "descarte", motivo: "Agendamento futuro." };
  }

  // Cara de transação: fica para a auditoria, mesmo com palavra de oferta.
  if (tem(t, /\b(compra|aprovad[ao]|pix|pagamento|pag[ao]|transferencia|transferiu|debit|saque|recebid[ao]|recebeu|estorn|parcela|cobranca|deposito)/)) {
    return duvida(DUVIDA_TRANSACAO);
  }

  if (
    tem(t, /\b(oferta|promocao|aproveite|confira|desconto|cupom|cashback|imperdivel)\b/) ||
    tem(t, /\bsem juros\b|\bem ate \d+x\b|\bclique aqui\b|\bpor tempo limitado\b/)
  ) {
    return { tipo: "descarte", motivo: "Oferta ou propaganda." };
  }
  if (tem(t, /\blimite\b/)) return { tipo: "descarte", motivo: "Aviso de limite." };

  return duvida(DUVIDA);
}

export function lerNotificacao(pacote: string, texto: string): Leitura {
  const limpo = texto.normalize("NFC").replace(/\r\n?/g, "\n").trim();

  for (const modelo of MODELOS) {
    if (modelo.pacote !== pacote) continue;
    const m = limpo.match(modelo.padrao);
    if (!m) continue;
    const compra = modelo.ler(m);
    const estabelecimento = compra.estabelecimento?.trim() || null;
    return { tipo: "compra", modelo: modelo.nome, ...compra, estabelecimento };
  }

  return filtro1(limpo);
}
