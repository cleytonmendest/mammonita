// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EstadoDoFormulario } from "@/app/_componentes/estado-do-formulario";
import { BotaoDeLancar } from "./lancar";

type Acao = (id: string | null, anterior: EstadoDoFormulario, dados: FormData) => Promise<EstadoDoFormulario>;
type AcaoSemId = (anterior: EstadoDoFormulario, dados: FormData) => Promise<EstadoDoFormulario>;

const acoes = vi.hoisted(() => ({
  salvarDespesa: vi.fn<Acao>(async () => ({ erro: null, ok: true })),
  salvarMovimento: vi.fn<Acao>(async () => ({ erro: null, ok: true })),
  salvarContaFixa: vi.fn<Acao>(async () => ({ erro: null, ok: true })),
  criarCategoria: vi.fn<AcaoSemId>(async () => ({ erro: null, ok: true })),
}));
const tela = vi.hoisted(() => ({ caminho: "/despesas" }));

// As Server Actions rodam no servidor; aqui só importa o que o modal envia.
vi.mock("../despesas/acoes", () => ({ salvarDespesa: acoes.salvarDespesa, excluirDespesa: vi.fn() }));
vi.mock("../movimentos/acoes", () => ({ salvarMovimento: acoes.salvarMovimento, excluirMovimento: vi.fn() }));
vi.mock("../contas-fixas/acoes", () => ({
  salvarContaFixa: acoes.salvarContaFixa,
  excluirContaFixa: vi.fn(),
  editarPrevista: vi.fn(),
  apagarPrevista: vi.fn(),
}));
vi.mock("../categorias/acoes", () => ({ criarCategoria: acoes.criarCategoria, editarCategoria: vi.fn(), excluirCategoria: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => tela.caminho }));

afterEach(() => {
  cleanup();
  tela.caminho = "/despesas";
  Object.values(acoes).forEach((acao) => acao.mockClear());
});

const opcoesDoMenu = () =>
  within(screen.getByRole("menu", { name: "O que lançar" }))
    .getAllByRole("menuitem")
    .map((o) => o.textContent);

function abrir() {
  render(
    <BotaoDeLancar
      categorias={[{ nome: "Mercado", tipo: "gasto", cor: "amber" }]}
      despesa={{
        contas: [
          { id: "nubank", nome: "Nubank conta", tipo: "corrente" },
          { id: "latam", nome: "Latam", tipo: "cartao" },
        ],
        categorias: [{ id: "mercado", nome: "Mercado" }],
        principal: { id: "nubank", nome: "Nubank conta" },
        hoje: "2026-12-19",
      }}
      movimento={{
        contas: [
          { id: "nubank", nome: "Nubank conta", tipo: "corrente" },
          { id: "carteira", nome: "Carteira", tipo: "dinheiro" },
        ],
        categorias: [{ id: "salario", nome: "Salário" }],
        principalId: "nubank",
        hoje: "2026-12-19",
      }}
    />,
  );
}

function escolher(rotulo: string) {
  fireEvent.click(screen.getByRole("button", { name: "Lançar" }));
  fireEvent.click(within(screen.getByRole("menu", { name: "O que lançar" })).getByRole("menuitem", { name: rotulo }));
  return screen.getByRole("dialog");
}

