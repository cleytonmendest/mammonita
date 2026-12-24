import type { NextConfig } from "next";

// O que o navegador pode carregar: só o que é do próprio app. O 'unsafe-inline'
// fica porque o Next põe scripts na página, e o nonce, que o dispensaria, exige
// montar todas as telas a cada pedido (guia content-security-policy do Next),
// sem o cacheComponents. O 'unsafe-eval' é só do modo de desenvolvimento.
const CSP = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
];

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  // O navegador confere o service worker a cada abertura; sem cache, a versão
  // nova vale na hora.
  async headers() {
    return [
      {
        source: "/:caminho*",
        headers: [
          { key: "Content-Security-Policy", value: [...CSP, "form-action 'self'"].join("; ") },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
        ],
      },
      {
        // Autorizar uma IA termina no endereço dela, fora do app: aqui o
        // form-action barraria o formulário enviado antes de a página carregar.
        source: "/oauth/consent",
        headers: [{ key: "Content-Security-Policy", value: CSP.join("; ") }],
      },
      {
        source: "/sw.js",
        headers: [{ key: "Cache-Control", value: "no-cache, no-store, must-revalidate" }],
      },
    ];
  },
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
