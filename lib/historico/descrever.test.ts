import { describe, expect, it } from "vitest";
import {
  completarNomes,
  descreverRegistro,
  mudancas,
  resumoDaOperacao,
  tituloDaOperacao,
  type Linha,
  type Nomes,
  type Registro,
} from "./descrever";

const nomes: Nomes = new Map([
  ["nubank", "Nubank conta"],
  ["itau", "Itaú conta"],
  ["latam", "Latam"],
  ["mercado", "Mercado"],
  ["casa", "Casa"],
  ["jan", "Latam · jan/2027"],
  ["fev", "Latam · fev/2027"],
  ["aluguel", "Aluguel"],
  ["viagem", "Viagem"],
]);

let proximo = 1;
function reg(tabela: string, operacao: Registro["operacao"], antes: Linha | null, depois: Linha | null, desfaz: number | null = null): Registro {
  const linha = depois ?? antes ?? {};
  return { id: proximo++, tabela, registro_id: String(linha.id ?? `r${proximo}`), operacao, antes, depois, desfaz };
}

const cartao0 = { id: "k0", nome: "Latam", dia_fechamento: 25, dia_vencimento: 5, arquivado: false };
// A compra é um movimento de saída.
const feira = { id: "d1", tipo: "saida", valor: 100, data: "2027-01-05", forma: "debito", conta_id: "nubank", categoria_id: "mercado", descricao: "Feira", status: "realizada", estorno_de: null };

