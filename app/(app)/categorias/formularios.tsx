"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { CampoDeCor, useCorDoCadastro, type CorUsada } from "@/app/_componentes/campo-de-cor";
import { Botao, Campo, Erro, Selecao } from "@/app/_componentes/campos";
import { useFormulario } from "@/app/_componentes/usar-formulario";
import type { Cor } from "@/lib/cores";
import { criarCategoria, editarCategoria, excluirCategoria } from "./acoes";

type Tipo = "gasto" | "entrada";
type Categoria = { id: string; nome: string; tipo: Tipo; orcamento_mensal: number | null; cor: Cor };
export type CategoriaComCor = CorUsada & { tipo: Tipo };

const SEM_REPETIR: Record<Tipo, string> = {
  gasto: "Nenhuma outra categoria de gasto usa esta cor.",
  entrada: "Nenhuma outra categoria de entrada usa esta cor.",
};

const botaoPequeno =
  "inline-flex h-8 items-center rounded-full border border-input px-3 text-sm transition-colors hover:bg-muted disabled:opacity-60";

// O valor guardado, no formato em que a pessoa digita: 1234.5 vira "1.234,50".
function paraDigitar(valor: number | null) {
  return valor === null ? "" : valor.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// `categorias` são as que já existem, para sugerir uma cor livre no mesmo tipo.
export function NovaCategoria({
  categorias,
  aoCadastrar,
}: {
  categorias: CategoriaComCor[];
  aoCadastrar?: () => void;
}) {
  const { estado, enviar, pendente, ref } = useFormulario(criarCategoria);
  useEffect(() => {
    if (estado.ok) aoCadastrar?.();
  }, [estado, aoCadastrar]);
  const [tipo, setTipo] = useState<Tipo>("gasto");
  const usadas = categorias.filter((c) => c.tipo === tipo);
  const cor = useCorDoCadastro({ usadas, estado });

  return (
    <form ref={ref} onSubmit={enviar} className="flex flex-col gap-4">
      <Selecao rotulo="Tipo" name="tipo" value={tipo} onChange={(e) => setTipo(e.target.value as Tipo)}>
        <option value="gasto">Gasto</option>
        <option value="entrada">Entrada</option>
      </Selecao>
      <Campo
        id="categoria-nome"
        rotulo="Nome"
        name="nome"
        placeholder={tipo === "gasto" ? "Ex.: Mercado" : "Ex.: Salário"}
        required
        onChange={(e) => cor.aoDigitarNome(e.target.value)}
      />
      <CampoDeCor {...cor} usadas={usadas} semRepetir={SEM_REPETIR[tipo]} />
      {tipo === "gasto" && (
        <Campo
          id="categoria-orcamento"
          rotulo="Orçamento mensal (opcional)"
          name="orcamento_mensal"
          inputMode="decimal"
          placeholder="Ex.: 1.200,00"
          dica="Quanto você quer gastar por mês nesta categoria."
        />
      )}
      <Erro mensagem={estado.erro} />
      <Botao pendente={pendente}>Criar categoria</Botao>
    </form>
  );
}

// A linha da categoria abre o painel de edição logo abaixo dela. `usadas` são
// as outras categorias do mesmo tipo.
export function EditarCategoria({
  categoria,
  usadas,
  children,
}: {
  categoria: Categoria;
  usadas: CorUsada[];
  children: ReactNode;
}) {
  const { estado, enviar, pendente, ref } = useFormulario(
    editarCategoria.bind(null, categoria.id, categoria.tipo),
    { limpar: false },
  );
  const cor = useCorDoCadastro({ usadas, guardada: categoria.cor, estado });
  const painel = useRef<HTMLDetailsElement>(null);
  const prefixo = `categoria-${categoria.id}`;

  // Fecha o painel depois de salvar.
  useEffect(() => {
    if (estado.ok && painel.current) painel.current.open = false;
  }, [estado]);

  return (
    <details ref={painel} className="group">
      <summary className="flex cursor-pointer list-none items-start justify-between gap-3 [&::-webkit-details-marker]:hidden">
        {children}
        <span className={`${botaoPequeno} shrink-0`}>
          <span className="group-open:hidden">Editar</span>
          <span className="hidden group-open:inline">Fechar</span>
        </span>
      </summary>
      <div className="mt-3 flex flex-col gap-3 sm:pl-13">
        <form ref={ref} onSubmit={enviar} className="flex flex-col gap-3">
          <Campo id={`${prefixo}-nome`} rotulo="Nome" name="nome" defaultValue={categoria.nome} required />
          {categoria.tipo === "gasto" && (
            <Campo
              id={`${prefixo}-orcamento`}
              rotulo="Orçamento mensal"
              name="orcamento_mensal"
              inputMode="decimal"
              defaultValue={paraDigitar(categoria.orcamento_mensal)}
              placeholder="Sem orçamento"
              dica="Deixe vazio para tirar o orçamento."
            />
          )}
          <CampoDeCor {...cor} usadas={usadas} semRepetir={SEM_REPETIR[categoria.tipo]} />
          <Erro mensagem={estado.erro} />
          <Botao pendente={pendente}>Salvar</Botao>
        </form>
        <ExcluirCategoria categoria={categoria} />
      </div>
    </details>
  );
}

function ExcluirCategoria({ categoria }: { categoria: Categoria }) {
  const { estado, enviar, pendente, aguardando, ref } = useFormulario(excluirCategoria.bind(null, categoria.id));
  return (
    <form
      ref={ref}
      onSubmit={(evento) => {
        if (!window.confirm(`Excluir a categoria ${categoria.nome}?`)) {
          evento.preventDefault();
          return;
        }
        enviar(evento);
      }}
      className="flex flex-col gap-1"
    >
      <button
        type="submit"
        disabled={pendente}
        className="self-start text-sm text-destructive underline disabled:opacity-60"
      >
        {aguardando ? "Aguarde…" : "Excluir categoria"}
      </button>
      <Erro mensagem={estado.erro} />
    </form>
  );
}
