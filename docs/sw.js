/* Ultra Quran service worker: app shell offline, data refreshed in the background,
   Mushaf pages and fonts cached after first view. Audio is not intercepted
   (offline audio is read from the "uq-audio" cache by the page itself). */
importScripts("offline-audio.js?v=106");
const VERSION = "uq-shell-112";
// V87 carries CSS, boot catalogue and application code inside index.html.
const SHELL = ["index.html"];
const OPTIONAL_SHELL = [
  "manifest.webmanifest", "data/meta.json", "data/reciters.json", "prayer-reminders.json", "adhan/banna.mp3", "adhan/abdelbaset.mp3", "adhan/minshawi.mp3", "adhan/mustafa.mp3",
  "adel-elhadary.webp", "img/lattice.svg", "img/royal-quran.webp", "img/royal-mosque.webp", "img/royal-radio.webp", "img/royal-beads.webp", "fonts/Cairo-SemiBold.ttf", "img/star.svg",
  "icons/royal-icon-192.png?v=3", "icons/royal-icon-512.png?v=3", "icons/royal-apple-touch-icon.png?v=3", "icons/royal-maskable-512.png?v=3", "data/radios.json", "data/adhan.json", "data/enigma2-v1.json", "dedication-recitation.m4a",
];

function within(promise, ms) {
  let timer;
  return Promise.race([promise, new Promise((resolve) => { timer = setTimeout(resolve, ms); })])
    .finally(() => clearTimeout(timer));
}

self.addEventListener("install", (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(VERSION);
    await cache.addAll(SHELL.map((url) => new Request(url, { cache: "reload" })));
    // Only light visual assets in the install path; audio and larger data are cached on use.
    const optional = new AbortController();
    const light=OPTIONAL_SHELL.filter(url=>!url.startsWith("adhan/")&&!url.startsWith("data/"));
    await within(Promise.allSettled(light.map(url=>cache.add(new Request(url,{cache:"reload",signal:optional.signal})))),1200);
    optional.abort();
    // Activate naturally once old clients close; never interrupt an active reader/download.
  })());
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) =>
    Promise.all(keys.filter(key=>/^uq-shell-\d+$/.test(key)&&Number(key.split("-").pop())<84).map(key=>caches.delete(key))))
    .then(() => self.clients.claim()));
});

const PAGE_HOSTS = ["cdn.jsdelivr.net", "raw.githubusercontent.com", "files.quran.app", "api.alquran.cloud"];

async function cacheFirst(req, name) {
  const c = await caches.open(name);
  const hit = await c.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok || res.type === "opaque") c.put(req, res.clone());
  return res;
}
// Give a slow network a short head start before serving the cached copy.
async function networkFirst(req, name, key = req) {
  const cacheKey = typeof key === "string" ? new URL(key, self.registration.scope).href : key;
  const controller = new AbortController();
  const network = fetch(req, { cache: "no-cache", signal: controller.signal }).then((res) => {
    if (res.ok) {
      const copy = res.clone();
      caches.open(name).then((c) => c.put(cacheKey, copy)).catch(() => {});
    }
    return res;
  }).catch(() => null);
  const cached = caches.open(name).then((c) => c.match(cacheKey)).then((hit) =>
    hit || (name !== VERSION ? caches.open(VERSION).then((c) => c.match(cacheKey)) : undefined)).catch(() => undefined);
  const fresh = await within(network, 3800);
  if (fresh?.ok) return fresh;
  const fallback = await within(cached, 1000);
  if (fallback) {
    if (!fresh) controller.abort();
    return fallback;
  }
  const result = fresh || await within(network, 4000);
  if (!result) controller.abort();
  return result || Response.error();
}