describe("resumoDaOperacao", () => {
  it("lançar no débito é a despesa, com o valor", () => {
    expect(resumoDaOperacao([reg("movimento", "INSERT", null, feira)], nomes)).toMatch(/^Despesa lançada: Feira · R\$\s100,00$/);
  });

  it("estorno, edição e exclusão", () => {
    const estorno = { ...feira, id: "d2", tipo: "estorno", valor: 30, estorno_de: "d1", descricao: null };
    expect(resumoDaOperacao([reg("movimento", "INSERT", null, estorno)], nomes)).toMatch(/^Estorno lançado: Mercado · R\$\s30,00$/);
    expect(resumoDaOperacao([reg("movimento", "UPDATE", feira, { ...feira, valor: 120 })], nomes)).toBe("Despesa editada: Feira");
    expect(resumoDaOperacao([reg("movimento", "DELETE", feira, null)], nomes)).toMatch(/^Despesa excluída: Feira/);
  });

  it("compra parcelada: lançar, mover, editar e excluir", () => {
    const parcela = (n: number, fatura: string) => ({
      ...feira, id: `p${n}`, forma: "credito", conta_id: null, cartao_id: "latam", status: "na_fatura", fatura_id: fatura,
      descricao: "Fone", parcelamento_id: "g1", numero_parcela: n, num_parcelas: 3,
    });
    const [p1, p2, p3] = [parcela(1, "jan"), parcela(2, "fev"), parcela(3, "mar")];
    expect(resumoDaOperacao([p1, p2, p3].map((p) => reg("movimento", "INSERT", null, p)), nomes)).toMatch(
      /^Compra parcelada lançada: Fone · R\$\s300,00 em 3x$/,
    );
    expect(resumoDaOperacao([p1, p2, p3].map((p) => reg("movimento", "DELETE", p, null)), nomes)).toBe("Compra parcelada excluída: Fone");
    expect(
      resumoDaOperacao([reg("movimento", "UPDATE", p2, { ...p2, fatura_id: "mar" }), reg("movimento", "UPDATE", p3, { ...p3, fatura_id: "abr" })], nomes),
    ).toBe("Compra movida de fatura: Fone");
    expect(
      resumoDaOperacao([reg("movimento", "UPDATE", p1, { ...p1, valor: 150 }), reg("movimento", "DELETE", p3, null), reg("movimento", "UPDATE", p2, { ...p2, valor: 150 })], nomes),
    ).toBe("Compra parcelada editada: Fone");
    // Uma parcela só: é a despesa.
    expect(resumoDaOperacao([reg("movimento", "UPDATE", p1, { ...p1, categoria_id: "casa" })], nomes)).toBe("Despesa editada: Fone");
  });

  it("as operações de antes da tabela única continuam legíveis", () => {
    const antiga = { id: "d1", valor: 100, data_compra: "2027-01-05", forma: "debito", conta_id: "nubank", descricao: "Feira", status: "paga", estorno_de: null };
    const saida = { id: "m1", tipo: "saida", valor: 100, data: "2027-01-05", conta_id: "nubank", despesa_id: "d1", status: "realizada" };
    expect(resumoDaOperacao([reg("despesa", "INSERT", null, antiga), reg("movimento", "INSERT", null, saida)], nomes)).toMatch(
      /^Despesa lançada: Feira · R\$\s100,00$/,
    );
    expect(resumoDaOperacao([reg("despesa", "INSERT", null, { ...antiga, id: "d2", valor: -30, estorno_de: "d1" })], nomes)).toMatch(
      /^Estorno lançado: Feira · R\$\s30,00$/,
    );
    expect(
      resumoDaOperacao([reg("parcelamento", "INSERT", null, { id: "g1", valor_total: 300, num_parcelas: 3, descricao: "Fone" })], nomes),
    ).toMatch(/^Compra parcelada lançada: Fone · R\$\s300,00 em 3x$/);
    expect(mudancas(antiga, { ...antiga, data_compra: "2027-01-06" }, nomes)).toEqual(["data da compra: 05/01/2027 → 06/01/2027"]);
  });

  it("pagar a fatura, desfazer o pagamento, fechar e mover a compra", () => {
    const jan = { id: "jan", cartao_id: "latam", mes_referencia: "2027-01-01", status: "fechada", vencimento: "2027-01-05" };
    const pagamento = { id: "m9", tipo: "pagamento_fatura", valor: 280, fatura_id: "jan", cartao_id: "latam", conta_id: "nubank" };
    const compra = { ...feira, forma: "credito", conta_id: null, cartao_id: "latam", status: "na_fatura", fatura_id: "jan" };
    expect(
      resumoDaOperacao(
        [reg("fatura", "UPDATE", jan, { ...jan, status: "paga" }), reg("movimento", "UPDATE", compra, { ...compra, status: "realizada" }), reg("movimento", "INSERT", null, pagamento)],
        nomes,
      ),
    ).toMatch(/^Fatura paga: Latam · jan\/2027 · R\$\s280,00$/);
    expect(resumoDaOperacao([reg("fatura", "UPDATE", { ...jan, status: "paga" }, jan)], nomes)).toBe(
      "Pagamento da fatura desfeito: Latam · jan/2027",
    );
    expect(resumoDaOperacao([reg("fatura", "UPDATE", { ...jan, status: "aberta" }, jan)], nomes)).toBe("Fatura fechada: Latam · jan/2027");
    expect(resumoDaOperacao([reg("movimento", "UPDATE", compra, { ...compra, fatura_id: "fev" })], nomes)).toBe("Compra movida de fatura: Feira");
    // O pagamento acertado depois, sem mexer na fatura.
    expect(resumoDaOperacao([reg("movimento", "UPDATE", pagamento, { ...pagamento, valor: 300 })], nomes)).toBe(
      "Pagamento de fatura editado: Latam · jan/2027",
    );
  });

  it("contas fixas: criar, confirmar, mudar e apagar a prevista", () => {
    const fixa = { id: "aluguel", nome: "Aluguel", valor_estimado: 2000, ativa: true, gerada_ate: null };
    const prevista = { id: "p1", tipo: "saida", valor: 2000, status: "prevista", conta_fixa_id: "aluguel", descricao: null };
    expect(resumoDaOperacao([reg("conta_fixa", "INSERT", null, fixa), reg("movimento", "INSERT", null, prevista)], nomes)).toBe(
      "Conta fixa criada: Aluguel",
    );
    expect(resumoDaOperacao([reg("movimento", "UPDATE", prevista, { ...prevista, status: "a_pagar", valor: 1950 })], nomes)).toMatch(
      /^Conta fixa confirmada: Aluguel · R\$\s1\.950,00$/,
    );
    expect(
      resumoDaOperacao([reg("movimento", "DELETE", prevista, null), reg("conta_fixa", "UPDATE", fixa, { ...fixa, gerada_ate: "2027-01-01" })], nomes),
    ).toBe("Prevista apagada: Aluguel");
    // Já lancei: a prevista sai e o lançamento solto vira o do mês.
    const pix = { ...feira, id: "d7", forma: "pix", valor: 1990, descricao: "Aluguel de janeiro", conta_fixa_id: null, mes_conta_fixa: null };
    expect(
      resumoDaOperacao(
        [reg("movimento", "DELETE", prevista, null), reg("movimento", "UPDATE", pix, { ...pix, conta_fixa_id: "aluguel", mes_conta_fixa: "2027-01-01" })],
        nomes,
      ),
    ).toMatch(/^Lançamento ligado à conta fixa: Aluguel · R\$\s1\.990,00$/);
    expect(resumoDaOperacao([reg("movimento", "UPDATE", prevista, { ...prevista, valor: 2500 })], nomes)).toMatch(
      /^Prevista editada: Aluguel · R\$\s2\.500,00$/,
    );
    // Apagar a prevista e as próximas: a conta fixa ganha o último mês.
    expect(
      resumoDaOperacao(
        [
          reg("conta_fixa", "UPDATE", fixa, { ...fixa, termina_em: "2027-09-01", gerada_ate: "2027-09-01" }),
          reg("movimento", "DELETE", prevista, null),
        ],
        nomes,
      ),
    ).toBe("Conta fixa vai até set/2027: Aluguel");
    expect(
      resumoDaOperacao([reg("conta_fixa", "UPDATE", { ...fixa, termina_em: "2027-09-01" }, { ...fixa, termina_em: null })], nomes),
    ).toBe("Conta fixa sem último mês: Aluguel");
    expect(resumoDaOperacao([reg("conta_fixa", "UPDATE", fixa, { ...fixa, ativa: false })], nomes)).toBe("Conta fixa desativada: Aluguel");
  });

  it("movimentos e cadastros", () => {
    const transferencia = { id: "t1", tipo: "transferencia", valor: 300, conta_id: "itau", conta_destino_id: "nubank", descricao: null };
    expect(resumoDaOperacao([reg("movimento", "INSERT", null, transferencia)], nomes)).toMatch(
      /^Transferência lançada: Itaú conta → Nubank conta · R\$\s300,00$/,
    );
    const conta = { id: "c9", nome: "Inter", tipo: "corrente", arquivada: false };
    expect(
      resumoDaOperacao([reg("conta", "INSERT", null, conta), reg("movimento", "INSERT", null, { id: "a1", tipo: "ajuste", valor: 50, conta_id: "c9", descricao: "Saldo inicial" })], nomes),
    ).toBe("Conta criada: Inter");
    expect(resumoDaOperacao([reg("conta", "UPDATE", conta, { ...conta, arquivada: true })], nomes)).toBe("Conta arquivada: Inter");
    // A edição da conta pode mudar junto o saldo inicial: o resumo é a conta.
    const inicial = { id: "a1", tipo: "ajuste", valor: 50, conta_id: "c9", descricao: "Saldo inicial", saldo_inicial: true };
    expect(
      resumoDaOperacao(
        [reg("conta", "UPDATE", conta, { ...conta, nome: "Inter PJ" }), reg("movimento", "UPDATE", inicial, { ...inicial, valor: 80 })],
        nomes,
      ),
    ).toBe("Conta editada: Inter PJ");
    const comInter: Nomes = new Map([...nomes, ["c9", "Inter PJ"]]);
    expect(resumoDaOperacao([reg("movimento", "UPDATE", inicial, { ...inicial, valor: 80 })], comInter)).toBe(
      "Saldo inicial editado: Inter PJ",
    );
    expect(
      mudancas({ ...conta, cheque_especial: 0 }, { ...conta, tipo: "poupanca", cheque_especial: 500 }, nomes).map((m) => m.replace(/\s/g, " ")),
    ).toEqual(["tipo: corrente → poupança", "cheque especial: R$ 0,00 → R$ 500,00"]);
    expect(mudancas({ ...cartao0, bandeira: null }, { ...cartao0, bandeira: "amex" }, nomes)).toEqual(["bandeira: vazio → American Express"]);
    const cartao = { id: "k9", nome: "Latam", dia_fechamento: 25, dia_vencimento: 5, arquivado: false };
    expect(resumoDaOperacao([reg("cartao", "INSERT", null, cartao)], nomes)).toBe("Cartão criado: Latam");
    expect(resumoDaOperacao([reg("cartao", "UPDATE", cartao, { ...cartao, arquivado: true })], nomes)).toBe("Cartão arquivado: Latam");
    expect(resumoDaOperacao([reg("cartao", "UPDATE", cartao, { ...cartao, dia_vencimento: 6 })], nomes)).toBe("Cartão editado: Latam");
    const comFinais = { ...cartao, finais: ["1234"] };
    expect(resumoDaOperacao([reg("cartao", "UPDATE", comFinais, { ...comFinais, finais: ["1234", "5678"] })], nomes)).toBe(
      "Cartão editado: Latam",
    );
    expect(mudancas(comFinais, { ...comFinais, finais: ["1234", "5678"] }, nomes)).toEqual(["finais: 1234 → 1234, 5678"]);
    expect(mudancas(comFinais, { ...comFinais, finais: [] }, nomes)).toEqual(["finais: 1234 → vazio"]);
    expect(resumoDaOperacao([reg("categoria", "INSERT", null, { id: "k1", nome: "Lazer", tipo: "gasto" })], nomes)).toBe(
      "Categoria criada: Lazer",
    );
    const perfil = { id: "u1", nome: "Dono", conta_principal_id: "nubank" };
    expect(resumoDaOperacao([reg("usuario", "UPDATE", perfil, { ...perfil, conta_principal_id: "itau" })], nomes)).toBe(
      "Conta padrão trocada: Nubank conta → Itaú conta",
    );
  });

  it("metas: guardar, tirar, ajustar, concluir e reabrir", () => {
    const guardar = { id: "g1", tipo: "guardar_meta", valor: 500, conta_id: "nubank", meta_id: "viagem", descricao: null };
    const texto = (r: Registro[]) => resumoDaOperacao(r, nomes).replace(/\s/g, " ");
    expect(texto([reg("movimento", "INSERT", null, guardar)])).toBe("Guardado na meta: Viagem · R$ 500,00");
    expect(texto([reg("movimento", "INSERT", null, { ...guardar, id: "g2", tipo: "tirar_meta" })])).toBe(
      "Tirado da meta: Viagem · R$ 500,00",
    );
    expect(texto([reg("movimento", "INSERT", null, { ...guardar, id: "g3", tipo: "ajuste", conta_id: null, valor: -20, motivo: "x" })])).toBe(
      "Ajuste da meta: Viagem · R$ 20,00",
    );
    expect(texto([reg("movimento", "DELETE", guardar, null)])).toBe("Lançamento da meta excluído: Viagem · R$ 500,00");
    expect(descreverRegistro(reg("movimento", "UPDATE", guardar, { ...guardar, valor: 600 }), nomes).titulo).toBe(
      "Movimento alterado: Nubank conta → Viagem",
    );
    const meta = { id: "viagem", nome: "Viagem", valor_alvo: 6000, prazo: null, concluida_em: null };
    expect(texto([reg("meta", "INSERT", null, meta)])).toBe("Meta criada: Viagem");
    expect(texto([reg("meta", "UPDATE", meta, { ...meta, concluida_em: "2026-12-21" })])).toBe("Meta concluída: Viagem");
    expect(texto([reg("meta", "UPDATE", { ...meta, concluida_em: "2026-12-21" }, meta)])).toBe("Meta reaberta: Viagem");
    expect(mudancas(meta, { ...meta, valor_alvo: 7000 }, nomes).map((m) => m.replace(/\s/g, " "))).toEqual([
      "valor da meta: R$ 6.000,00 → R$ 7.000,00",
    ]);
  });

  it("lista de compras: pôr, comprar, voltar, juntar numa meta e tirar", () => {
    const texto = (r: Registro[]) => resumoDaOperacao(r, nomes).replace(/\s/g, " ");
    const tv = { id: "tv", nome: "Televisão", preco: 3000, parcelas_max: null, preco_parcelado: null, prazo: null, prioridade: "media", categoria_id: null, meta_id: null, comprada_em: null, movimento_id: null };
    const comprada = { ...tv, comprada_em: "2026-12-21", movimento_id: "d1" };
    expect(texto([reg("compra_planejada", "INSERT", null, tv)])).toBe("Item posto na lista de compras: Televisão");
    expect(texto([reg("compra_planejada", "UPDATE", tv, comprada)])).toBe("Compra feita: Televisão");
    expect(texto([reg("compra_planejada", "UPDATE", comprada, tv)])).toBe("Item de volta à lista de compras: Televisão");
    expect(texto([reg("compra_planejada", "DELETE", tv, null)])).toBe("Item tirado da lista de compras: Televisão");
    const meta = { id: "viagem", nome: "Televisão", valor_alvo: 3000, prazo: null, concluida_em: null };
    expect(texto([reg("meta", "INSERT", null, meta), reg("compra_planejada", "UPDATE", tv, { ...tv, meta_id: "viagem" })])).toBe(
      "Meta criada para a compra: Televisão",
    );
    // Excluir a despesa ligada devolve o item à lista na mesma operação: o resumo é a despesa.
    expect(texto([reg("compra_planejada", "UPDATE", comprada, tv), reg("movimento", "DELETE", feira, null)])).toBe(
      "Despesa excluída: Feira · R$ 100,00",
    );
    // Excluir a categoria ou a meta solta o item antes: o resumo é a exclusão.
    const casa = { id: "casa", nome: "Casa", tipo: "gasto", orcamento_mensal: null };
    expect(texto([reg("compra_planejada", "UPDATE", { ...tv, categoria_id: "casa" }, tv), reg("categoria", "DELETE", casa, null)])).toBe(
      "Categoria excluída: Casa",
    );
    expect(texto([reg("compra_planejada", "UPDATE", { ...tv, meta_id: "viagem" }, tv), reg("meta", "DELETE", meta, null)])).toBe(
      "Meta excluída: Televisão",
    );
    expect(
      mudancas({ ...tv, prioridade: "media", preco: 3000 }, { ...tv, prioridade: "alta", preco: 2800, parcelas_max: 10 }, nomes).map((m) =>
        m.replace(/\s/g, " "),
      ),
    ).toEqual(["preço: R$ 3.000,00 → R$ 2.800,00", "parcela em até: vazio → 10×", "prioridade: média → alta"]);
  });

  it("caixa de entrada: a leitura e cada decisão", () => {
    const lida = { id: "n1", status: "nova", lida_em: null, decidido_por: null, texto_original: "Compra aprovada\nCompra de…", extraido: null, movimento_id: null };
    const comLoja = { ...lida, lida_em: "2027-01-05T12:00:00Z", extraido: { valor: "100.00", estabelecimento: "PADARIA" } };
    const aprovada = { ...comLoja, status: "aprovada", decidido_por: "regra", movimento_id: "d1" };
    const despesa = reg("movimento", "INSERT", null, { ...feira, descricao: null, estabelecimento: "PADARIA" });

    expect(resumoDaOperacao([reg("notificacao", "UPDATE", lida, aprovada), despesa], nomes)).toMatch(
      /^Compra lançada da notificação: PADARIA · R\$\s100,00$/,
    );
    expect(resumoDaOperacao([reg("notificacao", "UPDATE", lida, comLoja)], nomes)).toBe("Notificação em dúvida: PADARIA");
    expect(resumoDaOperacao([reg("notificacao", "UPDATE", lida, { ...lida, lida_em: "x", status: "descartada", decidido_por: "regra" })], nomes)).toBe(
      "Notificação descartada: Compra aprovada",
    );
    expect(resumoDaOperacao([reg("notificacao", "UPDATE", comLoja, { ...comLoja, status: "duplicata", decidido_por: "voce" })], nomes)).toBe(
      "Notificação marcada como duplicata: PADARIA",
    );
    expect(
      resumoDaOperacao([reg("notificacao", "UPDATE", aprovada, { ...aprovada, decidido_por: "voce" }), reg("movimento", "UPDATE", feira, { ...feira, categoria_id: "casa" })], nomes),
    ).toBe("Compra conferida: PADARIA");
    expect(
      resumoDaOperacao([reg("notificacao", "UPDATE", aprovada, { ...comLoja, movimento_id: null }), reg("movimento", "DELETE", feira, null)], nomes),
    ).toBe("Notificação reaberta: PADARIA");

    const prevista = { ...feira, status: "prevista", descricao: null, conta_fixa_id: "aluguel" };
    expect(
      resumoDaOperacao([reg("notificacao", "UPDATE", comLoja, { ...comLoja, status: "aprovada", decidido_por: "voce" }), reg("movimento", "UPDATE", prevista, { ...prevista, status: "realizada" })], nomes),
    ).toMatch(/^Conta fixa confirmada pela notificação: Aluguel · R\$\s100,00$/);

    // A duplicata que só acompanha não conta como decisão.
    const wallet = { ...comLoja, id: "n2", status: "duplicata", decidido_por: "regra", movimento_id: null, duplicata_de: "n1" };
    expect(
      resumoDaOperacao([reg("notificacao", "UPDATE", comLoja, { ...comLoja, status: "aprovada", decidido_por: "voce" }), despesa, reg("notificacao", "UPDATE", wallet, { ...wallet, movimento_id: "d1" })], nomes),
    ).toMatch(/^Compra lançada da notificação: PADARIA/);
  });

  it("a leitura de várias notificações de uma vez", () => {
    const n = (id: string) => ({ id, status: "nova", lida_em: null, decidido_por: null, texto_original: "x", extraido: null });
    expect(
      resumoDaOperacao(
        [
          reg("notificacao", "UPDATE", n("a"), { ...n("a"), lida_em: "t", status: "aprovada", decidido_por: "regra", movimento_id: "d1" }),
          reg("movimento", "INSERT", null, feira),
          reg("notificacao", "UPDATE", n("b"), { ...n("b"), lida_em: "t", status: "descartada", decidido_por: "regra" }),
          reg("notificacao", "UPDATE", n("c"), { ...n("c"), lida_em: "t", status: "descartada", decidido_por: "regra" }),
          reg("notificacao", "UPDATE", n("d"), { ...n("d"), lida_em: "t" }),
          // O Wallet lido e, na mesma leitura, ligado como duplicata: conta uma vez.
          reg("notificacao", "UPDATE", n("w"), { ...n("w"), lida_em: "t" }),
          reg("notificacao", "UPDATE", { ...n("w"), lida_em: "t" }, { ...n("w"), lida_em: "t", status: "duplicata", decidido_por: "regra" }),
        ],
        nomes,
      ),
    ).toBe("Leitura de 5 notificações: 1 lançada, 2 descartadas, 1 duplicata, 1 em dúvida");
  });
});

