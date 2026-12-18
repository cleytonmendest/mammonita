// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EstadoDoFormulario } from "@/app/_componentes/estado-do-formulario";
import { DesfazerPagamento, MoverDespesa, PagarFatura } from "./formularios";

type Pagar = (faturaId: string, anterior: EstadoDoFormulario, dados: FormData) => Promise<EstadoDoFormulario>;
type Mover = (despesaId: string, sentido: "anterior" | "proxima") => Promise<EstadoDoFormulario>;

const acoes = vi.hoisted(() => ({
  pagarFatura: vi.fn<Pagar>(async () => ({ erro: null, ok: true })),
  moverDespesa: vi.fn<Mover>(async () => ({ erro: null, ok: true })),
  desfazerPagamento: vi.fn(async (): Promise<EstadoDoFormulario> => ({ erro: null, ok: true })),
}));

// As Server Actions rodam no servidor; aqui só importa o que o formulário envia.
vi.mock("./acoes", () => ({ ...acoes, fecharFatura: vi.fn(), corrigirDatas: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

const contas = [
  { id: "itau", nome: "Itaú conta" },
  { id: "nubank", nome: "Nubank conta" },
];

describe("PagarFatura", () => {
  it("vem com a conta pagadora e paga o total na data escolhida", async () => {
    render(<PagarFatura faturaId="jan" total={160} contas={contas} contaPadrao="itau" hoje="2027-01-05" fechamento="2026-12-25" />);
    expect(screen.getByLabelText<HTMLSelectElement>("Conta que pagou").value).toBe("itau");
    fireEvent.change(screen.getByLabelText("Data do pagamento"), { target: { value: "2027-01-04" } });
    fireEvent.click(screen.getByRole("button", { name: /^Pagar R\$\s160,00$/ }));

    await waitFor(() => expect(acoes.pagarFatura).toHaveBeenCalledTimes(1));
    const [faturaId, , dados] = acoes.pagarFatura.mock.calls[0];
    expect(faturaId).toBe("jan");
    expect(Object.fromEntries(dados)).toEqual({ conta: "itau", data: "2027-01-04" });
  });

  it("com total zero, quita sem pagamento", () => {
    render(<PagarFatura faturaId="jan" total={0} contas={contas} contaPadrao={null} hoje="2027-01-05" fechamento="2026-12-25" />);
    expect(screen.getByRole("button", { name: "Quitar fatura sem pagamento" })).toBeDefined();
    expect(screen.getByLabelText<HTMLSelectElement>("Conta que pagou").value).toBe("");
  });
});

describe("MoverDespesa", () => {
  it("move para a próxima fatura e mostra o erro do banco", async () => {
    acoes.moverDespesa.mockResolvedValueOnce({ erro: "Só compra no crédito muda de fatura." });
    render(<MoverDespesa despesaId="c1" titulo="Mercado" />);
    fireEvent.click(screen.getByRole("button", { name: "Mover Mercado para a próxima fatura" }));

    await waitFor(() => expect(acoes.moverDespesa).toHaveBeenCalledWith("c1", "proxima"));
    expect(await screen.findByText("Só compra no crédito muda de fatura.")).toBeDefined();
  });
});

describe("DesfazerPagamento", () => {
  it("só desfaz depois de confirmar", async () => {
    const confirmar = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
    vi.stubGlobal("confirm", confirmar);
    render(<DesfazerPagamento faturaId="jan" />);
    const botao = screen.getByRole("button", { name: "Desfazer pagamento" });

    fireEvent.click(botao);
    expect(acoes.desfazerPagamento).not.toHaveBeenCalled();
    fireEvent.click(botao);
    await waitFor(() => expect(acoes.desfazerPagamento).toHaveBeenCalledTimes(1));
    expect(confirmar).toHaveBeenCalledTimes(2);
  });
});
