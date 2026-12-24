import { lerValor } from "@/lib/contas/valor";
import { MAXIMO, textoLongo } from "@/lib/formularios/tamanho";

export type MetaLida = {
  nome: string;
  valor_alvo: number;
  prazo: string | null; // o primeiro dia do mês do prazo
  descricao: string | null;
};

// Guardar e tirar mexem numa conta; o ajuste corrige só a meta.
export type TipoNaMeta = "guardar_meta" | "tirar_meta" | "ajuste";

export type LancamentoLido = {
  tipo: TipoNaMeta;
  valor: number; // com sinal no ajuste
  data: string;
  conta_id: string | null;
  motivo: string | null;
  descricao: string | null;
};

const DATA = /^\d{4}-\d{2}-\d{2}$/;
const MES = /^\d{4}-(0[1-9]|1[0-2])$/;

function campo(dados: FormData, nome: string) {
  return String(dados.get(nome) ?? "").trim();
}

// O cadastro e a edição da meta. O prazo vem do campo de mês, como "2027-07".
export function lerMeta(dados: FormData): { meta: MetaLida } | { erro: string } {
  const nome = campo(dados, "nome");
  if (!nome) return { erro: "Dê um nome à meta." };
  const descricao = campo(dados, "descricao") || null;
  const longo = textoLongo(["Nome", nome, MAXIMO.nome], ["Descrição", descricao, MAXIMO.longo]);
  if (longo) return { erro: longo };
  const valor = lerValor(campo(dados, "alvo"));
  if (valor === null || valor <= 0) return { erro: "Informe o valor alvo, como 1.234,56." };
  const prazo = campo(dados, "prazo");
  if (prazo && !MES.test(prazo)) return { erro: "Escolha o mês do prazo, ou deixe vazio." };
  return {
    meta: { nome, valor_alvo: valor, prazo: prazo ? `${prazo}-01` : null, descricao },
  };
}

// Guardar, tirar ou ajustar. O valor é sempre digitado positivo; no ajuste, o
// sentido escolhido dá o sinal.
export function lerLancamento(tipo: TipoNaMeta, dados: FormData): { lancamento: LancamentoLido } | { erro: string } {
  const valor = lerValor(campo(dados, "valor"));
  if (valor === null || valor <= 0) return { erro: "Informe o valor, como 1.234,56." };
  const data = campo(dados, "data");
  if (!DATA.test(data)) return { erro: "Informe a data." };

  if (tipo === "ajuste") {
    const sentido = campo(dados, "sentido");
    if (sentido !== "aumenta" && sentido !== "diminui") return { erro: "Escolha se o ajuste aumenta ou diminui a meta." };
    const motivo = campo(dados, "motivo");
    if (!motivo) return { erro: "Informe o motivo do ajuste." };
    const longo = textoLongo(["Motivo", motivo, MAXIMO.longo]);
    if (longo) return { erro: longo };
    return {
      lancamento: { tipo, valor: sentido === "diminui" ? -valor : valor, data, conta_id: null, motivo, descricao: null },
    };
  }

  const conta = campo(dados, "conta");
  if (!conta) {
    return { erro: tipo === "guardar_meta" ? "Escolha a conta de onde sai o dinheiro." : "Escolha a conta para onde volta o dinheiro." };
  }
  const descricao = campo(dados, "descricao") || null;
  const longo = textoLongo(["Descrição", descricao, MAXIMO.lancamento]);
  if (longo) return { erro: longo };
  return { lancamento: { tipo, valor, data, conta_id: conta, motivo: null, descricao } };
}
