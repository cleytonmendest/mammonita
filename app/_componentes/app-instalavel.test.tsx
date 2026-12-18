// @vitest-environment happy-dom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A hora em que a cópia foi lida fica guardada no módulo; cada teste começa de novo.
const navegacao = vi.hoisted(() => ({ caminho: "/despesas", busca: "" }));
vi.mock("next/navigation", () => ({
  usePathname: () => navegacao.caminho,
  useSearchParams: () => new URLSearchParams(navegacao.busca),
}));

let online = true;

async function carregar() {
  vi.resetModules();
  const { AppInstalavel } = await import("./app-instalavel");
  const { Botao } = await import("./campos");
  const { useFormulario } = await import("./usar-formulario");
  function Formulario() {
    const { enviar, pendente, ref } = useFormulario(async () => ({ erro: null, ok: true }));
    return (
      <form ref={ref} onSubmit={enviar}>
        <Botao pendente={pendente}>Salvar</Botao>
      </form>
    );
  }
  function Tela() {
    return (
      <>
        <AppInstalavel />
        <Formulario />
      </>
    );
  }
  return Tela;
}

function copiaDe(iso: string) {
  const meta = document.createElement("meta");
  meta.name = "mammonita-copia";
  meta.content = iso;
  document.head.appendChild(meta);
}

function mudarConexao(valor: boolean) {
  online = valor;
  act(() => {
    window.dispatchEvent(new Event(valor ? "online" : "offline"));
  });
}

beforeEach(() => {
  online = true;
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => online });
  navegacao.caminho = "/despesas";
  navegacao.busca = "";
});

afterEach(() => {
  cleanup();
  document.head.querySelectorAll('meta[name="mammonita-copia"]').forEach((meta) => meta.remove());
});

describe("faixa do app instalável", () => {
  it("com internet e a tela do servidor, não aparece nada e o botão funciona", async () => {
    const Tela = await carregar();
    render(<Tela />);
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Salvar" }).disabled).toBe(false);
  });

  it("sem internet, avisa e desliga o botão, sem dizer que está esperando", async () => {
    const Tela = await carregar();
    render(<Tela />);
    mudarConexao(false);
    expect(screen.getByRole("status").textContent).toBe("Sem internet. Lançar e editar voltam com a internet.");
    const botao = screen.getByRole<HTMLButtonElement>("button", { name: "Salvar" });
    expect(botao.disabled).toBe(true);

    mudarConexao(true);
    expect(screen.queryByRole("status")).toBeNull();
    expect(botao.disabled).toBe(false);
  });

  it("na cópia sem internet, mostra a hora em que ela foi salva", async () => {
    copiaDe("2026-12-18T18:12:00.000Z");
    online = false;
    const Tela = await carregar();
    render(<Tela />);
    expect(screen.getByRole("status").textContent).toBe(
      "Sem internet. Esta tela é de 18/12/2026 às 15:12. Lançar e editar voltam com a internet.",
    );
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Salvar" }).disabled).toBe(true);
  });

  it("com a internet de volta, a cópia segue só para leitura e oferece atualizar", async () => {
    copiaDe("2026-12-18T18:12:00.000Z");
    online = false;
    const Tela = await carregar();
    render(<Tela />);
    mudarConexao(true);
    expect(screen.getByRole("status").textContent).toContain(
      "Esta tela é de 18/12/2026 às 15:12 e pode estar desatualizada.",
    );
    expect(screen.getByRole("button", { name: "Atualizar" })).toBeDefined();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Salvar" }).disabled).toBe(true);
  });

  it("trocar de tela com o servidor respondendo deixa a cópia para trás", async () => {
    copiaDe("2026-12-18T18:12:00.000Z");
    const Tela = await carregar();
    const { rerender } = render(<Tela />);
    expect(screen.getByRole("status")).toBeDefined();

    navegacao.busca = "mes=2026-11";
    rerender(<Tela />);
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Salvar" }).disabled).toBe(false);
  });
});
