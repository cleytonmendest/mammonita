"use client";

import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Botao, Campo, Erro, Selecao } from "@/app/_componentes/campos";
import { Button } from "@/components/ui/button";
import { PainelDeEdicao, useFecharPainel } from "@/app/_componentes/painel-de-edicao";
import { useFormulario } from "@/app/_componentes/usar-formulario";
import { salvarDespesa } from "@/app/(app)/despesas/acoes";
import { CamposDaDespesa, ExcluirDespesa, type Cadastros as CadastrosDaDespesa, type DespesaEditavel } from "@/app/(app)/despesas/formularios";
import { salvarMovimento } from "@/app/(app)/movimentos/acoes";
import { CamposDoMovimento, type CadastrosDoMovimento, type MovimentoEditavel } from "@/app/(app)/movimentos/formularios";
import { ALCANCES, venceuEsteMes, vencimentoNoMes, type Direcao } from "@/lib/contas-fixas/ler";
import { formatarValor, valorParaDigitar } from "@/lib/contas/valor";
import { diaEMes } from "@/lib/datas/mes";
import type { OpcaoDeDestino } from "@/lib/contas/destinos";
import {
  FORMAS,
  FORMAS_DA_ENTRADA,
  contaRecebe,
  destinoDaForma,
  lerFormaDaEntrada,
  type Forma,
  type FormaDaEntrada,
} from "@/lib/despesas/formas";
import { apagarPrevista, editarPrevista, excluirContaFixa, ligarAPrevista, salvarContaFixa } from "./acoes";

type Opcao = { id: string; nome: string };
export type ContaFixaEditavel = {
  id: string;
  nome: string;
  direcao: Direcao;
  valor_estimado: number;
  dia_vencimento: number;
  categoria_id: string;
  forma: Forma | null; // obrigatória na saída; opcional na entrada
  conta_id: string | null;
  cartao_id: string | null; // só no crédito
  ativa: boolean;
  termina_em: string | null; // o último mês, no dia 1º
};
// Contas e cartões não arquivados, categorias de gasto e de entrada, e a conta principal.
export type CadastrosDaContaFixa = {
  contas: OpcaoDeDestino[];
  gastos: Opcao[];
  entradas: Opcao[];
  principal: Opcao | null;
};

// Conta fixa tem sempre uma forma: "sem forma" é só da despesa avulsa.
const FORMAS_DA_SAIDA = FORMAS.filter((f) => f.forma !== "nenhuma");

// O cadastro novo escolhe saída ou entrada; a edição muda também a situação e o
// último mês; a prevista de um mês usa os mesmos campos, sem esses dois.
type Modo = "nova" | "edicao" | "prevista";

