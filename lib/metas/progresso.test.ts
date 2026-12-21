import { describe, expect, it } from "vitest";
import { lerLancamento, lerMeta } from "./ler";
import * as progresso from "./progresso";
import { detalheDaMeta, mesesEntre, porcentagem, type MetaComProgresso } from "./progresso";

// O Intl põe espaço inquebrável depois do R$; aqui ele vira espaço comum.
const texto = (s: string) => s.replace(/\u00a0/g, " ");
const linhasDaMeta = (m: MetaComProgresso) => progresso.linhasDaMeta(m).map((l) => ({ ...l, texto: texto(l.texto) }));
const previaDoAlvo = (dados: Parameters<typeof progresso.previaDoAlvo>[0]) => {
  const previa = progresso.previaDoAlvo(dados);
  return { ...previa, nota: texto(previa.nota) };
};

const meta = (dados: Partial<MetaComProgresso>): MetaComProgresso => ({
  meta_id: "m",
  nome: "Viagem",
  descricao: null,
  valor_alvo: 6000,
  prazo: null,
  concluida_em: null,
  guardado: 0,
  falta: 6000,
  guardado_no_mes: 0,
  ritmo: 0,
  meses_ate_prazo: null,
  por_mes: null,
  mes_previsto: null,
  atingida_em: null,
  maior_guardado: 0,
  tem_lancamentos: false,
  ...dados,
});

const formulario = (campos: Record<string, string>) => {
  const dados = new FormData();
  for (const [nome, valor] of Object.entries(campos)) dados.set(nome, valor);
  return dados;
};

describe("porcentagem", () => {
  it("arredonda, mas só mostra 100% quando chegou", () => {
    expect(porcentagem(5200, 15000)).toBe(35);
    expect(porcentagem(9999, 10000)).toBe(99);
    expect(porcentagem(10000, 10000)).toBe(100);
    expect(porcentagem(-50, 100)).toBe(0);
  });
});

describe("mesesEntre", () => {
  it("conta os meses de um ao outro, atravessando anos", () => {
    expect(mesesEntre("2028-12", "2031-04")).toBe(28);
    expect(mesesEntre("2027-07", "2027-07")).toBe(0);
  });
});

describe("linhasDaMeta", () => {
  it("com prazo e no ritmo, chega no prazo", () => {
    const linhas = linhasDaMeta(
      meta({ prazo: "2027-07-01", guardado: 3000, falta: 3000, meses_ate_prazo: 8, por_mes: 375, ritmo: 400, mes_previsto: "2027-07-01" }),
    );
    expect(linhas.map((l) => l.texto)).toEqual([
      "Faltam R$ 3.000,00.",
      "Para chegar no prazo: guardar R$ 375,00 por mês, por 8 meses.",
      "No ritmo dos últimos 3 meses, R$ 400,00 por mês, chega em jul/2027, no prazo.",
    ]);
    expect(linhas[2].tom).toBe("ok");
  });

  it("avisa quantos meses depois do prazo o ritmo chega", () => {
    const linhas = linhasDaMeta(
      meta({ prazo: "2028-12-01", falta: 31600, meses_ate_prazo: 25, por_mes: 1264, ritmo: 600, mes_previsto: "2031-04-01" }),
    );
    expect(linhas[2]).toEqual({
      texto: "No ritmo dos últimos 3 meses, R$ 600,00 por mês, chega em abr/2031, 28 meses depois do prazo.",
      tom: "alerta",
      icone: "alerta",
    });
  });

  it("no último mês do prazo, pede o que falta neste mês", () => {
    const linhas = linhasDaMeta(meta({ prazo: "2026-12-01", falta: 200, meses_ate_prazo: 1, por_mes: 200 }));
    expect(linhas[1].texto).toBe("Para chegar no prazo: guardar R$ 200,00 ainda neste mês.");
  });

  it("com o prazo vencido, diz quando era", () => {
    const linhas = linhasDaMeta(meta({ prazo: "2026-10-01", falta: 200, meses_ate_prazo: 0, por_mes: null }));
    expect(linhas[1]).toEqual({ texto: "O prazo era out/2026.", tom: "alerta", icone: "alerta" });
  });

  it("sem prazo, só o ritmo; sem ritmo, avisa que não cresceu, menos na meta sem lançamentos", () => {
    expect(linhasDaMeta(meta({ falta: 9800, ritmo: 350, mes_previsto: "2029-03-01" }))[1]).toEqual({
      texto: "No ritmo dos últimos 3 meses, R$ 350,00 por mês, chega em mar/2029.",
      tom: "suave",
      icone: "ritmo",
    });
    expect(linhasDaMeta(meta({ tem_lancamentos: true }))[1].texto).toBe("Nos últimos 3 meses, a meta não cresceu.");
    expect(linhasDaMeta(meta({})).map((l) => l.texto)).toEqual(["Faltam R$ 6.000,00."]);
  });

  it("a que atingiu diz quando e explica o Concluir", () => {
    const linhas = linhasDaMeta(meta({ valor_alvo: 1800, guardado: 1800, falta: 0, atingida_em: "2026-12-10" }));
    expect(linhas[0].texto).toBe("Atingiu a meta em 10/12/2026.");
    expect(linhas[1].texto).toMatch(/^Concluir tira a meta das ativas/);
  });
});