describe("BotaoDeLancar", () => {
  it("o + mostra o que dá para lançar, e fecha sem abrir nada", () => {
    abrir();
    expect(screen.queryByRole("menu")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Lançar" }));
    expect(opcoesDoMenu()).toEqual(["Despesa", "Entrada", "Transferência ou ajuste"]);

    fireEvent.click(screen.getByRole("button", { name: "Fechar" }));
    expect(screen.queryByRole("menu")).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("lança a despesa no modal, e o modal fecha quando dá certo", async () => {
    abrir();
    const modal = escolher("Despesa");
    expect(within(modal).getByRole("heading", { name: "Nova despesa" })).toBeDefined();
    expect(screen.queryByRole("menu")).toBeNull();

    fireEvent.change(within(modal).getByLabelText("Valor"), { target: { value: "42,90" } });
    fireEvent.click(within(modal).getByRole("button", { name: "Lançar despesa" }));

    await waitFor(() => expect(acoes.salvarDespesa).toHaveBeenCalledOnce());
    const [id, , dados] = acoes.salvarDespesa.mock.calls[0];
    expect([id, dados.get("valor"), dados.get("data_compra")]).toEqual([null, "42,90", "2026-12-19"]);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("a entrada não pergunta o tipo, e o erro mantém o modal aberto", async () => {
    acoes.salvarMovimento.mockResolvedValueOnce({ erro: "Informe o valor, como 1.234,56." });
    abrir();
    const modal = escolher("Entrada");
    expect(within(modal).getByRole("heading", { name: "Nova entrada" })).toBeDefined();
    expect(within(modal).queryByLabelText("Tipo")).toBeNull();
    expect(within(modal).getByLabelText<HTMLSelectElement>("Conta que recebeu").value).toBe("nubank");

    fireEvent.change(within(modal).getByLabelText("Valor"), { target: { value: "0" } });
    fireEvent.click(within(modal).getByRole("button", { name: "Lançar entrada" }));

    await waitFor(() => expect(acoes.salvarMovimento).toHaveBeenCalledOnce());
    expect(acoes.salvarMovimento.mock.calls[0][2].get("tipo")).toBe("entrada");
    expect(await within(modal).findByText("Informe o valor, como 1.234,56.")).toBeDefined();
    expect(screen.getByRole("dialog")).toBeDefined();
  });

  it("transferência ou ajuste escolhe só entre os dois", () => {
    abrir();
    const modal = escolher("Transferência ou ajuste");
    const tipos = within(modal).getByLabelText<HTMLSelectElement>("Tipo");
    expect([...tipos.options].map((o) => o.value)).toEqual(["transferencia", "ajuste"]);
    expect(within(modal).getByLabelText("Vai para")).toBeDefined();
  });

  it("em Contas fixas, o + também cadastra a conta fixa, com as contas e categorias de sempre", async () => {
    tela.caminho = "/contas-fixas";
    abrir();
    fireEvent.click(screen.getByRole("button", { name: "Lançar" }));
    expect(opcoesDoMenu()).toEqual(["Conta fixa", "Despesa", "Entrada", "Transferência ou ajuste"]);
    fireEvent.click(screen.getByRole("button", { name: "Fechar" }));

    const modal = escolher("Conta fixa");
    expect(within(modal).getByRole("heading", { name: "Nova conta fixa" })).toBeDefined();
    expect(within(modal).getByRole("option", { name: "Conta padrão (Nubank conta)" })).toBeDefined();
    expect(within(modal).getByRole("option", { name: "Mercado" })).toBeDefined();

    fireEvent.change(within(modal).getByLabelText("Nome"), { target: { value: "Academia" } });
    fireEvent.change(within(modal).getByLabelText("Valor estimado"), { target: { value: "120" } });
    fireEvent.change(within(modal).getByLabelText("Dia do vencimento"), { target: { value: "10" } });
    fireEvent.change(within(modal).getByLabelText("Categoria"), { target: { value: "mercado" } });
    // Hoje é 19/12 e o vencimento do dia 10 já passou: ela pergunta quando começa.
    fireEvent.change(within(modal).getByLabelText("Começa neste mês ou no próximo?"), { target: { value: "proximo" } });
    fireEvent.click(within(modal).getByRole("button", { name: "Cadastrar conta fixa" }));

    await waitFor(() => expect(acoes.salvarContaFixa).toHaveBeenCalledOnce());
    const [id, , dados] = acoes.salvarContaFixa.mock.calls[0];
    expect([id, dados.get("nome"), dados.get("valor"), dados.get("comeca")]).toEqual([null, "Academia", "120", "proximo"]);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("em Categorias, o + também cria a categoria", async () => {
    tela.caminho = "/categorias";
    abrir();
    const modal = escolher("Categoria");
    expect(within(modal).getByRole("heading", { name: "Nova categoria" })).toBeDefined();

    fireEvent.change(within(modal).getByLabelText("Nome"), { target: { value: "Farmácia" } });
    fireEvent.click(within(modal).getByRole("button", { name: "Criar categoria" }));

    await waitFor(() => expect(acoes.criarCategoria).toHaveBeenCalledOnce());
    expect(acoes.criarCategoria.mock.calls[0][1].get("nome")).toBe("Farmácia");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});