function CamposDaContaFixa({
  prefixo,
  modo,
  contaFixa,
  hoje,
  contas,
  gastos,
  entradas,
  principal,
}: CadastrosDaContaFixa & { prefixo: string; modo: Modo; contaFixa?: ContaFixaEditavel; hoje?: string }) {
  const [direcao, setDirecao] = useState<Direcao>(contaFixa?.direcao ?? "saida");
  // No cadastro, o dia digitado diz se o vencimento deste mês já passou.
  const [dia, setDia] = useState("");
  const diaDigitado = /^\d{1,2}$/.test(dia) ? Number(dia) : null;
  const perguntaOInicio = modo === "nova" && hoje !== undefined && venceuEsteMes(diaDigitado, hoje);
  const [forma, setForma] = useState<Forma>(contaFixa?.direcao === "saida" && contaFixa.forma ? contaFixa.forma : "boleto");
  // A entrada nova começa no Pix; a que já existe, na forma dela ou sem forma.
  const [formaDaEntrada, setFormaDaEntrada] = useState<FormaDaEntrada | "">(
    contaFixa?.direcao === "entrada" ? (lerFormaDaEntrada(contaFixa.forma ?? "") ?? "") : "pix",
  );
  const tipo = destinoDaForma(forma);
  // Saída: conta do tipo da forma. Entrada: conta com saldo que recebe na forma
  // escolhida. Vazio é a conta principal do momento, que é corrente: vale na
  // saída do banco e na entrada que não é em dinheiro.
  const opcoes =
    direcao === "saida"
      ? contas.filter((c) => c.tipo === tipo)
      : contas.filter((c) => c.tipo !== "cartao" && contaRecebe(formaDaEntrada || null, c.tipo));
  const aceitaPrincipal = direcao === "entrada" ? formaDaEntrada !== "dinheiro" : tipo === "corrente";
  const grupo =
    direcao === "saida" ? tipo : formaDaEntrada === "dinheiro" ? "dinheiro" : formaDaEntrada ? "banco" : "todas";
  const escolhida = direcao === "saida" && tipo === "cartao" ? contaFixa?.cartao_id : contaFixa?.conta_id;
  const contaInicial = escolhida && opcoes.some((c) => c.id === escolhida) ? escolhida : "";
  const categorias = direcao === "saida" ? gastos : entradas;
  const rotuloDaConta = direcao === "entrada" ? "Conta que recebe" : forma === "credito" ? "Cartão" : "Conta que paga";

  return (
    <>
      <Campo
        id={`${prefixo}-nome`}
        rotulo="Nome"
        name="nome"
        placeholder={direcao === "saida" ? "Ex.: Aluguel" : "Ex.: Salário"}
        defaultValue={contaFixa?.nome}
        required
        dica={modo === "prevista" ? "O nome vale para todos os meses: muda em Este e os próximos ou em Todos." : undefined}
      />
      {contaFixa ? (
        // A direção não muda depois de criada.
        <input type="hidden" name="direcao" value={contaFixa.direcao} />
      ) : (
        <Selecao
          id={`${prefixo}-direcao`}
          rotulo="Tipo"
          name="direcao"
          value={direcao}
          onChange={(e) => setDirecao(e.target.value as Direcao)}
        >
          <option value="saida">Saída, como aluguel e escola</option>
          <option value="entrada">Entrada, como salário e benefício</option>
        </Selecao>
      )}
      <div className="grid grid-cols-2 gap-3">
        <Campo
          id={`${prefixo}-valor`}
          rotulo="Valor estimado"
          name="valor"
          inputMode="decimal"
          placeholder="Ex.: 1.500,00"
          defaultValue={contaFixa ? valorParaDigitar(contaFixa.valor_estimado) : undefined}
          required
        />
        <Campo
          id={`${prefixo}-dia`}
          rotulo="Dia do vencimento"
          name="dia"
          type="number"
          inputMode="numeric"
          min={1}
          max={31}
          placeholder="Ex.: 10"
          defaultValue={contaFixa?.dia_vencimento}
          onChange={modo === "nova" ? (e) => setDia(e.target.value) : undefined}
          required
        />
      </div>
      {perguntaOInicio && hoje && diaDigitado !== null && (
        <Selecao
          id={`${prefixo}-comeca`}
          rotulo="Começa neste mês ou no próximo?"
          name="comeca"
          defaultValue=""
          required
          dica={`O vencimento deste mês, ${diaEMes(vencimentoNoMes(diaDigitado, hoje.slice(0, 7)))}, já passou. Neste mês, a prevista nasce atrasada: confirme ou ligue ao que você já lançou.`}
        >
          <option value="" disabled>
            Escolha
          </option>
          <option value="este">Neste mês</option>
          <option value="proximo">No mês que vem</option>
        </Selecao>
      )}
      <Selecao
        // Trocar a direção troca as categorias e recomeça a escolha.
        key={`categoria-${direcao}`}
        id={`${prefixo}-categoria`}
        rotulo="Categoria"
        name="categoria"
        defaultValue={contaFixa?.categoria_id ?? ""}
        required
        dica={
          categorias.length === 0
            ? `Nenhuma categoria de ${direcao === "saida" ? "gasto" : "entrada"}. Cadastre em Categorias.`
            : undefined
        }
      >
        <option value="" disabled>
          Escolha
        </option>
        {categorias.map((c) => (
          <option key={c.id} value={c.id}>
            {c.nome}
          </option>
        ))}
      </Selecao>
      {direcao === "saida" && (
        <Selecao
          id={`${prefixo}-forma`}
          rotulo="Forma de pagamento"
          name="forma"
          value={forma}
          onChange={(e) => setForma(e.target.value as Forma)}
        >
          {FORMAS_DA_SAIDA.map((f) => (
            <option key={f.forma} value={f.forma}>
              {f.rotulo}
            </option>
          ))}
        </Selecao>
      )}
      {direcao === "entrada" && (
        <Selecao
          id={`${prefixo}-forma`}
          rotulo="Forma de recebimento"
          name="forma"
          value={formaDaEntrada}
          onChange={(e) => setFormaDaEntrada(e.target.value as FormaDaEntrada | "")}
        >
          {FORMAS_DA_ENTRADA.map((f) => (
            <option key={f.forma} value={f.forma}>
              {f.rotulo}
            </option>
          ))}
          <option value="">Sem forma</option>
        </Selecao>
      )}
      <Selecao
        // Trocar o tipo de conta recomeça a escolha.
        key={`conta-${direcao}-${grupo}`}
        id={`${prefixo}-conta`}
        rotulo={rotuloDaConta}
        name="conta"
        defaultValue={contaInicial}
        required={!aceitaPrincipal}
        dica={
          !aceitaPrincipal && opcoes.length === 0
            ? tipo === "cartao"
              ? "Nenhum cartão. Cadastre em Cartões."
              : "Nenhuma conta desse tipo. Cadastre em Contas."
            : undefined
        }
      >
        {aceitaPrincipal ? (
          <option value="">{principal ? `Conta padrão (${principal.nome})` : "Conta padrão"}</option>
        ) : (
          <option value="" disabled>
            Escolha
          </option>
        )}
        {opcoes.map((c) => (
          <option key={c.id} value={c.id}>
            {c.nome}
          </option>
        ))}
      </Selecao>
      {modo !== "prevista" && (
        <Campo
          id={`${prefixo}-termina`}
          rotulo="Termina em"
          name="termina"
          type="month"
          placeholder="Ex.: 2027-12"
          defaultValue={contaFixa?.termina_em?.slice(0, 7) ?? ""}
          dica="Opcional: o último mês, como o fim do ano da escola. Vazio, ela não tem fim."
        />
      )}
      {modo === "edicao" && contaFixa && (
        <Selecao
          id={`${prefixo}-ativa`}
          rotulo="Situação"
          name="ativa"
          defaultValue={contaFixa.ativa ? "sim" : "nao"}
          dica="Desativada, ela para de gerar previstas, e as pendentes somem."
        >
          <option value="sim">Ativa</option>
          <option value="nao">Desativada</option>
        </Selecao>
      )}
    </>
  );
}

