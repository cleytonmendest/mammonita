// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EstadoDoFormulario } from "@/app/_componentes/estado-do-formulario";
import { NovaDespesa, type ContaDaDespesa } from "./formularios";

type Acao = (id: string | null, anterior: EstadoDoFormulario, dados: FormData) => Promise<EstadoDoFormulario>;

const { salvarDespesa } = vi.hoisted(() => ({
  salvarDespesa: vi.fn<Acao>(async () => ({ erro: null, ok: true })),
}));

// As Server Actions rodam no servidor; aqui só importa o que o formulário envia.
vi.mock("./acoes", () => ({ salvarDespesa, excluirDespesa: vi.fn() }));

afterEach(() => {
  cleanup();
  salvarDespesa.mockClear();
});

const contas: ContaDaDespesa[] = [
  { id: "nubank", nome: "Nubank conta", tipo: "corrente" },
  { id: "itau", nome: "Itaú conta", tipo: "corrente" },
  { id: "latam", nome: "Latam", tipo: "cartao" },
  { id: "carteira", nome: "Carteira", tipo: "dinheiro" },
];

function abrir() {
  render(
    <NovaDespesa
      contas={contas}
      categorias={[{ id: "mercado", nome: "Mercado" }]}
      principal={{ id: "nubank", nome: "Nubank conta" }}
      hoje="2026-12-18"
    />,
  );
}

const opcoes = (rotulo: string) =>
  within(screen.getByLabelText(rotulo))
    .getAllByRole("option")
    .map((o) => o.textContent);

describe("NovaDespesa", () => {
  it("mostra só as contas do tipo que a forma de pagamento usa", () => {
    abrir();
    expect(opcoes("Conta")).toEqual(["Escolha", "Nubank conta", "Itaú conta"]);
    expect(screen.getByLabelText<HTMLSelectElement>("Conta").value).toBe("nubank");

    fireEvent.change(screen.getByLabelText("Forma de pagamento"), { target: { value: "credito" } });
    expect(opcoes("Cartão")).toEqual(["Escolha", "Latam"]);

    fireEvent.change(screen.getByLabelText("Forma de pagamento"), { target: { value: "nenhuma" } });
    expect(screen.queryByLabelText("Conta")).toBeNull();
    expect(screen.getByText("Sai da conta principal: Nubank conta.")).toBeDefined();
  });

  it("boleto só pede a conta quando já foi pago", () => {
    abrir();
    fireEvent.change(screen.getByLabelText("Forma de pagamento"), { target: { value: "boleto" } });
    expect(screen.queryByLabelText("Conta que pagou")).toBeNull();
    fireEvent.click(screen.getByLabelText("Já foi pago"));
    expect(screen.getByLabelText<HTMLInputElement>("Pago em").value).toBe("2026-12-18");
    expect(screen.getByLabelText<HTMLSelectElement>("Conta que pagou").value).toBe("nubank");
  });

  it("depois de lançar, mantém a forma e a conta e limpa o valor", async () => {
    abrir();
    fireEvent.change(screen.getByLabelText("Forma de pagamento"), { target: { value: "credito" } });
    fireEvent.change(screen.getByLabelText("Cartão"), { target: { value: "latam" } });
    fireEvent.change(screen.getByLabelText("Valor"), { target: { value: "52,90" } });
    fireEvent.click(screen.getByRole("button", { name: "Lançar despesa" }));

    await waitFor(() => expect(screen.getByLabelText<HTMLInputElement>("Valor").value).toBe(""));
    const [id, , dados] = salvarDespesa.mock.calls[0];
    expect(id).toBeNull();
    expect([dados.get("forma"), dados.get("conta"), dados.get("valor"), dados.get("data_compra")]).toEqual([
      "credito",
      "latam",
      "52,90",
      "2026-12-18",
    ]);
    expect(screen.getByLabelText<HTMLSelectElement>("Forma de pagamento").value).toBe("credito");
    expect(screen.getByLabelText<HTMLSelectElement>("Cartão").value).toBe("latam");
  });
});
