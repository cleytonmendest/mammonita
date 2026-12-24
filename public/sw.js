// Service worker do Mammonita: guarda neste aparelho uma cópia de cada tela
// aberta com internet, para ler sem internet (docs/SPEC.md, seção App).
//
// - Telas: com internet, vêm sempre do servidor; a cópia é só para quando a
//   rede falha. A cópia volta marcada com a hora em que foi salva, e a página
//   fica só para leitura (app/_componentes/app-instalavel.tsx).
// - A página pede para salvar de novo ao trocar de tela e ao ir para segundo
//   plano, porque a troca de tela dentro do app não passa por aqui como página.
// - Telas de login e a de autorizar uma IA nunca são salvas. Tocar em "Sair",
//   ou cair numa tela de login com internet (login vencido ou revogado), apaga
//   todas as cópias.
// - Arquivos de /_next/static têm o conteúdo no nome: uma vez guardados, valem.

const TELAS = "mammonita-telas";
const ARQUIVOS = "mammonita-arquivos";
const MAX_TELAS = 60;
const MAX_ARQUIVOS = 400;
const SALVO_EM = "x-mammonita-salvo-em";
// Pedido de salvar logo depois de a própria tela ter sido salva não busca de novo.
const INTERVALO_MINIMO = 10_000;

// Com internet, abrir uma destas mostra que o login não está completo.
const LOGIN_QUE_APAGA = ["/entrar", "/entrar/codigo"];
const NUNCA_SALVAR = ["/entrar", "/mfa", "/definir-senha", "/auth", "/oauth", "/sair", "/api"];

const salvasHaPouco = new Map();
// Muda a cada limpeza: um salvamento que começou antes dela não grava depois.
let geracao = 0;

function bate(caminho, rota) {
  return caminho === rota || caminho.startsWith(`${rota}/`);
}

function podeSalvar(url) {
  return url.origin === self.location.origin && !NUNCA_SALVAR.some((rota) => bate(url.pathname, rota));
}

function chaveDaTela(url) {
  return url.origin + url.pathname + url.search;
}

async function limitar(cache, maximo) {
  const chaves = await cache.keys();
  for (const chave of chaves.slice(0, Math.max(0, chaves.length - maximo))) await cache.delete(chave);
}

async function apagarTelas() {
  geracao += 1;
  salvasHaPouco.clear();
  await caches.delete(TELAS);
}

async function salvarTela(chave, resposta) {
  const inicio = geracao;
  if (!resposta.ok || resposta.redirected) return;
  if (!(resposta.headers.get("content-type") ?? "").includes("text/html")) return;
  const html = await resposta.text();
  if (inicio !== geracao) return;
  const telas = await caches.open(TELAS);
  await telas.put(
    chave,
    new Response(html, {
      headers: { "content-type": "text/html; charset=utf-8", [SALVO_EM]: new Date().toISOString() },
    }),
  );
  salvasHaPouco.set(chave, Date.now());
  await limitar(telas, MAX_TELAS);
  await salvarArquivosDaTela(html);
}

