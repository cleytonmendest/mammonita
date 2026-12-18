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
    render(<NovaCategoria />);
    fireEvent.change(screen.getByLabelText("Tipo"), { target: { value: "entrada" } });
    fireEvent.change(screen.getByLabelText("Nome"), { target: { value: "Freela" } });
    fireEvent.click(screen.getByRole("button", { name: "Criar categoria" }));

    await waitFor(() => expect(screen.getByLabelText<HTMLInputElement>("Nome").value).toBe(""));
    expect(criarCategoria.mock.calls[0][1].get("tipo")).toBe("entrada");
    expect(screen.getByLabelText<HTMLSelectElement>("Tipo").value).toBe("entrada");
    expect(screen.queryByLabelText("Orçamento mensal (opcional)")).toBeNull();
  });
});
