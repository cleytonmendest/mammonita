import { juntarDestinos } from "@/lib/contas/destinos";
import { hojeEmSaoPaulo } from "@/lib/datas/mes";
import type { Cor } from "@/lib/cores";
import type { TipoDeConta } from "@/lib/despesas/formas";
import { criarClienteServidor } from "@/lib/supabase/servidor";
import { BotaoDeLancar } from "./lancar";

type Conta = { id: string; nome: string; tipo: TipoDeConta };
type Categoria = { id: string; nome: string; tipo: "gasto" | "entrada"; cor: Cor };

// Os cadastros que os formulários do botão + usam, em qualquer tela. Depois de
// salvar, as ações chamam refresh(), e eles chegam atualizados. Sem o login
// completo, o botão não aparece: cada tela já manda para o login.
export async function LancarComCadastros() {
  const supabase = await criarClienteServidor();
  const { data } = await supabase.auth.getClaims();
  const claims = data?.claims;
  if (!claims || claims.aal !== "aal2") return null;

  const [contas, cartoes, categorias, perfil] = await Promise.all([
    supabase.from("conta").select("id, nome, tipo").eq("arquivada", false).order("nome").returns<Conta[]>(),
    supabase.from("cartao").select("id, nome").eq("arquivado", false).order("nome"),
    supabase.from("categoria").select("id, nome, tipo, cor").order("nome").returns<Categoria[]>(),
    supabase.from("usuario").select("conta_principal_id").eq("id", claims.sub).maybeSingle(),
  ]);
  if (contas.error || cartoes.error || categorias.error || perfil.error) return null;

  const hoje = hojeEmSaoPaulo();
  const principalId = perfil.data?.conta_principal_id ?? null;
  const nomeDaPrincipal = contas.data.find((c) => c.id === principalId)?.nome ?? "conta padrão";
  const doTipo = (tipo: Categoria["tipo"]) => categorias.data.filter((c) => c.tipo === tipo).map(({ id, nome }) => ({ id, nome }));

  return (
    <BotaoDeLancar
      categorias={categorias.data.map(({ nome, tipo, cor }) => ({ nome, tipo, cor }))}
      despesa={{
        contas: juntarDestinos(contas.data, cartoes.data),
        categorias: doTipo("gasto"),
        principal: principalId ? { id: principalId, nome: nomeDaPrincipal } : null,
        hoje,
      }}
      movimento={{
        // Cartão de crédito não é conta: o dinheiro dele sai no pagamento da fatura.
        contas: contas.data.map(({ id, nome, tipo }) => ({ id, nome, tipo })),
        categorias: doTipo("entrada"),
        principalId,
        hoje,
      }}
    />
  );
}
