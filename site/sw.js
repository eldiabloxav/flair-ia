/* Service worker : l'app s'ouvre hors ligne avec les dernières données consultées. */
const VERSION = "flair-v20261215g";
const SHELL = ["/", "/index.html", "/app.css", "/app.js", "/ligues.js", "/game.js", "/live.js", "/duel.js", "/config.js", "/vendor/qrcode.js", "/icon.svg", "/icon-192.png", "/manifest.webmanifest"];
self.addEventListener("install", (e) => { e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  if (url.pathname.startsWith("/api/")) return;   // scores en direct : toujours le réseau
  if (url.pathname.startsWith("/data/")) {
    // Données : réseau d'abord (fraîcheur), cache en secours (hors ligne)
    e.respondWith(fetch(e.request).then((r) => { const copy = r.clone(); if (r.ok) caches.open(VERSION).then((c) => c.put(e.request, copy)); return r; })
      .catch(() => caches.match(e.request)));
    return;
  }
  // Coquille de l'app : cache d'abord, mise à jour en arrière-plan
  e.respondWith(caches.match(e.request).then((hit) => {
    const net = fetch(e.request).then((r) => { if (r.ok) { const copy = r.clone(); caches.open(VERSION).then((c) => c.put(e.request, copy)); } return r; }).catch(() => hit);
    return hit || net;
  }));
});
