const CACHE_NAME = "qlct-tanphuoc-v8";

// Các file nội bộ bắt buộc phải cache thành công khi cài đặt SW
const APP_SHELL_ASSETS = [
  "./",
  "./index.html",
  "./manifest.json"
];

// Các thư viện CDN (chấp nhận cả phản hồi chuyển hướng hoặc opaque response)
const CDN_ASSETS = [
  "https://cdn.tailwindcss.com",
  "https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.min.js",
  "https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js",
  "https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js",
  "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth-compat.js",
  "https://www.gstatic.com/firebasejs/10.12.2/firebase-database-compat.js"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      // 1. Cache chắc chắn bộ khung ứng dụng nội bộ
      await Promise.allSettled(
        APP_SHELL_ASSETS.map((url) =>
          cache.add(new Request(url, { cache: "reload" })).catch((err) =>
            console.warn("Lỗi cache app shell:", url, err)
          )
        )
      );

      // 2. Cache các file thư viện CDN (kể cả khi CDN redirect như tailwindcss)
      await Promise.allSettled(
        CDN_ASSETS.map(async (url) => {
          try {
            const response = await fetch(url, { mode: "cors" });
            if (response && response.ok) {
              await cache.put(url, response.clone());
            }
          } catch (err) {
            // Fallback sang no-cors nếu CDN chặn CORS
            try {
              const opaqueRes = await fetch(url, { mode: "no-cors" });
              if (opaqueRes) await cache.put(url, opaqueRes);
            } catch (e) {
              console.warn("Không thể cache CDN:", url, e);
            }
          }
        })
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
  const req = event.request;
  const url = req.url;

  // Bỏ qua các request không phải GET hoặc các kết nối API/Auth/Realtime Database của Firebase
  if (
    req.method !== "GET" ||
    url.includes("firebasedatabase.app") ||
    url.includes("firebaseio.com") ||
    url.includes("firestore.googleapis.com") ||
    url.includes("identitytoolkit.googleapis.com") ||
    url.includes("securetoken.googleapis.com") ||
    url.includes("googleapis.com/identitytoolkit")
  ) {
    return;
  }

  // 1. Khi mở app hoặc tải lại trang (Navigation request): Ưu tiên mạng, mất mạng trả về index.html
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((networkRes) => {
          if (networkRes && networkRes.ok) {
            const copy = networkRes.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put("./index.html", copy));
          }
          return networkRes;
        })
        .catch(async () => {
          const cachedIndex =
            (await caches.match("./index.html", { ignoreSearch: true })) ||
            (await caches.match("./", { ignoreSearch: true }));
          return cachedIndex || new Response("Ứng dụng chưa được lưu bộ nhớ đệm offline.", {
            status: 503,
            headers: { "Content-Type": "text/plain; charset=utf-8" }
          });
        })
    );
    return;
  }

  // 2. Với các thư viện CDN tĩnh (Tailwind, Chart.js, XLSX, Firebase SDK, Google Fonts): Cache-First
  if (
    url.startsWith("https://cdn.tailwindcss.com") ||
    url.startsWith("https://cdn.jsdelivr.net") ||
    url.startsWith("https://www.gstatic.com/firebasejs") ||
    url.startsWith("https://fonts.googleapis.com") ||
    url.startsWith("https://fonts.gstatic.com")
  ) {
    event.respondWith(
      caches.match(req, { ignoreSearch: true }).then((cachedRes) => {
        if (cachedRes) return cachedRes;
        return fetch(req).then((networkRes) => {
          if (networkRes && (networkRes.ok || networkRes.type === "opaque")) {
            const copy = networkRes.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
          }
          return networkRes;
        });
      })
    );
    return;
  }

  // 3. Các file tài nguyên nội bộ khác: Network-First kèm fallback Cache
  event.respondWith(
    fetch(req)
      .then((networkRes) => {
        if (networkRes && networkRes.ok) {
          const copy = networkRes.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
        }
        return networkRes;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }))
  );
});
