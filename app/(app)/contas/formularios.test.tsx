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
          finais: "",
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
          finais: "",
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

  it("os finais só aparecem na corrente e avisam quando outro saldo já tem o final", async () => {
    render(
      <FormularioDaConta
        instituicoes={[{ id: "ifood", nome: "iFood" }]}
        usadas={[]}
        finaisDasOutras={[{ nome: "iFood Home office", instituicao_id: "ifood", finais: ["4821"] }]}
      />,
    );
    fireEvent.change(screen.getByLabelText("Instituição"), { target: { value: "ifood" } });
    fireEvent.change(campo("Finais (opcional)"), { target: { value: "4821" } });
    expect(screen.getByRole("note").textContent).toBe(
      "O final 4821 também está em iFood Home office. É o mesmo cartão para os dois saldos: a compra com ele fica em dúvida até a auditoria escolher o saldo.",
    );

    fireEvent.change(screen.getByLabelText("Tipo"), { target: { value: "poupanca" } });
    expect(screen.queryByLabelText("Finais (opcional)")).toBeNull();
    expect(screen.queryByRole("note")).toBeNull();
  });

  it("a conta que já tem finais mantém o campo para apagar antes de mudar o tipo", async () => {
    editarConta.mockClear();
    render(
      <FormularioDaConta
        conta={{
          id: "c3",
          nome: "iFood Alimentação",
          tipo: "corrente",
          instituicao_id: null,
          cheque_especial: "",
          saldo_inicial: "",
          padrao: false,
          cor: "rose",
          finais: "4821",
        }}
        instituicoes={[]}
        usadas={[]}
      />,
    );
    expect(campo("Finais (opcional)").value).toBe("4821");
    fireEvent.change(screen.getByLabelText("Tipo"), { target: { value: "poupanca" } });
    expect(screen.queryByText("Só a conta corrente tem finais. Apague-os para mudar o tipo.")).not.toBeNull();

    fireEvent.change(campo("Finais (opcional)"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar conta" }));
    await waitFor(() => expect(editarConta).toHaveBeenCalled());
    expect(editarConta.mock.calls[0][2].get("finais")).toBe("");
    expect(editarConta.mock.calls[0][2].get("tipo")).toBe("poupanca");
  });
});
