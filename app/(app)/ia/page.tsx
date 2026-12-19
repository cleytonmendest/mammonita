import { headers } from "next/headers";
import { Suspense } from "react";
import { Pagina, Secao } from "@/app/_componentes/blocos";
import { exigirLoginCompleto } from "@/lib/acesso/sessao";
import { AlternarAcesso, Desconectar } from "./controles";

const formato = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Sao_Paulo",
  dateStyle: "short",
  timeStyle: "short",
});

function quando(iso: string) {
  return formato.format(new Date(iso));
}

type Conexao = {
  id: string;
  autorizada_em: string;
  liberada_em: string | null;
  desconectada_em: string | null;
};

export default function PaginaIa() {
  return (
    <Pagina
      titulo="IA"
      descricao="A IA conectada por MCP lança, edita, audita a caixa de entrada e analisa os gastos pelo chat, só nos seus dados. Cada escrita dela vai para o Histórico com o motivo."
    >
      <Suspense fallback={<p className="text-sm text-muted-foreground">Carregando…</p>}>
        <Conteudo />
      </Suspense>
    </Pagina>
  );
}

async function Conteudo() {
  const { supabase } = await exigirLoginCompleto();
  const [perfil, conexoes, cabecalhos] = await Promise.all([
    supabase.from("usuario").select("acesso_ia").maybeSingle(),
    supabase
      .from("conexao_ia")
      .select("id, autorizada_em, liberada_em, desconectada_em")
      .order("autorizada_em", { ascending: false })
      .limit(10)
      .returns<Conexao[]>(),
    headers(),
  ]);
  if (perfil.error || conexoes.error) {
    return (
      <p role="alert" className="text-sm text-destructive">
        Não deu para carregar. Atualize a página.
      </p>
    );
  }
  const ligado = perfil.data?.acesso_ia === true;
  const ativas = conexoes.data.filter((c) => c.liberada_em && !c.desconectada_em);
  const host = cabecalhos.get("x-forwarded-host") ?? cabecalhos.get("host") ?? "";
  const protocolo = cabecalhos.get("x-forwarded-proto") ?? (host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https");
  const endereco = `${protocolo}://${host}/api/mcp`;

  return (
    <div className="flex max-w-2xl flex-col gap-5">
      <Secao
        titulo={ligado ? "Acesso da IA ligado" : "Acesso da IA desligado"}
        descricao={
          ligado
            ? "A IA que você autorizou pode ler, lançar, editar e excluir os seus dados, como você no app. Desligar corta o acesso na hora."
            : "Nenhuma IA lê nem grava nada. Ligue para conectar."
        }
      >
        <AlternarAcesso ligado={ligado} />
      </Secao>

      <Secao
        titulo="Conexões"
        descricao="Cada conexão nasce quando você autoriza uma IA, com senha e código, e vale até ser desconectada."
      >
        {conexoes.data.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nenhuma conexão ainda.</p>
        ) : (
          <ul className="mb-4 flex flex-col divide-y divide-border">
            {conexoes.data.map((c) => (
              <li key={c.id} className="py-3 text-sm">
                <p className="font-medium">Autorizada em {quando(c.autorizada_em)}</p>
                <p className="text-muted-foreground">
                  {c.desconectada_em
                    ? `Desconectada em ${quando(c.desconectada_em)}`
                    : c.liberada_em
                      ? `Em uso desde ${quando(c.liberada_em)}`
                      : "A IA não terminou esta conexão"}
                </p>
              </li>
            ))}
          </ul>
        )}
        {ativas.length > 0 && <Desconectar />}
      </Secao>

      <Secao titulo="Como conectar">
        <ol className="flex list-decimal flex-col gap-2 pl-5 text-sm">
          <li>Ligue o acesso da IA aqui em cima.</li>
          <li>
            A ferramenta de IA (Claude, ChatGPT ou outra) precisa estar cadastrada no Mammonita, com o endereço de
            retorno dela. O cadastro dá o Client ID.
          </li>
          <li>
            Na ferramenta, adicione um conector MCP personalizado com o endereço{" "}
            <code className="rounded bg-muted px-1 py-0.5 break-all">{endereco}</code> e o Client ID.
          </li>
          <li>
            Ao conectar, abre a tela de autorização do Mammonita, com o nome da ferramenta e o domínio para onde vai o
            acesso. Confira os dois, entre com a senha e o código e autorize.
          </li>
        </ol>
      </Secao>
    </div>
  );
}