async function versionedAsset(req) {
  const cached = await within(caches.match(req, { cacheName: VERSION }).then(hit=>hit||caches.match(req)).catch(() => undefined), 1200);
  return cached || networkFirst(req, VERSION);
}
async function staleWhileRevalidate(req, name) {
  const c = await caches.open(name);
  const hit = await c.match(req);
  if (hit && self.navigator.onLine === false) return hit;
  const net = fetch(req).then((res) => { if (res.ok) c.put(req, res.clone()); return res; }).catch(() => hit);
  return hit || net;
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if(req.method==="GET"&&url.origin===location.origin&&url.pathname.endsWith("/__uq_audio_v86__/")){
    e.respondWith(UQAudio.serve(req).catch(()=>new Response(null,{status:503})));return;
  }
  // One small local tribute clip: handle its cached byte ranges without touching the download engine.
  if (req.method === "GET" && url.href === new URL("dedication-recitation.m4a",self.registration.scope).href) {
    e.respondWith((async()=>{
      const cache = await caches.open(VERSION);
      const full = await cache.match(url.href) || await caches.match(url.href);
      if (!full) {
        const res = await fetch(req);
        if (res.ok && res.status === 200 && !req.headers.has("range")) cache.put(url.href,res.clone()).catch(()=>{});
        return res;
      }
      if (!req.headers.has("range")) return full;
      const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get("range"));
      if (!m || (!m[1] && !m[2])) return fetch(req);
      const bytes = await full.arrayBuffer(), total=bytes.byteLength;
      const start = m[1] ? Number(m[1]) : Math.max(0,total-Number(m[2]));
      const end = m[1] && m[2] ? Math.min(total-1,Number(m[2])) : total-1;
      if (!Number.isFinite(start) || start>=total || end<start) return new Response(null,{status:416,headers:{"Content-Range":"bytes */"+total}});
      return new Response(bytes.slice(start,end+1),{status:206,headers:{"Content-Type":"audio/mp4","Accept-Ranges":"bytes","Content-Length":String(end-start+1),"Content-Range":`bytes ${start}-${end}/${total}`}});
    })().catch(()=>fetch(req)));return;
  }
  if (req.method !== "GET" || req.headers.has("range")) return;
  if (url.pathname.endsWith(".apk") || url.pathname.endsWith(".exe") || url.pathname.endsWith("/app/version.json")) return;
  if (url.host==="cdn.jsdelivr.net" && /^\/gh\/spa5k\/tafsir_api@v1\.4\.1\/tafsir\/(ar-tafsir-as-saadi|ar-tafsir-al-jalalayn)\/\d+\.json$/.test(url.pathname)) return e.respondWith(cacheFirst(req,"uq-tafsir-v141"));
  if (url.pathname.includes("/__offline_audio/")) return;
  if (url.origin === location.origin) {
    if (/\/data\/(meta|reciters)\.json$/.test(url.pathname)){
      e.respondWith((async()=>{const c=await caches.open(VERSION);const hit=await c.match(req);return hit||networkFirst(req,"uq-data");})());return;
    }
    if (url.pathname.includes("/data/")) return e.respondWith(staleWhileRevalidate(req, "uq-data"));
    if (url.pathname.includes("/img/p/")) return e.respondWith(cacheFirst(req, "uq-img"));
    if (req.mode === "navigate") {
      return e.respondWith((async()=>{
        const c=await caches.open(VERSION),key=new URL("index.html",self.registration.scope).href;
        const shell=await c.match(key);
        if(url.searchParams.has("retry")){
          // An explicit recovery must actually try the server, not return the same cached HTML.
          const controller=new AbortController();
          const fresh=await within(fetch(req,{cache:"reload",signal:controller.signal}).catch(()=>null),3500);
          if(fresh?.ok)return fresh;
          controller.abort();
        }
        return shell||networkFirst(req,VERSION,key);
      })());
    }
    if (/\.(js|css)$/.test(url.pathname) && url.searchParams.has("v")) {
      return e.respondWith(versionedAsset(req));
    }
    if (/\.(js|css|html|webmanifest)$/.test(url.pathname)) return e.respondWith(networkFirst(req, VERSION));
    return e.respondWith(staleWhileRevalidate(req, VERSION));
  }
  if (url.host === "fonts.googleapis.com" || url.host === "fonts.gstatic.com") return e.respondWith(cacheFirst(req, "uq-fonts"));
  // المصحف التفاعلي: page fonts never change; word timings rarely do
  if (url.host === "static.qurancdn.com" && url.pathname.includes("/fonts/quran/")) return e.respondWith(cacheFirst(req, "uq-pages"));
  if (url.host === "api.quran.com" && url.pathname.includes("/chapter_recitations/")) return e.respondWith(staleWhileRevalidate(req, "uq-data"));
  if (PAGE_HOSTS.includes(url.host) && /\.(png|jpg)$|\/v1\/page\//.test(url.pathname)) return e.respondWith(cacheFirst(req, "uq-pages"));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const candidate = e.notification.data?.route;
  const route = typeof candidate === "string" && /^#\/prayer(?:\/|$)/.test(candidate) ? candidate : "";
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
    const client = list.find((c) => c.url.startsWith(self.registration.scope));
    if (client) {
      if (route) client.postMessage({ reminderRoute: route });
      return client.focus();
    }
    return self.clients.openWindow("./" + (route || "#/prayer"));
  }));
});

self.addEventListener("message",e=>{if(e.data?.type==="uq-audio-ready")e.ports[0]?.postMessage("uq-audio-v86");});
