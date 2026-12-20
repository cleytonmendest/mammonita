import { lerFinais } from "./valor";

export type FinaisDeOutraConta = { nome: string; instituicao_id: string | null; finais: string[] };

function juntarNomes(nomes: string[]) {
  return nomes.length <= 1 ? (nomes[0] ?? "") : `${nomes.slice(0, -1).join(", ")} e ${nomes[nomes.length - 1]}`;
}

// O aviso de quando um final digitado já está em outra conta ativa. A compra
// no débito com ele fica em dúvida até a auditoria escolher a conta: é o caso
// dos saldos do iFood, que dividem o cartão (regra 26), e quase sempre erro de
// digitação quando a outra conta é de outro banco.
export function avisoDosFinais(texto: string, instituicao: string | null, outras: FinaisDeOutraConta[]): string | null {
  const finais = lerFinais(texto);
  if (!finais) return null;
  for (const final of finais) {
    const com = outras.filter((c) => c.finais.includes(final));
    if (com.length === 0) continue;
    const nomes = juntarNomes(com.map((c) => c.nome));
    if (instituicao && com.every((c) => c.instituicao_id === instituicao)) {
      const saldos = com.length === 1 ? "os dois saldos" : "todos esses saldos";
      return `O final ${final} também está em ${nomes}. É o mesmo cartão para ${saldos}: a compra com ele fica em dúvida até a auditoria escolher o saldo.`;
    }
    return `O final ${final} também está em ${nomes}, de outra instituição. Confira se digitou certo: a compra com ele fica em dúvida até a auditoria escolher a conta.`;
  }
  return null;
}
