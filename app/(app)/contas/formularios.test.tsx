// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EstadoDoFormulario } from "@/app/_componentes/estado-do-formulario";
import { FormularioDaConta } from "./formularios";

type Acao = (anterior: EstadoDoFormulario, dados: FormData) => Promise<EstadoDoFormulario>;

const { criarConta, editarConta } = vi.hoisted(() => ({
  criarConta: vi.fn<Acao>(async () => ({ erro: "Já existe uma conta com esse nome." })),
  editarConta: vi.fn<(id: string, anterior: EstadoDoFormulario, dados: FormData) => Promise<EstadoDoFormulario>>(
    async () => ({ erro: null, ok: true }),
  ),
}));

// As Server Actions rodam no servidor; aqui só importa o que a tela envia.
vi.mock("./acoes", () => ({
  criarConta,
  editarConta,
  arquivarConta: vi.fn(),
  criarInstituicao: vi.fn(),
  ligarApp: vi.fn(),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const campo = (rotulo: string) => screen.getByLabelText<HTMLInputElement>(rotulo);

describe("FormularioDaConta", () => {
  it("cheque especial e conta padrão só aparecem na corrente", () => {
    render(<FormularioDaConta instituicoes={[]} usadas={[]} />);
    expect(screen.queryByLabelText("Cheque especial (opcional)")).not.toBeNull();
    expect(screen.queryByText("Conta padrão")).not.toBeNull();

    fireEvent.change(screen.getByLabelText("Tipo"), { target: { value: "poupanca" } });
    expect(screen.queryByLabelText("Cheque especial (opcional)")).toBeNull();
    expect(screen.queryByText("Conta padrão")).toBeNull();
    expect(screen.queryByLabelText("Instituição")).not.toBeNull();

    fireEvent.change(screen.getByLabelText("Tipo"), { target: { value: "dinheiro" } });
    expect(screen.queryByLabelText("Instituição")).toBeNull();
  });

  // Bug corrigido no PR #7: o formulário não pode voltar o tipo enquanto os
  // campos seguem outro. Agora ele também guarda o que foi digitado no erro.
  it("no erro, mantém o tipo escolhido e o que foi digitado", async () => {
    render(<FormularioDaConta instituicoes={[]} usadas={[]} />);
    fireEvent.change(screen.getByLabelText("Tipo"), { target: { value: "poupanca" } });
    fireEvent.change(campo("Nome"), { target: { value: "Reserva" } });
    fireEvent.click(screen.getByRole("button", { name: "Criar conta" }));

    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Já existe uma conta com esse nome."));
    expect(criarConta.mock.calls[0][1].get("tipo")).toBe("poupanca");
    expect(screen.getByLabelText<HTMLSelectElement>("Tipo").value).toBe("poupanca");
    expect(campo("Nome").value).toBe("Reserva");
  });

  it("com o tipo travado, envia o tipo atual e explica por quê", async () => {
    render(
      <FormularioDaConta
        conta={{
          id: "c1",
          nome: "Nubank conta",
          tipo: "corrente",
          instituicao_id: null,
          cheque_especial: "500,00",
          saldo_inicial: "1.000,00",
          padrao: true,
          cor: "violet",
        }}
        instituicoes={[]}
        usadas={[{ nome: "Inter", cor: "violet" }]}
        travaDoTipo="O tipo não muda: esta conta tem compras lançadas."
      />,
    );
    expect(screen.getByLabelText<HTMLSelectElement>("Tipo").disabled).toBe(true);
    expect(screen.queryByText("O tipo não muda: esta conta tem compras lançadas.")).not.toBeNull();
    // A padrão não se desmarca.
    expect(screen.getByRole<HTMLInputElement>("checkbox").disabled).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Salvar conta" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Salvo."));
    const enviado = editarConta.mock.calls[0][2];
    expect(editarConta.mock.calls[0][0]).toBe("c1");
    expect(enviado.get("tipo")).toBe("corrente");
    expect(enviado.get("padrao")).toBe("on");
    expect(enviado.get("saldo_inicial")).toBe("1.000,00");
    expect(enviado.get("cheque_especial")).toBe("500,00");
  });

  it("na edição, a cor é a guardada e não acompanha o nome; avisa quando repete", async () => {
    editarConta.mockClear();
    render(
      <FormularioDaConta
        conta={{
          id: "c2",
          nome: "Reserva",
          tipo: "poupanca",
          instituicao_id: null,
          cheque_especial: "",
          saldo_inicial: "",
          padrao: false,
          cor: "violet",
        }}
        instituicoes={[]}
        usadas={[{ nome: "Inter", cor: "violet" }]}
      />,
    );
    fireEvent.change(campo("Nome"), { target: { value: "Viagens" } });
    expect(screen.getByRole<HTMLInputElement>("radio", { name: "Violeta" }).checked).toBe(true);
    expect(screen.getByText("Violeta. Também é a cor de Inter.")).toBeTruthy();

    fireEvent.click(screen.getByRole("radio", { name: "Azul" }));
    expect(screen.getByText("Azul. Nenhuma outra conta usa esta cor.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Salvar conta" }));
    await waitFor(() => expect(editarConta).toHaveBeenCalled());
    expect(editarConta.mock.calls[0][2].get("cor")).toBe("blue");
  });
});
