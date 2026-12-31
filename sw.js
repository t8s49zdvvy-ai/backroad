/* Backroad hors connexion : l'appli est gardée sur le téléphone ; la ville l'est dans IndexedDB. Changer V à chaque mise à jour. */
const V = "lowroute-11", FILES = ["./", "index.html", "style.css", "engine.js", "app.js", "manifest.webmanifest", "fonts/inter.woff2", "fonts/grotesk.woff2", "icons/icon-180.png", "icons/icon-192.png", "icons/icon-512.png"];
self.addEventListener("install", e => e.waitUntil(caches.open(V).then(c => c.addAll(FILES.map(f => new Request(f, { cache: "reload" })))).then(() => self.skipWaiting())));
self.addEventListener("activate", e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x.startsWith("lowroute-") && x !== V).map(x => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener("fetch", e => { const u = new URL(e.request.url); if (e.request.method !== "GET" || u.origin !== location.origin) return;
  e.respondWith(caches.open(V).then(c => c.match(e.request.mode === "navigate" ? "index.html" : e.request, { ignoreSearch: true }).then(r => r || fetch(e.request)))) });