export function NovaContaFixa({
  aoCadastrar,
  hoje,
  ...cadastros
}: CadastrosDaContaFixa & { aoCadastrar?: () => void; hoje: string }) {
  const { estado, enviar, pendente, ref } = useFormulario(salvarContaFixa.bind(null, null));
  useEffect(() => {
    if (estado.ok) aoCadastrar?.();
  }, [estado, aoCadastrar]);
  return (
    <form ref={ref} onSubmit={enviar} className="flex flex-col gap-4">
      <CamposDaContaFixa prefixo="nova" modo="nova" hoje={hoje} {...cadastros} />
      <p className="text-sm text-muted-foreground">
        Já nascem as previstas deste mês e dos 11 seguintes, com o valor estimado. Se o vencimento deste mês já passou, você
        escolhe se ela começa neste mês ou no próximo.
      </p>
      <Erro mensagem={estado.erro} />
      <Botao pendente={pendente}>Cadastrar conta fixa</Botao>
    </form>
  );
}

export function EditarContaFixa({
  contaFixa,
  children,
  ...cadastros
}: CadastrosDaContaFixa & { contaFixa: ContaFixaEditavel; children: ReactNode }) {
  const { estado, enviar, pendente, ref } = useFormulario(salvarContaFixa.bind(null, contaFixa.id), { limpar: false });
  useFecharPainel(estado, ref);

  return (
    <PainelDeEdicao resumo={children}>
      <form ref={ref} onSubmit={enviar} className="flex flex-col gap-4">
        <CamposDaContaFixa prefixo={`fixa-${contaFixa.id}`} modo="edicao" contaFixa={contaFixa} {...cadastros} />
        <p className="text-sm text-muted-foreground">
          O que você mudar vale para todas as previstas pendentes; o resto de cada mês fica como está, e o que já foi
          confirmado não muda. Para mudar só alguns meses, abra a prevista do mês.
        </p>
        <Erro mensagem={estado.erro} />
        <Botao pendente={pendente}>Salvar</Botao>
      </form>
      <ExcluirDespesa
        id={contaFixa.id}
        acao={async () => excluirContaFixa(contaFixa.id)}
        rotulo="Excluir conta fixa"
        pergunta="Excluir esta conta fixa? Só dá se ela nunca teve lançamento confirmado; se teve, desative."
      />
    </PainelDeEdicao>
  );
}

