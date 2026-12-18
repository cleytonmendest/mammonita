import type { MetadataRoute } from "next";

// O que o Android usa para instalar o app: abre no painel, sem a barra do navegador.
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Mammonita",
    short_name: "Mammonita",
    description: "Controle de gastos pessoal",
    lang: "pt-BR",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#ffffff",
    icons: [
      { src: "/icones/192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icones/512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icones/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
