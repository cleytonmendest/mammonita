"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useRef } from "react";
import { deixarACopia, horaDaCopia, useHoraDaCopia, useSemInternet } from "@/lib/app-instalavel/conexao";
import { dataEHora } from "@/lib/datas/mes";

// Liga o service worker (public/sw.js), pede para salvar a tela aberta e avisa,
// numa faixa, quando o app está sem internet ou mostrando a cópia salva.
export function AppInstalavel() {
  const caminho = usePathname();
  const busca = useSearchParams().toString();
  const endereco = busca ? `${caminho}?${busca}` : caminho;
  const primeiro = useRef(endereco);

  useEffect(() => {
    if (!ligado()) return;
    navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" }).catch(() => {
      // Sem o service worker o app funciona igual, só não guarda cópias.
    });
    const aoSair = () => {
      if (document.visibilityState === "hidden") salvar(location.pathname + location.search);
    };
    document.addEventListener("visibilitychange", aoSair);
    return () => document.removeEventListener("visibilitychange", aoSair);
  }, []);

  useEffect(() => {
    // Sem resposta do servidor, o Next recarrega a página, e ela volta pela
    // cópia. Se a troca de tela aconteceu aqui dentro, o servidor respondeu.
    if (endereco !== primeiro.current) deixarACopia();
    salvar(endereco);
  }, [endereco]);

  return <Faixa />;
}

function Faixa() {
  const hora = useHoraDaCopia();
  const semInternet = useSemInternet();
  if (!hora && !semInternet) return null;

  const deQuando = hora ? `Esta tela é de ${dataEHora(hora)}` : null;
  return (
    <div
      role="status"
      className="sticky top-0 z-10 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 border-b border-amber-300 bg-amber-50 px-4 py-2 text-center text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200"
    >
      {semInternet ? (
        <span>
          Sem internet. {deQuando && `${deQuando}. `}Lançar e editar voltam com a internet.
        </span>
      ) : (
        <>
          <span>{deQuando} e pode estar desatualizada.</span>
          <button type="button" onClick={() => location.reload()} className="font-medium underline">
            Atualizar
          </button>
        </>
      )}
    </div>
  );
}

// Só no build de produção: no dev, guardar os arquivos do Next atrapalharia a recarga.
function ligado() {
  return process.env.NODE_ENV === "production" && "serviceWorker" in navigator;
}

// Na cópia não há o que salvar: ela é o que já está guardado.
function salvar(endereco: string) {
  if (!ligado() || horaDaCopia() !== null) return;
  navigator.serviceWorker.ready
    .then((registro) => registro.active?.postMessage({ tipo: "salvar", endereco }))
    .catch(() => {});
}
