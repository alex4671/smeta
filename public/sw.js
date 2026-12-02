/*
 * The app-shell service worker.
 *
 * What it caches: hashed build assets, the manifest, icons and the HTML of a
 * visited same-origin page. What it never caches: anything under /api/, the
 * public share pages, and estimate PDFs — those are private or generated per
 * request and must come from the server or fail loudly.
 *
 * The editor's actual unsaved state lives in IndexedDB, not here.
 */
const VERSION = "v1";
const SHELL_CACHE = "smeta-shell-" + VERSION;
const PAGE_CACHE = "smeta-pages-" + VERSION;
const PAGE_CACHE_LIMIT = 20;

const SHELL_URLS = [
  "/manifest.json",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/favicon.ico",
];

function offlineDocument() {
  return new Response(
    '<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Нет сети — Смета</title><body style="font-family:system-ui;padding:2rem"><h1>Нет сети</h1><p>Откройте смету, когда связь вернётся. Несохранённые правки остались на устройстве.</p></body></html>',
    {
      status: 503,
      headers: { "Content-Type": "text/html; charset=utf-8" },
    },
  );
}

function isPrivatePath(pathname) {
  return (
    pathname.startsWith("/api/") ||
    pathname.startsWith("/s/") ||
    pathname.endsWith("/pdf") ||
    pathname.endsWith(".pdf")
  );
}

function isAssetPath(pathname) {
  return (
    pathname.startsWith("/assets/") ||
    pathname.startsWith("/icons/") ||
    pathname === "/manifest.json" ||
    pathname === "/favicon.ico"
  );
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) =>
        Promise.allSettled(SHELL_URLS.map((url) => cache.add(url))),
      )
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== SHELL_CACHE && key !== PAGE_CACHE)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

async function cacheFirst(request) {
  const cached = await caches.match(request);

  if (cached) return cached;

  const response = await fetch(request);

  if (response.ok && !isPrivatePath(new URL(request.url).pathname)) {
    // Cache in the background: a navigation must not wait for a disk write.
    void caches
      .open(SHELL_CACHE)
      .then((cache) => cache.put(request, response.clone()))
      .catch(() => {});
  }

  return response;
}

async function networkFirstDocument(request) {
  const pageCache = await caches.open(PAGE_CACHE);

  try {
    const response = await fetch(request);

    if (response.ok && !isPrivatePath(new URL(request.url).pathname)) {
      // Never hold the navigation on the cache write.
      void pageCache
        .put(request, response.clone())
        .then(() => pageCache.keys())
        .then((keys) => {
          if (keys.length <= PAGE_CACHE_LIMIT) return;

          return pageCache.delete(keys[0]);
        })
        .catch(() => {});
    }

    return response;
  } catch {
    const cached =
      (await pageCache.match(request, { ignoreSearch: true })) ||
      (await caches.match(request, { ignoreSearch: true }));

    if (cached) return cached;

    return offlineDocument();
  }
}

self.addEventListener("fetch", (event) => {
  const request = event.request;

  if (request.method !== "GET") return;

  const url = new URL(request.url);

  if (url.origin !== self.location.origin) return;

  if (isPrivatePath(url.pathname)) return;

  if (request.mode === "navigate") {
    event.respondWith(networkFirstDocument(request));
    return;
  }

  if (isAssetPath(url.pathname)) {
    event.respondWith(cacheFirst(request));
  }
});
