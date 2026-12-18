import { hojeEmSaoPaulo } from "@/lib/datas/mes";
import { lerForma, type Forma } from "@/lib/despesas/formas";

// O que a caixa de entrada mostra de cada notificação e o formulário de lançar
// já preenchido com o que foi lido. Funções puras, testadas em notificacao.test.ts.

// O que a leitura guardou (aplicar_leitura): o que o parser leu e o que o
// banco achou, como a conta e a prevista da conta fixa.
export type Extraido = {
  valor?: string;
  estabelecimento?: string | null;
  forma?: string | null;
  final?: string | null;
  carteira?: boolean;
  cartao?: string;
  conta_id?: string;
  conta_do_cartao?: string;
  prevista_id?: string;
} | null;

export type NotificacaoLida = { id: string; texto_original: string; recebida_em: string; extraido: Extraido };

const VALOR = /^\d{1,12}(\.\d{1,2})?$/;

export function valorLido(extraido: Extraido): number | null {
  return extraido?.valor && VALOR.test(extraido.valor) ? Number(extraido.valor) : null;
}

// A loja lida, ou a primeira linha do texto, cortada.
export function tituloDaNotificacao(n: Pick<NotificacaoLida, "texto_original" | "extraido">): string {
  const loja = n.extraido?.estabelecimento?.trim();
  if (loja) return loja;
  const linha = n.texto_original.split("\n").find((l) => l.trim())?.trim() ?? "";
  if (!linha) return "Notificação sem texto";
  return linha.length > 60 ? `${linha.slice(0, 59)}…` : linha;
}

export type DespesaPreenchida = {
  id: string;
  valor: number; // 0 quando não deu para ler: o campo fica vazio
  data_compra: string;
  forma: Forma;
  conta_id: string | null;
  categoria_id: string | null;
  descricao: string | null;
  estabelecimento: string | null;
  pago_em: string | null;
};

// A data é a da notificação, no fuso de São Paulo. No Google Wallet, que não
// diz a forma, a conta sugerida é a do cartão.
export function despesaDaNotificacao(n: NotificacaoLida): DespesaPreenchida {
  const e = n.extraido;
  return {
    id: n.id,
    valor: valorLido(e) ?? 0,
    data_compra: hojeEmSaoPaulo(new Date(n.recebida_em)),
    forma: (e?.forma && lerForma(e.forma)) || "debito",
    conta_id: e?.conta_id ?? e?.conta_do_cartao ?? null,
    categoria_id: null,
    descricao: null,
    estabelecimento: e?.estabelecimento?.trim() || null,
    pago_em: null,
  };
}

const DOIS_DIAS = 2 * 24 * 60 * 60 * 1000;

// As outras notificações que podem ser a mesma compra: perto no tempo e, se
// as duas têm valor lido, com o mesmo valor. A mais próxima primeiro.
export function candidatasADuplicata<T extends NotificacaoLida>(n: NotificacaoLida, outras: T[]): T[] {
  const quando = Date.parse(n.recebida_em);
  const valor = valorLido(n.extraido);
  return outras
    .filter((o) => o.id !== n.id)
    .filter((o) => Math.abs(Date.parse(o.recebida_em) - quando) <= DOIS_DIAS)
    .filter((o) => {
      const outro = valorLido(o.extraido);
      return valor === null || outro === null || outro === valor;
    })
    .sort((a, b) => Math.abs(Date.parse(a.recebida_em) - quando) - Math.abs(Date.parse(b.recebida_em) - quando));
}