// Como no Google Agenda: antes de salvar ou apagar, pergunta até onde vale. O
// botão escolhido grava o alcance no campo escondido e envia o formulário.
function PerguntaDoAlcance({
  titulo,
  dica,
  campo,
  pendente,
  apagar = false,
  aoCancelar,
}: {
  titulo: string;
  dica: string;
  campo: RefObject<HTMLInputElement | null>;
  pendente: boolean;
  apagar?: boolean;
  aoCancelar: () => void;
}) {
  return (
    <div role="group" aria-label={titulo} className="flex flex-col gap-2 rounded-2xl border border-border p-3">
      <p className="text-sm font-medium">{titulo}</p>
      <p className="text-xs text-muted-foreground">{dica}</p>
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        {ALCANCES.map((a, i) => (
          <Button
            key={a.alcance}
            type="submit"
            autoFocus={i === 0}
            disabled={pendente}
            variant={apagar ? "destructive" : i === 0 ? "default" : "outline"}
            className="h-10 rounded-xl"
            onClick={() => {
              if (campo.current) campo.current.value = a.alcance;
            }}
          >
            {a.rotulo}
          </Button>
        ))}
        <Button type="button" variant="ghost" className="h-10 rounded-xl" onClick={aoCancelar}>
          Cancelar
        </Button>
      </div>
    </div>
  );
}

// Muda a prevista de um mês sem confirmar: o valor, o dia, a forma, a conta, a
// categoria e, para este e os próximos ou todos, também o nome.
function MudarPrevista({
  contaFixaId,
  mes,
  prevista,
  cadastros,
}: {
  contaFixaId: string;
  mes: string;
  prevista: ContaFixaEditavel;
  cadastros: CadastrosDaContaFixa;
}) {
  const { estado, enviar, pendente, aguardando, ref } = useFormulario(editarPrevista.bind(null, contaFixaId, mes), {
    limpar: false,
  });
  const [perguntando, setPerguntando] = useState(false);
  const alcance = useRef<HTMLInputElement>(null);
  useFecharPainel(estado, ref);

  return (
    <details className="rounded-2xl border border-border">
      <summary className="cursor-pointer px-3 py-2 text-sm font-medium">Mudar a prevista</summary>
      <form
        ref={ref}
        onSubmit={(evento) => {
          setPerguntando(false);
          enviar(evento);
        }}
        className="flex flex-col gap-4 px-3 pb-3"
      >
        <CamposDaContaFixa prefixo={`mudar-${contaFixaId}-${mes}`} modo="prevista" contaFixa={prevista} {...cadastros} />
        <input ref={alcance} type="hidden" name="alcance" defaultValue="" />
        <Erro mensagem={estado.erro} />
        {perguntando ? (
          <PerguntaDoAlcance
            titulo="Salvar a mudança em"
            dica="Só o que você mudou vale para os outros meses; o resto de cada um fica como está. Este e os próximos e Todos mudam também a conta fixa. O que já foi confirmado não muda."
            campo={alcance}
            pendente={pendente}
            aoCancelar={() => setPerguntando(false)}
          />
        ) : (
          <Button
            type="button"
            disabled={pendente}
            className="h-10 w-full rounded-xl text-sm"
            onClick={() => {
              if (ref.current?.reportValidity()) setPerguntando(true);
            }}
          >
            {aguardando ? "Aguarde…" : "Salvar a mudança"}
          </Button>
        )}
      </form>
    </details>
  );
}

