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
        { id: "nubank", nome: "Nubank conta", tipo: "corrente" },
        { id: "reserva", nome: "Reserva", tipo: "poupanca" },
        { id: "carteira", nome: "Carteira", tipo: "dinheiro" },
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

  it("a entrada começa no Pix, e a forma escolhe as contas que recebem", async () => {
    abrir();
    const forma = screen.getByLabelText<HTMLSelectElement>("Forma de recebimento");
    const contas = () => [...screen.getByLabelText<HTMLSelectElement>("Conta que recebeu").options].map((o) => o.value);
    expect(forma.value).toBe("pix");
    expect(contas()).toEqual(["", "nubank", "reserva"]);

    // Dinheiro, só na conta de dinheiro: a única já vem escolhida.
    fireEvent.change(forma, { target: { value: "dinheiro" } });
    expect(contas()).toEqual(["", "carteira"]);
    expect(screen.getByLabelText<HTMLSelectElement>("Conta que recebeu").value).toBe("carteira");

    // Sem forma, qualquer conta.
    fireEvent.change(forma, { target: { value: "" } });
    expect(contas()).toEqual(["", "nubank", "reserva", "carteira"]);

    fireEvent.change(forma, { target: { value: "ted" } });
    fireEvent.change(screen.getByLabelText("Valor"), { target: { value: "5.000,00" } });
    fireEvent.click(screen.getByRole("button", { name: "Lançar movimento" }));
    await waitFor(() => expect(salvarMovimento).toHaveBeenCalledOnce());
    const [, , dados] = salvarMovimento.mock.calls[0];
    expect([dados.get("tipo"), dados.get("forma"), dados.get("conta")]).toEqual(["entrada", "ted", "nubank"]);
  });

  it("transferência e ajuste não têm forma", () => {
    abrir();
    tipo("transferencia");
    expect(screen.queryByLabelText("Forma de recebimento")).toBeNull();
    tipo("ajuste");
    expect(screen.queryByLabelText("Forma de recebimento")).toBeNull();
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
