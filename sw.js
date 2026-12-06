const CACHE_NAME = "qlct-tanphuoc-v10.1";

const CORE_CDN_ASSETS = [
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

async function toCleanResponse(res) {
  if (!res || !res.redirected) return res;
  const body = await res.clone().arrayBuffer();
  return new Response(body, {
    status: res.status,
    statusText: res.statusText,
    headers: res.headers
  });
}

function fetchWithTimeout(request, timeoutMs = 2500) {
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

async function cacheShellHtml(cache) {
  const candidates = ["./", "./index.html"];
  for (const url of candidates) {
    try {
      const res = await fetch(url, { cache: "no-cache" });
      if (res && res.ok) {
        const clean = await toCleanResponse(res);
        await cache.put("./", clean.clone());
        await cache.put("./index.html", clean);
        return;
      }
    } catch (e) {}
  }
}

async function cacheAssetSafely(cache, url) {
  try {
    const res = await fetch(url);
    if (res && res.ok) {
      await cache.put(url, res);
      return;
    }
  } catch (e) {}
  try {
    const opaqueRes = await fetch(url, { mode: "no-cors" });
    if (opaqueRes) {
      await cache.put(url, opaqueRes);
    }
  } catch (e) {
    console.warn("Skip cache:", url, e);
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await cacheShellHtml(cache);
      await Promise.allSettled([
        cacheAssetSafely(cache, "./manifest.json"),
        cacheAssetSafely(cache, "./icon.svg"),
        ...CORE_CDN_ASSETS.map((url) => cacheAssetSafely(cache, url))
      ]);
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

  // 1. Điều hướng trang (HTML): Network-first có timeout ngắn + fallback không redirect về ./ hoặc ./index.html
  if (event.request.mode === "navigate") {
    event.respondWith(
      fetchWithTimeout(event.request, 2500)
        .then(async (networkResponse) => {
          if (networkResponse && networkResponse.ok) {
            const clean = await toCleanResponse(networkResponse);
            const cache = await caches.open(CACHE_NAME);
            cache.put("./", clean.clone());
            cache.put("./index.html", clean.clone());
            if (!networkResponse.redirected) {
              cache.put(event.request, clean.clone());
            }
            return clean;
          }
          return networkResponse;
        })
        .catch(async () => {
          const matched =
            (await caches.match(event.request, { ignoreSearch: true })) ||
            (await caches.match("./")) ||
            (await caches.match("./index.html"));
          return matched ? toCleanResponse(matched) : Response.error();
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
    fetchWithTimeout(event.request, 2500)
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
