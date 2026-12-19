import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { TelaDeAcesso } from "@/app/_componentes/tela-de-acesso";
import { exigirLoginCompleto } from "@/lib/acesso/sessao";
import { destinoDoAcesso, fraseDoRegistro, VENCEU } from "./frase";
import { Decidir } from "./decidir";

// Tela de consentimento do servidor OAuth do Supabase (authorization_url_path
// no config): a ferramenta de IA manda o usuário para cá ao conectar o MCP. O proxy exige o
// login completo antes, e o login volta para cá com o authorization_id.

export default function PaginaDeConsentimento({ searchParams }: PageProps<"/oauth/consent">) {
  return (
    <TelaDeAcesso titulo="Conectar uma IA" descricao="Autorize uma ferramenta de IA a usar o Mammonita pelo chat.">
      <Suspense fallback={<p className="text-sm text-muted-foreground">Carregando…</p>}>
        <Pedido searchParams={searchParams} />
      </Suspense>
    </TelaDeAcesso>
  );
}

function Aviso({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="text-sm text-destructive">
      {children}
    </p>
  );
}

async function Pedido({ searchParams }: Pick<PageProps<"/oauth/consent">, "searchParams">) {
  const { authorization_id: pedido } = await searchParams;
  const id = typeof pedido === "string" ? pedido : "";
  if (!id) return <Aviso>Este endereço não traz um pedido de conexão. Conecte pela sua IA.</Aviso>;

  const { supabase } = await exigirLoginCompleto();
  const perfil = await supabase.from("usuario").select("acesso_ia").maybeSingle();
  if (perfil.error) return <Aviso>Não deu para carregar. Atualize a página.</Aviso>;
  if (!perfil.data?.acesso_ia) {
    return (
      <Aviso>
        O acesso da IA está desligado. Ligue na tela <Link href="/ia" className="underline">IA</Link> e
        conecte de novo pela sua IA.
      </Aviso>
    );
  }

  const { data, error } = await supabase.auth.oauth.getAuthorizationDetails(id);
  if (error || !data) return <Aviso>{VENCEU}</Aviso>;
  if ("redirect_url" in data) {
    // Já autorizado antes: o Supabase aprova sozinho e devolve o código. A
    // conexão só vale depois de registrada aqui, com o login completo.
    const registro = await supabase.rpc("autorizar_ia", { autorizacao: id });
    if (registro.error) return <Aviso>{fraseDoRegistro(registro.error)}</Aviso>;
    redirect(data.redirect_url);
  }
  return (
    <Decidir id={id} cliente={data.client.name || "Uma IA sem nome"} destino={destinoDoAcesso(data.redirect_uri)} />
  );
}
