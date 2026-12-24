import { lerValor } from "@/lib/contas/valor";
import { MAXIMO, textoLongo } from "@/lib/formularios/tamanho";
import type { Prioridade } from "./encaixe";

export type CompraLida = {
  nome: string;
  preco: number;
  parcelas_max: number | null;
  preco_parcelado: number | null;
  prazo: string | null; // o primeiro dia do mês do prazo
  prioridade: Prioridade;
  categoria_id: string | null;
  meta_id: string | null;
  descricao: string | null;
};

const MES = /^\d{4}-(0[1-9]|1[0-2])$/;
const PRIORIDADES: Prioridade[] = ["alta", "media", "baixa"];

function campo(dados: FormData, nome: string) {
  return String(dados.get(nome) ?? "").trim();
}

// O cadastro e a edição de um item da lista. Sem "parcelar", o item é só à
// vista, e as parcelas e o preço parcelado ficam vazios.
export function lerCompra(dados: FormData): { compra: CompraLida } | { erro: string } {
  const nome = campo(dados, "nome");
  if (!nome) return { erro: "Dê um nome ao item." };
  const descricao = campo(dados, "descricao") || null;
  const longo = textoLongo(["Nome", nome, MAXIMO.nome], ["Descrição", descricao, MAXIMO.longo]);
  if (longo) return { erro: longo };
  const preco = lerValor(campo(dados, "preco"));
  if (preco === null || preco <= 0) return { erro: "Informe o preço à vista, como 1.234,56." };

  let parcelas_max: number | null = null;
  let preco_parcelado: number | null = null;
  if (dados.get("parcelar")) {
    parcelas_max = Number(campo(dados, "parcelas"));
    if (!Number.isInteger(parcelas_max) || parcelas_max < 2 || parcelas_max > 24) {
      return { erro: "Informe em até quantas vezes dá para parcelar, de 2 a 24." };
    }
    const texto = campo(dados, "preco_parcelado");
    if (texto) {
      preco_parcelado = lerValor(texto);
      if (preco_parcelado === null || preco_parcelado <= 0) {
        return { erro: "Informe o total parcelado, como 1.234,56, ou deixe vazio se for o mesmo preço." };
      }
    }
  }

  const prazo = campo(dados, "prazo");
  if (prazo && !MES.test(prazo)) return { erro: "Escolha o mês do prazo, ou deixe vazio." };
  const prioridade = campo(dados, "prioridade") as Prioridade;
  if (!PRIORIDADES.includes(prioridade)) return { erro: "Escolha a prioridade." };

  return {
    compra: {
      nome,
      preco,
      parcelas_max,
      preco_parcelado,
      prazo: prazo ? `${prazo}-01` : null,
      prioridade,
      categoria_id: campo(dados, "categoria") || null,
      meta_id: campo(dados, "meta") || null,
      descricao,
    },
  };
}
