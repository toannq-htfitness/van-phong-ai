// Cho phÃ©p "ThÃªm vÃ o mÃ n hÃ¬nh chÃ­nh" vÃ  má»Ÿ nhanh. LuÃ´n láº¥y báº£n má»›i tá»« máº¡ng trÆ°á»›c, máº¥t máº¡ng má»›i dÃ¹ng báº£n lÆ°u.
const CACHE = "vp-v38";
const SHELL = ["./", "index.html", "style.css", "app.js", "lap-lich.js", "thu-ky.js", "workflow.js", "uu-tien.js", "kpi-thang.json", "van-phong-3d.js", "config.js", "rooms.json", "manifest.webmanifest", "icons/icon.svg", "icons/icon-192.png"];
self.addEventListener("install", (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener("activate", (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE && k !== "vp-video").map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin) return; // Supabase, CDN: Ä‘á»ƒ trÃ¬nh duyá»‡t tá»± xá»­ lÃ½
  e.respondWith(fetch(e.request).then((r) => { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); return r; })
    .catch(() => caches.match(e.request)));
});
