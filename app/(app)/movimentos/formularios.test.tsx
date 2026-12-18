// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EstadoDoFormulario } from "@/app/_componentes/estado-do-formulario";
import { NovoMovimento } from "./formularios";

type Acao = (id: string | null, anterior: EstadoDoFormulario, dados: FormData) => Promise<EstadoDoFormulario>;

const { salvarMovimento } = vi.hoisted(() => ({
  salvarMovimento: vi.fn<Acao>(async () => ({ erro: null, ok: true })),
}));

// As Server Actions rodam no servidor; aqui só importa o que o formulário envia.
vi.mock("./acoes", () => ({ salvarMovimento, excluirMovimento: vi.fn() }));

afterEach(() => {
  cleanup();
  salvarMovimento.mockClear();
});

function abrir() {
  render(
    <NovoMovimento
      contas={[
        { id: "nubank", nome: "Nubank conta" },
        { id: "carteira", nome: "Carteira" },
      ]}
      categorias={[{ id: "salario", nome: "Salário" }]}
      principalId="nubank"
      hoje="2026-12-18"
    />,
  );
}

const tipo = (valor: string) => fireEvent.change(screen.getByLabelText("Tipo"), { target: { value: valor } });

describe("NovoMovimento", () => {
  it("cada tipo mostra só os campos dele", () => {
    abrir();
    expect(screen.getByLabelText<HTMLSelectElement>("Conta que recebeu").value).toBe("nubank");
    expect(screen.getByLabelText("Categoria")).toBeDefined();
    expect(screen.queryByLabelText("Vai para")).toBeNull();

    tipo("transferencia");
    expect(screen.getByLabelText("Sai de")).toBeDefined();
    expect(screen.getByLabelText("Vai para")).toBeDefined();
    expect(screen.queryByLabelText("Categoria")).toBeNull();

    tipo("ajuste");
    expect(screen.getByLabelText("O ajuste")).toBeDefined();
    expect(screen.getByLabelText("Motivo")).toBeDefined();
    expect(screen.queryByLabelText("Vai para")).toBeNull();
  });

  it("envia o ajuste com o sentido e mantém o tipo depois de lançar", async () => {
    abrir();
    tipo("ajuste");
    fireEvent.change(screen.getByLabelText("O ajuste"), { target: { value: "diminui" } });
    fireEvent.change(screen.getByLabelText("Valor"), { target: { value: "35,50" } });
    fireEvent.change(screen.getByLabelText("Motivo"), { target: { value: "Tarifa" } });
    fireEvent.click(screen.getByRole("button", { name: "Lançar movimento" }));

    await waitFor(() => expect(screen.getByLabelText<HTMLInputElement>("Valor").value).toBe(""));
    const [id, , dados] = salvarMovimento.mock.calls[0];
    expect(id).toBeNull();
    expect([dados.get("tipo"), dados.get("sentido"), dados.get("valor"), dados.get("motivo"), dados.get("conta")]).toEqual([
      "ajuste",
      "diminui",
      "35,50",
      "Tarifa",
      "nubank",
    ]);
    expect(screen.getByLabelText<HTMLSelectElement>("Tipo").value).toBe("ajuste");
    expect(screen.getByLabelText<HTMLInputElement>("Motivo").value).toBe("");
  });
});
