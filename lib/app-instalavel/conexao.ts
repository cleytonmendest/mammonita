import { useSyncExternalStore } from "react";

// Se a tela aberta é a cópia salva no aparelho e se há internet. Sem internet,
// ou na cópia, o app fica só para leitura (docs/SPEC.md, seção App): uma ação
// mandada assim falharia, ou mudaria algo a partir de dados velhos.

// O service worker (public/sw.js) põe esta meta na cópia, com a hora em que ela foi salva.
const META_DA_COPIA = 'meta[name="mammonita-copia"]';

let copia: string | null | undefined;
const ouvintesDaCopia = new Set<() => void>();

/** A hora em que a tela aberta foi salva, se ela veio da cópia; senão null. */
export function horaDaCopia(): string | null {
  if (copia === undefined) {
    copia = document.querySelector<HTMLMetaElement>(META_DA_COPIA)?.content || null;
  }
  return copia;
}

/** Depois de trocar de tela com o servidor respondendo, o que está aberto não é mais a cópia. */
export function deixarACopia() {
  if (horaDaCopia() === null) return;
  copia = null;
  ouvintesDaCopia.forEach((avisar) => avisar());
}

function assinarCopia(avisar: () => void) {
  ouvintesDaCopia.add(avisar);
  return () => {
    ouvintesDaCopia.delete(avisar);
  };
}

function assinarConexao(avisar: () => void) {
  window.addEventListener("online", avisar);
  window.addEventListener("offline", avisar);
  return () => {
    window.removeEventListener("online", avisar);
    window.removeEventListener("offline", avisar);
  };
}

export function useHoraDaCopia(): string | null {
  return useSyncExternalStore(assinarCopia, horaDaCopia, () => null);
}

export function useSemInternet(): boolean {
  return useSyncExternalStore(
    assinarConexao,
    () => !navigator.onLine,
    () => false,
  );
}

export function useSoLeitura(): boolean {
  const hora = useHoraDaCopia();
  const semInternet = useSemInternet();
  return semInternet || hora !== null;
}