function ApagarPrevista({ contaFixaId, mes }: { contaFixaId: string; mes: string }) {
  const { estado, enviar, pendente, aguardando, ref } = useFormulario(apagarPrevista.bind(null, contaFixaId, mes));
  const [perguntando, setPerguntando] = useState(false);
  const alcance = useRef<HTMLInputElement>(null);

  return (
    <form
      ref={ref}
      onSubmit={(evento) => {
        setPerguntando(false);
        enviar(evento);
      }}
      className="flex flex-col gap-2"
    >
      <input ref={alcance} type="hidden" name="alcance" defaultValue="" />
      {perguntando ? (
        <PerguntaDoAlcance
          titulo="Apagar a prevista de"
          dica="Este e os próximos faz a conta fixa terminar no mês anterior. Todos apaga as pendentes e desativa a conta fixa, ou a exclui se ela nunca teve lançamento confirmado. O que já foi confirmado não muda."
          campo={alcance}
          pendente={pendente}
          apagar
          aoCancelar={() => setPerguntando(false)}
        />
      ) : (
        <button
          type="button"
          disabled={pendente}
          onClick={() => setPerguntando(true)}
          className="self-start text-sm text-destructive underline disabled:opacity-60"
        >
          {aguardando ? "Aguarde…" : "Apagar a prevista"}
        </button>
      )}
      <Erro mensagem={estado.erro} />
    </form>
  );
}

// Um lançamento do mês ainda sem conta fixa, que pode ser o desta prevista.
export type LancamentoSolto = { id: string; data: string; valor: number; nome: string; onde: string | null };

// "Já lancei": quando a conta do mês já foi lançada solta, ela passa a ser a
// do mês da conta fixa, do jeito que está, e a prevista sai (issue #28).
function JaLancei({ contaFixaId, mes, lancamentos }: { contaFixaId: string; mes: string; lancamentos: LancamentoSolto[] }) {
  const { estado, enviar, pendente, ref } = useFormulario(ligarAPrevista.bind(null, contaFixaId, mes));
  useFecharPainel(estado, ref);

  return (
    <details className="rounded-2xl border border-border">
      <summary className="cursor-pointer px-3 py-2 text-sm font-medium">Já lancei</summary>
      {lancamentos.length === 0 ? (
        <p className="px-3 pb-3 text-sm text-muted-foreground">
          Nenhum lançamento deste mês sem conta fixa. Lance pelo + ou confirme a prevista.
        </p>
      ) : (
        <form ref={ref} onSubmit={enviar} className="flex flex-col gap-3 px-3 pb-3">
          <p className="text-xs text-muted-foreground">
            Escolha o lançamento deste mês que já é esta conta. Ele fica como está e passa a ser o do mês, e a prevista
            sai. Dá para desfazer no Histórico.
          </p>
          <fieldset className="flex flex-col gap-2">
            <legend className="sr-only">Lançamento já feito</legend>
            {lancamentos.map((l) => (
              <label
                key={l.id}
                className="flex cursor-pointer items-start gap-3 rounded-xl border border-border p-3 text-sm has-[:checked]:border-primary"
              >
                <input type="radio" name="movimento" value={l.id} required className="mt-1 accent-primary" />
                <span className="min-w-0 flex-1">
                  <span className="block break-words">{l.nome}</span>
                  <span className="text-muted-foreground">
                    {diaEMes(l.data)}
                    {l.onde ? ` · ${l.onde}` : ""}
                  </span>
                </span>
                <span className="shrink-0 tabular-nums">{formatarValor(l.valor)}</span>
              </label>
            ))}
          </fieldset>
          <Erro mensagem={estado.erro} />
          <Botao pendente={pendente}>Ligar à prevista</Botao>
        </form>
      )}
    </details>
  );
}

