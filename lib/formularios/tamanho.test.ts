import { describe, expect, it } from "vitest";
import { lerCompra } from "@/lib/compras/ler";
import { lerContaFixa } from "@/lib/contas-fixas/ler";
import { lerDespesa } from "@/lib/despesas/ler";
import { lerLancamento, lerMeta } from "@/lib/metas/ler";
import { lerMovimento } from "@/lib/movimentos/ler";
import { MAXIMO, textoLongo } from "./tamanho";

function formulario(campos: Record<string, string>) {
  const dados = new FormData();
  for (const [nome, valor] of Object.entries(campos)) dados.set(nome, valor);
  return dados;
}

const letras = (n: number) => "x".repeat(n);

describe("textoLongo", () => {
  it("aceita até o limite, e diz qual texto passou dele", () => {
    expect(textoLongo(["Nome", letras(80), MAXIMO.cadastro], ["Descrição", null, MAXIMO.lancamento])).toBeNull();
    expect(textoLongo(["Nome", "ok", MAXIMO.cadastro], ["Descrição", letras(201), MAXIMO.lancamento])).toBe(
      "Descrição: use até 200 letras.",
    );
  });
});

// Cada leitor de formulário, com o texto no limite e uma letra acima dele.
describe("leitores de formulário", () => {
  const despesa = { valor: "10", data_compra: "2026-12-24", forma: "pix" };
  const movimento = { valor: "10", data: "2026-12-24", tipo: "entrada" };
  const ajuste = { valor: "10", data: "2026-12-24", tipo: "ajuste", sentido: "aumenta" };
  const contaFixa = { direcao: "saida", valor: "10", dia: "5", categoria: "casa", forma: "pix" };
  const compra = { nome: "Geladeira", preco: "10", prioridade: "alta" };
  const meta = { nome: "Viagem", alvo: "10" };
  const guardar = { valor: "10", data: "2026-12-24", conta: "nubank" };

  it.each<[string, (dados: FormData) => object, Record<string, string>, string, number]>([
    ["despesa", lerDespesa, despesa, "descricao", 200],
    ["despesa", lerDespesa, despesa, "estabelecimento", 200],
    ["movimento", lerMovimento, movimento, "descricao", 200],
    ["ajuste", lerMovimento, ajuste, "motivo", 500],
    ["conta fixa", lerContaFixa, contaFixa, "nome", 120],
    ["item da lista", lerCompra, compra, "nome", 120],
    ["item da lista", lerCompra, compra, "descricao", 500],
    ["meta", lerMeta, meta, "nome", 120],
    ["meta", lerMeta, meta, "descricao", 500],
    ["guardar na meta", (d) => lerLancamento("guardar_meta", d), guardar, "descricao", 200],
    ["ajuste da meta", (d) => lerLancamento("ajuste", d), { ...guardar, sentido: "aumenta" }, "motivo", 500],
  ])("%s limita o campo %4$s", (_nome, ler, campos, campo, maximo) => {
    expect(ler(formulario({ ...campos, [campo]: letras(maximo) }))).not.toHaveProperty("erro");
    expect(ler(formulario({ ...campos, [campo]: letras(maximo + 1) }))).toEqual({
      erro: expect.stringContaining(`use até ${maximo} letras`),
    });
  });
});
