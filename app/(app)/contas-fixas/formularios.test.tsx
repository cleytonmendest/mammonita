// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EstadoDoFormulario } from "@/app/_componentes/estado-do-formulario";
import { ConfirmarEntrada, ConfirmarSaida, EditarContaFixa, NovaContaFixa, type CadastrosDaContaFixa } from "./formularios";

type Acao = (id: string | null, anterior: EstadoDoFormulario, dados: FormData) => Promise<EstadoDoFormulario>;

const acoes = vi.hoisted(() => ({
  salvarContaFixa: vi.fn<Acao>(async () => ({ erro: null, ok: true })),
  excluirContaFixa: vi.fn(async (): Promise<EstadoDoFormulario> => ({ erro: null, ok: true })),
  dispensarPrevista: vi.fn(async (): Promise<EstadoDoFormulario> => ({ erro: null, ok: true })),
}));
const despesas = vi.hoisted(() => ({
  salvarDespesa: vi.fn<Acao>(async () => ({ erro: null, ok: true })),
  excluirDespesa: vi.fn(),
}));
const movimentos = vi.hoisted(() => ({
  salvarMovimento: vi.fn<Acao>(async () => ({ erro: null, ok: true })),
  excluirMovimento: vi.fn(),
}));

// As Server Actions rodam no servidor; aqui só importa o que a tela envia.
vi.mock("./acoes", () => acoes);
vi.mock("@/app/(app)/despesas/acoes", () => despesas);
vi.mock("@/app/(app)/movimentos/acoes", () => movimentos);

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  [...Object.values(acoes), ...Object.values(despesas), ...Object.values(movimentos)].forEach((f) => f.mockClear());
});

const cadastros: CadastrosDaContaFixa = {
  contas: [
    { id: "nubank", nome: "Nubank conta", tipo: "corrente" },
    { id: "itau", nome: "Itaú conta", tipo: "corrente" },
    { id: "latam", nome: "Latam", tipo: "cartao" },
    { id: "reserva", nome: "Reserva", tipo: "poupanca" },
  ],
  gastos: [{ id: "casa", nome: "Casa" }],
  entradas: [{ id: "salario", nome: "Salário" }],
  principal: { id: "nubank", nome: "Nubank conta" },
};

function preencher(rotulo: string, valor: string) {
  fireEvent.change(screen.getByLabelText(rotulo), { target: { value: valor } });
}

