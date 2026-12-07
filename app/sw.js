// Cho phép "Thêm vào màn hình chính" và mở nhanh. Luôn lấy bản mới từ mạng trước, mất mạng mới dùng bản lưu.
const CACHE = "vp-v22";
const SHELL = ["./", "index.html", "style.css", "app.js", "lap-lich.js", "thu-ky.js", "workflow.js", "van-phong-3d.js", "config.js", "rooms.json", "manifest.webmanifest", "icons/icon.svg", "icons/icon-192.png"];
self.addEventListener("install", (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener("activate", (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin) return; // Supabase, CDN: để trình duyệt tự xử lý
  e.respondWith(fetch(e.request).then((r) => { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); return r; })
    .catch(() => caches.match(e.request)));
});
