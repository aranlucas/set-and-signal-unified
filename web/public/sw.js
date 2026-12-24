/* Runtime service worker: Web Push plus cache-first exercise media and network-first app assets. */
/* oxlint-disable promise/no-nesting, typescript/no-unsafe-argument, typescript/no-unsafe-assignment, typescript/no-unsafe-call, typescript/no-unsafe-member-access, typescript/no-unsafe-return -- served as written, outside any tsconfig, so worker globals have no types here */
const CACHE = "set-and-signal-rt-v1";

// Holds the note useWorkoutTimer.ts leaves about the set after the current rest.
const REST_CACHE = "set-and-signal-rest";

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((cacheNames) => {
        const deletions = [];

        for (const cacheName of cacheNames) {
          if (cacheName !== CACHE && cacheName !== REST_CACHE) {
            deletions.push(caches.delete(cacheName));
          }
        }

        return Promise.all(deletions);
      })
      .then(() => self.clients.claim()),
  );
});

// The next set, if this device is the one resting: the note has to belong to a
// rest that ends about now, and is used once.
async function nextSetBody() {
  try {
    const cache = await caches.open(REST_CACHE);
    const response = await cache.match("/next-set");
    const { endsAt, until, body } = await response.json();

    if (Date.now() < endsAt - 5_000 || Date.now() > until) {
      return "";
    }

    await cache.delete("/next-set");

    return body;
  } catch {
    return "";
  }
}

async function show(notification) {
  const nextSet = notification.tag === "rest-timer" ? await nextSetBody() : "";

  await self.registration.showNotification(notification.title || "Set & Signal", {
    body: nextSet || notification.body || "",
    icon: "icon-512.png",
    badge: "icon-180.png",
    tag: notification.tag || "set-and-signal",
    renotify: true,
  });
}

self.addEventListener("push", (event) => {
  let notification = {};

  try {
    notification = event.data ? event.data.json() : {};
  } catch {
    notification = { body: event.data?.text() || "" };
  }

  event.waitUntil(show(notification));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: "window" }).then((windowClients) => {
      const appWindow = windowClients.find((client) => "focus" in client);

      return appWindow ? appWindow.focus() : self.clients.openWindow("./");
    }),
  );
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);

  if (event.request.method !== "GET" || url.origin !== location.origin) {
    return;
  }

  // Never cache auth/data.
  if (url.pathname.startsWith("/api/")) {
    return;
  }

  const isMedia = url.pathname.includes("/img/") || url.pathname.includes("/gif/");

  if (isMedia) {
    event.respondWith(
      caches.open(CACHE).then((cache) =>
        cache.match(event.request).then(
          (cachedResponse) =>
            cachedResponse ||
            fetch(event.request).then((response) => {
              return response.ok
                ? cache.put(event.request, response.clone()).then(() => response)
                : response;
            }),
        ),
      ),
    );
  } else {
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          return response.ok
            ? caches
                .open(CACHE)
                .then((cache) => cache.put(event.request, response.clone()))
                .then(() => response)
            : response;
        })
        .catch(() =>
          caches.match(event.request).then((cachedResponse) => cachedResponse || caches.match("/")),
        ),
    );
  }
});
