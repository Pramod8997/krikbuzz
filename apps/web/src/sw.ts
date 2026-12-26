interface PrecacheEntry {
  url: string;
  revision: string | null;
}

interface SwExtendableEvent extends Event {
  waitUntil(promise: Promise<unknown>): void;
}

interface SwFetchEvent extends SwExtendableEvent {
  request: Request;
  respondWith(res: Promise<Response> | Response): void;
}

interface SwPushEvent extends SwExtendableEvent {
  data?: { json(): Record<string, string> };
}

interface SwNotificationEvent extends SwExtendableEvent {
  notification: Notification & { data?: { url?: string } };
}

interface SwGlobal {
  __WB_MANIFEST?: PrecacheEntry[];
  skipWaiting(): Promise<void>;
  clients: {
    claim(): Promise<void>;
    matchAll(opts?: { type?: string; includeUncontrolled?: boolean }): Promise<
      Array<{ focus(): Promise<void>; navigate(url: string): Promise<unknown> }>
    >;
    openWindow(url: string): Promise<unknown>;
  };
  registration: ServiceWorkerRegistration;
  addEventListener(type: "install" | "activate", listener: (e: SwExtendableEvent) => void): void;
  addEventListener(type: "fetch", listener: (e: SwFetchEvent) => void): void;
  addEventListener(type: "push", listener: (e: SwPushEvent) => void): void;
  addEventListener(type: "notificationclick", listener: (e: SwNotificationEvent) => void): void;
}

const sw = globalThis as unknown as SwGlobal;
const CACHE_NAME = "krikbuzz-shell-v2";
const WB_MANIFEST = (self as unknown as SwGlobal).__WB_MANIFEST || [];
const PRECACHE_URLS = Array.from(
  new Set(["/", "/index.html", "/icon.svg", ...WB_MANIFEST.map((e) => e.url)])
).filter((u) => !u.startsWith("/api") && !u.startsWith("/ws"));

sw.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => sw.skipWaiting())
  );
});

sw.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => sw.clients.claim())
  );
});

sw.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  // Strictly exclude /api and /ws from Service Worker HTTP caching
  if (
    url.origin !== location.origin ||
    url.pathname.startsWith("/api") ||
    url.pathname.startsWith("/ws")
  ) {
    return;
  }

  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          void caches.open(CACHE_NAME).then((c) => c.put("/index.html", copy));
          return res;
        })
        .catch(async () => (await caches.match("/index.html")) || Response.error())
    );
    return;
  }

  event.respondWith(
    caches.match(req).then(
      (cached) =>
        cached ||
        fetch(req).then((res) => {
          if (res.ok) {
            const copy = res.clone();
            void caches.open(CACHE_NAME).then((c) => c.put(req, copy));
          }
          return res;
        })
    )
  );
});

// Web Push Wicket Notifications (plain crisp copy, zero Unicode emojis)
sw.addEventListener("push", (event) => {
  const data = event.data ? event.data.json() : {};
  const title = data.title || "WICKET";
  const options: NotificationOptions = {
    body: data.body || "A wicket just fell in the live match.",
    icon: "/icon.svg",
    badge: "/icon.svg",
    tag: data.tag || "krikbuzz-wicket",
    data: { url: data.url || "/" },
  };
  event.waitUntil(sw.registration.showNotification(title, options));
});

sw.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = event.notification.data?.url || "/";
  event.waitUntil(
    sw.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ("focus" in client) {
          void client.navigate(targetUrl);
          return client.focus();
        }
      }
      return sw.clients.openWindow(targetUrl);
    })
  );
});
