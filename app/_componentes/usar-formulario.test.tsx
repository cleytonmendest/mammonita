// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { Botao } from "./campos";
import { useFormulario } from "./usar-formulario";

afterEach(cleanup);

function Formulario() {
  const { enviar, pendente, ref } = useFormulario(async () => ({ erro: null, ok: true }));
  return (
    <form ref={ref} onSubmit={enviar}>
      <label htmlFor="valor">Valor</label>
      <input id="valor" name="valor" />
      <Botao pendente={pendente}>Salvar</Botao>
    </form>
  );
}

describe("useFormulario antes de a página hidratar", () => {
  it("o HTML do servidor vem com o botão desativado, para o envio nativo não pôr os valores na URL", () => {
    const pagina = document.createElement("div");
    pagina.innerHTML = renderToString(<Formulario />);
    const botao = pagina.querySelector("button")!;
    expect(botao.disabled).toBe(true);
    expect(botao.textContent).toBe("Aguarde…");
  });

  it("depois de hidratar, o botão volta a funcionar", () => {
    const pagina = document.createElement("div");
    pagina.innerHTML = renderToString(<Formulario />);
    document.body.appendChild(pagina);
    render(<Formulario />, { container: pagina, hydrate: true });
    const botao = screen.getByRole<HTMLButtonElement>("button");
    expect(botao.disabled).toBe(false);
    expect(botao.textContent).toBe("Salvar");
  });
});
