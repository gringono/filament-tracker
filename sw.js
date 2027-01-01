const CACHE = "filament-v7.26";
// Alles, was die App zum Starten braucht. Damit öffnet sie auch, wenn das WLAN noch nicht steht.
const ASSETS = [
  "./index.html", "./manifest.json", "./icon-192.png", "./app.js?v=7.26",
  "./vendor/react.production.min.js", "./vendor/react-dom.production.min.js",
  "./vendor/html5-qrcode.min.js", "./vendor/jsqr.min.js", "./vendor/kaushan-script.woff2",
];

self.addEventListener("install", e => {
  e.waitUntil(
    caches.open(CACHE)
      .then(c => c.addAll(ASSETS.map(a => new Request(a, { cache: "reload" }))))
      .then(() => self.skipWaiting())
  );
});
self.addEventListener("activate", e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  // Daten (/api/) und fremde Adressen laufen immer direkt zum Server, nie aus dem Zwischenspeicher
  if (e.request.method !== "GET" || url.origin !== self.location.origin || url.pathname.includes("/api/") || url.pathname.includes("/_/")) return;
  // Seite und Dateien zuerst aus dem Zwischenspeicher. Neue Versionen bringt die geänderte sw.js mit.
  const ordner = new URL("./", self.location).pathname;
  const seite = e.request.mode === "navigate" && (url.pathname === ordner || url.pathname === ordner + "index.html");
  e.respondWith(
    caches.open(CACHE).then(c => c.match(seite ? "./index.html" : e.request)).then(r => r || fetch(e.request))
  );
});
