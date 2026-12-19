"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Botao, Campo, Erro, Selecao } from "@/app/_componentes/campos";
import type { EstadoDoFormulario } from "@/app/_componentes/estado-do-formulario";
import { PainelDeEdicao, useFecharPainel } from "@/app/_componentes/painel-de-edicao";
import { useFormulario } from "@/app/_componentes/usar-formulario";
import { valorParaDigitar } from "@/lib/contas/valor";
import { TIPOS, type TipoManual } from "@/lib/movimentos/ler";
import { excluirMovimento, salvarMovimento } from "./acoes";

type Opcao = { id: string; nome: string };
export type MovimentoEditavel = {
  id: string;
  tipo: TipoManual;
  valor: number; // com sinal no ajuste
  data: string;
  conta_id: string;
  conta_destino_id: string | null;
  categoria_id: string | null;
  descricao: string | null;
  motivo: string | null;
};
// Contas com saldo (sem cartão de crédito) e categorias de entrada.
export type CadastrosDoMovimento = { contas: Opcao[]; categorias: Opcao[]; principalId: string | null; hoje: string };
type Cadastros = CadastrosDoMovimento;

const ROTULO_DA_CONTA: Record<TipoManual, string> = {
  entrada: "Conta que recebeu",
  transferencia: "Sai de",
  ajuste: "Conta",
};

function OpcoesDeConta({ contas }: { contas: Opcao[] }) {
  return (
    <>
      <option value="" disabled>
        Escolha
      </option>
      {contas.map((c) => (
        <option key={c.id} value={c.id}>
          {c.nome}
        </option>
      ))}
    </>
  );
}

// `soEntrada`: a entrada de conta fixa continua entrada, então o tipo não aparece.
// `tipos`: os tipos que dá para escolher; com um só, o tipo também não aparece.
export function CamposDoMovimento({
  prefixo,
  movimento,
  contas,
  categorias,
  principalId,
  hoje,
  soEntrada = false,
  tipos,
}: Cadastros & { prefixo: string; movimento?: MovimentoEditavel; soEntrada?: boolean; tipos?: TipoManual[] }) {
  const permitidos = TIPOS.filter((t) => (soEntrada ? t.tipo === "entrada" : !tipos || tipos.includes(t.tipo)));
  const [tipo, setTipo] = useState<TipoManual>(movimento?.tipo ?? permitidos[0].tipo);
  const contaInicial = movimento?.conta_id ?? (contas.some((c) => c.id === principalId) ? principalId! : "");

  return (
    <>
      {permitidos.length === 1 ? (
        <input type="hidden" name="tipo" value={tipo} />
      ) : (
        <Selecao
          id={`${prefixo}-tipo`}
          rotulo="Tipo"
          name="tipo"
          value={tipo}
          onChange={(e) => setTipo(e.target.value as TipoManual)}
        >
          {permitidos.map((t) => (
            <option key={t.tipo} value={t.tipo}>
              {t.rotulo}
            </option>
          ))}
        </Selecao>
      )}
      <div className="grid grid-cols-2 gap-3">
        <Campo
          id={`${prefixo}-valor`}
          rotulo="Valor"
          name="valor"
          inputMode="decimal"
          placeholder="Ex.: 1.500,00"
          defaultValue={movimento ? valorParaDigitar(Math.abs(movimento.valor)) : undefined}
          required
        />
        <Campo id={`${prefixo}-data`} rotulo="Data" name="data" type="date" defaultValue={movimento?.data ?? hoje} required />
      </div>
      {tipo === "ajuste" && (
        <Selecao
          id={`${prefixo}-sentido`}
          rotulo="O ajuste"
          name="sentido"
          defaultValue={movimento && movimento.valor < 0 ? "diminui" : "aumenta"}
        >
          <option value="aumenta">Aumenta o saldo</option>
          <option value="diminui">Diminui o saldo</option>
        </Selecao>
      )}
      <Selecao
        id={`${prefixo}-conta`}
        rotulo={ROTULO_DA_CONTA[tipo]}
        name="conta"
        defaultValue={contaInicial}
        required
        dica={contas.length === 0 ? "Nenhuma conta com saldo. Cadastre em Contas." : undefined}
      >
        <OpcoesDeConta contas={contas} />
      </Selecao>
      {tipo === "transferencia" && (
        <Selecao
          id={`${prefixo}-destino`}
          rotulo="Vai para"
          name="destino"
          defaultValue={movimento?.conta_destino_id ?? ""}
          required
          dica="Saque é transferência da conta para a sua conta de dinheiro."
        >
          <OpcoesDeConta contas={contas} />
        </Selecao>
      )}
      {tipo === "entrada" && (
        <Selecao id={`${prefixo}-categoria`} rotulo="Categoria" name="categoria" defaultValue={movimento?.categoria_id ?? ""}>
          <option value="">Sem categoria</option>
          {categorias.map((c) => (
            <option key={c.id} value={c.id}>
              {c.nome}
            </option>
          ))}
        </Selecao>
      )}
      {tipo === "ajuste" && (
        <Campo
          id={`${prefixo}-motivo`}
          rotulo="Motivo"
          name="motivo"
          placeholder="Ex.: tarifa que o banco não avisou"
          defaultValue={movimento?.motivo ?? undefined}
          required
        />
      )}
      <Campo
        id={`${prefixo}-descricao`}
        rotulo="Descrição (opcional)"
        name="descricao"
        placeholder={tipo === "entrada" ? "Ex.: salário de dezembro" : undefined}
        defaultValue={movimento?.descricao ?? undefined}
      />
    </>
  );
}

