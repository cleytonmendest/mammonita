import type { McpServer } from "@modelcontextprotocol/server";
import type { z } from "zod";
import { executar, type Contexto } from "./base";

// O formato de cada ferramenta do MCP. A lista fica em ferramentas/*.ts, uma
// por ação do app; o servidor (servidor.ts) registra todas.

export type Ferramenta<S extends z.ZodObject = z.ZodObject> = {
  nome: string;
  titulo: string;
  descricao: string;
  entrada: S;
  /** Grava no banco: leva motivo e aparece no Histórico. */
  escreve: boolean;
  /** Apaga ou desfaz: a IA pede confirmação com mais cuidado. */
  destrutiva?: boolean;
  rodar: (ctx: Contexto, args: z.infer<S>) => Promise<unknown>;
};

/** Só para o TypeScript inferir os argumentos de `rodar` a partir de `entrada`. */
export function ferramenta<S extends z.ZodObject>(f: Ferramenta<S>): Ferramenta<S> {
  return f;
}

export function registrar(servidor: McpServer, ctx: Contexto, f: Ferramenta) {
  servidor.registerTool(
    f.nome,
    {
      title: f.titulo,
      description: f.descricao,
      inputSchema: f.entrada,
      annotations: {
        title: f.titulo,
        readOnlyHint: !f.escreve,
        destructiveHint: f.escreve ? (f.destrutiva ?? false) : false,
        openWorldHint: false,
      },
    },
    (args: unknown) => executar(() => f.rodar(ctx, f.entrada.parse(args))),
  );
}
