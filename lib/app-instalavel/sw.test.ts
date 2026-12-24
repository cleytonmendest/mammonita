import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Roda public/sw.js com um navegador de mentira: caches em memória e uma rede
// que o teste controla. O que importa é o que volta para a tela e o que fica guardado.

const ORIGEM = "https://mammonita.test";
const codigo = readFileSync(new URL("../../public/sw.js", import.meta.url), "utf8");

type Chave = string | { url: string };
const texto = (chave: Chave) => (typeof chave === "string" ? chave : chave.url);

class Cache {
  itens = new Map<string, Response>();
  async match(chave: Chave) {
    return this.itens.get(texto(chave))?.clone();
  }
  async put(chave: Chave, resposta: Response) {
    this.itens.delete(texto(chave));
    this.itens.set(texto(chave), resposta);
  }
  async delete(chave: Chave) {
    return this.itens.delete(texto(chave));
  }
  async keys() {
    return [...this.itens.keys()];
  }
}

class Caches {
  todos = new Map<string, Cache>();
  async open(nome: string) {
    if (!this.todos.has(nome)) this.todos.set(nome, new Cache());
    return this.todos.get(nome)!;
  }
  async match(chave: Chave, { cacheName }: { cacheName: string }) {
    return this.todos.get(cacheName)?.match(chave);
  }
  async delete(nome: string) {
    return this.todos.delete(nome);
  }
  async keys() {
    return [...this.todos.keys()];
  }
}

type Rede = (pedido: string | { url: string; method: string }, opcoes?: RequestInit) => Promise<Response>;

let ouvintes: Record<string, (evento: unknown) => void>;
let caches: Caches;
let rede: ReturnType<typeof vi.fn<Rede>>;
let semInternet: boolean;
let paginas: Record<string, string>;

function html(corpo: string) {
  return `<!DOCTYPE html><html><head><title>t</title><script src="/_next/static/chunks/app.js" async></script></head><body>${corpo}</body></html>`;
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-18T18:12:00Z"), toFake: ["Date"] });
  ouvintes = {};
  caches = new Caches();
  semInternet = false;
  paginas = {};
  rede = vi.fn<Rede>(async (pedido) => {
    if (semInternet) throw new TypeError("Failed to fetch");
    const endereco = typeof pedido === "string" ? pedido : pedido.url;
    if (endereco.includes("/_next/static/")) return new Response("js", { headers: { "content-type": "text/javascript" } });
    const pagina = paginas[new URL(endereco).pathname + new URL(endereco).search];
    if (pagina === undefined) return Response.error();
    return new Response(pagina, { headers: { "content-type": "text/html; charset=utf-8" } });
  });
  const self = {
    location: new URL(ORIGEM),
    addEventListener: (tipo: string, ouvinte: (evento: unknown) => void) => (ouvintes[tipo] = ouvinte),
    skipWaiting: vi.fn(),
    clients: { claim: vi.fn(async () => {}) },
  };
  new Function("self", "caches", "fetch", codigo)(self, caches, rede);
});

afterEach(() => {
  vi.useRealTimers();
});

async function disparar(tipo: string, dados: object) {
  let resposta: Promise<Response> | undefined;
  const esperas: Promise<unknown>[] = [];
  ouvintes[tipo]({
    ...dados,
    respondWith: (r: Promise<Response>) => (resposta = r),
    waitUntil: (p: Promise<unknown>) => esperas.push(p),
  });
  const r = await resposta;
  await Promise.all(esperas);
  return r;
}

const abrir = (caminho: string, method = "GET") =>
  disparar("fetch", { request: { url: ORIGEM + caminho, method, mode: "navigate" } });

async function telasSalvas() {
  return (await (await caches.open("mammonita-telas")).keys()).map((chave) => chave.replace(ORIGEM, ""));
}

