// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EstadoDoFormulario } from "@/app/_componentes/estado-do-formulario";
import { Desfazer } from "./formularios";

type DesfazerOperacao = (historicoId: number) => Promise<EstadoDoFormulario>;

const acoes = vi.hoisted(() => ({
  desfazerOperacao: vi.fn<DesfazerOperacao>(async () => ({ erro: null, ok: true })),
}));

// A Server Action roda no servidor; aqui só importa o que o botão envia.
vi.mock("./acoes", () => acoes);

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe("Desfazer", () => {
  it("só desfaz depois de confirmar, e manda a operação", async () => {
    const confirmar = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
    vi.stubGlobal("confirm", confirmar);
    render(<Desfazer historicoId={42} />);
    const botao = screen.getByRole("button", { name: "Desfazer" });

    fireEvent.click(botao);
    expect(acoes.desfazerOperacao).not.toHaveBeenCalled();
    fireEvent.click(botao);
    await waitFor(() => expect(acoes.desfazerOperacao).toHaveBeenCalledWith(42));
    expect(confirmar.mock.calls[0][0]).toMatch(/dá para refazer depois/);
  });

  it("no desfazer, o botão refaz", () => {
    render(<Desfazer historicoId={7} refazer />);
    expect(screen.getByRole("button", { name: "Refazer" })).toBeDefined();
  });

  it("mostra o que o banco disse quando não dá para desfazer", async () => {
    vi.stubGlobal("confirm", () => true);
    acoes.desfazerOperacao.mockResolvedValueOnce({
      erro: "Não dá para desfazer: outro registro depende desta operação.",
    });
    render(<Desfazer historicoId={9} />);

    fireEvent.click(screen.getByRole("button", { name: "Desfazer" }));
    expect(await screen.findByText("Não dá para desfazer: outro registro depende desta operação.")).toBeDefined();
  });
});
