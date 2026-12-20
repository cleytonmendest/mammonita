// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EstadoDoFormulario } from "@/app/_componentes/estado-do-formulario";
import { ConfirmarEntrada, ConfirmarSaida, EditarContaFixa, NovaContaFixa, type CadastrosDaContaFixa } from "./formularios";

type Acao = (id: string | null, anterior: EstadoDoFormulario, dados: FormData) => Promise<EstadoDoFormulario>;
type AcaoDoMes = (id: string, mes: string, anterior: EstadoDoFormulario, dados: FormData) => Promise<EstadoDoFormulario>;

const acoes = vi.hoisted(() => ({
  salvarContaFixa: vi.fn<Acao>(async () => ({ erro: null, ok: true })),
  excluirContaFixa: vi.fn(async (): Promise<EstadoDoFormulario> => ({ erro: null, ok: true })),
  editarPrevista: vi.fn<AcaoDoMes>(async () => ({ erro: null, ok: true })),
  apagarPrevista: vi.fn<AcaoDoMes>(async () => ({ erro: null, ok: true })),
  ligarAPrevista: vi.fn<AcaoDoMes>(async () => ({ erro: null, ok: true })),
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
    render(<NovaContaFixa {...cadastros} hoje="2027-01-10" />);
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
      termina: "",
    });
  });

  it("no crédito, pede o cartão; na entrada, troca as categorias e a forma escolhe a conta", () => {
    render(
      <NovaContaFixa
        {...cadastros}
        contas={[...cadastros.contas, { id: "carteira", nome: "Carteira", tipo: "dinheiro" }]}
        hoje="2027-01-10"
      />,
    );
    preencher("Forma de pagamento", "credito");
    const cartao = screen.getByLabelText<HTMLSelectElement>("Cartão");
    expect(cartao.required).toBe(true);
    expect([...cartao.options].map((o) => o.value)).toEqual(["", "latam"]);

    preencher("Tipo", "entrada");
    expect(screen.queryByLabelText("Forma de pagamento")).toBeNull();
    expect(screen.getByLabelText<HTMLSelectElement>("Forma de recebimento").value).toBe("pix");
    expect([...screen.getByLabelText<HTMLSelectElement>("Categoria").options].map((o) => o.value)).toEqual(["", "salario"]);
    const contas = () => [...screen.getByLabelText<HTMLSelectElement>("Conta que recebe").options].map((o) => o.value);
    // Pix e TED caem numa conta do banco, poupança inclusive, e vazio é a padrão.
    expect(contas()).toEqual(["", "nubank", "itau", "reserva"]);
    // Dinheiro, só na conta de dinheiro, escolhida.
    preencher("Forma de recebimento", "dinheiro");
    expect(contas()).toEqual(["", "carteira"]);
    expect(screen.getByLabelText<HTMLSelectElement>("Conta que recebe").required).toBe(true);
    // Sem forma, qualquer conta com saldo.
    preencher("Forma de recebimento", "");
    expect(contas()).toEqual(["", "nubank", "itau", "reserva", "carteira"]);
  });

  it("depois do vencimento deste mês, pergunta se começa neste mês ou no próximo", async () => {
    render(<NovaContaFixa {...cadastros} hoje="2027-01-10" />);
    const pergunta = "Começa neste mês ou no próximo?";
    preencher("Dia do vencimento", "15");
    expect(screen.queryByLabelText(pergunta)).toBeNull();
    // No dia do vencimento, ainda não venceu.
    preencher("Dia do vencimento", "10");
    expect(screen.queryByLabelText(pergunta)).toBeNull();

    preencher("Dia do vencimento", "5");
    const comeca = screen.getByLabelText<HTMLSelectElement>(pergunta);
    expect(comeca.required).toBe(true);
    expect(comeca.value).toBe("");
    expect(screen.getByText(/O vencimento deste mês, 05\/01, já passou/)).toBeDefined();

    preencher("Nome", "Escola");
    preencher("Valor estimado", "900,00");
    preencher("Categoria", "casa");
    preencher(pergunta, "este");
    fireEvent.click(screen.getByRole("button", { name: "Cadastrar conta fixa" }));
    await waitFor(() => expect(acoes.salvarContaFixa).toHaveBeenCalledOnce());
    const [, , dados] = acoes.salvarContaFixa.mock.calls[0];
    expect([dados.get("dia"), dados.get("comeca")]).toEqual(["5", "este"]);
  });
});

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
  termina_em: null,
};

