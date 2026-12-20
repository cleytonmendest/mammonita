// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EstadoDoFormulario } from "@/app/_componentes/estado-do-formulario";
import { NovaCategoria } from "./formularios";

type Acao = (anterior: EstadoDoFormulario, dados: FormData) => Promise<EstadoDoFormulario>;

const { criarCategoria } = vi.hoisted(() => ({
  criarCategoria: vi.fn<Acao>(async () => ({ erro: null, ok: true })),
}));

// As Server Actions rodam no servidor; aqui só importa que a ação deu certo.
vi.mock("./acoes", () => ({
  criarCategoria,
  editarCategoria: vi.fn(),
  excluirCategoria: vi.fn(),
}));

afterEach(cleanup);

describe("NovaCategoria", () => {
  // Mesmo bug de "Nova conta": o tipo voltava para "Gasto" na tela e o
  // formulário seguia no modo de entrada, sem o campo de orçamento.
  it("depois de salvar uma entrada, continua em Entrada e limpa o nome", async () => {
    render(<NovaCategoria categorias={[]} />);
    fireEvent.change(screen.getByLabelText("Tipo"), { target: { value: "entrada" } });
    fireEvent.change(screen.getByLabelText("Nome"), { target: { value: "Freela" } });
    fireEvent.click(screen.getByRole("button", { name: "Criar categoria" }));

    await waitFor(() => expect(screen.getByLabelText<HTMLInputElement>("Nome").value).toBe(""));
    expect(criarCategoria.mock.calls[0][1].get("tipo")).toBe("entrada");
    expect(screen.getByLabelText<HTMLSelectElement>("Tipo").value).toBe("entrada");
    expect(screen.queryByLabelText("Orçamento mensal (opcional)")).toBeNull();
  });

  it("sugere a cor do nome e, ocupada no mesmo tipo, a primeira livre, e manda a cor", async () => {
    criarCategoria.mockClear();
    render(<NovaCategoria categorias={[{ nome: "Compras", tipo: "gasto", cor: "emerald" }]} />);
    fireEvent.change(screen.getByLabelText("Nome"), { target: { value: "Viagens" } });

    expect(screen.getByRole<HTMLInputElement>("radio", { name: "Celeste" }).checked).toBe(true);
    expect(screen.getByText("Celeste, a primeira livre: Esmeralda, a cor do nome, já é de Compras.")).toBeTruthy();

    // Entradas são outra lista: a cor de Compras não conta.
    fireEvent.change(screen.getByLabelText("Tipo"), { target: { value: "entrada" } });
    expect(screen.getByRole<HTMLInputElement>("radio", { name: "Esmeralda" }).checked).toBe(true);

    fireEvent.click(screen.getByRole("radio", { name: "Fúcsia" }));
    expect(screen.getByText("Fúcsia. Nenhuma outra categoria de entrada usa esta cor.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Criar categoria" }));
    await waitFor(() => expect(criarCategoria).toHaveBeenCalled());
    expect(criarCategoria.mock.calls[0][1].get("cor")).toBe("fuchsia");
  });

  it("avisa quando a cor escolhida já é de outra categoria do mesmo tipo", () => {
    render(<NovaCategoria categorias={[{ nome: "Compras", tipo: "gasto", cor: "emerald" }]} />);
    fireEvent.click(screen.getByRole("radio", { name: "Esmeralda" }));
    expect(screen.getByText("Esmeralda. Também é a cor de Compras.")).toBeTruthy();
  });
});