describe("descreverRegistro", () => {
  it("na edição, lista só o que mudou, com nomes no lugar dos ids", () => {
    const depois = { ...feira, valor: 120, categoria_id: "casa" };
    const detalhe = descreverRegistro(reg("movimento", "UPDATE", feira, depois), nomes);
    expect(detalhe.titulo).toBe("Despesa alterada: Feira");
    expect(detalhe.mudancas).toEqual([expect.stringMatching(/^valor: R\$\s100,00 → R\$\s120,00$/), "categoria: Mercado → Casa"]);
  });

  it("datas, situação, forma e o que já foi excluído", () => {
    const antes = { ...feira, status: "a_pagar", forma: "boleto", conta_id: "sumiu", data_pagamento: null };
    const depois = { ...antes, data: "2027-01-06", status: "realizada", forma: "pix" };
    // A compra realizada aparece como paga; a entrada, como realizada.
    expect(mudancas(antes, depois, nomes)).toEqual(["data: 05/01/2027 → 06/01/2027", "forma: Boleto → Pix", "situação: a pagar → paga"]);
    expect(mudancas(antes, { ...antes, status: "realizada", data_pagamento: "2027-01-10" }, nomes)).toEqual([
      "data do pagamento: vazio → 10/01/2027",
      "situação: a pagar → paga",
    ]);
    const entrada = { id: "e1", tipo: "entrada", valor: 5000, status: "prevista", conta_id: "nubank" };
    expect(mudancas(entrada, { ...entrada, status: "realizada" }, nomes)).toEqual(["situação: prevista → realizada"]);
    expect(mudancas({ ...antes }, { ...antes, conta_id: "nubank" }, nomes)).toEqual(["conta: (excluído) → Nubank conta"]);
  });
});

