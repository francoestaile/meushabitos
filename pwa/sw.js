/**
 * Service worker minimo: guarda a casca do app para abrir offline.
 *
 * Dados (/api/*) NUNCA entram no cache: sao sempre rede. Navegacao usa
 * network-first para nao prender uma versao antiga depois do deploy.
 *
 * Ao mudar qualquer arquivo da casca, suba a versao do CACHE.
 */

const CACHE = "habitos-v30";
const CASCA = [
  "/",
  "/index.html",
  "/app.js",
  "/monitor.js",
  "/skin-boot.js",
  "/aparencia-ui.js",
  "/styles/theme.css",
  "/styles/app.css",
  "/styles/skins/base.css",
  "/styles/skins/moderno-tokens.css",
  "/styles/skins/moderno.css",
  "/peso.css",
  "/manifest.webmanifest",
  "/assets/favicon.png",
  "/assets/icone_192.png",
  "/assets/fonts/silkscreen-400.woff2",
  "/assets/fonts/silkscreen-700.woff2",
  "/assets/fontes/inter-latin.woff2",
  "/assets/fontes/inter-latin-ext.woff2",
  "/assets/fontes/geist-mono-latin.woff2",
  "/assets/fontes/geist-mono-latin-ext.woff2",
];

self.addEventListener("install", (evento) => {
  evento.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(CASCA))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (evento) => {
  evento.waitUntil(
    caches
      .keys()
      .then((chaves) =>
        Promise.all(chaves.filter((c) => c !== CACHE).map((c) => caches.delete(c)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (evento) => {
  const req = evento.request;
  const url = new URL(req.url);

  if (req.method !== "GET" || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/") || url.pathname === "/tg" || url.pathname === "/health") {
    return;
  }

  if (req.mode === "navigate") {
    evento.respondWith(
      fetch(req).catch(() => caches.match("/index.html"))
    );
    return;
  }

  evento.respondWith(
    caches.match(req).then((achado) => {
      if (achado) return achado;
      return fetch(req).then((resposta) => {
        if (resposta.ok) {
          const copia = resposta.clone();
          caches.open(CACHE).then((cache) => cache.put(req, copia));
        }
        return resposta;
      });
    })
  );
});


