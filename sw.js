const CACHE_NAME = "qlct-tanphuoc-v9.1";

const CORE_ASSETS = [
  "./",
  "./index.html",
  "./manifest.json",
  "./icon.svg",
  "https://cdn.tailwindcss.com/3.4.17",
  "https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.min.js",
  "https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js",
  "https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js",
  "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth-compat.js",
  "https://www.gstatic.com/firebasejs/10.12.2/firebase-database-compat.js"
];

const CACHE_FIRST_HOSTS = [
  "cdn.tailwindcss.com",
  "cdn.jsdelivr.net",
  "www.gstatic.com",
  "fonts.googleapis.com",
  "fonts.gstatic.com"
];

function isBypassedApiUrl(url) {
  return (
    url.includes("firebasedatabase.app") ||
    url.includes("firebaseio.com") ||
    url.includes("firestore.googleapis.com") ||
    url.includes("identitytoolkit.googleapis.com") ||
    url.includes("securetoken.googleapis.com") ||
    url.includes("googleapis.com/identitytoolkit")
  );
}

function isCacheFirstAsset(url) {
  try {
    const parsed = new URL(url);
    return CACHE_FIRST_HOSTS.some((host) => parsed.hostname === host || parsed.hostname.endsWith("." + host));
  } catch (e) {
    return false;
  }
}

function fetchWithTimeout(request, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Network timeout")), timeoutMs);
    fetch(request)
      .then((res) => {
        clearTimeout(timer);
        resolve(res);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return Promise.allSettled(
        CORE_ASSETS.map((url) =>
          cache.add(url).catch((err) => console.warn("Skip cache:", url, err))
        )
      );
    })
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const url = event.request.url;

  if (event.request.method !== "GET" || isBypassedApiUrl(url)) {
    return;
  }

  // 1. Điều hướng trang (HTML): Network-first có timeout ngắn + fallback về index.html trong cache
  if (event.request.mode === "navigate") {
    event.respondWith(
      fetchWithTimeout(event.request, 3000)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.ok) {
            const cloneForReq = networkResponse.clone();
            const cloneForIndex = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => {
              cache.put(event.request, cloneForReq);
              cache.put("./index.html", cloneForIndex);
            });
          }
          return networkResponse;
        })
        .catch(async () => {
          return (
            (await caches.match(event.request, { ignoreSearch: true })) ||
            (await caches.match("./index.html")) ||
            (await caches.match("./"))
          );
        })
    );
    return;
  }

  // 2. Thư viện CDN & font: Cache-first (mở tức thì khi offline), cập nhật ngầm nếu có mạng
  if (isCacheFirstAsset(url)) {
    event.respondWith(
      caches.match(event.request).then((cached) => {
        const networkFetch = fetch(event.request)
          .then((networkResponse) => {
            if (networkResponse && (networkResponse.ok || networkResponse.type === "opaque")) {
              const clone = networkResponse.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
            }
            return networkResponse;
          })
          .catch(() => null);

        if (cached) {
          return cached;
        }
        return networkFetch.then((res) => res || Response.error());
      })
    );
    return;
  }

  // 3. Các tài nguyên nội bộ khác (manifest.json, icon.svg...): Network-first fallback về cache
  event.respondWith(
    fetchWithTimeout(event.request, 3000)
      .then((networkResponse) => {
        if (networkResponse && (networkResponse.ok || networkResponse.type === "opaque")) {
          const clone = networkResponse.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
        }
        return networkResponse;
      })
      .catch(async () => {
        const cached = await caches.match(event.request, { ignoreSearch: true });
        return cached || Response.error();
      })
  );
});
