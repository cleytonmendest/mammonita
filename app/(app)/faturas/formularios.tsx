"use client";

import { Botao, Campo, Erro, Selecao } from "@/app/_componentes/campos";
import type { EstadoDoFormulario } from "@/app/_componentes/estado-do-formulario";
import { useFecharPainel } from "@/app/_componentes/painel-de-edicao";
import { useFormulario } from "@/app/_componentes/usar-formulario";
import { formatarValor } from "@/lib/contas/valor";
import { corrigirDatas, desfazerPagamento, fecharFatura, moverDespesa, pagarFatura } from "./acoes";

type Opcao = { id: string; nome: string };

const botaoPequeno =
  "inline-flex h-8 items-center rounded-full border border-input px-3 text-sm transition-colors hover:bg-muted disabled:opacity-60";

// Só marca a fatura: a compra com data antes do fechamento continua caindo nela.
export function FecharFatura({ faturaId }: { faturaId: string }) {
  const acao = async (): Promise<EstadoDoFormulario> => fecharFatura(faturaId);
  const { estado, enviar, pendente, aguardando, ref } = useFormulario(acao);
  return (
    <form ref={ref} onSubmit={enviar} className="flex flex-col gap-1">
      <button type="submit" disabled={pendente} className={`${botaoPequeno} self-start`}>
        {aguardando ? "Aguarde…" : "Fechar fatura"}
      </button>
      <Erro mensagem={estado.erro} />
    </form>
  );
}

// A fatura se paga inteira, por uma conta corrente. Vem marcada a pagadora do
// cartão, ou a principal (regras 10 e 11).
export function PagarFatura({
  faturaId,
  total,
  contas,
  contaPadrao,
  hoje,
  fechamento,
}: {
  faturaId: string;
  total: number;
  contas: Opcao[];
  contaPadrao: string | null;
  hoje: string;
  fechamento: string;
}) {
  const { estado, enviar, pendente, ref } = useFormulario(pagarFatura.bind(null, faturaId), { limpar: false });
  const prefixo = `pagar-${faturaId}`;
  return (
    <form ref={ref} onSubmit={enviar} className="flex flex-col gap-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <Selecao id={`${prefixo}-conta`} rotulo="Conta que pagou" name="conta" defaultValue={contaPadrao ?? ""} required>
          <option value="" disabled>
            Escolha
          </option>
          {contas.map((c) => (
            <option key={c.id} value={c.id}>
              {c.nome}
            </option>
          ))}
        </Selecao>
        <Campo
          id={`${prefixo}-data`}
          rotulo="Data do pagamento"
          name="data"
          type="date"
          min={fechamento}
          defaultValue={hoje < fechamento ? fechamento : hoje}
          required
        />
      </div>
      <Erro mensagem={estado.erro} />
      <Botao pendente={pendente}>{total > 0 ? `Pagar ${formatarValor(total)}` : "Quitar fatura sem pagamento"}</Botao>
    </form>
  );
}

export function DesfazerPagamento({ faturaId }: { faturaId: string }) {
  const acao = async (): Promise<EstadoDoFormulario> => desfazerPagamento(faturaId);
  const { estado, enviar, pendente, aguardando, ref } = useFormulario(acao);
  return (
    <form
      ref={ref}
      onSubmit={(evento) => {
        if (!window.confirm("Desfazer o pagamento? O movimento dele é apagado e a fatura volta a fechada.")) {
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
        {aguardando ? "Aguarde…" : "Desfazer pagamento"}
      </button>
      <Erro mensagem={estado.erro} />
    </form>
  );
}

// Datas reais, quando o banco muda o fechamento ou o vencimento (regra 6).
export function CorrigirDatas({
  faturaId,
  fechamento,
  vencimento,
}: {
  faturaId: string;
  fechamento: string;
  vencimento: string;
}) {
  const { estado, enviar, pendente, ref } = useFormulario(corrigirDatas.bind(null, faturaId), { limpar: false });
  useFecharPainel(estado, ref);
  const prefixo = `datas-${faturaId}`;
  return (
    <details data-painel>
      <summary className="cursor-pointer text-sm underline">Corrigir as datas</summary>
      <form ref={ref} onSubmit={enviar} className="mt-3 flex flex-col gap-4">
        <p className="text-sm text-muted-foreground">
          Use quando o banco mudar o fechamento ou o vencimento. As compras que já estão nesta fatura ficam nela; só as
          lançadas depois seguem as datas novas.
        </p>
        <div className="grid grid-cols-2 gap-3">
          <Campo id={`${prefixo}-fechamento`} rotulo="Fechamento" name="fechamento" type="date" defaultValue={fechamento} required />
          <Campo id={`${prefixo}-vencimento`} rotulo="Vencimento" name="vencimento" type="date" defaultValue={vencimento} required />
        </div>
        <Erro mensagem={estado.erro} />
        <Botao pendente={pendente}>Salvar datas</Botao>
      </form>
    </details>
  );
}

// Quando o banco pôs a compra em outra fatura (regra 6).
// Mover uma parcela leva junto as parcelas seguintes da mesma compra.
export function MoverDespesa({
  despesaId,
  titulo,
  comAsSeguintes = false,
}: {
  despesaId: string;
  titulo: string;
  comAsSeguintes?: boolean;
}) {
  const {
    estado: estadoAnterior,
    enviar: enviarAnterior,
    pendente: pendenteAnterior,
    ref: refAnterior,
  } = useFormulario(async (): Promise<EstadoDoFormulario> => moverDespesa(despesaId, "anterior"));
  const {
    estado: estadoProxima,
    enviar: enviarProxima,
    pendente: pendenteProxima,
    ref: refProxima,
  } = useFormulario(async (): Promise<EstadoDoFormulario> => moverDespesa(despesaId, "proxima"));
  const pendente = pendenteAnterior || pendenteProxima;
  const estilo = "inline-flex h-7 items-center rounded-full border border-input px-2.5 text-xs transition-colors hover:bg-muted disabled:opacity-60";
  return (
    <div className="mt-1 flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span>{comAsSeguintes ? "Mover, com as parcelas seguintes, para a fatura" : "Mover para a fatura"}</span>
        <form ref={refAnterior} onSubmit={enviarAnterior}>
          <button type="submit" disabled={pendente} aria-label={`Mover ${titulo}${comAsSeguintes ? " e as seguintes" : ""} para a fatura anterior`} className={estilo}>
            anterior
          </button>
        </form>
        <form ref={refProxima} onSubmit={enviarProxima}>
          <button type="submit" disabled={pendente} aria-label={`Mover ${titulo}${comAsSeguintes ? " e as seguintes" : ""} para a próxima fatura`} className={estilo}>
            próxima
          </button>
        </form>
      </div>
      <Erro mensagem={estadoAnterior.erro} />
      <Erro mensagem={estadoProxima.erro} />
    </div>
  );
}