describe("NovaContaFixa", () => {
  it("cadastra uma saída, com a conta padrão já escolhida na conta corrente", async () => {
    render(<NovaContaFixa {...cadastros} />);
    preencher("Nome", "Aluguel");
    preencher("Valor estimado", "2.000,00");
    preencher("Dia do vencimento", "15");
    preencher("Categoria", "casa");
    expect(screen.getByLabelText<HTMLSelectElement>("Forma de pagamento").value).toBe("boleto");
    expect(screen.getByLabelText<HTMLSelectElement>("Conta que paga").value).toBe("");
    expect(screen.getByRole("option", { name: "Conta padrão (Nubank conta)" })).toBeDefined();
    expect(screen.queryByRole("option", { name: /Sem forma/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Cadastrar conta fixa" }));

    await waitFor(() => expect(acoes.salvarContaFixa).toHaveBeenCalledOnce());
    const [id, , dados] = acoes.salvarContaFixa.mock.calls[0];
    expect(id).toBeNull();
    expect(Object.fromEntries(dados)).toEqual({
      nome: "Aluguel",
      direcao: "saida",
      valor: "2.000,00",
      dia: "15",
      categoria: "casa",
      forma: "boleto",
      conta: "",
    });
  });

  it("no crédito, pede o cartão; na entrada, troca as categorias e não pede forma", () => {
    render(<NovaContaFixa {...cadastros} />);
    preencher("Forma de pagamento", "credito");
    const cartao = screen.getByLabelText<HTMLSelectElement>("Cartão");
    expect(cartao.required).toBe(true);
    expect([...cartao.options].map((o) => o.value)).toEqual(["", "latam"]);

    preencher("Tipo", "entrada");
    expect(screen.queryByLabelText("Forma de pagamento")).toBeNull();
    expect([...screen.getByLabelText<HTMLSelectElement>("Categoria").options].map((o) => o.value)).toEqual(["", "salario"]);
    // Recebe em qualquer conta com saldo, poupança inclusive, e vazio é a padrão.
    expect([...screen.getByLabelText<HTMLSelectElement>("Conta que recebe").options].map((o) => o.value)).toEqual([
      "",
      "nubank",
      "itau",
      "reserva",
    ]);
  });
});

describe("EditarContaFixa", () => {
  const aluguel = {
    id: "aluguel",
    nome: "Aluguel",
    direcao: "saida" as const,
    valor_estimado: 2000,
    dia_vencimento: 15,
    categoria_id: "casa",
    forma: "pix" as const,
    conta_id: "itau",
    cartao_id: null,
    ativa: true,
  };

  it("edita sem trocar a direção, e pode desativar", async () => {
    render(
      <EditarContaFixa contaFixa={aluguel} {...cadastros}>
        <span>Aluguel</span>
      </EditarContaFixa>,
    );
    expect(screen.queryByLabelText("Tipo")).toBeNull();
    expect(screen.getByLabelText<HTMLSelectElement>("Conta que paga").value).toBe("itau");
    preencher("Situação", "nao");
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));

    await waitFor(() => expect(acoes.salvarContaFixa).toHaveBeenCalledOnce());
    const [id, , dados] = acoes.salvarContaFixa.mock.calls[0];
    expect([id, dados.get("direcao"), dados.get("ativa"), dados.get("valor")]).toEqual(["aluguel", "saida", "nao", "2.000,00"]);
  });

  it("excluir pergunta antes", async () => {
    vi.stubGlobal("confirm", vi.fn(() => true));
    render(
      <EditarContaFixa contaFixa={aluguel} {...cadastros}>
        <span>Aluguel</span>
      </EditarContaFixa>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Excluir conta fixa" }));
    await waitFor(() => expect(acoes.excluirContaFixa).toHaveBeenCalledWith("aluguel"));
    expect(window.confirm).toHaveBeenCalledWith(
      "Excluir esta conta fixa? Só dá se ela nunca teve lançamento confirmado; se teve, desative.",
    );
  });
});

describe("Confirmar a prevista", () => {
  const cadastrosDaDespesa = {
    contas: cadastros.contas,
    categorias: cadastros.gastos,
    principal: cadastros.principal,
    hoje: "2027-01-12",
  };
  const prevista = {
    id: "p1",
    valor: 2000,
    data_compra: "2027-01-15",
    forma: "boleto" as const,
    conta_id: null,
    cartao_id: null,
    categoria_id: "casa",
    descricao: "Aluguel",
    estabelecimento: null,
    pago_em: null,
  };

  it("salva a própria prevista com a data de hoje e o valor real", async () => {
    render(
      <ConfirmarSaida despesa={prevista} contaFixaId="aluguel" mes="2027-01-01" {...cadastrosDaDespesa}>
        <span>Aluguel</span>
      </ConfirmarSaida>,
    );
    expect(screen.getByText("Confirmar")).toBeDefined();
    expect(screen.getByLabelText<HTMLInputElement>("Data da compra").value).toBe("2027-01-12");
    preencher("Valor", "2.100,00");
    preencher("Forma de pagamento", "pix");
    fireEvent.click(screen.getByRole("button", { name: "Confirmar despesa" }));

    await waitFor(() => expect(despesas.salvarDespesa).toHaveBeenCalledOnce());
    const [id, , dados] = despesas.salvarDespesa.mock.calls[0];
    expect([id, dados.get("valor"), dados.get("forma"), dados.get("conta"), dados.get("descricao")]).toEqual([
      "p1",
      "2.100,00",
      "pix",
      "nubank",
      "Aluguel",
    ]);
  });

  it("dispensa o mês depois de perguntar", async () => {
    vi.stubGlobal("confirm", vi.fn(() => true));
    render(
      <ConfirmarSaida despesa={prevista} contaFixaId="aluguel" mes="2027-01-01" {...cadastrosDaDespesa}>
        <span>Aluguel</span>
      </ConfirmarSaida>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Não vai ter este mês" }));
    await waitFor(() => expect(acoes.dispensarPrevista).toHaveBeenCalledWith("aluguel", "2027-01-01"));
    expect(window.confirm).toHaveBeenCalledWith("Dispensar a prevista deste mês? Ela não volta.");
  });

  it("a entrada confirma sempre como entrada", async () => {
    render(
      <ConfirmarEntrada
        movimento={{
          id: "m1",
          tipo: "entrada",
          valor: 5000,
          data: "2027-01-20",
          conta_id: "nubank",
          conta_destino_id: null,
          categoria_id: "salario",
          descricao: "Salário",
          motivo: null,
        }}
        contaFixaId="salario"
        mes="2027-01-01"
        contas={[{ id: "nubank", nome: "Nubank conta" }]}
        categorias={cadastros.entradas}
        principalId="nubank"
        hoje="2027-01-09"
      >
        <span>Salário</span>
      </ConfirmarEntrada>,
    );
    expect(screen.queryByLabelText("Tipo")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Confirmar entrada" }));

    await waitFor(() => expect(movimentos.salvarMovimento).toHaveBeenCalledOnce());
    const [id, , dados] = movimentos.salvarMovimento.mock.calls[0];
    expect([id, dados.get("tipo"), dados.get("data"), dados.get("valor"), dados.get("conta")]).toEqual([
      "m1",
      "entrada",
      "2027-01-09",
      "5.000,00",
      "nubank",
    ]);
  });
});
