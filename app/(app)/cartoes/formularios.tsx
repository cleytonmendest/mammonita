"use client";

import { CampoDeCor, useCorDoCadastro, type CorUsada } from "@/app/_componentes/campo-de-cor";
import { Botao, Campo, Erro, Selecao } from "@/app/_componentes/campos";
import { useFormulario } from "@/app/_componentes/usar-formulario";
import { BANDEIRAS, type Bandeira } from "@/lib/contas/tipos";
import type { Cor } from "@/lib/cores";
import { arquivarCartao, salvarCartao } from "./acoes";

type Opcao = { id: string; nome: string };

// O cartão como a tela de edição recebe: valores prontos para digitar.
export type CartaoEditavel = {
  id: string;
  nome: string;
  instituicao_id: string | null;
  bandeira: Bandeira | null;
  limite: string;
  dia_fechamento: number;
  dia_vencimento: number;
  conta_pagadora_id: string | null;
  // Os finais separados por vírgula, como a pessoa digita.
  finais: string;
  cor: Cor;
};

const botaoPequeno =
  "inline-flex h-8 items-center rounded-full border border-input px-3 text-sm transition-colors hover:bg-muted disabled:opacity-60";

// Cadastro (sem `cartao`) e edição.
// `usadas` são os outros cartões, para sugerir uma cor livre e avisar quando repete.
export function FormularioDoCartao({
  cartao,
  instituicoes,
  correntes,
  usadas,
}: {
  cartao?: CartaoEditavel;
  instituicoes: Opcao[];
  correntes: Opcao[];
  usadas: CorUsada[];
}) {
  const { estado, enviar, pendente, ref } = useFormulario(salvarCartao.bind(null, cartao?.id ?? null), { limpar: false });
  const cor = useCorDoCadastro({ usadas, guardada: cartao?.cor, estado });

  return (
    <form ref={ref} onSubmit={enviar} className="flex flex-col gap-4">
      <Campo
        id="cartao-nome"
        rotulo="Nome"
        name="nome"
        defaultValue={cartao?.nome}
        placeholder="Ex.: Latam Pass"
        required
        onChange={(e) => cor.aoDigitarNome(e.target.value)}
      />
      <CampoDeCor {...cor} usadas={usadas} semRepetir="Nenhum outro cartão usa esta cor." />
      <div className="grid grid-cols-2 gap-3">
        <Selecao rotulo="Instituição" name="instituicao" defaultValue={cartao?.instituicao_id ?? ""}>
          <option value="">Nenhuma</option>
          {instituicoes.map((i) => (
            <option key={i.id} value={i.id}>
              {i.nome}
            </option>
          ))}
        </Selecao>
        <Selecao rotulo="Bandeira" name="bandeira" defaultValue={cartao?.bandeira ?? ""}>
          <option value="">Não informada</option>
          {BANDEIRAS.map((b) => (
            <option key={b.bandeira} value={b.bandeira}>
              {b.rotulo}
            </option>
          ))}
        </Selecao>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Campo rotulo="Finais" name="finais" defaultValue={cartao?.finais} placeholder="1234, 5678" autoComplete="off" />
        <Campo
          rotulo="Limite (opcional)"
          name="limite"
          defaultValue={cartao?.limite}
          inputMode="decimal"
          placeholder="Ex.: 5.000,00"
        />
      </div>
      <p className="-mt-2 text-xs text-muted-foreground">
        Os 4 últimos dígitos que aparecem nas notificações, separados por vírgula: o do cartão físico, o virtual e o adicional.
      </p>
      <div className="grid grid-cols-2 gap-3">
        <Campo
          rotulo="Dia do fechamento"
          name="dia_fechamento"
          type="number"
          min={1}
          max={31}
          inputMode="numeric"
          defaultValue={cartao?.dia_fechamento}
          required
        />
        <Campo
          rotulo="Dia do vencimento"
          name="dia_vencimento"
          type="number"
          min={1}
          max={31}
          inputMode="numeric"
          defaultValue={cartao?.dia_vencimento}
          required
        />
      </div>
      {cartao && (
        <p className="-mt-2 text-xs text-muted-foreground">
          Os dias valem para as faturas que ainda vão abrir. As que já existem guardam as próprias datas, e mudam em Faturas.
        </p>
      )}
      <Selecao rotulo="Conta que paga a fatura" name="conta_pagadora" defaultValue={cartao?.conta_pagadora_id ?? ""}>
        <option value="">A conta padrão do momento</option>
        {correntes.map((c) => (
          <option key={c.id} value={c.id}>
            {c.nome}
          </option>
        ))}
      </Selecao>
      <Erro mensagem={estado.erro} />
      {estado.ok && (
        <p role="status" className="text-sm text-muted-foreground">
          Salvo.
        </p>
      )}
      <Botao pendente={pendente}>{cartao ? "Salvar cartão" : "Criar cartão"}</Botao>
    </form>
  );
}

export function ArquivarCartao({ cartaoId, nome, arquivado }: { cartaoId: string; nome: string; arquivado: boolean }) {
  const { estado, enviar, pendente, aguardando, ref } = useFormulario(arquivarCartao.bind(null, cartaoId, !arquivado));
  return (
    <form
      ref={ref}
      onSubmit={(evento) => {
        if (!arquivado && !window.confirm(`Arquivar ${nome}? Ele sai das listas de escolha, e as faturas continuam.`)) {
          evento.preventDefault();
          return;
        }
        enviar(evento);
      }}
      className="flex flex-col items-start gap-2"
    >
      <button type="submit" disabled={pendente} className={botaoPequeno}>
        {aguardando ? "Aguarde…" : arquivado ? "Reativar cartão" : "Arquivar cartão"}
      </button>
      <Erro mensagem={estado.erro} />
    </form>
  );
}