// Os scripts, estilos e fontes que a tela usa, para ela funcionar sem internet.
async function salvarArquivosDaTela(html) {
  const enderecos = new Set(html.match(/\/_next\/static\/[^"'\s<>()\\]+/g) ?? []);
  const arquivos = await caches.open(ARQUIVOS);
  await Promise.all(
    [...enderecos].map(async (caminho) => {
      const endereco = self.location.origin + caminho;
      if (await arquivos.match(endereco)) return;
      try {
        const resposta = await fetch(endereco);
        if (resposta.ok) await arquivos.put(endereco, resposta);
      } catch {
        // Sem internet agora: fica para a próxima vez que a tela for salva.
      }
    }),
  );
  await limitar(arquivos, MAX_ARQUIVOS);
}

function escapar(texto) {
  return texto.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function pagina(titulo, texto, { tentarDeNovo = true } = {}) {
  const html = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Mammonita</title>
<style>
body{margin:0;font-family:system-ui,sans-serif;background:#fff;color:#171717}
@media (prefers-color-scheme:dark){body{background:#0a0a0a;color:#ededed}}
main{max-width:42rem;margin:0 auto;padding:2rem 1rem}
h1{font-size:1.5rem;margin:0 0 .75rem}
p{line-height:1.5}
a{color:inherit}
</style></head>
<body><main><h1>${escapar(titulo)}</h1><p>${escapar(texto)}</p>
<p>${tentarDeNovo ? '<a href="">Tentar de novo</a> · ' : ""}<a href="/">Abrir o painel</a></p></main></body></html>`;
  return new Response(html, { status: 503, headers: { "content-type": "text/html; charset=utf-8" } });
}

// A cópia volta com a hora em que foi salva, que a página lê para avisar.
async function devolverCopia(copia) {
  const salvoEm = copia.headers.get(SALVO_EM) ?? "";
  const html = (await copia.text()).replace(
    "</head>",
    `<meta name="mammonita-copia" content="${escapar(salvoEm)}"></head>`,
  );
  return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
}

async function abrirTela(evento, url) {
  let resposta;
  try {
    resposta = await fetch(evento.request);
  } catch {
    const copia = podeSalvar(url) ? await caches.match(chaveDaTela(url), { cacheName: TELAS }) : undefined;
    if (copia) return devolverCopia(copia);
    return pagina("Sem internet", "Esta tela não foi salva neste aparelho. Ela fica salva depois que você a abre com internet.");
  }
  if (LOGIN_QUE_APAGA.includes(url.pathname) && resposta.ok) {
    evento.waitUntil(apagarTelas());
  } else if (podeSalvar(url)) {
    evento.waitUntil(salvarTela(chaveDaTela(url), resposta.clone()));
  }
  return resposta;
}

async function sair(pedido) {
  await apagarTelas();
  try {
    return await fetch(pedido);
  } catch {
    return pagina(
      "Sem internet",
      "As telas salvas foram apagadas deste aparelho. Para sair da conta, toque em Sair de novo quando a internet voltar.",
      // Recarregar aqui pediria /sair sem o formulário, e essa página não existe.
      { tentarDeNovo: false },
    );
  }
}

async function arquivo(evento) {
  const arquivos = await caches.open(ARQUIVOS);
  const salvo = await arquivos.match(evento.request.url);
  if (salvo) return salvo;
  const resposta = await fetch(evento.request);
  if (resposta.ok) evento.waitUntil(arquivos.put(evento.request.url, resposta.clone()));
  return resposta;
}

async function salvarDeNovo(endereco) {
  const url = new URL(endereco, self.location.origin);
  if (!podeSalvar(url)) return;
  const chave = chaveDaTela(url);
  if (Date.now() - (salvasHaPouco.get(chave) ?? 0) < INTERVALO_MINIMO) return;
  try {
    // Sem seguir redirecionamento: se o login caiu, o servidor manda para
    // /entrar, e isso não é a tela pedida.
    const resposta = await fetch(url.href, {
      credentials: "same-origin",
      redirect: "manual",
      headers: { accept: "text/html" },
    });
    await salvarTela(chave, resposta);
  } catch {
    // Sem internet agora: a cópia anterior continua valendo.
  }
}

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (evento) => {
  evento.waitUntil(
    (async () => {
      const nomes = await caches.keys();
      await Promise.all(
        nomes
          .filter((nome) => nome.startsWith("mammonita-") && nome !== TELAS && nome !== ARQUIVOS)
          .map((nome) => caches.delete(nome)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (evento) => {
  const pedido = evento.request;
  const url = new URL(pedido.url);
  if (url.origin !== self.location.origin) return;
  if (pedido.method === "POST" && url.pathname === "/sair") {
    evento.respondWith(sair(pedido));
  } else if (pedido.method !== "GET") {
    return;
  } else if (pedido.mode === "navigate") {
    evento.respondWith(abrirTela(evento, url));
  } else if (url.pathname.startsWith("/_next/static/")) {
    evento.respondWith(arquivo(evento));
  }
});

self.addEventListener("message", (evento) => {
  const dados = evento.data;
  if (dados && dados.tipo === "salvar" && typeof dados.endereco === "string") {
    evento.waitUntil(salvarDeNovo(dados.endereco));
  }
});