describe("telas", () => {
  it("com internet, a tela vem do servidor e fica salva; sem internet, volta a cópia com a hora", async () => {
    paginas["/despesas?mes=2026-12"] = html("<p>Mercado R$ 100,00</p>");
    const online = await abrir("/despesas?mes=2026-12");
    expect(await online!.text()).toContain("Mercado R$ 100,00");
    expect(await telasSalvas()).toEqual(["/despesas?mes=2026-12"]);

    semInternet = true;
    const copia = await abrir("/despesas?mes=2026-12");
    const corpo = await copia!.text();
    expect(corpo).toContain("Mercado R$ 100,00");
    expect(corpo).toContain('<meta name="mammonita-copia" content="2026-12-18T18:12:00.000Z"></head>');
  });

  it("tela que nunca foi aberta avisa que não foi salva", async () => {
    semInternet = true;
    const resposta = await abrir("/faturas");
    expect(resposta!.status).toBe(503);
    expect(await resposta!.text()).toContain("Esta tela não foi salva neste aparelho.");
  });

  it("guarda os arquivos que a tela usa, para ela funcionar sem internet", async () => {
    paginas["/"] = html("<p>Painel</p>");
    await abrir("/");
    const arquivos = await caches.open("mammonita-arquivos");
    expect(await arquivos.keys()).toEqual([`${ORIGEM}/_next/static/chunks/app.js`]);

    semInternet = true;
    const resposta = await disparar("fetch", {
      request: { url: `${ORIGEM}/_next/static/chunks/app.js`, method: "GET", mode: "no-cors" },
    });
    expect(await resposta!.text()).toBe("js");
  });

  it("telas de login e a de autorizar uma IA nunca são salvas, e um redirecionamento também não", async () => {
    paginas["/mfa/cadastrar"] = html("<p>QR</p>");
    await abrir("/mfa/cadastrar");
    paginas["/oauth/consent?authorization_id=x"] = html("<p>Autorizar</p>");
    await abrir("/oauth/consent?authorization_id=x");
    await abrir("/movimentos");
    expect(await telasSalvas()).toEqual([]);
  });

  it("guarda só as 60 mais recentes", async () => {
    for (let i = 1; i <= 61; i++) {
      paginas[`/historico?antes=${i}`] = html(`<p>${i}</p>`);
      await abrir(`/historico?antes=${i}`);
    }
    const salvas = await telasSalvas();
    expect(salvas).toHaveLength(60);
    expect(salvas[0]).toBe("/historico?antes=2");
  });
});

describe("apagar as cópias", () => {
  beforeEach(async () => {
    paginas["/"] = html("<p>Painel</p>");
    await abrir("/");
  });

  it("ao cair na tela de login com internet", async () => {
    paginas["/entrar"] = html("<form>Entrar</form>");
    await abrir("/entrar");
    expect(await telasSalvas()).toEqual([]);
  });

  it("ao tocar em Sair, mesmo sem internet", async () => {
    semInternet = true;
    const resposta = await abrir("/sair", "POST");
    const corpo = await resposta!.text();
    expect(corpo).toContain("As telas salvas foram apagadas deste aparelho.");
    expect(corpo).not.toContain("Tentar de novo");
    expect(await telasSalvas()).toEqual([]);
  });
});

describe("salvar de novo a pedido da tela", () => {
  it("busca a tela sem seguir redirecionamento e salva", async () => {
    paginas["/contas"] = html("<p>Contas</p>");
    await disparar("message", { data: { tipo: "salvar", endereco: "/contas" } });
    expect(rede).toHaveBeenCalledWith(`${ORIGEM}/contas`, expect.objectContaining({ redirect: "manual" }));
    expect(await telasSalvas()).toEqual(["/contas"]);
  });

  it("não busca de novo a tela que acabou de ser salva", async () => {
    paginas["/contas"] = html("<p>Contas</p>");
    await abrir("/contas");
    rede.mockClear();
    await disparar("message", { data: { tipo: "salvar", endereco: "/contas" } });
    expect(rede).not.toHaveBeenCalled();
  });

  it("ignora endereço de outro site e tela de login", async () => {
    await disparar("message", { data: { tipo: "salvar", endereco: "//outro.site/x" } });
    await disparar("message", { data: { tipo: "salvar", endereco: "/entrar/codigo" } });
    expect(rede).not.toHaveBeenCalled();
  });
});

describe("versão nova do service worker", () => {
  it("apaga caches antigos e mantém as cópias", async () => {
    await caches.open("mammonita-telas");
    await caches.open("mammonita-antigo");
    await caches.open("outro-app");
    await disparar("activate", {});
    expect(await caches.keys()).toEqual(["mammonita-telas", "outro-app"]);
  });
});
