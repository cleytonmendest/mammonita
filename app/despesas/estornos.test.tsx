// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EstadoDoFormulario } from "@/app/_componentes/estado-do-formulario";
import { NovoEstorno } from "./estornos";

type Acao = (
  estornoId: string | null,
  despesaId: string | null,
  anterior: EstadoDoFormulario,
  dados: FormData,
) => Promise<EstadoDoFormulario>;

const { salvarEstorno } = vi.hoisted(() => ({
  salvarEstorno: vi.fn<Acao>(async () => ({ erro: null, ok: true })),
}));

vi.mock("./acoes", () => ({ salvarEstorno, salvarDespesa: vi.fn(), excluirDespesa: vi.fn() }));

afterEach(() => {
  cleanup();
  salvarEstorno.mockClear();
});

describe("NovoEstorno", () => {
  it("sugere estornar o que falta, na data de hoje, e envia para a despesa certa", async () => {
    render(<NovoEstorno despesaId="compra" restante={1234.5} credito={false} hoje="2026-12-18" />);
    expect(screen.getByText(/O dinheiro volta para a conta de onde saiu/)).toBeDefined();
    expect(screen.getByLabelText<HTMLInputElement>("Valor estornado").value).toBe("1.234,50");
    expect(screen.getByLabelText<HTMLInputElement>("Data do estorno").value).toBe("2026-12-18");

    fireEvent.change(screen.getByLabelText("Valor estornado"), { target: { value: "30" } });
    fireEvent.click(screen.getByRole("button", { name: "Lançar estorno" }));
    await waitFor(() => expect(salvarEstorno).toHaveBeenCalledOnce());
    const [estornoId, despesaId, , dados] = salvarEstorno.mock.calls[0];
    expect([estornoId, despesaId, dados.get("valor"), dados.get("data")]).toEqual([null, "compra", "30", "2026-12-18"]);
  });

  it("no crédito, avisa que o estorno entra na fatura", () => {
    render(<NovoEstorno despesaId="compra" restante={10} credito hoje="2026-12-18" />);
    expect(screen.getByText(/entra na fatura aberta na data dele/)).toBeDefined();
  });

  it("despesa estornada por inteiro não oferece outro estorno", () => {
    render(<NovoEstorno despesaId="compra" restante={0} credito={false} hoje="2026-12-18" />);
    expect(screen.getByText("Esta despesa já foi estornada por inteiro.")).toBeDefined();
    expect(screen.queryByRole("button", { name: "Lançar estorno" })).toBeNull();
  });
});