describe("EditarContaFixa", () => {
  it("edita sem trocar a direção, e pode desativar e marcar o último mês", async () => {
    render(
      <EditarContaFixa contaFixa={aluguel} {...cadastros}>
        <span>Aluguel</span>
      </EditarContaFixa>,
    );
    expect(screen.queryByLabelText("Tipo")).toBeNull();
    expect(screen.getByLabelText<HTMLSelectElement>("Conta que paga").value).toBe("itau");
    preencher("Situação", "nao");
    preencher("Termina em", "2027-12");
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));

    await waitFor(() => expect(acoes.salvarContaFixa).toHaveBeenCalledOnce());
    const [id, , dados] = acoes.salvarContaFixa.mock.calls[0];
    expect([id, dados.get("direcao"), dados.get("ativa"), dados.get("valor"), dados.get("termina")]).toEqual([
      "aluguel",
      "saida",
      "nao",
      "2.000,00",
      "2027-12",
    ]);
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

  // A prevista de março, mudada só naquele mês para o dia 20.
  const acoesDeMarco = {
    prevista: { ...aluguel, forma: "boleto" as const, conta_id: null, dia_vencimento: 20 },
    cadastros,
  };

  it("mudar a prevista pergunta até onde vale antes de salvar", async () => {
    render(
      <ConfirmarSaida
        despesa={{ ...prevista, data_compra: "2027-03-20" }}
        contaFixaId="aluguel"
        mes="2027-03-01"
        rotulo="Editar"
        acoes={acoesDeMarco}
        {...cadastrosDaDespesa}
      >
        <span>Aluguel</span>
      </ConfirmarSaida>,
    );
    expect(screen.getByText("Editar")).toBeDefined();
    fireEvent.click(screen.getByText("Mudar a prevista"));
    expect(screen.getByLabelText<HTMLInputElement>("Dia do vencimento").value).toBe("20");
    expect(screen.queryByLabelText("Termina em")).toBeNull();
    expect(screen.queryByLabelText("Situação")).toBeNull();
    preencher("Valor estimado", "2.500,00");
    fireEvent.click(screen.getByRole("button", { name: "Salvar a mudança" }));
    expect(acoes.editarPrevista).not.toHaveBeenCalled();

    const pergunta = screen.getByRole("group", { name: "Salvar a mudança em" });
    fireEvent.click(within(pergunta).getByRole("button", { name: "Este e os próximos" }));
    await waitFor(() => expect(acoes.editarPrevista).toHaveBeenCalledOnce());
    const [id, mes, , dados] = acoes.editarPrevista.mock.calls[0];
    expect([id, mes, dados.get("alcance"), dados.get("valor"), dados.get("dia"), dados.get("nome"), dados.get("direcao")]).toEqual([
      "aluguel",
      "2027-03-01",
      "este_e_proximos",
      "2.500,00",
      "20",
      "Aluguel",
      "saida",
    ]);
    expect(dados.has("termina") || dados.has("ativa")).toBe(false);
  });

  it("apagar pergunta até onde vale, e cancelar não apaga", async () => {
    render(
      <ConfirmarSaida despesa={prevista} contaFixaId="aluguel" mes="2027-01-01" acoes={acoesDeMarco} {...cadastrosDaDespesa}>
        <span>Aluguel</span>
      </ConfirmarSaida>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Apagar a prevista" }));
    fireEvent.click(within(screen.getByRole("group", { name: "Apagar a prevista de" })).getByRole("button", { name: "Cancelar" }));
    expect(screen.queryByRole("group", { name: "Apagar a prevista de" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Apagar a prevista" }));
    fireEvent.click(within(screen.getByRole("group", { name: "Apagar a prevista de" })).getByRole("button", { name: "Só este mês" }));
    await waitFor(() => expect(acoes.apagarPrevista).toHaveBeenCalledOnce());
    const [id, mes, , dados] = acoes.apagarPrevista.mock.calls[0];
    expect([id, mes, dados.get("alcance")]).toEqual(["aluguel", "2027-01-01", "so_este"]);
  });

  it("já lancei: liga um lançamento do mês à prevista", async () => {
    render(
      <ConfirmarSaida
        despesa={prevista}
        contaFixaId="aluguel"
        mes="2027-01-01"
        lancamentos={[
          { id: "pix", data: "2027-01-04", valor: 1990, nome: "Aluguel de janeiro", onde: "Itaú conta" },
          { id: "mercado", data: "2027-01-07", valor: 300, nome: "Mercado", onde: null },
        ]}
        {...cadastrosDaDespesa}
      >
        <span>Aluguel</span>
      </ConfirmarSaida>,
    );
    fireEvent.click(screen.getByText("Já lancei"));
    expect(screen.getByText("04/01 · Itaú conta")).toBeDefined();
    fireEvent.click(screen.getByRole("radio", { name: /Aluguel de janeiro/ }));
    fireEvent.click(screen.getByRole("button", { name: "Ligar à prevista" }));

    await waitFor(() => expect(acoes.ligarAPrevista).toHaveBeenCalledOnce());
    const [id, mes, , dados] = acoes.ligarAPrevista.mock.calls[0];
    expect([id, mes, dados.get("movimento")]).toEqual(["aluguel", "2027-01-01", "pix"]);
    expect(despesas.salvarDespesa).not.toHaveBeenCalled();
  });

  it("já lancei sem lançamento no mês avisa, sem formulário", () => {
    render(
      <ConfirmarSaida despesa={prevista} contaFixaId="aluguel" mes="2027-01-01" lancamentos={[]} {...cadastrosDaDespesa}>
        <span>Aluguel</span>
      </ConfirmarSaida>,
    );
    expect(screen.getByText("Nenhum lançamento deste mês sem conta fixa. Lance pelo + ou confirme a prevista.")).toBeDefined();
    expect(screen.queryByRole("button", { name: "Ligar à prevista" })).toBeNull();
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
          forma: "ted",
        }}
        contaFixaId="salario"
        mes="2027-01-01"
        contas={[{ id: "nubank", nome: "Nubank conta", tipo: "corrente" }]}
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
    expect([id, dados.get("tipo"), dados.get("data"), dados.get("valor"), dados.get("forma"), dados.get("conta")]).toEqual([
      "m1",
      "entrada",
      "2027-01-09",
      "5.000,00",
      "ted",
      "nubank",
    ]);
  });
});
