// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EstadoDoFormulario } from "@/app/_componentes/estado-do-formulario";
import { NovaConta } from "./formularios";

type Acao = (anterior: EstadoDoFormulario, dados: FormData) => Promise<EstadoDoFormulario>;

const { criarConta } = vi.hoisted(() => ({
  criarConta: vi.fn<Acao>(async () => ({ erro: null, ok: true })),
}));

// As Server Actions rodam no servidor; aqui só importa que a ação deu certo.
vi.mock("./acoes", () => ({
  criarConta,
  adicionarFinal: vi.fn(),
  criarInstituicao: vi.fn(),
  ligarApp: vi.fn(),
  removerFinal: vi.fn(),
  tornarPrincipal: vi.fn(),
}));

afterEach(cleanup);

const campo = (rotulo: string) => screen.getByLabelText<HTMLInputElement>(rotulo);

describe("NovaConta", () => {
  // Bug corrigido no PR #7: depois de salvar, o seletor voltava para "Conta
  // corrente" enquanto os campos continuavam os de cartão.
  it("depois de salvar, mantém o tipo escolhido com os campos dele e limpa o que foi digitado", async () => {
    render(<NovaConta instituicoes={[]} correntes={[]} />);
    fireEvent.change(screen.getByLabelText("Tipo"), { target: { value: "cartao" } });
    fireEvent.change(campo("Nome"), { target: { value: "Latam Pass" } });
    fireEvent.change(campo("Dia do fechamento"), { target: { value: "25" } });
    fireEvent.change(campo("Dia do vencimento"), { target: { value: "5" } });
    fireEvent.click(screen.getByRole("button", { name: "Criar conta" }));

    await waitFor(() => expect(campo("Nome").value).toBe(""));
    expect(criarConta).toHaveBeenCalledOnce();
    expect(criarConta.mock.calls[0][1].get("tipo")).toBe("cartao");
    expect(screen.getByLabelText<HTMLSelectElement>("Tipo").value).toBe("cartao");
    expect(campo("Dia do fechamento").value).toBe("");
    expect(campo("Dia do vencimento").value).toBe("");
  });
});