// `aoLancar` avisa quem abriu o formulário (o modal do botão +) que deu certo.
export function NovoMovimento({
  prefixo = "novo",
  tipos,
  rotulo = "Lançar movimento",
  aoLancar,
  ...cadastros
}: Cadastros & { prefixo?: string; tipos?: TipoManual[]; rotulo?: string; aoLancar?: () => void }) {
  const { estado, enviar, pendente, ref } = useFormulario(salvarMovimento.bind(null, null));
  useEffect(() => {
    if (estado.ok) aoLancar?.();
  }, [estado, aoLancar]);
  return (
    <form ref={ref} onSubmit={enviar} className="flex flex-col gap-4">
      <CamposDoMovimento prefixo={prefixo} tipos={tipos} {...cadastros} />
      <Erro mensagem={estado.erro} />
      <Botao pendente={pendente}>{rotulo}</Botao>
    </form>
  );
}

export function EditarMovimento({
  movimento,
  children,
  soEntrada = false,
  ...cadastros
}: Cadastros & { movimento: MovimentoEditavel; children: ReactNode; soEntrada?: boolean }) {
  const { estado, enviar, pendente, ref } = useFormulario(salvarMovimento.bind(null, movimento.id), { limpar: false });
  useFecharPainel(estado, ref);

  return (
    <PainelDeEdicao resumo={children}>
      <form ref={ref} onSubmit={enviar} className="flex flex-col gap-4">
        <CamposDoMovimento prefixo={`movimento-${movimento.id}`} movimento={movimento} soEntrada={soEntrada} {...cadastros} />
        <Erro mensagem={estado.erro} />
        <Botao pendente={pendente}>Salvar</Botao>
      </form>
      <ExcluirMovimento id={movimento.id} />
    </PainelDeEdicao>
  );
}

function ExcluirMovimento({ id }: { id: string }) {
  const acao = async (): Promise<EstadoDoFormulario> => excluirMovimento(id);
  const { estado, enviar, pendente, aguardando, ref } = useFormulario(acao);
  return (
    <form
      ref={ref}
      onSubmit={(evento) => {
        if (!window.confirm("Excluir este movimento? O histórico guarda o que foi apagado.")) {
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
        {aguardando ? "Aguarde…" : "Excluir movimento"}
      </button>
      <Erro mensagem={estado.erro} />
    </form>
  );
}
