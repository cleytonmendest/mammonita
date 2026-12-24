import { describe, expect, it } from "vitest";
import { lerNotificacao, PACOTE_WALLET } from "./ler";

const IFOOD = "br.com.ifood.benefits";
const NUBANK = "com.nu.production";
const ITAU = "com.itau";
const SANTANDER = "com.santander.app";
const NBSP = " "; // o iFood e o Google Wallet põem espaço inquebrável depois do R$

// Textos reais que chegaram do celular (pipeline, item 11), com valor, loja e
// final trocados, porque o repositório é público. A forma é a original: quebra
// de linha entre título e texto, espaço inquebrável, pontos do Wallet.
describe("textos reais", () => {
  it("compra no iFood Benefícios", () => {
    expect(lerNotificacao(IFOOD, `Compra aprovada\nCompra de R$${NBSP}47,15 aprovada em FARMACIA EXEMPLO LTDA.`)).toEqual({
      tipo: "compra",
      modelo: "ifood-compra",
      valor: "47.15",
      estabelecimento: "FARMACIA EXEMPLO LTDA",
      final: null,
      forma: "debito",
      carteira: false,
    });
  });

  it("compra no iFood com asterisco no nome da loja", () => {
    expect(lerNotificacao(IFOOD, `Compra aprovada\nCompra de R$${NBSP}8,50 aprovada em MP *MERCADINHO.`)).toMatchObject({
      tipo: "compra",
      valor: "8.50",
      estabelecimento: "MP *MERCADINHO",
    });
  });

  it("compra no Google Wallet com o cartão do iFood", () => {
    expect(lerNotificacao(PACOTE_WALLET, `FARMACIA EXEMPLO LTDA\nR$${NBSP}147,15 com iFood Benefícios ••5678`)).toEqual({
      tipo: "compra",
      modelo: "wallet-compra",
      valor: "147.15",
      estabelecimento: "FARMACIA EXEMPLO LTDA",
      final: "5678",
      forma: null,
      carteira: true,
      cartao: "iFood Benefícios",
    });
  });

  it("compra no crédito do Nubank", () => {
    expect(
      lerNotificacao(NUBANK, "Compra no crédito aprovada\nCompra de R$ 34,50 APROVADA em LOJA.COM/EXEMPLO para o cartão com final 1234."),
    ).toEqual({
      tipo: "compra",
      modelo: "nubank-credito",
      valor: "34.50",
      estabelecimento: "LOJA.COM/EXEMPLO",
      final: "1234",
      forma: "credito",
      carteira: false,
    });
  });

  it("compra no débito do Nubank, sem final", () => {
    expect(lerNotificacao(NUBANK, "Compra no débito aprovada\nCompra de R$ 41,00 em PADARIA EXEMPLO")).toEqual({
      tipo: "compra",
      modelo: "nubank-debito",
      valor: "41.00",
      estabelecimento: "PADARIA EXEMPLO",
      final: null,
      forma: "debito",
      carteira: false,
    });
  });

  it("compra no débito do Nubank com loja em caixa mista", () => {
    expect(lerNotificacao(NUBANK, "Compra no débito aprovada\nCompra de R$ 6,50 em LojinhaExemplo")).toMatchObject({
      tipo: "compra",
      modelo: "nubank-debito",
      valor: "6.50",
      estabelecimento: "LojinhaExemplo",
      forma: "debito",
    });
  });

  it("o texto do débito do Nubank vindo de outro app não vira compra", () => {
    expect(lerNotificacao(ITAU, "Compra no débito aprovada\nCompra de R$ 19,90 em MERCADO EXEMPLO")).toMatchObject({
      tipo: "desconhecido",
      valor: "19.90",
    });
  });

  it("compra negada no Nubank é descartada", () => {
    expect(
      lerNotificacao(
        NUBANK,
        "Compra no crédito negada\nCompra de R$ 89,90 NEGADA em LOJA.COM/EXEMPLO para o cartão com final 1234, pois a transação ultrapassa o valor máximo de gastos definido.",
      ),
    ).toEqual({ tipo: "descarte", motivo: "Compra recusada ou bloqueada." });
  });

  it("oferta de celular em até 21x é descartada, e o valor nunca vira gasto", () => {
    expect(
      lerNotificacao(
        SANTANDER,
        "Alerta de Oferta!\nCelular Exemplo 256GB por R$ 2.499,90 em até 21x sem juros no Santander Shopping. É por tempo limitado! Confira!",
      ),
    ).toEqual({ tipo: "descarte", motivo: "Oferta ou propaganda." });
  });

  it("propaganda do iFood sem valor é descartada", () => {
    expect(
      lerNotificacao(
        IFOOD,
        "Dia de delivery 👀\nHoje é dia de delivery, clique aqui e peça sua comida favorita! combine meios de pagamento e aproveite 🍔🍕",
      ),
    ).toEqual({ tipo: "descarte", motivo: "Sem valor em R$." });
  });

  it("aviso de horário de agência é descartado", () => {
    expect(
      lerNotificacao(
        ITAU,
        "Horário das agências em 31/12\nAtendimento habitual das 9h às 11h no fuso de Brasília ou com até 1 hora de diferença. Nos demais fusos, das 8h às 10h.",
      ),
    ).toEqual({ tipo: "descarte", motivo: "Sem valor em R$." });
  });

  it("notificação só com o título ou vazia é descartada", () => {
    expect(lerNotificacao(IFOOD, "Compra aprovada")).toEqual({ tipo: "descarte", motivo: "Sem valor em R$." });
    expect(lerNotificacao(PACOTE_WALLET, "")).toEqual({ tipo: "descarte", motivo: "Sem valor em R$." });
  });
});

