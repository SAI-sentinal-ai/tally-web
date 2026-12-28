// Offline support for the web app. Built files have hashed names and never
// change, so they're served from the cache; the page itself is fetched fresh when possible,
// which is how a new version arrives. Sync requests go to Supabase and aren't touched.
const CACHE = "tally-v2";

// The first page loads before the worker controls it. Cache its versioned files
// now so a home-screen launch can work offline after a single online visit.
async function installApp() {
  const cache = await caches.open(CACHE);
  const page = await fetch("./", { cache: "reload" });
  if (!page.ok) throw new Error("Could not load Tally");
  const html = await page.clone().text();
  const files = new Set(["apple-touch-icon.png"]);
  const local = /(?:src|href)=["'](\.\/(?:assets\/[\w.-]+\.(?:js|css)|manifest\.webmanifest)(?:\?[^"']*)?)["']/g;
  for (const [, path] of html.matchAll(local)) files.add(path);
  await cache.addAll([...files]);
  await cache.put("./", page);
  await self.skipWaiting();
}

self.addEventListener("install", (e) => {
  e.waitUntil(installApp());
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => /^tally-v[0-9]+$/.test(k) && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

async function pageFirst(request) {
  const cache = await caches.open(CACHE);
  try {
    const fresh = await Promise.race([
      fetch(request),
      new Promise((_, reject) => setTimeout(() => reject(new Error("slow")), 3000)),
    ]);
    if (fresh.ok) cache.put("./", fresh.clone());
    return fresh;
  } catch {
    return (await cache.match("./")) ?? fetch(request);
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok) cache.put(request, res.clone());
  return res;
}

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  const home = new URL(self.registration.scope);
  const isHome = url.pathname === home.pathname || url.pathname === home.pathname + "index.html";
  if (e.request.mode === "navigate") {
    if (isHome) e.respondWith(pageFirst(e.request));
    return;
  }
  if (!url.pathname.startsWith(home.pathname) || url.pathname.startsWith(home.pathname + "source/")) return;
  e.respondWith(cacheFirst(e.request));
});
