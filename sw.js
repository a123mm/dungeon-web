// 地牢 PWA 的 Service Worker：把游戏核心文件缓存下来，离线也能玩。
// 存档接口（/api/...）永远走网络，不缓存——不然离线时读到的会是旧档。
const CACHE = "dungeon-v1";
const CORE = ["./", "./index.html", "./game.js", "./manifest.json", "./icon-192.png", "./icon-512.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(CORE)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  // 存档/登录接口：只走网络，失败就让它失败（前端会提示连不上）
  if (url.pathname.startsWith("/api/")) return;
  // 其它请求：先试网络，拿到就更新缓存；网络挂了就用缓存兜底（离线可玩）
  event.respondWith(
    fetch(event.request).then((response) => {
      if (response && response.status === 200 && event.request.method === "GET") {
        const copy = response.clone();
        caches.open(CACHE).then((cache) => cache.put(event.request, copy));
      }
      return response;
    }).catch(() => caches.match(event.request).then((hit) => hit || caches.match("./index.html")))
  );
});