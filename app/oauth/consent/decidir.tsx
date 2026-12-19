"use client";

import { useActionState } from "react";
import { Erro } from "@/app/_componentes/campos";
import { Button } from "@/components/ui/button";
import { autorizarIa, recusarIa, type EstadoDoConsentimento } from "./acoes";

const inicial: EstadoDoConsentimento = { erro: null };

export function Decidir({ id, cliente, destino }: { id: string; cliente: string; destino: string }) {
  const [autorizacao, autorizar, autorizando] = useActionState(autorizarIa, inicial);
  const [recusa, recusar, recusando] = useActionState(recusarIa, inicial);
  const ocupado = autorizando || recusando;

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm">
        <strong>{cliente}</strong> quer acesso aos seus dados no Mammonita: ler, lançar, editar e excluir, como você faz
        no app. Toda escrita vai para o Histórico com o motivo, e se desfaz lá.
      </p>
      <p className="rounded-xl bg-muted px-3 py-2 text-sm">
        O acesso vai para <strong className="break-all">{destino}</strong>. Só autorize se esse for o endereço da
        ferramenta que você está conectando agora.
      </p>
      <p className="text-sm text-muted-foreground">
        A conexão fica valendo até você desconectar na tela IA ou desligar o acesso da IA.
      </p>
      <div className="flex flex-wrap gap-2">
        <form action={autorizar}>
          <input type="hidden" name="id" value={id} />
          <Button type="submit" size="lg" disabled={ocupado}>
            {autorizando ? "Autorizando…" : `Autorizar ${cliente}`}
          </Button>
        </form>
        <form action={recusar}>
          <input type="hidden" name="id" value={id} />
          <Button type="submit" size="lg" variant="outline" disabled={ocupado}>
            {recusando ? "Recusando…" : "Recusar"}
          </Button>
        </form>
      </div>
      <Erro mensagem={autorizacao.erro ?? recusa.erro} />
    </div>
  );
}