describe("tituloDaOperacao", () => {
  const lancar = [reg("movimento", "INSERT", null, feira)];
  const desfazer = [reg("movimento", "DELETE", feira, null, lancar[0].id)];
  const refazer = [reg("movimento", "INSERT", null, feira, desfazer[0].id)];

  it("o desfazer leva o resumo do que desfez", () => {
    const titulo = tituloDaOperacao({ registros: desfazer, desfaz_id: lancar[0].id, desfeitos: lancar }, nomes);
    expect(titulo.titulo).toMatch(/^Desfez: Despesa lançada: Feira/);
    expect(titulo.desfaz).toBe(true);
  });

  it("o desfazer de um desfazer refaz", () => {
    const titulo = tituloDaOperacao({ registros: refazer, desfaz_id: desfazer[0].id, desfeitos: desfazer }, nomes);
    expect(titulo.titulo).toMatch(/^Refez: Despesa lançada: Feira/);
    expect(titulo.refaz).toBe(true);
  });
});

describe("completarNomes", () => {
  it("o nome do que foi excluído vem do próprio registro", () => {
    const completo = completarNomes(new Map([["latam", "Latam"]]), [
      reg("categoria", "DELETE", { id: "k1", nome: "Lazer" }, null),
      reg("fatura", "DELETE", { id: "f1", cartao_id: "latam", mes_referencia: "2027-03-01" }, null),
    ]);
    expect(completo.get("k1")).toBe("Lazer");
    expect(completo.get("f1")).toBe("Latam · mar/2027");
  });
});
