"use client";

import { Children, useEffect, useRef, useState, type ReactNode } from "react";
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
      <Pontos
        className="mt-auto"
        rotulos={slides.map((slide) => `Mostrar ${slide.rotulo.toLowerCase()}`)}
        atual={atual}
        aoEscolher={irPara}
      />
    </section>
  );
}

// Os pontos que trocam o slide: o atual vira um traço.
function Pontos({
  rotulos,
  atual,
  aoEscolher,
  className,
}: {
  rotulos: string[];
  atual: number;
  aoEscolher: (i: number) => void;
  className?: string;
}) {
  return (
    <div className={cn("flex justify-center", className)}>
      {rotulos.map((rotulo, i) => (
        <button
          key={rotulo}
          type="button"
          aria-label={rotulo}
          aria-current={i === atual}
          onClick={() => aoEscolher(i)}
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
  );
}

// A faixa dos cartões de crédito do painel. No computador, cada cartão ocupa um
// terço: até 3 ficam centralizados, e de 4 em diante vira slider de 3 em 3. No
// celular, com 2 ou mais vira slider e a borda do próximo aparece. A largura
// que conta é a da própria faixa, não a da tela.
export function FaixaDeCartoes({ nomes, children }: { nomes: string[]; children: ReactNode }) {
  const trilho = useRef<HTMLDivElement>(null);
  const [atual, setAtual] = useState(0);
  const cartoes = Children.toArray(children);
  const quantos = cartoes.length;

  // Quantos cartões cabem de uma vez, a distância de um ao outro e até onde rola.
  function medir(el: HTMLElement) {
    const [primeiro, segundo] = el.children as HTMLCollectionOf<HTMLElement>;
    if (!primeiro || !segundo) return null;
    const passo = segundo.offsetLeft - primeiro.offsetLeft;
    const vao = passo - primeiro.offsetWidth;
    const porVez = Math.max(1, Math.round((el.clientWidth + vao) / passo));
    return { passo, porVez, paginas: Math.ceil(quantos / porVez), fim: el.scrollWidth - el.clientWidth };
  }

  useEffect(() => {
    const el = trilho.current;
    if (!el) return;
    const aoRolar = () => {
      const m = medir(el);
      if (!m) return;
      const pagina = el.scrollLeft >= m.fim - 2 ? m.paginas - 1 : Math.round(el.scrollLeft / (m.passo * m.porVez));
      setAtual(Math.min(Math.max(pagina, 0), m.paginas - 1));
    };
    el.addEventListener("scroll", aoRolar, { passive: true });
    return () => el.removeEventListener("scroll", aoRolar);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- medir só depende de quantos
  }, [quantos]);

  function irPara(pagina: number) {
    const el = trilho.current;
    const m = el && medir(el);
    if (!el || !m) return;
    const suave = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo({ left: Math.min(pagina * m.passo * m.porVez, m.fim), behavior: suave ? "smooth" : "auto" });
    setAtual(pagina);
  }

  // Os pontos de cada largura: um por cartão no celular, um a cada 3 no computador.
  const porCartao = nomes.map((nome) => `Mostrar ${nome}`);
  const porTrio = Array.from({ length: Math.ceil(quantos / 3) }, (_, i) =>
    `Mostrar ${nomes.slice(i * 3, i * 3 + 3).join(", ")}`,
  );

  return (
    <div className="@container flex flex-col gap-2">
      <div
        ref={trilho}
        className={cn(
          "flex snap-x snap-mandatory gap-3 overflow-x-auto overscroll-x-contain [scrollbar-width:none] @4xl:gap-5 [&::-webkit-scrollbar]:hidden",
          quantos <= 3 && "@4xl:justify-center",
        )}
      >
        {cartoes.map((cartao, i) => (
          <div
            key={nomes[i] ?? i}
            className={cn(
              "flex shrink-0 snap-start snap-always @4xl:basis-[calc((100%-2.5rem)/3)]",
              quantos === 1 ? "basis-full" : "basis-[86%]",
            )}
          >
            {cartao}
          </div>
        ))}
      </div>
      {quantos > 1 && (
        <Pontos className="@4xl:hidden" rotulos={porCartao} atual={Math.min(atual, quantos - 1)} aoEscolher={irPara} />
      )}
      {quantos > 3 && (
        <Pontos className="hidden @4xl:flex" rotulos={porTrio} atual={Math.min(atual, porTrio.length - 1)} aoEscolher={irPara} />
      )}
    </div>
  );
}
