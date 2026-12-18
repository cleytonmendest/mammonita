import { describe, expect, it } from "vitest";
import { caminhoDeVolta, destino } from "./destino";

describe("destino", () => {
  it("sem sessão: só a tela de entrar e o link do convite", () => {
    expect(destino("sem_sessao", "/")).toBe("/entrar");
    expect(destino("sem_sessao", "/entrar")).toBeNull();
    expect(destino("sem_sessao", "/entrar/codigo")).toBe("/entrar");
    expect(destino("sem_sessao", "/mfa/cadastrar")).toBe("/entrar");
    expect(destino("sem_sessao", "/definir-senha")).toBe("/entrar");
    expect(destino("sem_sessao", "/auth/confirmar")).toBeNull();
  });

  it("logado só com senha e autenticador cadastrado: só a tela do código", () => {
    expect(destino("falta_codigo", "/")).toBe("/entrar/codigo");
    expect(destino("falta_codigo", "/entrar")).toBe("/entrar/codigo");
    expect(destino("falta_codigo", "/entrar/codigo")).toBeNull();
    expect(destino("falta_codigo", "/mfa/cadastrar")).toBe("/entrar/codigo");
    expect(destino("falta_codigo", "/definir-senha")).toBe("/entrar/codigo");
    expect(destino("falta_codigo", "/sair")).toBeNull();
  });

  it("logado só com senha e sem autenticador: definir senha e cadastrar o autenticador", () => {
    expect(destino("falta_cadastrar_mfa", "/")).toBe("/mfa/cadastrar");
    expect(destino("falta_cadastrar_mfa", "/entrar")).toBe("/mfa/cadastrar");
    expect(destino("falta_cadastrar_mfa", "/entrar/codigo")).toBe("/mfa/cadastrar");
    expect(destino("falta_cadastrar_mfa", "/definir-senha")).toBeNull();
    expect(destino("falta_cadastrar_mfa", "/mfa/cadastrar")).toBeNull();
  });

  it("login completo: o app inteiro, mas não as telas de entrada", () => {
    expect(destino("completa", "/")).toBeNull();
    expect(destino("completa", "/qualquer/tela")).toBeNull();
    expect(destino("completa", "/mfa/cadastrar")).toBeNull();
    expect(destino("completa", "/definir-senha")).toBeNull();
    expect(destino("completa", "/entrar")).toBe("/");
    expect(destino("completa", "/entrar/codigo")).toBe("/");
  });

  it("não confunde rota com prefixo parecido", () => {
    expect(destino("falta_codigo", "/entrar/codigo-falso")).toBe("/entrar/codigo");
    expect(destino("sem_sessao", "/auth/confirmar-outro")).toBe("/entrar");
  });
});

describe("caminhoDeVolta", () => {
  it("aceita uma tela do app, com a busca", () => {
    expect(caminhoDeVolta("/contas")).toBe("/contas");
    expect(caminhoDeVolta("/celular?x=1")).toBe("/celular?x=1");
  });

  it("recusa endereço que leva para fora do site", () => {
    expect(caminhoDeVolta("https://outro.site/contas")).toBeNull();
    expect(caminhoDeVolta("//outro.site/contas")).toBeNull();
    expect(caminhoDeVolta("/\\outro.site/contas")).toBeNull();
    expect(caminhoDeVolta("/contas\n")).toBeNull();
    expect(caminhoDeVolta("contas")).toBeNull();
  });

  it("recusa o início e as telas do próprio login", () => {
    expect(caminhoDeVolta("/")).toBeNull();
    expect(caminhoDeVolta("/entrar")).toBeNull();
    expect(caminhoDeVolta("/entrar/codigo")).toBeNull();
    expect(caminhoDeVolta("/mfa/cadastrar")).toBeNull();
    expect(caminhoDeVolta("/definir-senha")).toBeNull();
    expect(caminhoDeVolta("/sair")).toBeNull();
    expect(caminhoDeVolta("/auth/confirmar?token_hash=x")).toBeNull();
  });

  it("recusa vazio", () => {
    expect(caminhoDeVolta(undefined)).toBeNull();
    expect(caminhoDeVolta("")).toBeNull();
  });
});
