const CACHE = "lucaplan-offline-v2";
const OFFLINE_URL = "/offline.html";

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll([OFFLINE_URL]))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    // payload no-JSON: se ignora y cae al texto por defecto
  }
  const title = data.title || "Luca Plan";
  event.waitUntil(
    self.registration.showNotification(title, {
      body: data.body || "Tienes un aviso nuevo. Ábrelo para ver el detalle.",
      lang: "es-CL",
      icon: "/icons/icon-192.png?v=2",
      badge: "/icons/badge-96.png?v=2",
      tag: data.tag || "lucaplan",
      renotify: true,
      data: { url: data.url || "/dashboard" },
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = event.notification.data?.url || "/dashboard";
  const resolved = new URL(url, self.location.origin);
  const target =
    resolved.origin === self.location.origin
      ? resolved.href
      : new URL("/dashboard", self.location.origin).href;
  event.waitUntil(openTarget(target));
});

async function openTarget(target) {
  const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  const open =
    windows.find((c) => c.focused) ||
    windows.find((c) => c.visibilityState === "visible") ||
    windows[0];
  if (!open) {
    const opened = await self.clients.openWindow(target);
    if (opened && opened.url !== target) await opened.navigate(target).catch(() => opened.postMessage({ type: "navigate", url: target }));
    return;
  }
  const win = (await open.focus().catch(() => null)) || open;
  if (win.url === target) return;
  await win.navigate(target).catch(() => win.postMessage({ type: "navigate", url: target }));
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET" || request.mode !== "navigate") return;
  if (new URL(request.url).pathname.startsWith("/api")) return;
  event.respondWith(
    fetch(request).catch(() => caches.match(OFFLINE_URL))
  );
});
