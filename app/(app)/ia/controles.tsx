"use client";

import { useActionState } from "react";
import { Erro } from "@/app/_componentes/campos";
import { Button } from "@/components/ui/button";
import { useSoLeitura } from "@/lib/app-instalavel/conexao";
import { definirAcessoDaIa, desconectarIas, type EstadoDaIa } from "./acoes";

const inicial: EstadoDaIa = { erro: null };

export function AlternarAcesso({ ligado }: { ligado: boolean }) {
  const [estado, alternar, salvando] = useActionState(definirAcessoDaIa, inicial);
  const soLeitura = useSoLeitura();
  return (
    <form
      action={alternar}
      onSubmit={(evento) => {
        if (ligado && !window.confirm("Desligar o acesso da IA? Nenhuma IA lê nem grava mais nada, a partir de agora.")) {
          evento.preventDefault();
        }
      }}
      className="flex flex-col items-start gap-2"
    >
      <input type="hidden" name="ligado" value={ligado ? "nao" : "sim"} />
      <Button type="submit" size="lg" variant={ligado ? "outline" : "default"} disabled={salvando || soLeitura}>
        {salvando ? "Salvando…" : ligado ? "Desligar o acesso da IA" : "Ligar o acesso da IA"}
      </Button>
      <Erro mensagem={estado.erro} />
    </form>
  );
}

export function Desconectar() {
  const [estado, desconectar, desconectando] = useActionState(desconectarIas, inicial);
  const soLeitura = useSoLeitura();
  return (
    <form
      action={desconectar}
      onSubmit={(evento) => {
        if (!window.confirm("Desconectar todas as IAs? Para usar de novo, conecte pela ferramenta e autorize outra vez.")) {
          evento.preventDefault();
        }
      }}
      className="flex flex-col items-start gap-2"
    >
      <Button type="submit" size="lg" variant="destructive" disabled={desconectando || soLeitura}>
        {desconectando ? "Desconectando…" : "Desconectar as IAs"}
      </Button>
      <Erro mensagem={estado.erro} />
    </form>
  );
}
