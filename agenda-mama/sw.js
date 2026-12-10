// Guarda la app en el iPhone para que abra sin conexión.
const CACHE = "agenda-mama-v1";
// Si la red tarda más que esto (poca cobertura), se abre la copia guardada al momento.
const NET_TIMEOUT_MS = 1500;
const FILES = ["./", "index.html", "manifest.webmanifest", "icon-180.png", "icon-192.png", "icon-512.png"];

self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith("agenda-mama-") && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", event => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  // Fuentes de Google: primero la copia guardada
  if (url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com") {
    event.respondWith(
      caches.match(req).then(hit => hit || fetch(req).then(res => {
        if (res.ok || res.type === "opaque") {
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put(req, copy));
        }
        return res;
      }))
    );
    return;
  }

  // Archivos de la app: red si responde rápido (para recibir cambios);
  // si no hay conexión o va lenta, la copia guardada sin esperar.
  if (url.origin === self.location.origin) {
    const isPage = req.mode === "navigate";
    let servedCopy = false;
    // "no-cache" pregunta siempre al servidor si hay versión nueva en vez de fiarse de la caché del navegador
    const net = fetch(url.href, { cache: "no-cache", credentials: "same-origin" }).then(async res => {
      if (res.ok) {
        const c = await caches.open(CACHE);
        let changed = false;
        if (isPage) {
          const old = await c.match(req, { ignoreSearch: true });
          if (old) {
            const [a, b] = await Promise.all([old.text(), res.clone().text()]);
            changed = a !== b;
          }
        }
        await c.put(req, res.clone()).catch(() => {});
        // Si se mostró la copia vieja y ha llegado una nueva, la app se recarga sola
        if (changed && servedCopy) {
          const list = await self.clients.matchAll({ type: "window" });
          list.forEach(cl => cl.postMessage("updated"));
        }
      }
      return res;
    });
    event.waitUntil(net.catch(() => {}));

    const cached = () => caches.match(req, { ignoreSearch: true })
      .then(hit => hit || (isPage ? caches.match("index.html") : null));

    event.respondWith(new Promise(resolve => {
      let done = false;
      const finish = (r, copy) => { if (!done && r) { done = true; servedCopy = !!copy; resolve(r); } };
      const timer = setTimeout(() => cached().then(r => finish(r, true)), NET_TIMEOUT_MS);
      net.then(res => { clearTimeout(timer); finish(res, false); })
        .catch(() => { clearTimeout(timer); cached().then(hit => finish(hit || Response.error(), true)); });
    }));
  }
});