// O que se faz com a prevista além de confirmar: ligar ao que já foi lançado,
// mudar e apagar, com o alcance.
export type AcoesDaPrevista = { prevista: ContaFixaEditavel; cadastros: CadastrosDaContaFixa };

function OutrasAcoes({
  contaFixaId,
  mes,
  acoes,
  lancamentos,
}: {
  contaFixaId: string;
  mes: string;
  acoes?: AcoesDaPrevista;
  lancamentos?: LancamentoSolto[];
}) {
  return (
    <>
      {lancamentos && <JaLancei contaFixaId={contaFixaId} mes={mes} lancamentos={lancamentos} />}
      {acoes && <MudarPrevista contaFixaId={contaFixaId} mes={mes} {...acoes} />}
      <ApagarPrevista contaFixaId={contaFixaId} mes={mes} />
    </>
  );
}

// Confirmar é salvar a prevista com os dados reais: ela vira a própria despesa,
// pela regra da forma de pagamento (regra 19).
type DaPrevista = {
  contaFixaId: string;
  mes: string;
  rotulo?: string;
  acoes?: AcoesDaPrevista;
  lancamentos?: LancamentoSolto[];
  children: ReactNode;
};

export function ConfirmarSaida({
  despesa,
  contaFixaId,
  mes,
  rotulo = "Confirmar",
  acoes,
  lancamentos,
  children,
  ...cadastros
}: CadastrosDaDespesa & DaPrevista & { despesa: DespesaEditavel }) {
  const { estado, enviar, pendente, ref } = useFormulario(salvarDespesa.bind(null, despesa.id), { limpar: false });
  useFecharPainel(estado, ref);

  return (
    <PainelDeEdicao resumo={children} rotulo={rotulo}>
      <form ref={ref} onSubmit={enviar} className="flex flex-col gap-4">
        <CamposDaDespesa prefixo={`prevista-${despesa.id}`} despesa={{ ...despesa, data_compra: cadastros.hoje }} {...cadastros} />
        <Erro mensagem={estado.erro} />
        <Botao pendente={pendente}>Confirmar despesa</Botao>
      </form>
      <OutrasAcoes contaFixaId={contaFixaId} mes={mes} acoes={acoes} lancamentos={lancamentos} />
    </PainelDeEdicao>
  );
}

export function ConfirmarEntrada({
  movimento,
  contaFixaId,
  mes,
  rotulo = "Confirmar",
  acoes,
  lancamentos,
  children,
  ...cadastros
}: CadastrosDoMovimento & DaPrevista & { movimento: MovimentoEditavel }) {
  const { estado, enviar, pendente, ref } = useFormulario(salvarMovimento.bind(null, movimento.id), { limpar: false });
  useFecharPainel(estado, ref);

  return (
    <PainelDeEdicao resumo={children} rotulo={rotulo}>
      <form ref={ref} onSubmit={enviar} className="flex flex-col gap-4">
        <CamposDoMovimento
          prefixo={`prevista-${movimento.id}`}
          movimento={{ ...movimento, data: cadastros.hoje }}
          soEntrada
          {...cadastros}
        />
        <Erro mensagem={estado.erro} />
        <Botao pendente={pendente}>Confirmar entrada</Botao>
      </form>
      <OutrasAcoes contaFixaId={contaFixaId} mes={mes} acoes={acoes} lancamentos={lancamentos} />
    </PainelDeEdicao>
  );
}
