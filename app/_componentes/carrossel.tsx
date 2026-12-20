"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

// A distância de um slide ao seguinte: a largura dele mais o vão, que impede o
// slide vizinho de aparecer na borda do cartão.
function passo(trilho: HTMLElement) {
  const [primeiro, segundo] = trilho.children as HTMLCollectionOf<HTMLElement>;
  return segundo ? segundo.offsetLeft - primeiro.offsetLeft : trilho.clientWidth;
}

// Um cartão com slides do mesmo tamanho: os pontos embaixo trocam o slide com
// um clique, e no celular dá para deslizar. O slide que não aparece fica
// inerte, para o teclado e o leitor de tela não entrarem nele.
export function Carrossel({ rotulo, slides }: { rotulo: string; slides: { rotulo: string; conteudo: ReactNode }[] }) {
  const trilho = useRef<HTMLDivElement>(null);
  const [atual, setAtual] = useState(0);

  useEffect(() => {
    const el = trilho.current;
    if (!el) return;
    const aoRolar = () => {
      const i = Math.round(el.scrollLeft / Math.max(passo(el), 1));
      setAtual(Math.min(Math.max(i, 0), slides.length - 1));
    };
    el.addEventListener("scroll", aoRolar, { passive: true });
    return () => el.removeEventListener("scroll", aoRolar);
  }, [slides.length]);

  function irPara(i: number) {
    const el = trilho.current;
    if (!el) return;
    const suave = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo({ left: i * passo(el), behavior: suave ? "smooth" : "auto" });
    setAtual(i);
  }

  return (
    <section
      aria-roledescription="carrossel"
      aria-label={rotulo}
      className="flex min-w-0 flex-col gap-2 rounded-3xl border border-black/5 bg-card p-5 text-card-foreground md:p-6 dark:border-transparent"
    >
      <div
        ref={trilho}
        className="flex snap-x snap-mandatory gap-6 overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {slides.map((slide, i) => (
          <div
            key={slide.rotulo}
            role="group"
            aria-roledescription="slide"
            aria-label={`${i + 1} de ${slides.length}: ${slide.rotulo}`}
            inert={i !== atual}
            className="w-full shrink-0 snap-start snap-always"
          >
            {slide.conteudo}
          </div>
        ))}
      </div>
      <div className="mt-auto flex justify-center">
        {slides.map((slide, i) => (
          <button
            key={slide.rotulo}
            type="button"
            aria-label={`Mostrar ${slide.rotulo.toLowerCase()}`}
            aria-current={i === atual}
            onClick={() => irPara(i)}
            className="group flex h-6 w-11 cursor-pointer items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-ring"
          >
            <span
              aria-hidden
              className={cn(
                "h-2 rounded-full transition-[width,background-color] motion-reduce:transition-none",
                i === atual ? "w-5 bg-primary" : "w-2 bg-border group-hover:bg-muted-foreground",
              )}
            />
          </button>
        ))}
      </div>
    </section>
  );
}
