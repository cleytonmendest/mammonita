// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EstadoDoFormulario } from "@/app/_componentes/estado-do-formulario";
import { NovaDespesa, type ContaDaDespesa } from "./formularios";
import { EditarCompraParcelada, type CompraParcelada, type ParcelaEditavel } from "./parcelados";

type Acao = (id: string | null, anterior: EstadoDoFormulario, dados: FormData) => Promise<EstadoDoFormulario>;

const acoes = vi.hoisted(() => ({
  salvarDespesa: vi.fn<Acao>(async () => ({ erro: null, ok: true })),
  salvarParcelamento: vi.fn<Acao>(async () => ({ erro: null, ok: true })),
  salvarParcela: vi.fn<Acao>(async () => ({ erro: null, ok: true })),
  excluirParcelamento: vi.fn(async (): Promise<EstadoDoFormulario> => ({ erro: null, ok: true })),
  excluirDespesa: vi.fn(),
}));

// As Server Actions rodam no servidor; aqui só importa o que a tela envia.
vi.mock("./acoes", () => acoes);

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Object.values(acoes).forEach((f) => f.mockClear());
});

const contas: ContaDaDespesa[] = [
  { id: "nubank", nome: "Nubank conta", tipo: "corrente" },
  { id: "latam", nome: "Latam", tipo: "cartao" },
  { id: "inter", nome: "Inter", tipo: "cartao" },
];
const cadastros = {
  contas,
  categorias: [{ id: "casa", nome: "Casa" }],
  principal: { id: "nubank", nome: "Nubank conta" },
  hoje: "2026-12-18",
};

describe("NovaDespesa parcelada", () => {
  it("o campo de parcelas só aparece no crédito, e parcelado o valor é o total", async () => {
    render(<NovaDespesa {...cadastros} />);
    expect(screen.queryByLabelText("Parcelas")).toBeNull();

    fireEvent.change(screen.getByLabelText("Forma de pagamento"), { target: { value: "credito" } });
    expect(screen.getByLabelText<HTMLSelectElement>("Parcelas").value).toBe("1");
    expect(screen.getByLabelText("Valor")).toBeDefined();

    fireEvent.change(screen.getByLabelText("Parcelas"), { target: { value: "6" } });
    fireEvent.change(screen.getByLabelText("Cartão"), { target: { value: "latam" } });
    fireEvent.change(screen.getByLabelText("Valor total"), { target: { value: "600,00" } });
    fireEvent.click(screen.getByRole("button", { name: "Lançar despesa" }));

    await waitFor(() => expect(acoes.salvarDespesa).toHaveBeenCalledOnce());
    const [, , dados] = acoes.salvarDespesa.mock.calls[0];
    expect([dados.get("forma"), dados.get("conta"), dados.get("parcelas"), dados.get("valor")]).toEqual([
      "credito",
      "latam",
      "6",
      "600,00",
    ]);
    // Depois de lançar, as parcelas continuam escolhidas, como a forma.
    await waitFor(() => expect(screen.getByLabelText<HTMLInputElement>("Valor total").value).toBe(""));
    expect(screen.getByLabelText<HTMLSelectElement>("Parcelas").value).toBe("6");
  });
});

const compra: CompraParcelada = {
  id: "compra",
  valor_total: 600,
  num_parcelas: 3,
  data_compra: "2026-12-10",
  cartao_id: "latam",
  categoria_id: "casa",
  descricao: null,
  estabelecimento: "Loja A",
};
const parcelas: ParcelaEditavel[] = [1, 2, 3].map((n) => ({
  id: `p${n}`,
  numero: n,
  valor: 200,
  categoria_id: "casa",
  descricao: null,
  estabelecimento: "Loja A",
  resumo: `R$ 200,00 · Na fatura de 0${n}/2027 · Casa`,
}));

function abrirCompra() {
  render(
    <EditarCompraParcelada compra={compra} parcelas={parcelas} {...cadastros}>
      <span>Loja A em 3x</span>
    </EditarCompraParcelada>,
  );
}

describe("EditarCompraParcelada", () => {
  it("mudar só o estabelecimento salva sem perguntar", async () => {
    const confirmar = vi.fn(() => true);
    vi.stubGlobal("confirm", confirmar);
    abrirCompra();
    fireEvent.change(screen.getByLabelText("Estabelecimento (opcional)", { selector: "#compra-compra-estabelecimento" }), {
      target: { value: "Loja B" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Salvar compra" }));

    await waitFor(() => expect(acoes.salvarParcelamento).toHaveBeenCalledOnce());
    expect(confirmar).not.toHaveBeenCalled();
    const [id, , dados] = acoes.salvarParcelamento.mock.calls[0];
    expect([id, dados.get("valor"), dados.get("parcelas"), dados.get("conta"), dados.get("estabelecimento")]).toEqual([
      "compra",
      "600,00",
      "3",
      "latam",
      "Loja B",
    ]);
  });

  it("mudar o número de parcelas pergunta antes, porque refaz todas", async () => {
    const confirmar = vi.fn(() => false);
    vi.stubGlobal("confirm", confirmar);
    abrirCompra();
    fireEvent.change(screen.getByLabelText("Parcelas"), { target: { value: "4" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar compra" }));
    expect(confirmar).toHaveBeenCalledOnce();
    expect(acoes.salvarParcelamento).not.toHaveBeenCalled();

    confirmar.mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "Salvar compra" }));
    await waitFor(() => expect(acoes.salvarParcelamento).toHaveBeenCalledOnce());
  });

  it("depois de editar uma parcela, o formulário da compra mostra o total novo", () => {
    const { rerender } = render(
      <EditarCompraParcelada compra={compra} parcelas={parcelas} {...cadastros}>
        <span>Loja A em 3x</span>
      </EditarCompraParcelada>,
    );
    const novas = parcelas.map((p) => (p.id === "p2" ? { ...p, valor: 210 } : p));
    rerender(
      <EditarCompraParcelada compra={{ ...compra, valor_total: 610 }} parcelas={novas} {...cadastros}>
        <span>Loja A em 3x</span>
      </EditarCompraParcelada>,
    );
    expect(screen.getByLabelText<HTMLInputElement>("Valor total").value).toBe("610,00");
    expect(screen.getByLabelText<HTMLInputElement>("Valor da 2ª parcela").value).toBe("210,00");
  });

  it("cada parcela se edita sozinha", async () => {
    abrirCompra();
    fireEvent.change(screen.getByLabelText("Valor da 2ª parcela"), { target: { value: "210,00" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Salvar parcela" })[1]);

    await waitFor(() => expect(acoes.salvarParcela).toHaveBeenCalledOnce());
    const [id, , dados] = acoes.salvarParcela.mock.calls[0];
    expect([id, dados.get("valor"), dados.get("categoria")]).toEqual(["p2", "210,00", "casa"]);
  });

  it("excluir apaga a compra inteira, depois de confirmar", async () => {
    const confirmar = vi.fn(() => true);
    vi.stubGlobal("confirm", confirmar);
    abrirCompra();
    fireEvent.click(screen.getByRole("button", { name: "Excluir compra parcelada" }));

    await waitFor(() => expect(acoes.excluirParcelamento).toHaveBeenCalledWith("compra"));
    expect(confirmar).toHaveBeenCalledWith(
      "Excluir a compra parcelada inteira, com as 3 parcelas? O histórico guarda o que foi apagado.",
    );
  });
});