describe("detalheDaMeta", () => {
  it("junta o prazo e a descrição", () => {
    expect(detalheDaMeta({ prazo: "2027-07-01", descricao: "módulos 3 e 4" })).toBe("Até jul/2027 · módulos 3 e 4");
    expect(detalheDaMeta({ prazo: null, descricao: null })).toBe("Sem prazo");
  });
});

describe("previaDoAlvo", () => {
  it("a meta atingida volta a ficar em andamento com o alvo maior", () => {
    expect(previaDoAlvo({ guardado: 1800, alvoAntes: 1800, alvoDepois: 3600, prazo: "2027-07", hoje: "2026-12-21" })).toEqual({
      antes: 100,
      depois: 50,
      nota: "Volta a ficar em andamento: R$ 1.800,00 de R$ 3.600,00, guardar R$ 225,00 por mês até jul/2027.",
    });
  });

  it("com o alvo menor que o guardado, fica atingida", () => {
    expect(previaDoAlvo({ guardado: 500, alvoAntes: 1000, alvoDepois: 400, prazo: null, hoje: "2026-12-21" }).nota).toBe(
      "Com este alvo, a meta já está atingida.",
    );
  });

  it("sem prazo, só o que falta", () => {
    expect(previaDoAlvo({ guardado: 500, alvoAntes: 1000, alvoDepois: 2000, prazo: null, hoje: "2026-12-21" }).nota).toBe(
      "Faltam R$ 1.500,00.",
    );
  });
});

describe("lerMeta", () => {
  it("lê nome, alvo, mês do prazo e descrição", () => {
    expect(lerMeta(formulario({ nome: " Viagem ", alvo: "6.000,00", prazo: "2027-07", descricao: "" }))).toEqual({
      meta: { nome: "Viagem", valor_alvo: 6000, prazo: "2027-07-01", descricao: null },
    });
  });

  it("recusa sem nome, sem alvo ou com prazo inválido", () => {
    expect(lerMeta(formulario({ nome: "", alvo: "10" }))).toEqual({ erro: "Dê um nome à meta." });
    expect(lerMeta(formulario({ nome: "x", alvo: "0" }))).toEqual({ erro: "Informe o valor alvo, como 1.234,56." });
    expect(lerMeta(formulario({ nome: "x", alvo: "10", prazo: "2027-13" }))).toEqual({
      erro: "Escolha o mês do prazo, ou deixe vazio.",
    });
  });
});

describe("lerLancamento", () => {
  it("guardar pede a conta", () => {
    expect(lerLancamento("guardar_meta", formulario({ valor: "500", data: "2026-12-21" }))).toEqual({
      erro: "Escolha a conta de onde sai o dinheiro.",
    });
    expect(lerLancamento("tirar_meta", formulario({ valor: "500", data: "2026-12-21", conta: "c" }))).toEqual({
      lancamento: { tipo: "tirar_meta", valor: 500, data: "2026-12-21", conta_id: "c", motivo: null, descricao: null },
    });
  });

  it("o ajuste leva o sinal do sentido e pede o motivo", () => {
    expect(lerLancamento("ajuste", formulario({ valor: "50", data: "2026-12-21", sentido: "diminui", motivo: "Tarifa" }))).toEqual({
      lancamento: { tipo: "ajuste", valor: -50, data: "2026-12-21", conta_id: null, motivo: "Tarifa", descricao: null },
    });
    expect(lerLancamento("ajuste", formulario({ valor: "50", data: "2026-12-21", sentido: "aumenta" }))).toEqual({
      erro: "Informe o motivo do ajuste.",
    });
  });
});