describe("modelos", () => {
  it("no Google Wallet, o nome do cartão vai até a última letra antes dos pontos", () => {
    expect(lerNotificacao(PACOTE_WALLET, "LOJA\nR$ 12,34 com Cartão • Azul  •• 1234")).toMatchObject({
      modelo: "wallet-compra",
      cartao: "Cartão • Azul",
      final: "1234",
    });
  });

  it("texto feito para travar o modelo do Google Wallet é recusado na hora", () => {
    const inicio = performance.now();
    for (const meio of ["•".repeat(19900), "•".repeat(9950) + " ".repeat(9950), "x•".repeat(9950)]) {
      expect(lerNotificacao(PACOTE_WALLET, `LOJA\nR$ 1,00 com ${meio}x`).tipo).toBe("desconhecido");
    }
    // Com o modelo antigo, só o primeiro levava mais de 3 segundos.
    expect(performance.now() - inicio).toBeLessThan(1000);
  });

  it("lê valor com milhar", () => {
    expect(lerNotificacao(IFOOD, "Compra aprovada\nCompra de R$ 1.234,56 aprovada em LOJA.")).toMatchObject({ valor: "1234.56" });
  });

  it("o modelo vale só para o app dele", () => {
    // Texto do iFood vindo de outro app: não é compra reconhecida.
    expect(lerNotificacao(NUBANK, "Compra aprovada\nCompra de R$ 10,00 aprovada em LOJA.")).toMatchObject({
      tipo: "desconhecido",
    });
  });

  it("aceita quebra de linha do Windows e espaço nas pontas", () => {
    expect(lerNotificacao(IFOOD, "  Compra aprovada\r\nCompra de R$ 10,00 aprovada em LOJA.  ")).toMatchObject({
      tipo: "compra",
      estabelecimento: "LOJA",
    });
  });

  it("variação que o Nubank ainda não mandou, como o débito, fica em dúvida", () => {
    expect(
      lerNotificacao(NUBANK, "Compra no débito aprovada\nCompra de R$ 10,00 APROVADA em LOJA para o cartão com final 1234."),
    ).toEqual({
      tipo: "desconhecido",
      motivo: "Parece uma transação, mas o texto não bate com nenhum modelo conhecido deste app.",
      valor: "10.00",
    });
  });
});

// Filtro 1 com textos inventados, até chegarem os reais: só descarta o que é
// claramente descarte; na dúvida, dúvida.
describe("filtro 1", () => {
  const descarte = (motivo: string) => ({ tipo: "descarte", motivo });

  it("empréstimo pré-aprovado", () => {
    expect(lerNotificacao(ITAU, "Você tem R$ 30.000,00 pré-aprovados para empréstimo. Simule agora!")).toEqual(
      descarte("Oferta de empréstimo ou crédito pré-aprovado."),
    );
  });

  it("aviso de fatura fechada", () => {
    expect(lerNotificacao(NUBANK, "Sua fatura fechou\nO valor de R$ 1.234,56 vence dia 05. Pague com Pix.")).toEqual(
      descarte("Aviso de fatura."),
    );
  });

  it("agendamento futuro", () => {
    expect(lerNotificacao(ITAU, "Pix agendado para 20/01 no valor de R$ 100,00.")).toEqual(descarte("Agendamento futuro."));
  });

  it("aviso de limite", () => {
    expect(lerNotificacao(ITAU, "Seu limite agora é de R$ 5.000,00.")).toEqual(descarte("Aviso de limite."));
  });

  it("Pix recebido fica em dúvida, mesmo pedindo para conferir", () => {
    expect(lerNotificacao(ITAU, "Pix recebido\nVocê recebeu R$ 100,00 de FULANO. Confira no app.")).toMatchObject({
      tipo: "desconhecido",
    });
  });

  it("compra com o limite restante no texto fica em dúvida", () => {
    expect(lerNotificacao(ITAU, "Compra de R$ 50,00 aprovada. Limite disponível: R$ 950,00.")).toMatchObject({
      tipo: "desconhecido",
    });
  });

  it("pagamento da fatura recebido fica em dúvida", () => {
    expect(lerNotificacao(NUBANK, "Recebemos o pagamento da sua fatura de R$ 1.234,56.")).toMatchObject({
      tipo: "desconhecido",
    });
  });

  it("Pix agendado que foi enviado fica em dúvida", () => {
    expect(lerNotificacao(ITAU, "Seu Pix agendado de R$ 100,00 foi enviado.")).toMatchObject({ tipo: "desconhecido" });
  });

  it("texto com valor e sem nada conhecido fica em dúvida", () => {
    expect(lerNotificacao(ITAU, "Algo de R$ 1.010,00 aconteceu.")).toEqual({
      tipo: "desconhecido",
      motivo: "O texto não bate com nenhum modelo conhecido deste app.",
      valor: "1010.00",
    });
  });
});
