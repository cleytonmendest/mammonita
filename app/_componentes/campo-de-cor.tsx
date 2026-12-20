"use client";

import { Check } from "lucide-react";
import { useId, useState } from "react";
import { PONTO_DA_COR } from "@/app/_componentes/blocos";
import type { EstadoDoFormulario } from "@/app/_componentes/estado-do-formulario";
import { CORES_DO_SELETOR, NOME_DA_COR, corDoNome, sugerirCor, type Cor } from "@/lib/cores";
import { cn } from "@/lib/utils";

// Um item da mesma lista (outra categoria do mesmo tipo, outra conta, outro
// cartão), para sugerir uma cor livre e avisar quando a escolhida repete.
export type CorUsada = { nome: string; cor: Cor };

const lista = new Intl.ListFormat("pt-BR", { type: "conjunction" });

function donos(usadas: CorUsada[], cor: Cor) {
  return lista.format(
    usadas
      .filter((u) => u.cor === cor)
      .map((u) => u.nome)
      .sort((a, b) => a.localeCompare(b, "pt-BR")),
  );
}

// A cor do cadastro. No novo, a cor vem sugerida pelo nome e acompanha o nome
// enquanto a pessoa não escolhe outra; depois de salvar, volta a sugerir. Na
// edição, começa na cor guardada.
export function useCorDoCadastro({
  usadas,
  guardada,
  estado,
}: {
  usadas: CorUsada[];
  guardada?: Cor;
  estado: EstadoDoFormulario;
}) {
  const [nome, setNome] = useState("");
  const [escolhida, setEscolhida] = useState<Cor | null>(guardada ?? null);
  // Depois de salvar um cadastro novo, o nome é limpo: a sugestão recomeça.
  const [visto, setVisto] = useState(estado);
  if (estado !== visto) {
    setVisto(estado);
    if (estado.ok && !guardada) {
      setNome("");
      setEscolhida(null);
    }
  }
  return {
    nome,
    aoDigitarNome: (valor: string) => setNome(valor),
    cor: escolhida ?? sugerirCor(nome.trim(), usadas.map((u) => u.cor)),
    sugerida: escolhida === null,
    escolher: setEscolhida,
  };
}

export function CampoDeCor({
  cor,
  nome,
  sugerida,
  escolher,
  usadas,
  semRepetir,
}: {
  cor: Cor;
  nome: string;
  sugerida: boolean;
  escolher: (cor: Cor) => void;
  usadas: CorUsada[];
  // A frase de quando ninguém mais da lista usa a cor, como "Nenhuma outra conta usa esta cor."
  semRepetir: string;
}) {
  const idDaDica = useId();
  const daCor = NOME_DA_COR[cor];
  const doNome = corDoNome(nome.trim());
  const repete = donos(usadas, cor);
  const dica =
    sugerida && nome.trim() && doNome !== cor
      ? `${daCor}, a primeira livre: ${NOME_DA_COR[doNome]}, a cor do nome, já é de ${donos(usadas, doNome)}.`
      : repete
        ? `${daCor}. Também é a cor de ${repete}.`
        : `${daCor}. ${semRepetir}`;

  return (
    <fieldset className="flex min-w-0 flex-col gap-1.5" aria-describedby={idDaDica}>
      <legend className="mb-1.5 text-sm leading-none font-medium">Cor</legend>
      {/* Sete por linha: 44 px de toque cada, mesmo no celular. */}
      <div className="grid grid-cols-[repeat(7,2.75rem)] gap-y-1">
        {CORES_DO_SELETOR.map((opcao) => (
          <label
            key={opcao}
            className="flex size-11 cursor-pointer items-center justify-center rounded-full has-focus-visible:ring-[3px] has-focus-visible:ring-ring/50"
          >
            <input
              type="radio"
              name="cor"
              value={opcao}
              checked={cor === opcao}
              onChange={() => escolher(opcao)}
              aria-label={NOME_DA_COR[opcao]}
              className="peer sr-only"
            />
            <span
              aria-hidden
              className={cn(
                "flex size-7 items-center justify-center rounded-full text-white",
                PONTO_DA_COR[opcao],
                "peer-checked:outline-2 peer-checked:outline-offset-2 peer-checked:outline-foreground",
              )}
            >
              {cor === opcao && <Check className="size-4" strokeWidth={3} />}
            </span>
          </label>
        ))}
      </div>
      <p id={idDaDica} aria-live="polite" className="text-xs text-muted-foreground">
        {dica}
      </p>
    </fieldset>
  );
}
