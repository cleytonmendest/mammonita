import type { ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import PaginaDeConsentimento from "./page";

const VOLTA = "https://ia.exemplo/callback?code=abc";
const rpc = vi.fn(async () => ({ error: null as { code: string; message: string } | null }));
const redirect = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({ redirect }));
vi.mock("@/lib/acesso/sessao", () => ({
  exigirLoginCompleto: async () => ({
    supabase: {
      rpc,
      from: () => ({ select: () => ({ maybeSingle: async () => ({ data: { acesso_ia: true }, error: null }) }) }),
      auth: { oauth: { getAuthorizationDetails: async () => ({ data: { redirect_url: VOLTA }, error: null }) } },
    },
  }),
}));

type Continuar = ReactElement<{ destino: string; acao: () => Promise<unknown> }>;

// A tela é <TelaDeAcesso><Suspense><Pedido/></Suspense></TelaDeAcesso>.
async function abrir() {
  const searchParams = Promise.resolve({ authorization_id: "pedido" });
  const tela = PaginaDeConsentimento({ params: Promise.resolve({}), searchParams }) as ReactElement<{
    children: ReactElement<{ children: ReactElement<object, (props: object) => Promise<Continuar>> }>;
  }>;
  const pedido = tela.props.children.props.children;
  return pedido.type(pedido.props);
}

beforeEach(() => {
  rpc.mockClear();
  redirect.mockClear();
});

describe("IA que já foi autorizada", () => {
  it("abrir o link não libera nada: mostra para onde vai o acesso e espera o toque", async () => {
    const { props } = await abrir();
    expect(props.destino).toBe("ia.exemplo");
    expect(rpc).not.toHaveBeenCalled();
    expect(redirect).not.toHaveBeenCalled();
  });

  it("no toque, registra a conexão e volta para a IA", async () => {
    const { props } = await abrir();
    await props.acao();
    expect(rpc).toHaveBeenCalledWith("autorizar_ia", { autorizacao: "pedido" });
    expect(redirect).toHaveBeenCalledWith(VOLTA);
  });

  it("se o banco recusa, mostra o motivo e não devolve o acesso", async () => {
    rpc.mockResolvedValueOnce({ error: { code: "22023", message: "O acesso da IA está desligado" } });
    const { props } = await abrir();
    expect(await props.acao()).toEqual({ erro: "O acesso da IA está desligado." });
    expect(redirect).not.toHaveBeenCalled();
  });
});
