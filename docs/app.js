/* Ultra Quran — web edition. Plain JS, no build step. */
(() => {
"use strict";

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const ic = (n) => `<svg class="icon" aria-hidden="true"><use href="#i-${n}"/></svg>`;
const AR = new Intl.NumberFormat("ar-EG-u-nu-latn");
const n2a = (n) => AR.format(n);

/* ---------------- Android app bridge ---------------- */
const NATIVE = window.UltraQuranNative || null;
const ANDROID_ADHAN_MODE = typeof NATIVE?.shortAdhanEnabled === "function";
const ANDROID_NAMED_ADHAN = typeof NATIVE?.shortAdhanVoice === "function";
const ANDROID_LEGACY_ADHAN = ANDROID_ADHAN_MODE && !ANDROID_NAMED_ADHAN;
const ANDROID_REMINDERS = typeof NATIVE?.reminderSettings === "function";
const IS_ANDROID = /android/i.test(navigator.userAgent);
const IS_IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const IS_PHONE = IS_ANDROID || IS_IOS || matchMedia("(pointer: coarse)").matches;
const APK_URL = "app/UltraQuran.apk";
const IS_WINDOWS = /Windows NT/i.test(navigator.userAgent) && !IS_PHONE;
const DESKTOP = !!(window.UltraQuranNative && window.UltraQuranNative.desktop);   // the Windows program
const WIN_URL = "https://github.com/K3bOra/UltraQuran/releases/download/windows/UltraQuran-Setup.exe";
if (NATIVE) document.documentElement.classList.add("in-app");
// the desktop rail offers the Windows program to Windows visitors (the Android app to the others)
if (!NATIVE && /Windows NT/i.test(navigator.userAgent)) {
  const ra = document.querySelector(".rail-app");
  if (ra) {
    ra.href = "https://github.com/K3bOra/UltraQuran/releases/download/windows/UltraQuran-Setup.exe";
    ra.removeAttribute("download");
    ra.querySelector("span").innerHTML = "برنامج الكمبيوتر<small>الأذان بكارت فخم · مجاناً</small>";
  }
}
let nativeSig = "", nativeLastPos = 0;
function nativePlayback(t, playing, forcePos = false) {
  if (!NATIVE) return;
  try {
    if (t?.adhan) t = null;
    const ready = t && P.source === t && A.readyState >= 1;
    const posMs = ready && !t.live && Number.isFinite(A.currentTime) ? Math.max(0, Math.round(A.currentTime * 1000)) : -1;
    const durMs = ready && !t.live && Number.isFinite(A.duration) && A.duration > 0 ? Math.round(A.duration * 1000) : -1;
    let art = "";
    if (t?.img) { const u = new URL(t.img, location.href); if (u.origin === location.origin && u.pathname.startsWith(new URL("img/", location.href).pathname)) art = u.href; }
    const rate = t?.live ? 1 : A.playbackRate || 1;
    const sig = t ? [t.u, playing, durMs, rate, art].join("|") : "none";
    if (sig === nativeSig && !forcePos) return;
    if (typeof NATIVE.playbackStateEx === "function") {
      NATIVE.playbackStateEx(t?.t || "", t?.s || "", art, posMs, durMs, rate, !!playing && !!t, !!t);
    } else {
      NATIVE.playbackState(t?.t || "", t?.s || "", !!playing && !!t, !!t);
    }
    nativeSig = sig; nativeLastPos = Date.now();
  } catch {}
}
window.__nativeCmd = (c) => {
  if (typeof c === "string" && c.startsWith("seek:")) {
    const ms = Number(c.slice(5));
    if (isFinite(ms) && isFinite(A.duration) && A.duration > 0) {
      A.currentTime = Math.max(0, Math.min(A.duration, ms / 1000));
      nativePlayback(cur(), !A.paused, true);
    }
    return;
  }
  if (c === "play") { if (cur() && A.paused) A.play().catch(() => {}); }
  else if (c === "pause") { if (!A.paused) A.pause(); }
  else if (c === "toggle") toggle();
  else if (c === "next") next();
  else if (c === "prev") prev();
  else if (c === "stop") closePlayer();
};

/* ---------------- storage ---------------- */
const KEY = "uq.v1";
const S = Object.assign(
  { fav: [], saved: {}, last: null, riwaya: "hafs", page: 1, mode: "img", tafsir: true, quizBest: 0 },
  (() => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } })()
);
let saveT = 0, saveFailure106 = false;
function save(now) {
  clearTimeout(saveT);
  const w = () => {
    try { localStorage.setItem(KEY, JSON.stringify(S)); saveFailure106=false; }
    catch { if(!saveFailure106){saveFailure106=true; if(document.querySelector("#view"))toast("تعذر حفظ الإعدادات الجديدة. افحص مساحة التخزين وخذ نسخة احتياطية.",5000);} }
  };
  now ? w() : (saveT = setTimeout(w, 400));
}

/* ---------------- offline audio ---------------- */
const AUDIO_CACHE = "uq-audio";
const AUDIO_INDEX = "uq-audio-index";
const TRACK_HEADER = "X-UQ-Track";
const offlineTracks = new Map();
const offlineJobs = new Map();
const nativeTracks = new Map();
const selectedOffline = new Set();
const NATIVE_OFFLINE = typeof NATIVE?.offlineDownloadsSupported === "function";
let webDownloads = 0;
let offlineReady = false, offlineLoadedAt = 0, webWorkerReady = false;
let nativeSignature = "", downloadsUIFrame = 0;
const WEB_CONCURRENCY = 1; // bounded memory; a batch is a durable queue

let savedTerm = "";
const downloadPrefs = () => (S.downloadPrefs ||= {wifi:false, after:0, paused:false});
const nativeWifiCapable = () => typeof NATIVE?.wifiDownloadsSupported === "function" && NATIVE.wifiDownloadsSupported()===true;
function wifiKnown(){const type=navigator.connection?.type;return type==="wifi"||type==="ethernet";}
function downloadHold(){
  const p=downloadPrefs();
  if(navigator.onLine===false)return "في انتظار الإنترنت";
  if(p.paused)return "التحميلات متوقفة مؤقتاً";
  if(Number(p.after)>Date.now())return "التحميلات مجدولة";
  if(p.wifi&&!wifiKnown())return "في انتظار شبكة Wi-Fi مؤكدة";
  return "";
}
let downloadWake=0;
function scheduleDownloadWake(){
  clearTimeout(downloadWake);
  const ms=Number(downloadPrefs().after)-Date.now();
  if(ms>0)downloadWake=setTimeout(runWebDownloads, Math.min(ms+100,2147483647));
}
navigator.connection?.addEventListener?.("change",()=>{if(downloadHold()){for(const job of offlineJobs.values())if(!job.native&&job.state==="active"){job.userHold=true;job.controller?.abort();}}updateDownloadUI();runWebDownloads();});


function nativeOffline(action, payload = null) {
  if (!NATIVE_OFFLINE) return null;
  try { return JSON.parse(window.prompt("uq-offline:" + action, JSON.stringify(payload)) || "null"); }
  catch { return null; }
}

function audioKey(t) {
  if (!t?.u || t.live || t.v) return "";
  try {
    const key = offlineKey(t.u);
    return /^https?:/.test(key) ? key : "";
  } catch { return ""; }
}

function cleanTrack(t) {
  const { __retry, __alt, ...track } = t;
  return track;
}

function collectNativeDownloads(rows) {
  if (!Array.isArray(rows)) return;
  const signature=JSON.stringify(rows);
  if (nativeSignature === signature) return;
  nativeSignature=signature;
  const previous = new Map(nativeTracks);
  nativeTracks.clear();
  for (const [key, track] of previous) {
    if (offlineTracks.get(key) === track) offlineTracks.delete(key);
  }
  const pendingKeys = new Set();
  for (const row of rows) {
    const key = audioKey(row.track);
    if (!key) continue;
    if (row.state === "saved") {
      const track = { ...row.track, size: row.size || 0, at: row.at, nativeId: row.id };
      nativeTracks.set(key, track);
      offlineTracks.set(key, track);
      if (offlineJobs.get(key)?.native) offlineJobs.delete(key);
    } else {
      pendingKeys.add(key);
      if (!offlineJobs.has(key) || offlineJobs.get(key).native) {
        offlineJobs.set(key, { track: row.track, native: true, state: row.state,
          progress: row.total > 0 ? Math.min(99, Math.floor(row.size / row.total * 100)) : null });
      }
    }
  }
  for (const [key, job] of offlineJobs) if (job.native && !pendingKeys.has(key)) offlineJobs.delete(key);
  const changed = previous.size !== nativeTracks.size || [...nativeTracks.keys()].some((key) => !previous.has(key));
  if (changed) offlineRevision++;
  updateDownloadUI();
  if (changed && $("#saved-audio")) redrawSavedAudio();
}

for (const t of Object.values(S.downloadPending || {})) {
  const key = audioKey(t);
  if (key) offlineJobs.set(key, { track: t, state: navigator.onLine === false ? "paused" : "queued" });
}
let offlineRevision = 0;

function offlineKey(url) {
  const key = new URL(url, location.href);
  key.hash = "";
  return key.href;
}

let offlineScan;
const offlineChangedDuringScan=new Set();
function offlineChanged(key){offlineRevision++;if(offlineScan)offlineChangedDuringScan.add(key);}
function refreshOfflineTracks(force = false) {
  if (offlineScan) return offlineScan;
  if (!force && offlineReady && Date.now()-offlineLoadedAt<30000) return Promise.resolve();
  offlineScan=scanOfflineTracks().finally(()=>{offlineScan=null;offlineReady=true;offlineLoadedAt=Date.now();});
  return offlineScan;
}
function storeOfflineDetails(index,key,track){return index.put(key,UQAudio.metadata(track));}
function rememberedTrack(key,legacy){
  const url=new URL(key);let title=url.pathname.split("/").pop();
  try{title=decodeURIComponent(title);}catch{}
  return {t:title||"مقطع محفوظ",s:url.hostname,at:0,size:0,...legacy.get(key),u:key};
}
async function scanOfflineTracks(){
  if(!("caches" in window))return;
  const revision=offlineRevision;
  try{
    const audio=await caches.open(AUDIO_CACHE),index=await caches.open(AUDIO_INDEX);
    const legacy=new Map();
    for(const track of [...(S.last?.q||[]),...S.fav,...Object.values(S.saved||{}),...historyItems().map(x=>x.track)]){
      const key=audioKey(track);if(key)legacy.set(key,track);
    }
    const [oldRequests,indexRequests]=await Promise.all([audio.keys(),index.keys()]);
    const oldKeys=new Set(oldRequests.map(r=>offlineKey(r.url))),entries=new Map();
    const chunkCacheExists=await caches.has(UQAudio.CHUNKS);
    const chunkKeys=chunkCacheExists?new Set((await (await caches.open(UQAudio.CHUNKS)).keys()).map(r=>r.url)):new Set();
    
    // Read small metadata only. Never load 100+ MB audio while opening saved.
    for(const request of indexRequests){
      const key=offlineKey(request.url);
      try{
        const hit=await index.match(request),track=hit&&await hit.json();
        if(UQAudio.valid(track)){
          let complete=true;
          for(let i=0;i<track.chunkCount;i++)if(!chunkKeys.has(UQAudio.chunkURL(track.chunkId,i))){complete=false;break;}
          if(complete)entries.set(key,{...track,u:key});
          else if(oldKeys.has(key))entries.set(key,rememberedTrack(key,legacy));
          else if(!offlineJobs.has(key))offlineJobs.set(key,{track,state:"failed",error:"ملف غير مكتمل — أعد التحميل"});
        }else if(oldKeys.has(key))entries.set(key,{...rememberedTrack(key,legacy),...track,u:key});
      }catch{}
    }
    for(const key of oldKeys)if(!entries.has(key))entries.set(key,rememberedTrack(key,legacy));
    if(revision===offlineRevision){
      offlineTracks.clear();for(const [key,t] of entries)offlineTracks.set(key,t);
    }else{
      for(const [key,t] of entries)if(!offlineTracks.has(key)&&!offlineChangedDuringScan.has(key))offlineTracks.set(key,t);
    }
    offlineChangedDuringScan.clear();
    for(const [key,t] of nativeTracks)offlineTracks.set(key,t);
    for(const [key,job] of offlineJobs)if(offlineTracks.has(key)&&!job.native&&job.state!=="active"){
      offlineJobs.delete(key);if(S.downloadPending)delete S.downloadPending[key];
    }
    // No automatic orphan deletion: partial transfers can be active in another tab.
    save(true);
  }catch(e){console.warn("Offline index unavailable:",e);}
}
async function checkWorker(){
  if(!navigator.serviceWorker?.controller)return false;
  const ch=new MessageChannel();
  return new Promise(resolve=>{
    const timer=setTimeout(()=>{ch.port1.close();resolve(false);},700);
    ch.port1.onmessage=e=>{clearTimeout(timer);ch.port1.close();resolve(e.data==="uq-audio-v86");};
    try{navigator.serviceWorker.controller.postMessage({type:"uq-audio-ready"},[ch.port2]);}
    catch{clearTimeout(timer);resolve(false);}
  });
}
async function prepareOfflineWorker(){webWorkerReady=await checkWorker();if(webWorkerReady)runWebDownloads();}

/* ---------------- data ---------------- */
const memo = new Map();
let websiteContent = { reciters: [], radios: [], libraries: {} };
const addedReciters = new Map();
const addedRecordings = new Map();

function mergePublishedAudio(path, value) {
  const reciter = /^data\/r\/(\d+)\.json$/.exec(path);
  const recordings = reciter && addedRecordings.get(+reciter[1]);
  if (recordings) return { ...value, recs: value.recs.concat(recordings) };
  if (path === "data/radios.json") {
    const urls = new Set(value.map((row) => row[1]));
    return value.concat(websiteContent.radios.filter((row) => !urls.has(row.url)).map((row) => [row.name, row.url]));
  }
  const section = /^data\/lib\/(\d+)\.json$/.exec(path);
  const items = section && websiteContent.libraries[section[1]];
  if (!Array.isArray(items) || !items.length) return value;
  if (Array.isArray(value.folders)) {
    return { ...value, folders: value.folders.concat({ title: "إضافات الموقع", items }) };
  }
  if (Array.isArray(value.items) && !value.questions) {
    const urls = new Set(value.items.map((item) => item.audio));
    return { ...value, items: value.items.concat(items.filter((item) => !urls.has(item.audio))) };
  }
  return value;
}

function getJSON(path, timeout = 10000) {
  const reciterFile = /^data\/r\/(\d+)\.json$/.exec(path);
  if (reciterFile && addedReciters.has(+reciterFile[1])) return Promise.resolve(addedReciters.get(+reciterFile[1]));
  if (path === "data/yt/dawla.json" || path === "data/lib/16.json") {
    return fetchJSON(path,timeout);
  }
  if (!memo.has(path)) {
    const request = fetchJSON(path, timeout)
      .then((value) => mergePublishedAudio(path, value))
      .catch((e) => { if (memo.get(path) === request) memo.delete(path); throw e; });
    memo.set(path, request);
  }
  return memo.get(path);
}
async function fetchJSON(path, timeout) {
  const controller = timeout ? new AbortController() : null;
  const timer = controller && setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(path, { signal: controller?.signal });
    if (!response.ok) throw new Error(`${path}: ${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

let META, RECITERS, RIDX = {};
const portrait = (id) => (META && META.portraits.includes(+id) ? `img/p/${id}.webp` : null);
const initial = (name) => (String(name || "").replace(/^(الشيخ|الشيخة|القارئ)\s+/, "").trim()[0] || "ق");
function avatar(id, name, extra = "") {
  const src = portrait(id);
  return `<span class="avatar" ${extra}>${src ? `<img src="${src}" alt="" loading="lazy" decoding="async">` : esc(initial(name))}</span>`;
}

/* ---------------- toast ---------------- */
let toastT = 0;
function toast(msg, ms = 2600) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toastT);
  toastT = setTimeout(() => t.classList.remove("show"), ms);
}

/* ---------------- tracks ---------------- */
// track: {t: title, s: who, d: detail, u: url, img, live, v: isVideo}
let LISTS = {}, listN = 0;
window.__uqToast = toast;
function reg(tracks) { const id = "L" + listN++; LISTS[id] = tracks; return id; }
const isFav = (u) => S.fav.some((f) => f.u === u);

function fmtTime(sec) {
  if (!isFinite(sec) || sec < 0) return "--:--";
  sec = Math.floor(sec);
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  const p = (x) => String(x).padStart(2, "0");
  return h ? `${h}:${p(m)}:${p(s)}` : `${m}:${p(s)}`;
}
function audioUrl(rec, ch) {
  if (rec.urls) return rec.urls[ch] || rec.urls[String(ch)] || "";
  const src = rec.src.replace("%%20", "%20");
  if (src.includes("%03d")) return src.replace("%03d", String(ch).padStart(3, "0"));
  if (src.includes("%d")) return src.replace("%d", String(ch));
  return src.replace(/\/+$/, "") + "/" + String(ch).padStart(3, "0") + ".mp3";
}

/* ======================================================================
   PLAYER
   ====================================================================== */
const A = new Audio();
// The memorial clip is separate from listening history and offline downloads.
let dedicationAudio = null, dedicationRequested = false, dedicationPlaying = false;
let dedicationAttempt = 0, dedicationLaunchSeen = false;
const DEDICATION_DURATION = 24.009433;
function syncDedicationPlayer() {
  const a = dedicationAudio;
  const active = dedicationRequested && !!a && !a.paused;
  const duration = a && Number.isFinite(a.duration) ? a.duration : DEDICATION_DURATION;
  const elapsed = Math.min(duration, a?.currentTime || 0);
  $$(".uq-dedication-player").forEach(el => {
    el.dataset.playing = dedicationPlaying && active ? "yes" : "no";
    const b = $(".uq-dedication-play",el);
    b.setAttribute("aria-pressed",String(dedicationRequested));
    b.setAttribute("aria-label",dedicationRequested ? "إيقاف تلاوة الإهداء" : "تشغيل تلاوة الإهداء");
    b.innerHTML = ic(dedicationRequested ? "pause" : "play");
    $(".uq-dedication-progress i",el).style.width = (100 * elapsed / duration) + "%";
    $(".uq-dedication-time",el).textContent = fmtTime(elapsed) + " / " + fmtTime(duration);
  });
}
function stopDedication(reset = false) {
  ++dedicationAttempt;
  dedicationRequested = false; dedicationPlaying = false;
  if (dedicationAudio) {
    dedicationAudio.pause();
    if (reset) try { dedicationAudio.currentTime = 0; } catch {}
  }
  syncDedicationPlayer();
}
function getDedicationAudio() {
  if (dedicationAudio) return dedicationAudio;
  const a = new Audio();
  a.preload = "none";
  a.src = "dedication-recitation.m4a";
  a.loop = false;
  a.addEventListener("playing", () => {
    if (!dedicationRequested) { a.pause(); return; }
    dedicationPlaying = true; syncDedicationPlayer();
  });
  a.addEventListener("waiting", () => { dedicationPlaying=false; syncDedicationPlayer(); });
  a.addEventListener("pause", () => {
    if (a.paused) { dedicationRequested=false; dedicationPlaying=false; syncDedicationPlayer(); }
  });
  a.addEventListener("ended", () => stopDedication());
  a.addEventListener("timeupdate", syncDedicationPlayer);
  a.addEventListener("loadedmetadata", syncDedicationPlayer);
  dedicationAudio = a;
  return a;
}
function startDedication(manual = false) {
  if (!manual && (document.hidden || navigator.onLine === false || !A.paused || HIFZ?.on || (LESSON_VOICE && !LESSON_VOICE.paused) || $("#video")?.classList.contains("open"))) return;
  if (manual) {
    if (!A.paused) A.pause();
    if (HIFZ?.on) hifzStop();
    LESSON_VOICE?.pause();
  }
  const a = getDedicationAudio();
  if (a.error) a.load();
  if (a.ended || a.currentTime >= DEDICATION_DURATION - .05) try { a.currentTime=0; } catch {}
  const id = ++dedicationAttempt;
  dedicationRequested=true; dedicationPlaying=false; syncDedicationPlayer();
  // If autoplay is blocked, the visible play button remains available.
  a.play().catch(err => {
    if (id !== dedicationAttempt) return;
    stopDedication();
    if (manual && err?.name !== "AbortError") toast("التلاوة مشتغلتش، جرّب تاني");
  });
}
function dedicationAfterRender() {
  syncDedicationPlayer();
  if ($(".uq-dedication-page")) dedicationLoadCount();
  if (dedicationLaunchSeen) return;
  dedicationLaunchSeen = true;
  if ($(".uq-dedication-player")) startDedication();
}
window.addEventListener("pagehide", () => stopDedication(true));

function volIcon() { return clarityUserMuted() || A.volume === 0 ? "mute" : A.volume < 0.5 ? "vol-low" : "vol"; }
function setVolume(v, quiet) {
  stopClarity();
  v = Math.max(0, Math.min(1, v));
  A.volume = v; A.muted = v === 0;
  S.volume = v; save();
  const pct = Math.round(v * 100);
  const r = $("#volRange"); if (r && +r.value !== pct) { r.value = pct; r.style.setProperty("--p", pct + "%"); }
  const l = $("#volVal"); if (l) l.textContent = `${n2a(pct)}%`;
  const b = $("#volBtn"); if (b) { b.innerHTML = ic(volIcon()); b.setAttribute("aria-label", clarityUserMuted() ? "تشغيل الصوت" : "كتم الصوت"); }
  if (!quiet && !$("#sheet")?.classList.contains("open")) toast(pct ? `الصوت ${n2a(pct)}%` : "الصوت مكتوم", 1200);
}
if (typeof S.volume === "number" && !IS_IOS) { A.volume = Math.max(0, Math.min(1, S.volume)); A.muted = S.volume === 0; }
A.preload = "metadata";
const P = { q: [], i: -1, repeat: 0, rate: 1, sleepT: 0, sleepEnd: false, obj: null, resumeAt: 0,
  load: 0, source: null, altOptions: [], attempted: new Set() };
const RATES = [1, 1.25, 1.5, 0.75];
let activeTrackCards110 = [];

function cur() { return P.q[P.i]; }

async function playList(tracks, i = 0, startAt = 0) {
  const t = tracks[i];
  if (!t) return;
  stopDedication();
  if (t.v) return openVideo(t, tracks, i);
  rememberPosition();
  P.q = tracks; P.i = i;
  await loadCur(true, startAt);
}

async function loadCur(autoplay, startAt = 0, switching = false) {
  clipBound=null;
  if (autoplay) stopDedication();
  const t = cur();
  if (!t) return;
  stopClarity();
  const load = ++P.load;
  P.source = null;
  P.resumeAt = startAt;
  P.altOptions = [];
  if (!switching) P.attempted = new Set();
  P.attempted.add(t.u);
  delete t.__retry;
  delete t.__alt;
  clearTimeout(P.stallT);
  if (P.obj) { URL.revokeObjectURL(P.obj); P.obj = null; }
  let src = t.u;
  const key = audioKey(t);
  if(key&&!offlineTracks.has(key)&&offlineScan&&(navigator.onLine===false||location.hash.startsWith("#/saved")))await offlineScan;
  if(load!==P.load)return;
  const savedTrack=offlineTracks.get(key);
  if (savedTrack?.nativeId && NATIVE_OFFLINE) {
    src = new URL(`__offline_audio/${savedTrack.nativeId}`, location.href).href;
  } else if(savedTrack){
    if(webWorkerReady || await checkWorker()){
      webWorkerReady=true;src=UQAudio.mediaURL(key);
    }else if(UQAudio.valid(savedTrack)){
      toast("افتح ألترا قرآن بالنت مرة لتجهيز تشغيل الملفات المحفوظة");return;
    }else{
      // Compatibility fallback on browsers without a worker, only for the selected recording.
      try{
        const hit=await (await caches.open(AUDIO_CACHE)).match(key);
        if(!hit)throw new Error("missing");
        const blob=await hit.blob();
        if(load!==P.load)return;
        P.obj=URL.createObjectURL(blob);src=P.obj;
      }catch{if(load!==P.load)return;toast("الملف غير متاح حالياً، جرّب تاني");return;}
    }
  }
  if(load!==P.load)return;
  A.preload = "metadata";
  A.src = src;
  P.source = t;
  if (!t.adhan) {
    const from = Math.max(0, P.i - 100);
    S.last = P.q.length > 200
      ? { q: P.q.slice(from, from + 200), i: P.i - from, time: startAt }
      : { q: P.q, i: P.i, time: startAt };
  }
  if (!t.adhan && !t.live) {
    const previous = historyItems().find((entry) => entry.track.u === t.u);
    storeListening(t, startAt || previous?.time || 0);
  }
  save();
  A.playbackRate = t.live ? 1 : P.rate;
  if (autoplay) A.play().catch(() => {});
  setMedia(t);
  updatePlayerUI(true);
}

function storeListening(track, time) {
  const items = historyItems();
  const index = items.findIndex((item) => item.track.u === track.u);
  if (index >= 0) items.splice(index, 1);
  items.unshift({ track: cleanTrack(track), time: Math.max(0, Number(time) || 0), at: Date.now() });
  if (items.length > 60) items.length = 60;
}

function rememberPosition() {
  const t = P.source;
  if (!t || t !== cur() || t.live || t.adhan || A.readyState < 1) return;
  const time = A.ended ? 0 : A.currentTime || P.resumeAt || 0;
  if (S.last?.q?.[S.last.i]?.u === t.u) S.last.time = time;
  storeListening(t, time);
  save();
}

// durations of recitations are not in the data, so remember them once known (played or probed)
const DURS = (() => { try { return JSON.parse(localStorage.getItem("uq-durs") || "{}") || {}; } catch { return {}; } })();
function saveDur(u, sec) {
  if (!u || !isFinite(sec) || sec < 5 || DURS[u] === Math.round(sec)) return;
  DURS[u] = Math.round(sec);
  const keys = Object.keys(DURS); if (keys.length > 4000) keys.slice(0, 500).forEach((k) => delete DURS[k]);
  try { localStorage.setItem("uq-durs", JSON.stringify(DURS)); } catch {}
}
function durOf(x) {
  if (typeof x.dur === "number" && x.dur > 0) return fmtTime(x.dur);
  if (typeof x.dur === "string" && x.dur) return x.dur;
  return DURS[x.u] ? fmtTime(DURS[x.u]) : "";
}
let probeRun = 0;
function probeQueueDurs() {
  const run = ++probeRun;
  if (navigator.connection?.saveData || navigator.onLine === false || webDownloads || document.hidden || S.lowData) return;
  const todo = [];
  for (let i = P.i; i < P.q.length && todo.length < 6; i++) { const x = P.q[i]; if (x && !x.live && !x.v && x.u && !offlineTracks.has(audioKey(x)) && !durOf(x)) todo.push([i, x]); }
  const next = () => {
    if (run !== probeRun || !todo.length || !$("#sheet .queue")) return;
    const [i, x] = todo.shift();
    const a = new Audio(); a.preload = "metadata"; a.muted = true;
    let done = false;
    const fin = () => { if (done) return; done = true; if (isFinite(a.duration)) saveDur(x.u, a.duration); a.removeAttribute("src"); try { a.load(); } catch {} fillDur(i, x); setTimeout(next, 150); };
    a.addEventListener("loadedmetadata", fin); a.addEventListener("error", fin); setTimeout(fin, 8000);
    a.src = x.u;
  };
  next();
}
function fillDur(i, x) {
  const line = $(`#sheet .queue [data-qi="${i}"] .qline`), d = durOf(x);
  if (!line || !d || line.querySelector(".qs-d")) return;
  line.insertAdjacentHTML("beforeend", `<span class="qs-d">${esc(d)}</span>`);
}

A.addEventListener("loadedmetadata", () => {
  const t = cur(); if (t && !t.live && isFinite(A.duration)) { saveDur(t.u, A.duration); fillDur(P.i, t); }
  if (P.resumeAt && P.source === t) {
    try { A.currentTime = isFinite(A.duration) ? Math.min(P.resumeAt, Math.max(0, A.duration - 0.25)) : P.resumeAt; } catch {}
    P.resumeAt = 0;
  }
});
let lastPersist = 0;
A.addEventListener("timeupdate", () => {
  updateProgress();
  const now = Date.now();
  listenTick105(now);
  if (now - lastPersist > 3000) { lastPersist = now; rememberPosition(); }
  if (NATIVE && typeof NATIVE.playbackStateEx === "function" && !A.paused && !cur()?.live && now - nativeLastPos > 12000) nativePlayback(cur(), true, true);
});
A.addEventListener("play", () => {statWall105=0; stopDedication(); updatePlayerUI(); });
A.addEventListener("pause", () => { statWall105=0; updatePlayerUI(); rememberPosition(); });
A.addEventListener("seeked", () => { updateTrackProgress110(); rememberPosition(); nativePlayback(cur(), !A.paused, true); });
A.addEventListener("loadedmetadata", () => { updateTrackProgress110(); nativePlayback(cur(), !A.paused, true); });
A.addEventListener("ratechange", () => nativePlayback(cur(), !A.paused, true));
A.addEventListener("ended", () => {
  syncTrackCards110();
  if (cur()?.adhan) { closePlayer(); return; }
  rememberPosition();
  if (P.sleepEnd) { P.sleepEnd = false; updatePlayerUI(); return; }
  if (P.repeat === 2) { A.currentTime = 0; A.play(); return; }
  next(true);
});
A.addEventListener("playing", () => {
  const t = cur();
  if (t) t.__retry = 0;
  clearTimeout(P.stallT);
  if (P.altOptions.length) { P.altOptions = []; updatePlayerUI(true); }
});
// if playback hangs while loading for a long time, reload the same link from the same spot (once per hang)
A.addEventListener("waiting", () => {
  clearTimeout(P.stallT);
  const t = cur(); if (!t || t.live || P.obj || offlineTracks.has(audioKey(t))) return;
  const at = A.currentTime;
  P.stallT = setTimeout(() => {
    if (cur() !== t || A.paused || Math.abs(A.currentTime - at) > 0.5 || A.readyState >= 3) return;
    const src = A.getAttribute("src"); P.resumeAt = at; A.src = src; A.play().catch(() => {});
  }, 15000);
});
A.addEventListener("error", () => {
  if (!A.getAttribute("src")) return;
  const t0 = cur();
  // sources like archive.org sometimes fail for a moment: try the same link again (from the same spot) before giving up
  if(t0 && offlineTracks.has(audioKey(t0))){
    toast("تعذّر تشغيل الملف المحفوظ. الملف لم يُحذف؛ جرّب إعادة فتحه.",4500);return;
  }
  if (t0 && !P.obj && (t0.__retry || 0) < 2) {
    t0.__retry = (t0.__retry || 0) + 1;
    const pos = P.resumeAt || A.currentTime || 0, src = A.getAttribute("src"), load = P.load;
    setTimeout(() => { if (load !== P.load) return; P.resumeAt = pos; A.src = src; A.play().catch(() => {}); }, 1200 * t0.__retry);
    return;
  }
  if (t0 && t0.alt && t0.alt.length && !t0.__alt) { t0.__alt = 1; A.src = t0.alt[0]; A.play().catch(() => {}); return; }
  const load = P.load;
  if (!t0?.live) findAlternatives(t0).then((options) => {
    if (load !== P.load || !A.error) return;
    P.altOptions = options;
    updatePlayerUI(true);
    if(S.autoAlternative&&options.length&&P.attempted.size<3&&location.hash!=="#/dedication")chooseAlternative();
  });
  toast(t0?.live ? "الإذاعة لا تستجيب الآن، جرّب إذاعة أخرى" : "تعذّر تشغيل المقطع من المصدر");
});

async function findAlternatives(t) {
  if (!isSurahTrack(t) || !t.rid || !t.recId || navigator.onLine === false) return [];
  try {
    const reciter = await getJSON(`data/r/${t.rid}.json`);
    const source = reciter.recs.find((rec) => rec.id === t.recId);
    if (!source || reciter.group !== "q" || kindOf(source) === "rare") return [];
    const style = (rec) => /مجود|مجوّد/.test(rec.name) ? "مجود" : /معلّم|معلم/.test(rec.name) ? "معلم" : "مرتل";
    return reciter.recs.filter((rec) => rec !== source && kindOf(rec) !== "rare" &&
      riwayaOf(rec.name) === riwayaOf(source.name) && style(rec) === style(source) && rec.ch.includes(t.ch))
      .map((rec) => recTracks(reciter, { ...rec, ch: [t.ch] }, t.img)[0])
      .filter((track) => isSurahTrack(track) && track.u && !P.attempted.has(track.u));
  } catch { return []; }
}

function chooseAlternative() {
  const track = P.altOptions[0];
  if (!track) return;
  rememberPosition();
  P.q = [...P.q];
  P.q[P.i] = track;
  loadCur(true, 0, true);
  toast("بنجرّب المصدر التاني من أول السورة");
}

function closePlayer() {
  rememberPosition();
  save(true);
  P.load++;
  P.source = null;
  clearTimeout(P.stallT);
  A.pause();
  A.removeAttribute("src"); A.load();
  if (P.obj) { URL.revokeObjectURL(P.obj); P.obj = null; }
  P.q = []; P.i = -1;
  clearTimeout(P.sleepT); P.sleepT = 0; P.sleepEnd = false;
  closeSheet();
  if ("mediaSession" in navigator) { try { navigator.mediaSession.metadata = null; navigator.mediaSession.playbackState = "none"; } catch {} }
  updatePlayerUI();
  if (location.hash === "" || location.hash === "#/") { sessionStorage.setItem("keep-scroll", "1"); route(); }
}
function toggle() { if (!cur()) return; A.paused ? A.play().catch(() => {}) : A.pause(); }
function next(auto) {
  if (P.i < P.q.length - 1) { rememberPosition(); P.i++; loadCur(true); }
  else if (P.repeat === 1 && P.q.length) { rememberPosition(); P.i = 0; loadCur(true); }
  else if (!auto) toast("هذا آخر مقطع في القائمة");
}
function prev() {
  if (A.currentTime > 5 || P.i === 0) { A.currentTime = 0; return; }
  rememberPosition(); P.i--; loadCur(true);
}
function seekBy(s) { if (isFinite(A.duration)) A.currentTime = Math.max(0, Math.min(A.duration, A.currentTime + s)); }

function setMedia(t) {
  if (!("mediaSession" in navigator)) return;
  const art = t.img ? [{ src: new URL(t.img, location.href).href, sizes: "220x240", type: "image/webp" }]
    : [{ src: new URL("icons/royal-icon-512.png?v=3", location.href).href, sizes: "512x512", type: "image/png" }];
  navigator.mediaSession.metadata = new MediaMetadata({ title: t.t, artist: t.s || "", album: t.d || "ألترا قرآن", artwork: art });
  const ms = navigator.mediaSession;
  const h = { play: () => A.play(), pause: () => A.pause(), previoustrack: prev, nexttrack: () => next(), seekbackward: () => seekBy(-15), seekforward: () => seekBy(15) };
  for (const k in h) { try { ms.setActionHandler(k, h[k]); } catch {} }
  try { ms.setActionHandler("seekto", (e) => { A.currentTime = e.seekTime; }); } catch {}
}

/* ---- mini player & sheet UI ---- */
function artHTML(t) {
  if (t.img) return `<img src="${esc(t.img)}" alt="">`;
  return `<svg class="icon" aria-hidden="true" style="width:46%;height:46%"><use href="#i-${t.live ? "radio" : "star"}"/></svg>`;
}
function updatePlayerUI(full) {
  updateCar();
  const t = cur();
  const mini = $("#mini");
  syncTrackCards110(t);
  nativePlayback(t && !t.adhan ? t : null, !A.paused);
  $(".rail-live")?.classList.toggle("on", !!(t && t.cairo && !A.paused));
  if (!t) { $$(".row.now[data-u], .rad.now[data-u]").forEach(r => r.classList.remove("now")); mini.classList.remove("show"); document.body.style.setProperty("--mini", "0px"); return; }
  mini.classList.add("show");
  document.body.style.setProperty("--mini", "70px");
  if (full) {
    $("#miniArt").innerHTML = artHTML(t);
    $("#miniT").textContent = t.t;
    $("#miniS").textContent = t.s || "";
  }
  const playing = !A.paused;
  $("#miniPP").innerHTML = ic(playing ? "pause" : "play");
  $("#miniPP").setAttribute("aria-label", playing ? "إيقاف مؤقت" : "تشغيل");
  if ($("#sheet").classList.contains("open")) renderSheet(full);
  $$(".row[data-u], .rad[data-u]").forEach((r) => r.classList.toggle("now", r.dataset.u === t.u));
  if ("mediaSession" in navigator) navigator.mediaSession.playbackState = playing ? "playing" : "paused";
}
function syncTrackCards110(t = cur()) {
  activeTrackCards110 = [];
  const playing = !!t && P.source === t && !A.paused && !A.ended;
  for (const card of $$(".scard.royal-v111[data-u]")) {
    const current = !!t && card.dataset.u === t.u;
    card.classList.toggle("now", current);
    card.classList.toggle("is-playing", current && playing);
    const main = $(".scard-main", card), play = $(".scard-play", card);
    const list = main?.dataset.play?.split(":");
    const track = list && LISTS[list[0]]?.[+list[1]];
    const stopped = !current || !playing;
    if (play && play.dataset.state !== (stopped ? "play" : "pause")) {
      play.dataset.state = stopped ? "play" : "pause";
      play.innerHTML = icSm(stopped ? "play" : "pause", 18);
    }
    if (main && track) main.setAttribute("aria-label", (stopped ? "تشغيل " : "إيقاف مؤقت ") + track.t);
    if (current) activeTrackCards110.push(card);
    else card.classList.remove("has-progress");
  }
  updateTrackProgress110();
}
function updateTrackProgress110() {
  const t = cur(), d = A.duration, c = A.currentTime;
  const known = !!t && !t.live && P.source === t && Number.isFinite(d) && d > 0 && Number.isFinite(c);
  const pct = known ? Math.max(0, Math.min(1, c / d)) : 0;
  for (const card of activeTrackCards110) {
    if (!card.isConnected) continue;
    card.classList.toggle("has-progress", known);
    const bar = $(".scard-progress > span", card);
    if (bar) bar.style.transform = "scaleX(" + pct + ")";
  }
}
function updateProgress() {
  updateTrackProgress110();
  updateCarTime();checkClip();
  const d = A.duration, c = A.currentTime;
  const pct = isFinite(d) && d > 0 ? (c / d) * 100 : 0;
  $("#miniProg").style.width = pct + "%";
  const sk = $("#seek");
  if (sk && !sk.dataset.drag) {
    sk.max = isFinite(d) ? d : 0; sk.value = c;
    $("#tCur").textContent = fmtTime(c);
    $("#tDur").textContent = isFinite(d) ? fmtTime(d) : (cur()?.live ? "مباشر" : "--:--");
  }
}

function renderSheet(full) {
  const sh = $("#sheet"), t = cur();
  if (!t) return;
  if (!full && $("#bigPP")) {
    $("#bigPP").innerHTML = ic(A.paused ? "play" : "pause");
    $("#bigPP").setAttribute("aria-label", A.paused ? "تشغيل" : "إيقاف مؤقت");
    $("#sheet .cover")?.classList.toggle("playing", !A.paused);
    $("#sheet .uq-sheet-wave")?.classList.toggle("on", !A.paused);
    return;
  }
  const rep = ["التكرار مغلق", "تكرار القائمة", "تكرار المقطع"][P.repeat];
  const sleepOn = P.sleepT || P.sleepEnd;
  // the whole queue is listed so it can be scrolled freely both ways (very long queues show a wide window around the current item)
  const QMAX = 1500;
  const qStart = P.q.length <= QMAX ? 0 : Math.max(0, Math.min(P.i - 200, P.q.length - QMAX));
  const qEnd = Math.min(P.q.length, qStart + QMAX);
  const queue = P.q.length > 1 ? `<div class="queue"><h3>قائمة التشغيل · ${n2a(P.i + 1)} من ${n2a(P.q.length)}</h3><ul class="list">${
    P.q.slice(qStart, qEnd).map((x, k) => `<li><button class="row ${qStart + k === P.i ? "now" : ""}" data-qi="${qStart + k}"><span class="num">${n2a(qStart + k + 1)}</span><span class="grow"><span class="t">${esc(x.t)}</span><span class="s qline"><span class="qs-r">${esc(x.d || x.s || "")}</span>${durOf(x) ? `<span class="qs-d">${esc(durOf(x))}</span>` : ""}</span></span></button></li>`).join("")
  }</ul></div>` : "";
  sh.innerHTML = `
    <div class="grab"><button data-act="closeSheet" aria-label="إغلاق المشغّل">${ic("down")}</button>
      ${t.live ? `<span class="live-badge">بث مباشر</span>` : isSurahTrack(t) ? `<button class="read-along" data-act="readAlong" aria-label="افتح المصحف واقرأ مع القارئ">${icSm("book", 17)}<span>اقرأ مع الشيخ</span></button>` : `<span></span>`}
      <span style="display:flex">${t.adhan ? "" : `<button data-act="playlistAdd" aria-label="إضافة لقايمة استماع">${ic("list")}</button>`}<button data-act="share" aria-label="مشاركة">${ic("share")}</button><button data-act="stopPlayer" aria-label="إيقاف وإغلاق المشغّل">${ic("x")}</button></span></div>
    <div class="uq104-player-tools"><button class="chip" data-act="openCar">مشغّل السيارة</button>${!t.live&&!t.adhan?`<button class="chip" data-act="shareClip">${icSm("share",15)} مشاركة مقطع</button>`:""}</div>
    <div class="cover${A.paused ? "" : " playing"}">${artHTML(t)}</div>
    <h2>${esc(t.t)}</h2>
    <div class="who">${esc(t.s || "")}</div>
    <div class="det">${esc(t.d || "")}<div class="uq-sheet-wave${A.paused ? "" : " on"}" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div></div>
    <div class="seek"><input id="seek" type="range" min="0" step="1" value="0" aria-label="موضع التشغيل" ${t.live ? "disabled" : ""}>
      <div class="times"><span id="tCur">0:00</span><span id="tDur">--:--</span></div></div>
    <div class="controls">
      <button data-act="prev" aria-label="السابق">${ic("prev")}</button>
      <button data-act="rew" aria-label="رجوع 15 ثانية" ${t.live ? "disabled" : ""}>${ic("rew")}</button>
      <button class="big-pp" id="bigPP" data-act="toggle" aria-label="تشغيل">${ic(A.paused ? "play" : "pause")}</button>
      <button data-act="fwd" aria-label="تقديم 15 ثانية" ${t.live ? "disabled" : ""}>${ic("fwd")}</button>
      <button data-act="next" aria-label="التالي">${ic("next")}</button>
    </div>
    ${IS_IOS ? "" : `<div class="vol">
      <button data-act="mute" id="volBtn" aria-label="${clarityUserMuted() ? "تشغيل الصوت" : "كتم الصوت"}">${ic(volIcon())}</button>
      <input id="volRange" type="range" min="0" max="100" step="1" value="${Math.round((clarityUserMuted() ? 0 : A.volume) * 100)}" aria-label="مستوى الصوت">
      <span id="volVal">${n2a(Math.round((clarityUserMuted() ? 0 : A.volume) * 100))}%</span>
      <svg class="icon vol-hi" aria-hidden="true"><use href="#i-vol"/></svg>
    </div>`}
    <div class="extras">
      <button data-act="fav" class="${isFav(t.u) ? "on" : ""}">${ic("heart")}${isFav(t.u) ? "في المفضلة" : "المفضلة"}</button>
      <button data-act="rate" ${t.live ? "disabled" : ""}>${ic("speed")}${n2a(P.rate)}×</button>
      <button data-act="repeat" class="${P.repeat ? "on" : ""}">${ic("repeat")}${rep}</button>
      <button data-act="sleep" class="${sleepOn ? "on" : ""}">${ic("moon")}${sleepOn ? "مؤقت مفعّل" : "مؤقت النوم"}</button>
      <button data-act="clarity" ${t.live || CLARITY.pending ? "disabled" : ""} class="${CLARITY.on ? "on" : ""}">${ic("wave")}${CLARITY.pending ? "جاري التحقق…" : CLARITY.on ? "تنقية مفعّلة" : "تنقية الصوت"}</button>
      ${isSurahTrack(t) ? `<button data-act="switchReciter">${ic("people")}قارئ آخر</button>` : ""}
      <button data-act="offline"></button>
    </div>
    ${P.altOptions?.length ? `<div class="btn-row"><button class="btn ghost" data-act="trySource">جرّب مصدر تاني</button></div>` : ""}
    <div id="sleepBox"></div>
    ${queue}`;
  updateDownloadUI();
  const vr = $("#volRange");
  if (vr) {
    const paint = () => vr.style.setProperty("--p", vr.value + "%");
    paint();
    vr.addEventListener("input", () => { setVolume(+vr.value / 100); paint(); });
  }
  const sk = $("#seek");
  sk.addEventListener("input", () => { sk.dataset.drag = 1; $("#tCur").textContent = fmtTime(+sk.value); });
  sk.addEventListener("change", () => { A.currentTime = +sk.value; delete sk.dataset.drag; });
  if (full !== false) setTimeout(probeQueueDurs, 600);
  // bring the playing item into view inside the list only (the page itself does not jump)
  const ql = sh.querySelector(".queue .list"), qn = ql && ql.querySelector(".row.now");
  if (ql && qn) {
    const inner = ql.scrollHeight > ql.clientHeight + 2;
    if (inner) ql.scrollTop = Math.max(0, qn.parentElement.offsetTop - 60);
  }
  updateProgress();
}
function openSheet() {
  if (!cur()) return;
  const sh = $("#sheet");
  if (innerWidth >= 1024) {
    // desktop: the full player grows out of the mini player, same width, joined to its top edge
    const r = $("#mini").getBoundingClientRect();
    sh.style.setProperty("--joinB", `${Math.round(innerHeight - r.top - 1)}px`);
    sh.style.setProperty("--joinW", `${Math.round(r.width)}px`);
    sh.style.setProperty("--joinL", `${Math.round(r.left + r.width / 2)}px`);
  }
  sh.classList.add("open"); sh.setAttribute("aria-hidden", "false");
  renderSheet(true);
  history.pushState({ sheet: 1 }, "");
}
function closeSheet(fromPop) {
  const sh = $("#sheet");
  if (!sh.classList.contains("open")) return;
  sh.classList.remove("open"); sh.setAttribute("aria-hidden", "true");
  if (!fromPop && history.state?.sheet) history.back();
}


/* Optional foreground-only equalizer. The main player is never routed through Web Audio.
   A CORS-restricted source, stalled stream, or suspended context therefore cannot mute it. */
let CLARITY = { on: false, pending: false, job: null };
const clarityUserMuted = () => CLARITY.on ? !!CLARITY.job?.wasMuted : A.muted;
function clarityButton() {
  const b = $('[data-act="clarity"]');
  if (!b) return;
  b.classList.toggle("on", CLARITY.on);
  b.disabled = !!cur()?.live || CLARITY.pending;
  b.innerHTML = ic("wave") + (CLARITY.pending ? "جاري التحقق…" : CLARITY.on ? "تنقية مفعّلة" : "تنقية الصوت");
}
function stopClarity(message = "") {
  const job = CLARITY.job;
  if (job) {
    clearInterval(job.timer); clearTimeout(job.timeout);
    if (CLARITY.on) A.muted = job.wasMuted;
    CLARITY = { on: false, pending: false, job: null };
    try { job.shadow.pause(); job.shadow.removeAttribute("src"); job.shadow.load(); } catch {}
    try { job.ctx.close().catch(() => {}); } catch {}
  }
  clarityButton();
  if (message) toast(message);
}
function toggleClarity() {
  if (CLARITY.job) { stopClarity("تم إيقاف تنقية الصوت"); return; }
  if (!cur() || cur().live || A.paused || !Number.isFinite(A.duration) || A.readyState < 2) return toast("شغّل التسجيل أولاً لتفعيل التنقية");
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return toast("المتصفح لا يدعم تنقية الصوت");
  let ctx, shadow, job;
  try {
    const url = new URL(A.currentSrc || A.src, location.href);
    if (!["https:", "http:", "blob:"].includes(url.protocol)) throw Error("source");
    ctx = new AC(); shadow = new Audio();
    if (url.protocol !== "blob:" && url.origin !== location.origin) shadow.crossOrigin = "anonymous";
    shadow.preload = "auto"; shadow.src = url.href; shadow.playbackRate = A.playbackRate;
    const source = ctx.createMediaElementSource(shadow);
    const hp = ctx.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 90;
    const eq = ctx.createBiquadFilter(); eq.type = "peaking"; eq.frequency.value = 2400; eq.Q.value = 0.9; eq.gain.value = 2.5;
    const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 8200;
    const meter = ctx.createAnalyser(); meter.fftSize = 512;
    const gain = ctx.createGain(); gain.gain.value = 0;
    source.connect(hp); hp.connect(eq); eq.connect(lp); lp.connect(meter); meter.connect(gain); gain.connect(ctx.destination);
    job = { ctx, shadow, gain, meter, data: new Float32Array(meter.fftSize), wasMuted: A.muted, url: url.href, track: cur(), timer: 0, timeout: 0 };
    CLARITY = { on: false, pending: true, job }; clarityButton();
    const fail = () => { if (CLARITY.job === job) stopClarity("المصدر لا يدعم التنقية؛ التشغيل الأصلي مستمر"); };
    shadow.addEventListener("error", fail);
    shadow.addEventListener("waiting", () => { if (CLARITY.on) fail(); });
    ctx.onstatechange = () => { if (CLARITY.on && ctx.state !== "running") fail(); };
    shadow.addEventListener("loadedmetadata", () => { if (CLARITY.job === job) { try { shadow.currentTime = A.currentTime; } catch { fail(); } } }, { once: true });
    ctx.resume().catch(fail); shadow.play().catch(fail);
    job.timeout = setTimeout(fail, 7500);
    job.timer = setInterval(() => {
      if (CLARITY.job !== job) return;
      if (A.paused || A.seeking || document.hidden || A.currentSrc !== job.url || cur() !== job.track || A.readyState < 2) return stopClarity();
      if (shadow.readyState < 2 || ctx.state !== "running" || shadow.paused || shadow.seeking) return;
      const delta = A.currentTime - shadow.currentTime;
      if (Math.abs(delta) > 0.45) {
        if (CLARITY.on) return fail();
        try { shadow.currentTime = A.currentTime; } catch { fail(); }
        return;
      }
      if (!CLARITY.on) {
        meter.getFloatTimeDomainData(job.data);
        if (!job.data.some(x => Math.abs(x) > 0.001)) return;
        clearTimeout(job.timeout); CLARITY.on = true; CLARITY.pending = false;
        A.muted = true; gain.gain.value = job.wasMuted ? 0 : (IS_IOS ? 0.8 : A.volume * 0.8);
        clarityButton(); toast("تنقية الصوت مفعّلة للتسجيل الحالي");
      }
    }, 180);
  } catch {
    if (CLARITY.job) stopClarity(); else { try { shadow?.pause(); ctx?.close().catch(()=>{}); } catch {} }
    toast("تعذرت التنقية؛ التشغيل الأصلي لم يتغير");
  }
}
for (const event of ["pause","seeking","waiting","emptied","ended","error","ratechange"]) A.addEventListener(event, () => stopClarity());
document.addEventListener("visibilitychange", () => { if (document.hidden) stopClarity(); });
window.addEventListener("pagehide", () => stopClarity());

function setSleep(min) {
  clearTimeout(P.sleepT); P.sleepT = 0; P.sleepEnd = false;
  if (min === -1) { P.sleepEnd = true; toast("سيتوقف التشغيل بنهاية المقطع الحالي"); }
  else if (min > 0) { P.sleepT = setTimeout(() => { A.pause(); P.sleepT = 0; renderSheet(true); }, min * 60000); toast(`سيتوقف التشغيل بعد ${n2a(min)} دقيقة`); }
  else toast("تم إلغاء مؤقت النوم");
  renderSheet(true);
}

function downloadLabel(job) {
  if (job.state === "queued") return (!job.native&&downloadHold()) || "في انتظار التحميل";
  if (job.state === "failed") return job.error || "التحميل محتاج إعادة محاولة";
  if (job.state === "paused") return "التحميل مستني الاتصال";
  if (job.state === "delete") return "جاري الحذف…";
  return job.progress == null ? "جاري التحميل…" : `جاري التحميل ${n2a(job.progress)}٪`;
}

function scheduleDownloadUI(){
  if(downloadsUIFrame)return;
  downloadsUIFrame=requestAnimationFrame(()=>{downloadsUIFrame=0;updateDownloadUI();});
}
function updateDownloadUI() {
  const button = $('#sheet [data-act="offline"]'), t = cur();
  if (button && t) {
    const key = audioKey(t), saved = offlineTracks.has(key), job = offlineJobs.get(key);
    button.classList.toggle("on", saved);
    button.disabled = !key || saved || (!!job && job.state !== "failed");
    button.setAttribute("aria-pressed", String(saved));
    button.innerHTML = ic(saved ? "check" : "dl") + (job && job.state !== "failed" ? downloadLabel(job) : saved ? "محفوظ بدون نت" : "تحميل بدون نت");
  }
  const hold=$("#uq105-download-hold");if(hold)hold.textContent=downloadHold()||"قائمة التحميل جاهزة";
  const status = $("#download-status");
  const usage=$("#uq-download-usage");if(usage){usage.textContent=n2a(offlineTracks.size)+" ملف محفوظ · "+sizeText([...offlineTracks.values()].reduce((n,t)=>n+(+t.size||0),0));}
  if (status) {
    for (const [i, [key, job]] of [...offlineJobs].entries()) {
      const row = status.children[i] || status.appendChild(document.createElement("li"));
      if (row.dataset.key !== key || row.dataset.state !== job.state) {
        row.dataset.key = key; row.dataset.state = job.state; row.className = "setting";
        row.innerHTML = `<span class="grow"><b>${esc(job.track.t)}</b><small data-progress></small></span>
          ${job.state === "failed" ? `<button class="chip" data-act="retryDownload">إعادة المحاولة</button><button class="btn-icon" data-act="dismissDownload" aria-label="إزالة من القائمة">${ic("x")}</button>` : ""}`;
        if(job.state!=="failed"&&job.state!=="delete"){
          if(job.state==="queued"&&!job.native){const btn=document.createElement("button");btn.className="chip";btn.dataset.act="prioritize105";btn.textContent="أولوية";row.append(btn);}
          const btn=document.createElement("button");btn.className="chip";btn.dataset.act="cancel105";btn.textContent="إلغاء";row.append(btn);
        }
      }
      $("[data-progress]", row).textContent = [job.track.s, downloadLabel(job)].filter(Boolean).join(" · ");
    }
    while (status.children.length > offlineJobs.size) status.lastElementChild.remove();
    $("#download-empty").hidden = offlineJobs.size > 0;
  }
  for (const card of $$("#tracks .scard[data-u]")) {
    const badge = $("[data-download-badge]", card);
    if (!badge) continue;
    const key = audioKey({ u: card.dataset.u });
    const job = offlineJobs.get(key);
    badge.textContent = offlineTracks.has(key) ? "محفوظ بدون نت" : job ? downloadLabel(job) : "";
    badge.hidden = !badge.textContent;
    const pick = $(".download-pick input", card);
    const control=$("[data-track-download]",card);
    if(control){
      const saved=offlineTracks.has(key),busy=job&&job.state!=="failed";
      control.disabled=saved||!!busy;
      control.setAttribute("aria-label",saved?"محفوظ بدون نت":busy?downloadLabel(job):"تحميل بدون نت");
      control.title=control.getAttribute("aria-label");
      if(control.dataset.state!==(saved?"saved":busy?"busy":"ready")){
        control.dataset.state=saved?"saved":busy?"busy":"ready";
        control.innerHTML=icSm(saved?"check":busy?"clock":"dl",16);
      }
    }
    if (pick) {
      pick.disabled = !key || offlineTracks.has(key) || (!!job && job.state !== "failed");
      if (pick.disabled) pick.checked = false;
    }
  }
  updateBatchControls();
}

function enqueueDownloads(tracks) {
  const items = [...new Map(tracks.map((t) => [audioKey(t), t]))].filter(([key]) => {
    const job = offlineJobs.get(key);
    return key && !offlineTracks.has(key) && (!job || job.state === "failed");
  });
  if (!items.length) return;
  let accepted = new Set();
  if (NATIVE_OFFLINE && !downloadPrefs().paused && !(downloadPrefs().after>Date.now()) && (!downloadPrefs().wifi||nativeWifiCapable())) {
    const result = nativeOffline("enqueue", items.map(([key, t]) => ({ ...cleanTrack(t), u: key, uqWifiOnly:!!downloadPrefs().wifi })));
    if (Array.isArray(result)) accepted = new Set(result);
    collectNativeDownloads(nativeOffline("list"));
    setTimeout(pollNativeDownloads,300);
  }
  const web = items.filter(([key]) => !accepted.has(key));
  if (web.length && !("caches" in window)) return toast("المتصفح ده مبيدعمش الحفظ بدون نت");
  if (web.length) navigator.storage?.persist?.().catch(() => {});
  for (const [key, t] of web) {
    const track = cleanTrack(t);
    offlineJobs.set(key, { track, state: navigator.onLine === false ? "paused" : "queued" });
    (S.downloadPending ||= {})[key] = track;
  }
  for (const key of accepted) if (S.downloadPending) delete S.downloadPending[key];
  save(true);
  updateDownloadUI();
  runWebDownloads();
}

function runWebDownloads(){
  if(!offlineReady||webDownloads>=WEB_CONCURRENCY)return;
  const prefs=downloadPrefs();
  if(NATIVE_OFFLINE&&navigator.onLine!==false&&!prefs.paused&&!(prefs.after>Date.now())&&(!prefs.wifi||nativeWifiCapable())){
    const queued=[...offlineJobs].filter(([,j])=>!j.native&&j.state==="queued");
    if(queued.length){
      const accepted=nativeOffline("enqueue",queued.map(([key,j])=>({...cleanTrack(j.track),u:key,uqWifiOnly:!!prefs.wifi})));
      if(Array.isArray(accepted)&&accepted.length){for(const key of accepted){offlineJobs.delete(key);if(S.downloadPending)delete S.downloadPending[key];}save(true);collectNativeDownloads(nativeOffline("list"));}
    }
  }
  if(downloadHold()){scheduleDownloadWake();updateDownloadUI();return;}
  const entry=[...offlineJobs].find(([,job])=>!job.native&&job.state==="queued");
  if(!entry)return;
  if(!webWorkerReady&&"serviceWorker" in navigator&&window.isSecureContext){
    if(!runWebDownloads.waiting){
      runWebDownloads.waiting=true;
      checkWorker().then(ok=>{if(ok){webWorkerReady=true;runWebDownloads.waiting=false;runWebDownloads();}});
      setTimeout(()=>{
        runWebDownloads.waiting=false;
        if(!webWorkerReady){for(const job of offlineJobs.values())if(!job.native&&job.state==="queued"){job.state="failed";job.error="جرّب إعادة فتح التطبيق لتجهيز التحميل";}updateDownloadUI();}
      },10000);
    }
    return;
  }
  const [key,job]=entry;job.state="active";job.error="";webDownloads++;
  writeWebDownload(key,job).finally(()=>{webDownloads--;updateDownloadUI();if($("#saved-audio"))redrawSavedAudio();runWebDownloads();});
}
async function writeWebDownload(key,job){
  updateDownloadUI();
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),20*60000);
  job.controller=controller;
  try{
    let track;
    if(webWorkerReady){
      track=await resumableDownload(key,job.track,(received,total)=>{
        job.progress=total?Math.min(99,Math.floor(received/total*100)):null;scheduleDownloadUI();
      },controller.signal);
    }else{
      const response=await fetch(key,{mode:"cors",signal:controller.signal});
      if(!response.ok||response.status===206||!response.body)throw new Error("download response");
      const size=Number(response.headers.get("Content-Length"))||0;
      track={...job.track,u:key,size,at:Date.now()};
      const headers={"Content-Type":response.headers.get("Content-Type")||"audio/mpeg",[TRACK_HEADER]:encodeURIComponent(JSON.stringify(track))};
      if(size)headers["Content-Length"]=String(size);
      await (await caches.open(AUDIO_CACHE)).put(key,new Response(response.body,{headers}));
      await storeOfflineDetails(await caches.open(AUDIO_INDEX),key,track);
    }
    offlineTracks.set(key,track);offlineChanged(key);
    if(S.downloadPending)delete S.downloadPending[key];
    save(true);offlineJobs.delete(key);
    if(cur()&&audioKey(cur())===key)toast("اتحفظ ✓ تقدر تسمعه من غير نت من «محفوظاتي»");
  }catch(err){
    if(job.cancelled){await clearPartialSafely(key);return;}
    job.state=navigator.onLine===false?"paused":job.networkInterrupted||job.userHold?"queued":"failed";job.networkInterrupted=false;job.userHold=false;
    if(err?.name==="QuotaExceededError")job.error="المساحة مش كفاية";
    if(cur()&&audioKey(cur())===key&&job.state==="failed")toast(job.error||"الحفظ مكملش، اتأكد من النت وجرّب تاني");
  }finally{clearTimeout(timer);delete job.controller;if(job.cancelled&&offlineJobs.get(key)===job)offlineJobs.delete(key);}
}
window.addEventListener("offline",()=>{
  for(const job of offlineJobs.values())if(!job.native){
    if(job.state==="queued")job.state="paused";
    if(job.state==="active"){job.networkInterrupted=true;job.controller?.abort();}
  }
  updateDownloadUI();
});
window.addEventListener("online",()=>{
  for(const job of offlineJobs.values())if(!job.native&&job.state==="paused")job.state="queued";
  prepareOfflineWorker().finally(()=>{updateDownloadUI();runWebDownloads();});
});
async function removeOffline(keys) {
  const cache = "caches" in window ? await caches.open(AUDIO_CACHE).catch(() => null) : null;
  const index = cache ? await caches.open(AUDIO_INDEX).catch(() => null) : null;
  let deleted = 0;
  for (const key of new Set(keys)) {
    if (!offlineTracks.has(key)) continue;
    try {
      if (nativeTracks.has(key)) {
        if (nativeOffline("remove", key) !== true) continue;
        nativeTracks.delete(key);
      }
      const saved=offlineTracks.get(key);
      if(UQAudio.valid(saved))await UQAudio.remove(saved);
      if (cache) await cache.delete(key);
      offlineTracks.delete(key);
      selectedOffline.delete(key);
      offlineChanged(key);
      await index?.delete(key).catch(() => {});
      deleted++;
    } catch {}
  }
  updateDownloadUI();
  if ($("#saved-audio")) redrawSavedAudio();
  if (deleted) toast(deleted === 1 ? "اتمسح المقطع من الحفظ بدون نت" : `اتمسح ${n2a(deleted)} من المحفوظات`);
  if (deleted < new Set(keys).size) toast("بعض الملفات ماتمسحتش، جرّب تاني");
}

function saveOffline(t) {
  const key = audioKey(t);
  if (!key) return;
  if (offlineTracks.has(key)) { toast("السورة محفوظة بدون نت ✓"); return; }
  enqueueDownloads([t]);
}

function toggleFav(t) {
  const k = S.fav.findIndex((f) => f.u === t.u);
  if (k >= 0) { S.fav.splice(k, 1); toast("اتشال من المفضلة"); }
  else { S.fav.unshift({ t: t.t, s: t.s, d: t.d, u: t.u, img: t.img, live: t.live, v: t.v, yt: t.yt }); toast("اتضاف للمفضلة"); }
  save(true);
}

/* ---- video ---- */
// mp4 files play in <video>; YouTube plays inside the page (youtube-nocookie, no related videos)
const V = { list: [], i: 0, hls: null };
let hlsReady;
const HLS_SRC = "https://cdn.jsdelivr.net/npm/hls.js@1.6.13/dist/hls.min.js";

function stopVideoSource(el) {
  if (V.hls) { V.hls.destroy(); V.hls = null; }
  el.pause();
  el.removeAttribute("src");
  el.load();
}

function playNativeVideo(el, url) {
  el.src = url;
  el.play().catch(() => {});
}

async function playStream(el, t) {
  const native = el.canPlayType("application/vnd.apple.mpegurl");
  const current = () => V.list[V.i] === t && $("#video").classList.contains("open");
  if (native && (IS_IOS || !window.MediaSource)) {
    playNativeVideo(el, t.u);
    return;
  }
  try {
    hlsReady ||= new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = HLS_SRC;
      script.onload = () => resolve(window.Hls);
      script.onerror = () => { script.remove(); reject(new Error("HLS library unavailable")); };
      document.head.append(script);
    }).catch((error) => { hlsReady = null; throw error; });
    const Hls = await hlsReady;
    if (!current() || V.hls) return;
    if (!Hls?.isSupported()) throw new Error("HLS playback unavailable");
    const hls = new Hls();
    V.hls = hls;
    hls.on(Hls.Events.ERROR, (_, info) => {
      if (info.fatal && V.hls === hls) toast("البث مشتغلش، جرّب تاني");
    });
    hls.on(Hls.Events.MANIFEST_PARSED, () => {
      if (V.hls === hls) el.play().catch(() => {});
    });
    hls.loadSource(t.u);
    hls.attachMedia(el);
  } catch {
    if (!current()) return;
    if (native) playNativeVideo(el, t.u);
    else toast("البث مشتغلش، جرّب تاني");
  }
}
function ytSrc(id) {
  const o = encodeURIComponent(location.origin);
  return `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0&modestbranding=1&playsinline=1&iv_load_policy=3&hl=ar&cc_lang_pref=ar&color=white&origin=${o}`;
}
function openVideo(t, list, i) {
  stopDedication();
  A.pause();
  const vids = list ? list.filter((x) => x.v) : [t];
  V.list = vids; V.i = Math.max(0, vids.indexOf(t));
  const v = $("#video");
  if (!v.classList.contains("open")) {
    v.classList.add("open"); v.setAttribute("aria-hidden", "false");
    history.pushState({ video: 1 }, "");
  }
  showVideo();
}
function showVideo() {
  const t = V.list[V.i];
  if (!t) return;
  const v = $("#video"), el = $("#vEl"), box = $("#vYt");
  $("#vTitle").textContent = t.t;
  $("#vSub").textContent = t.yt ? [t.s, t.ch].filter(Boolean).filter((x, k, a) => a.indexOf(x) === k).join(" · ") : (t.s || "");
  v.classList.toggle("yt", !!t.yt);
  stopVideoSource(el);
  if (t.yt) {
    el.hidden = true;
    box.hidden = false;
    $("#vFrame").innerHTML = `<iframe src="${ytSrc(t.yt)}" title="${esc(t.t)}" allow="autoplay; encrypted-media; picture-in-picture; fullscreen; web-share" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>`;
    S.ytSeen ||= {};
    S.ytSeen[t.yt] = Date.now();
    const ids = Object.keys(S.ytSeen);
    if (ids.length > 600) ids.sort((a, b) => S.ytSeen[a] - S.ytSeen[b]).slice(0, ids.length - 600).forEach((k) => delete S.ytSeen[k]);
    save(true);
    $$(`.vcard[data-yt="${t.yt}"], .epcard[data-yt="${t.yt}"]`).forEach((c) => c.classList.add("seen"));
  } else {
    $("#vFrame").innerHTML = ""; box.hidden = true; el.hidden = false;
    if (/\.m3u8(?:[?#]|$)/i.test(t.u)) {
      playStream(el, t);
    } else {
      playNativeVideo(el, t.u);
    }
  }
  const many = V.list.length > 1;
  $("#vPrev").hidden = !many || V.i === 0;
  $("#vNext").hidden = !many || V.i >= V.list.length - 1;
  const nx = V.list[V.i + 1];
  $("#vNextT").textContent = nx ? nx.t : "";
  $("#vCount").textContent = many ? `${n2a(V.i + 1)} من ${n2a(V.list.length)}` : "";
}
function stepVideo(d) {
  const j = V.i + d;
  if (j < 0 || j >= V.list.length) return;
  V.i = j; showVideo();
}
function closeVideo(fromPop) {
  const v = $("#video");
  if (!v.classList.contains("open")) return;
  stopVideoSource($("#vEl"));
  $("#vFrame").innerHTML = "";
  v.classList.remove("open", "yt"); v.setAttribute("aria-hidden", "true");
  if (!fromPop && history.state?.video) history.back();
}

/* ======================================================================
   ROUTER
   ====================================================================== */
const TILES = [
  { t: "دولة التلاوة", m: "الموسمين كاملين بالصوت والصورة", ic: "tv", go: "#/tv", cls: "dawla" },
  { t: "الشيخ الشعراوي", m: "خواطر التفسير صوتاً وصورة", ic: "mic", go: "#/lib/1", p: 999 },
  { t: "المصحف والتفسير", m: "604 صفحة بروايتي حفص وورش", ic: "book", go: "#/mushaf" },
  { t: "رمضان", m: "ختمتي والإمساكية والتراويح والفتاوى", ic: "lantern", go: "#/lib/26" },
  { t: "تحفيظ القرآن", m: "استماع وترديد آية بآية · 13 قارئ", ic: "repeat", go: "#/hifz" },
  { t: "تراث إذاعة القرآن", m: "24 برنامجاً · 2728 تسجيلاً", ic: "radio", go: "#/lib/29", lp: "l29-legacy" },
  { t: "الشيخ كشك", m: "خطب ودروس · 1678 مادة", ic: "mic", go: "#/r/950", p: 950 },
  { t: "المبتهلون", m: "19 مبتهلاً · الابتهالات والتواشيح", ic: "star", go: "#/quran/m", p: 951 },
  { t: "د. مصطفى محمود", m: "العلم والإيمان · 1973 مادة", ic: "atom", go: "#/lib/15", lp: "l15-mahmoud" },
  { t: "المكتبة المرئية", m: "تلاوات وخواطر وابتهالات نادرة", ic: "video", go: "#/watch" },
  { t: "المسلسلات الإسلامية", m: "101 مسلسل · 3451 حلقة", ic: "film", go: "#/lib/17", lp: "l17-0" },
  { t: "المرئيات الإسلامية", m: "25 داعية وعالِم · 8100+ فيديو", ic: "video", go: "#/lib/9", lp: "l9-0" },
  { t: "المديح", m: "المديح النبوي والإنشاد · 948 فيديو", ic: "daf", go: "#/lib/18", lp: "l18-0" },
  { t: "التفسير وعلومه", m: "الطبري وابن كثير · 1520 مادة", ic: "tafsir", go: "#/lib/2" },
  { t: "الحديث الشريف", m: "شروح وكتب · 924 مادة", ic: "quote", go: "#/lib/3" },
  { t: "السنة والشمائل", m: "الشمائل والسنن · 323 مادة", ic: "lantern", go: "#/lib/4" },
  { t: "السيرة النبوية", m: "من المولد إلى الوفاة · 307 مادة", ic: "palm", go: "#/lib/5" },
  { t: "قصص الأنبياء", m: "كما وردت في القرآن · 252 مادة", ic: "ship", go: "#/lib/6" },
  { t: "العقيدة والفقه", m: "التوحيد والفقه · 611 مادة", ic: "dome", go: "#/lib/7" },
  { t: "الأذكار والمسبحة", m: "حصن المسلم والمسبحة · 722 مادة", ic: "beads", go: "#/lib/8" },
  { t: "الرقية الشرعية", m: "مسموعة ومرئية · 177 مادة", ic: "shield", go: "#/lib/25" },
  { t: "أسماء الله الحسنى", m: "الأسماء الـ 99 ومعانيها", ic: "star", go: "#/lib/7/7" },
  { t: "أحكام التجويد", m: "د. أيمن سويد والمتون · 518 مادة", ic: "wave", go: "#/lib/23" },
  { t: "د. محمد راتب النابلسي", m: "خطب ودروس وتفسير · 583 مادة", ic: "mic", go: "#/lib/24", lp: "l24-lectures" },
  { t: "إذاعات القرآن", m: "177 إذاعة بث مباشر", ic: "radio", go: "#/radio" },
  { t: "المكتبة الإسلامية", m: "زاد المعاد والمتون", ic: "books", go: "#/lib/11" },
  { t: "ميراث الأنبياء", m: "دروس وصوتيات وفتاوى", ic: "books", go: "#/lib/11/7" },
  { t: "عالم الأطفال", m: "25 مسلسل كارتون · 873 حلقة", ic: "kid", go: "#/lib/12" },
  { t: "التقويم الإسلامي", m: "التاريخ الهجري والمواسم · 52 مادة", ic: "moon", go: "#/lib/13" },
  { t: "الصلاة والوضوء", m: "نتعلّم خطوة خطوة بالصور", ic: "prayer-rug-v125", go: "#/lib/27" },
  { t: "الحج والعمرة", m: "دليل المناسك المصوّر", ic: "kaaba-v125", go: "#/lib/28" },
  { t: "مكتبة الحديث", m: "البخاري ومسلم والأربعون · 14982 نصاً", ic: "quote", go: "#/lib/34" },
  { t: "حاسبة الزكاة", m: "احسب زكاة المال والذهب والأسهم بدقة", ic: "heart", go: "#/zakat" },
  { t: "الزكاة والصدقة", m: "شرح مبسّط وفتاوى من مصادرها", ic: "heart", go: "#/lib/33" },
  { t: "أدوات المسلم", m: "المواقيت والبحث والتحفيظ والحديث", ic: "star", go: "#/lib/30" },
  { t: "المسابقات", m: "120 سؤالاً بالنتيجة", ic: "q", go: "#/quiz" },
  { t: "البحث في القرآن", m: "ابحث بكلمة من أي آية", ic: "search", go: "#/search?in=quran" },
];

function setTop(title, opts = {}) {
  const top = $("#top");
  if (opts.home) {
    top.innerHTML = `<span class="brand"><svg aria-hidden="true"><use href="#i-logo"/></svg><h1 data-t="ألترا قرآن">ألترا قرآن</h1></span>
      <span class="credit"><small>تصميم وتطوير</small><b data-t="أحمد الحضري">أحمد الحضري</b></span>
      <button class="btn-icon" data-act="cycleTheme" aria-label="تغيير المظهر" title="تغيير المظهر">${ic("palette")}</button><button class="btn-icon" data-go="#/search" aria-label="بحث">${ic("search")}</button>`;
  } else {
    top.innerHTML = `<button class="btn-icon" data-act="back" aria-label="رجوع">${ic("back")}</button><h1>${esc(title)}</h1>
      <button class="btn-icon" data-act="cycleTheme" aria-label="تغيير المظهر" title="تغيير المظهر">${ic("palette")}</button><button class="btn-icon" data-go="#/search" aria-label="بحث">${ic("search")}</button>`;
  }
  document.title = opts.home ? "ألترا قرآن" : `${title} · ألترا قرآن`;
}
function setTab(root) {
  const h = location.hash || "#/";
  root = { r: "quran", index: "mushaf" }[root] || root;
  const links = $$("#tabs a:not(.rail-brand):not(.rail-live)");
  // the most specific link that matches the current address wins
  let best = null;
  for (const a of links) {
    const href = a.getAttribute("href");
    const hit = href === "#/" ? (h === "#/" || h === "#" || h === "") : (h === href || h.startsWith(href + "/") || h.startsWith(href + "?"));
    const fallback = href.slice(2).split("/")[0] === root && !href.includes("/", 2);
    if ((hit || fallback) && (!best || href.length > best.getAttribute("href").length)) best = a;
  }
  links.forEach((a) => { if (a === best) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });
}

let renderToken = 0;
async function route() {
  if ((history.state?.sheet && $("#sheet").classList.contains("open")) ||
      (history.state?.video && $("#video").classList.contains("open"))) return;
  closeSheet(true); closeVideo(true); stopCompass();
  if(voiceSession||nativeVoice106) cancelVoice106();
  if (!location.hash.startsWith("#/hifz")) hifzStop();
  if(!location.hash.startsWith("#/practice"))stopPractice105();
  if (LESSON_VOICE) LESSON_VOICE.pause();
  if (!location.hash.startsWith("#/mushaf")) { document.body.classList.remove("immersive"); BOOK = null; if (FOLLOW.on) stopFollow(); setWakeLock(false); setNightDim(0, false); }
  const hash = location.hash.replace(/^#\/?/, "");
  const [path, qs] = hash.split("?");
  const parts = path.split("/").filter(Boolean).map((part) => {
    try { return decodeURIComponent(part); } catch { return part; }
  });
  if (parts[0] && parts[0] !== "dedication") stopDedication(true);
  const view = $("#view");
  if (!META && parts[0] !== "saved") {
    ++renderToken;
    if (!$("#uq-startup")) showStartupError();
    return;
  }
  view.__after = null;
  const tok = ++renderToken;
  LISTS = {}; listN = 0;
  setTab(parts[0] || "");
  document.body.dataset.screen = parts[0] || "home";
  document.body.dataset.screenDetail = parts[1] || "";
  const R = {
    "": home, quran: quranGallery, r: reciter, mushaf, index: mushafIndex, radio, lib, quiz, saved, search, prayer, tv: dawla, watch,
    hifz, khatma, zakat: zakatPage, listen: sharedListening, dedication: dedicationPage, tools:toolsPage, comfort:comfortPage, car:carPage, tadabbur:tadabburPage, health:health105, packs:packs105, topics:topics105, stats:stats105, practice:practice105, myradio:myRadio105,
  }[parts[0] || ""] || home;
  try {
    const html = await R(parts.slice(1), new URLSearchParams(qs || ""));
    if (tok !== renderToken) return;
    if (typeof html === "string") {
      view.innerHTML = html;
      view.classList.remove("view-enter"); void view.offsetWidth; view.classList.add("view-enter");
    }
    const after = view.__after; view.__after = null;
    if (after) after();
    try { if (!sessionStorage.getItem("keep-scroll")) window.scrollTo(0, 0); sessionStorage.removeItem("keep-scroll"); } catch { window.scrollTo(0,0); }
    updatePlayerUI(false);
    dedicationAfterRender();
    setTimeout(()=>{if(tok===renderToken)syncNative();},150);
  } catch (e) {
    if (tok !== renderToken) return;
    console.error(e);
    view.innerHTML = `<div class="empty"><b>الصفحة دي مفتحتش</b>غالباً النت فصل. اتأكد من الاتصال وجرّب تاني.<div class="btn-row" style="justify-content:center"><button class="btn" data-act="reload">جرّب تاني</button></div></div>`;
  }
}
function after(fn) { const v = $("#view"), prev = v.__after; v.__after = prev ? () => { prev(); fn(); } : fn; }

/* ---------------- HOME ---------------- */
async function home() {
  setTop("", { home: true });
  const today = new Date();
  let hijri = "";
  try { hijri = new Intl.DateTimeFormat("ar-SA-u-ca-islamic-umalqura-nu-latn", { day: "numeric", month: "long", year: "numeric" }).format(today); } catch {}
  const greg = new Intl.DateTimeFormat("ar-EG-u-nu-latn", { weekday: "long", day: "numeric", month: "long" }).format(today);
  const day = Math.floor((today - new Date(today.getFullYear(), 0, 0)) / 864e5);
  const ayah = META.ayat[day % META.ayat.length];
  // compact "pick up where you left off" cards
  const cont = [];
  let featured = "";
  const card = (o) => `<${o.href ? `a href="${o.href}"` : "button"} class="cont k-${o.k}" ${o.act ? `data-act="${o.act}"` : ""}>
      <span class="cont-top"><span class="cont-art">${o.art}</span><span class="cont-btn">${icSm(o.btn || "play", 16)}</span></span>
      <span class="cont-cap">${esc(o.cap)}</span><b class="cont-t">${esc(o.t)}</b><span class="cont-s">${esc(o.s || "")}</span>
      ${o.pct != null ? `<span class="cont-bar"><i style="width:${Math.max(3, Math.min(100, o.pct))}%"></i></span>` : ""}${o.extra || ""}
    </${o.href ? "a" : "button"}>`;
  if (S.last?.q?.length) {
    const t = S.last.q[S.last.i];
    if (t && !t.adhan) {
      const dur = typeof t.dur === "number" ? t.dur : 0;
      featured = card({ k: t.live ? "radio" : "listen", act: "resume", cap: t.live ? "ارجع للإذاعة" : "تابع الاستماع",
        t: t.t, s: t.live ? "بث مباشر" : `${t.s || ""}${S.last.time > 5 ? ` · ${fmtTime(S.last.time)}` : ""}`,
        art: t.img ? `<img src="${esc(t.img)}" alt="">` : icSm(t.live ? "radio" : "mic", 22),
        pct: !t.live && dur ? (S.last.time / dur) * 100 : null });
    }
  }
  const page = Math.max(1, Math.min(604, Number(S.page) || 1));
  const chapter = META.chapters[surahOfPage(page)];
  const readingHref = `#/mushaf/${page}?riwaya=${S.riwaya === "warsh" ? "warsh" : "hafs"}`;
  if (!featured) {
    featured = card({ k: "listen", href: "#/quran", btn: "play", cap: "استمع إلى القرآن",
      t: "أصوات كبار القراء", s: "اختر قارئك المفضل", art: icSm("mic", 32) });
  }
  const marks = bookmarks();
  const lastMark = marks[marks.length - 1];
  if (lastMark && lastMark.page !== S.page) {
    cont.push(card({ k: "mark", href: `#/mushaf/${lastMark.page}?riwaya=${lastMark.riwaya}`, btn: "bookmark", cap: "العلامة",
      t: lastMark.name, s: `صفحة ${n2a(lastMark.page)} · الجزء ${n2a(juzOfPage(lastMark.page))}`, art: icSm("bookmark", 22) }));
  }
  if (S.fav?.length) {
    cont.push(card({ k: "fav", href: "#/saved/favorites", btn: "chev", cap: "المفضلة", t: `${n2a(S.fav.length)} ${S.fav.length === 1 ? "مادة" : "مواد"}`,
      s: S.fav[0].t, art: S.fav[0].img ? `<img src="${esc(S.fav[0].img)}" alt="">` : icSm("heart", 22) }));
  }
  // Use the established local Hijri calendar; feature Ramadan only during the month or its final 30-day countdown.
  const homeRamadan = ramadanState();
  const ramadanSpotlight = !!homeRamadan && (homeRamadan.mode === "in" ||
    (homeRamadan.mode === "wait" && homeRamadan.days >= 0 && homeRamadan.days < 30));
  // V126: every home category receives a photographic cover and a data-backed count.
  // Snapshot counts reflect the bundled library and the YouTube index at release.
  // No extra requests at startup: all covers are local, and lazy-loaded by the browser.
  const coverArt = {
    "#/tv": "dawla", "#/lib/26": "ramadan", "#/hifz": "hifz",
    "#/watch": "watch", "#/lib/17": "drama", "#/lib/9": "visual",
    "#/lib/2": "tafsir", "#/lib/3": "hadith", "#/lib/4": "sunnah",
    "#/lib/5": "seerah", "#/lib/6": "prophets", "#/lib/7": "aqeedah",
    "#/lib/25": "ruqya", "#/lib/7/7": "asma", "#/lib/23": "tajweed",
    "#/lib/11": "library", "#/lib/11/7": "mirath", "#/lib/12": "kids",
    "#/lib/13": "calendar", "#/lib/27": "prayer", "#/lib/28": "hajj",
    "#/lib/34": "hadith-library", "#/zakat": "zakat", "#/lib/33": "charity",
    "#/lib/30": "tools", "#/quiz": "quiz", "#/search?in=quran": "search"
  };
  const originalArt = {
    "#/mushaf": "img/royal-quran.webp",
    "#/radio": "img/royal-radio.webp", "#/lib/8": "img/royal-beads.webp"
  };
  const categoryInfo = {
    "#/tv": ["39 حلقة", "الموسمان كاملين بالصوت والصورة"],
    "#/lib/1": ["3182 مادة", "خواطر التفسير صوتاً وصورة"],
    "#/mushaf": ["604 صفحة", "بروايتي حفص وورش"],
    "#/lib/26": ["8 أقسام", "ختمتي والإمساكية والتراويح والفتاوى"],
    "#/hifz": ["13 قارئًا", "استماع وترديد آية بآية"],
    "#/lib/29": ["2728 تسجيلاً", "24 برنامجاً من التراث"],
    "#/r/950": ["1678 مادة", "خطب ودروس"],
    "#/quran/m": ["19 مبتهلًا", "الابتهالات والتواشيح"],
    "#/lib/15": ["1973 مادة", "العلم والإيمان"],
    "#/watch": ["78026 فيديو", "تلاوات وخواطر وابتهالات نادرة"],
    "#/lib/17": ["3451 حلقة", "101 مسلسل"],
    "#/lib/9": ["8100+ فيديو", "25 داعية وعالِم"],
    "#/lib/18": ["948 فيديو", "المديح النبوي والإنشاد"],
    "#/lib/2": ["1520 مادة", "الطبري وابن كثير"],
    "#/lib/3": ["924 مادة", "شروح وكتب"],
    "#/lib/4": ["323 مادة", "الشمائل والسنن"],
    "#/lib/5": ["307 مادة", "من المولد إلى الوفاة"],
    "#/lib/6": ["252 مادة", "كما وردت في القرآن"],
    "#/lib/7": ["611 مادة", "التوحيد والفقه"],
    "#/lib/8": ["722 مادة", "حصن المسلم والمسبحة"],
    "#/lib/25": ["177 مادة", "مسموعة ومرئية"],
    "#/lib/7/7": ["99 اسمًا", "شرح المعاني والاستماع"],
    "#/lib/23": ["518 مادة", "د. أيمن سويد والمتون"],
    "#/lib/24": ["583 مادة", "خطب ودروس وتفسير"],
    "#/radio": ["177 إذاعة", "بث مباشر"],
    "#/lib/11": ["8 أقسام", "زاد المعاد والمتون"],
    "#/lib/11/7": ["5 أقسام", "دروس وصوتيات وفتاوى"],
    "#/lib/12": ["873 حلقة", "25 مسلسل كارتون"],
    "#/lib/13": ["52 مادة", "التاريخ الهجري والمواسم"],
    "#/lib/27": ["20 خطوة", "نتعلّم بالصور"],
    "#/lib/28": ["14 خطوة", "دليل المناسك المصوّر"],
    "#/lib/34": ["14982 نصاً", "البخاري ومسلم والأربعون"],
    "#/zakat": ["3 أنواع", "زكاة المال والذهب والأسهم"],
    "#/lib/33": ["9 أقسام", "شرح مبسّط وفتاوى من مصادرها"],
    "#/lib/30": ["5 أدوات", "المواقيت والبحث والتحفيظ والحديث"],
    "#/quiz": ["120 سؤالًا", "اختبر معلوماتك واعرف النتيجة"],
    "#/search?in=quran": [`${META.verses.reduce((sum,n)=>sum+Number(n),0)} آية`, "ابحث بكلمة من أي آية"]
  };
  const tile = (x) => {
    const custom = coverArt[x.go];
    const bg = custom ? `img/uq126-${custom}.webp` :
      (x.p ? portrait(x.p) || `img/p/${x.p}.webp` : null) || lpImg(x.lp) || originalArt[x.go];
    const [badgeText, subText] = categoryInfo[x.go];
    const spotlight = x.go === "#/lib/26" && ramadanSpotlight;
    const realPortrait = !custom && (x.p || x.lp);
    return `<a class="uq-royal-tile uq-tile-photo${spotlight ? " uq-tile-hero" : ""}${realPortrait ? " uq-tile-portrait" : ""}" href="${x.go}"><img class="uq-tile-art" src="${esc(bg)}" alt="" loading="lazy" decoding="async"><span class="uq-tile-top"><span class="uq-tile-badge">${esc(badgeText)}</span></span><span class="uq-tile-copy"><b>${esc(x.t)}</b><small>${esc(subText)}</small></span></a>`;
  };
  const faces = RECITERS.filter((r) => r[5] && (r[2] === "q" || r[2] === "k")).slice(0, 24).map((r) => r[0]);
  const zm = zinaMode();
  if (zm) after(drawZina);
  if (NATIVE) after(checkAndroidUpdate);
  return `<div class="home">
  ${dedicationCard()}
  <div class="home-top royal-home">
    <section class="hero royal-hero ${zm ? `has-zina z-${zm}` : ""}">
      ${zm ? `<div class="zina" id="zina" aria-hidden="true"></div><div class="zina-t">${zm === "in" ? "رمضان كريم" : zm === "eid" ? "عيد مبارك" : "أهلاً رمضان"}</div>` : ""}
      <div class="royal-hero-copy">
        <span class="royal-kicker">${S.readAt ? "تابع القراءة" : "اقرأ القرآن الكريم"}</span>
        <h2>سورة ${esc(chapter || META.chapters[0])}</h2>
        <p>صفحة ${n2a(page)}<span class="royal-sep"> · </span>الجزء ${n2a(juzOfPage(page))}</p>
        <span class="royal-reading-progress" role="progressbar" aria-label="موضع القراءة" aria-valuenow="${page}" aria-valuemin="1" aria-valuemax="604"><i style="width:${Math.max(2, page / 604 * 100)}%"></i></span>
        <a class="royal-cta" href="${readingHref}">${ic("book")}<span>افتح المصحف</span></a>
      </div>
    </section>
    ${homePrayerPanel()}
    <div class="royal-listen">${featured}</div>
  </div>
  <div class="royal-quick">
    <a href="#/quran">${ic("people")}<span>القراء</span></a>
    <a href="#/radio">${ic("radio")}<span>الإذاعات</span></a>
    <a href="#/lib/8">${ic("beads")}<span>الأذكار</span></a>
    <a href="#/saved">${ic("heart")}<span>محفوظاتي</span></a>
  </div>
  <a class="uq104-home-tool" href="#/tools"><span class="ic">${ic("star")}</span><span><b>أدوات ألترا قرآن</b><small>وضع السيارة · التدبّر · الختمة العائلية</small></span>${ic("chev")}</a>
  <div id="uq-app-update" hidden></div>
  ${appPromo()}
  ${cont.length ? `<div class="cont-row">${cont.join("")}</div>` : ""}
  <section class="uq-mood-strip" aria-label="سكينة الآن">
    <div class="uq-mood-head"><span>سكينة الآن · اختر ما يناسب قلبك</span></div>
    <div class="uq-mood-pills">
      <button type="button" class="uq-mood-pill" data-act="openMood" data-mood="sakina">سكينة وطمأنينة</button>
      <button type="button" class="uq-mood-pill" data-act="openMood" data-mood="faraj">تفريج هم</button>
      <button type="button" class="uq-mood-pill" data-act="openMood" data-mood="shukr">شكر وامتنان</button>
      <button type="button" class="uq-mood-pill" data-act="openMood" data-mood="sleep">قبل النوم</button>
      <button type="button" class="uq-mood-pill" data-act="openMood" data-mood="morning">بداية اليوم</button>
    </div>
  </section>
  <section class="royal-ayah">
    <div class="date">${esc(greg)}${hijri ? ` · <b>${esc(hijri)}</b>` : ""}</div>
    <blockquote>﴿${esc(ayah[0])}﴾</blockquote>
    <cite>سورة ${esc(ayah[1])} · الآية ${n2a(ayah[2])}</cite>
    <div class="royal-ayah-bar"><button type="button" class="chip royal-ayah-share" data-act="shareHomeAyah" data-text="${esc(ayah[0])}" data-cite="سورة ${esc(ayah[1])} · الآية ${n2a(ayah[2])}">${icSm("share", 14)} شارك كبطاقة</button></div>
  </section>
  ${(() => {
    const Q_SET = new Set(["#/mushaf", "#/hifz", "#/lib/23", "#/lib/2", "#/tv", "#/lib/1", "#/radio", "#/search?in=quran"]);
    const W_SET = new Set(["#/lib/26", "#/lib/8", "#/lib/25", "#/zakat", "#/lib/33", "#/lib/7/7", "#/lib/13", "#/lib/27", "#/lib/28", "#/lib/30"]);
    const qTiles = TILES.filter((x) => Q_SET.has(x.go));
    const wTiles = TILES.filter((x) => W_SET.has(x.go));
    if (ramadanSpotlight) wTiles.sort((a, b) => Number(b.go === "#/lib/26") - Number(a.go === "#/lib/26"));
    const lTiles = TILES.filter((x) => !Q_SET.has(x.go) && !W_SET.has(x.go));
    return `
    <div class="sec-h uq-cat-h"><h2>القرآن والتلاوة</h2><span class="count">${n2a(qTiles.length + 1)}</span></div>
    <div class="tiles uq-tiles-v126">
      <a class="tile feature" href="#/quran">
        <span class="feature-wall" aria-hidden="true">${faces.map((id) => `<img src="${portrait(id)}" alt="" loading="lazy" decoding="async" onerror="this.style.visibility='hidden'">`).join("")}</span>
        <span class="ic">${ic("book")}</span><b>القرآن الكريم</b><small>المصاحف المرتلة لـ ${n2a(RECITERS.filter((r) => r[2] === "q").length)} قارئاً بكل الروايات، وتسجيلات نادرة لأعلام التلاوة</small>
        <span class="feature-go">تصفح القراء ${icSm("chev", 16).replace('class="icon"', 'class="icon flip"')}</span></a>
      ${qTiles.map(tile).join("")}
    </div>
    <div class="sec-h uq-cat-h"><h2>يوم المسلم والعبادات</h2><span class="count">${n2a(wTiles.length)}</span></div>
    <div class="tiles uq-tiles-v126">${wTiles.map(tile).join("")}</div>
    <div class="sec-h uq-cat-h"><h2>المكتبة والتراث الإسلامي</h2><span class="count">${n2a(lTiles.length)}</span></div>
    <div class="tiles uq-tiles-v126">${lTiles.map(tile).join("")}</div>`;
  })()}<div class="home-foot">${visitsHTML()}</div></div>`;
}

/* ---------------- A charitable dedication ---------------- */
function dedicationPortrait(extra = "") {
  return `<span class="uq-dedication-portrait ${extra}"><img src="adel-elhadary.webp" alt="المرحوم عادل الحضري" width="720" height="1755" loading="eager" fetchpriority="high" decoding="async" onerror="this.hidden=true;this.parentElement.classList.add('no-photo')"></span>`;
}
function dedicationPlayer() {
  return `<div class="uq-dedication-player" data-playing="no" role="group" aria-label="تلاوة الإهداء">
    <button type="button" class="uq-dedication-play" data-act="playDedication" aria-label="تشغيل تلاوة الإهداء" aria-pressed="false">${ic("play")}</button>
    <div class="uq-dedication-audio-copy">
      <b>إِنَّا لِلَّهِ وَإِنَّا إِلَيْهِ رَاجِعُونَ</b>
      <small>الشيخ محمد صديق المنشاوي</small>
      <span class="uq-dedication-progress" aria-hidden="true"><i></i></span>
    </div>
    <span class="uq-dedication-meter" aria-hidden="true"><span class="uq-dedication-wave"><i></i><i></i><i></i><i></i><i></i></span><span class="uq-dedication-time" dir="ltr">0:00 / 0:24</span></span>
  </div>`;
}
function dedicationCard() {
  return `<section class="uq-dedication-card uq-memorial-v120"><a class="uq-dedication-main" href="#/dedication" aria-label="صدقة جارية عن روح المرحوم عادل الحضري، اقرأ الإهداء وادعُ له">
    ${dedicationPortrait()}
    <span class="uq-dedication-copy">
      <span class="uq-dedication-kicker">صدقة جارية عن روح المرحوم</span>
      <b>عادل الحضري</b>
      <span class="uq-dedication-blessing">رحمه الله وأسكنه فسيح جناته</span>
      <span class="uq-dedication-link">ادعُ له بالرحمة <span class="uq-memorial-dua-hands" aria-hidden="true">🤲</span></span>
    </span>
  </a>${dedicationPlayer()}</section>`;
}
const DEDICATION_DUAS = [
  { label: "دعاء بالرحمة والمغفرة", text: "اللهم اغفر له وارحمه، وعافه واعفُ عنه، وأكرم نُزُله، ووسّع مُدخله، ونوّر قبره، واجعله من أهل الفردوس الأعلى." },
  { label: "دعاء بأن يكون قبره روضة من الجنة", text: "اللهم اجعل قبره روضةً من رياض الجنة، ولا تجعله حفرةً من حفر النار، وافسح له فيه مدّ بصره، وافرشه من فراش الجنة." },
  { label: "دعاء بالقرآن والأثر الباقي", text: "اللهم اجعل القرآن العظيم رفيقًا له في قبره، وشفيعًا له يوم يلقاك، واكتب له أجر كل حرفٍ يُتلى في هذا العمل إلى يوم الدين." },
  { label: "دعاء بالجمع في الفردوس الأعلى", text: "اللهم أبدله دارًا خيرًا من داره، وأهلًا خيرًا من أهله، واجمعنا به في مستقرّ رحمتك بغير حسابٍ ولا سابقة عذاب." }
];
const DEDICATION_ABACUS_GET = "https://abacus.jasoncameron.dev/get/ultraquran-k3bora/adel-dua";
const DEDICATION_ABACUS_HIT = "https://abacus.jasoncameron.dev/hit/ultraquran-k3bora/adel-dua";
let dedicationDuaIdx = 0;
let dedicationLastPray = 0;

function dedicationToAr(n) {
  return String(Math.max(0, Number(n) || 0)).replace(/\d/g, d => "٠١٢٣٤٥٦٧٨٩"[Number(d)]);
}
function dedicationGetCachedCount() {
  try {
    const v = parseInt(localStorage.getItem("uq_dedication_abacus_v1") || "0", 10);
    return Number.isFinite(v) && v >= 0 ? v : 0;
  } catch { return 0; }
}
function dedicationSetCountUI(val, pop = false) {
  const num = Math.max(0, Number(val) || 0);
  try { localStorage.setItem("uq_dedication_abacus_v1", String(num)); } catch {}
  const el = $("#uq-dua-global-count");
  if (el) {
    el.textContent = dedicationToAr(num);
    if (pop) {
      el.classList.remove("is-pop");
      void el.offsetWidth;
      el.classList.add("is-pop");
      setTimeout(() => el.classList.remove("is-pop"), 280);
    }
  }
}
async function dedicationLoadCount() {
  const cached = dedicationGetCachedCount();
  if (cached > 0) dedicationSetCountUI(cached);
  try {
    const res = await fetch(DEDICATION_ABACUS_GET, { cache: "no-store" });
    if (res.ok) {
      const data = await res.json();
      if (data && typeof data.value === "number" && data.value >= 0) {
        dedicationSetCountUI(data.value);
        return;
      }
    }
  } catch {}
  if (cached === 0) dedicationSetCountUI(0);
}
function dedicationUpdateDuaUI() {
  const item = DEDICATION_DUAS[dedicationDuaIdx] || DEDICATION_DUAS[0];
  const labelEl = $("#uq-dua-label");
  const textEl = $("#uq-dua-text");
  if (labelEl) labelEl.textContent = item.label;
  if (textEl) {
    textEl.classList.add("is-fading");
    setTimeout(() => {
      textEl.textContent = item.text;
      textEl.classList.remove("is-fading");
    }, 140);
  }
  $$(".uq-dua-dot").forEach((d, i) => {
    d.classList.toggle("active", i === dedicationDuaIdx);
    d.setAttribute("aria-selected", String(i === dedicationDuaIdx));
  });
}
function dedicationShiftDua(delta) {
  dedicationDuaIdx = (dedicationDuaIdx + delta + DEDICATION_DUAS.length) % DEDICATION_DUAS.length;
  dedicationUpdateDuaUI();
}
function dedicationPickDua(i) {
  if (i >= 0 && i < DEDICATION_DUAS.length) {
    dedicationDuaIdx = i;
    dedicationUpdateDuaUI();
  }
}
async function dedicationPray() {
  const now = Date.now();
  if (now - dedicationLastPray < 850) return;
  dedicationLastPray = now;
  const optimistic = dedicationGetCachedCount() + 1;
  dedicationSetCountUI(optimistic, true);
  const plaque = $("#uq-dua-plaque");
  if (plaque) {
    plaque.classList.remove("is-blessed");
    void plaque.offsetWidth;
    plaque.classList.add("is-blessed");
    setTimeout(() => plaque.classList.remove("is-blessed"), 1100);
  }
  toast("تقبّل الله دعاءك، وجعله نورًا له في قبره");
  try {
    const res = await fetch(DEDICATION_ABACUS_HIT, { cache: "no-store" });
    if (res.ok) {
      const data = await res.json();
      if (data && typeof data.value === "number" && data.value >= 0) {
        dedicationSetCountUI(data.value, false);
      }
    }
  } catch {}
}
function dedicationOpenCardModal() {
  const item = DEDICATION_DUAS[dedicationDuaIdx] || DEDICATION_DUAS[0];
  openModal(`<div class="uq-tribute-modal-card">
    <div class="uq-tribute-plate">
      <div class="uq-tribute-plate-arch">
        <img src="adel-elhadary.webp" alt="المرحوم عادل الحضري" onerror="this.hidden=true">
      </div>
      <span class="uq-tribute-plate-kicker">صدقة جارية عن روح المرحوم</span>
      <h3>عادل الحضري</h3>
      <p class="uq-tribute-plate-dua">${esc(item.text)}</p>
      <span class="uq-tribute-plate-brand">ألترا قرآن · أثرٌ لا ينقطع</span>
    </div>
    <div class="uq-tribute-modal-actions">
      <button type="button" class="uq-tribute-ameen" data-act="copyDedicationDua">نسخ الدعاء والرابط</button>
      <button type="button" class="uq-tribute-home" data-act="shareDedication">${icSm("share",16)} مشاركة</button>
    </div>
  </div>`);
}
async function dedicationCopyDua() {
  const item = DEDICATION_DUAS[dedicationDuaIdx] || DEDICATION_DUAS[0];
  const url = location.origin + location.pathname + "#/dedication";
  const text = "صدقة جارية عن روح المرحوم عادل الحضري\n" + item.text + "\n" + url;
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      toast("تم نسخ الدعاء والرابط للمشاركة");
      $("#modal")?.classList.remove("open");
      return;
    }
  } catch {}
  shareLink("#/dedication", "ألترا قرآن · صدقة جارية عن روح المرحوم عادل الحضري");
}

function dedicationPage() {
  setTop("أثرٌ لا ينقطع");
  const cur = DEDICATION_DUAS[dedicationDuaIdx] || DEDICATION_DUAS[0];
  const cachedCount = dedicationGetCachedCount();
  const dots = DEDICATION_DUAS.map((_, i) =>
    `<button type="button" class="uq-dua-dot${i === dedicationDuaIdx ? " active" : ""}" data-act="pickDedicationDua" data-idx="${i}" aria-label="دعاء ${i + 1}" aria-selected="${i === dedicationDuaIdx}"></button>`
  ).join("");
  after(() => {
    const box = $("#uq-dua-plaque");
    if (!box || box.dataset.swipeReady) return;
    box.dataset.swipeReady = "1";
    let sx = 0, sy = 0, dx = 0, active = false, horiz = false;
    const textEl = () => $("#uq-dua-text");
    const lblEl = () => $("#uq-dua-label");
    const setDrag = (px, instant) => {
      const t = textEl(), l = lblEl();
      const tr = instant ? "none" : "transform .24s cubic-bezier(.22,1,.36,1), opacity .24s ease";
      const op = px ? String(Math.max(0.45, 1 - Math.abs(px) / 220)) : "";
      const tf = px ? `translateX(${px}px)` : "";
      if (t) { t.style.transition = tr; t.style.transform = tf; t.style.opacity = op; }
      if (l) { l.style.transition = tr; l.style.transform = tf; l.style.opacity = op; }
    };
    box.addEventListener("touchstart", (e) => {
      if (e.target.closest("button, a")) return;
      const t = e.touches[0];
      if (!t) return;
      sx = t.clientX; sy = t.clientY; dx = 0; active = true; horiz = false;
    }, { passive: true });
    box.addEventListener("touchmove", (e) => {
      if (!active) return;
      const t = e.touches[0];
      if (!t) return;
      const mx = t.clientX - sx, my = t.clientY - sy;
      if (!horiz && Math.abs(mx) > 10 && Math.abs(mx) > Math.abs(my) * 1.15) horiz = true;
      if (horiz) {
        dx = mx;
        setDrag(Math.max(-75, Math.min(75, dx * 0.34)), true);
      }
    }, { passive: true });
    const finish = () => {
      if (!active) return;
      active = false;
      const moved = dx; dx = 0;
      setDrag(0, false);
      if (horiz && Math.abs(moved) >= 34) {
        dedicationShiftDua(moved > 0 ? 1 : -1);
      }
      horiz = false;
    };
    box.addEventListener("touchend", finish, { passive: true });
    box.addEventListener("touchcancel", () => { active = false; horiz = false; dx = 0; setDrag(0, false); }, { passive: true });
    let mx0 = 0, mdown = false;
    box.addEventListener("mousedown", (e) => {
      if (e.target.closest("button, a")) return;
      mx0 = e.clientX; mdown = true;
    });
    box.addEventListener("mouseup", (e) => {
      if (!mdown) return;
      mdown = false;
      const diff = e.clientX - mx0;
      if (Math.abs(diff) >= 42) dedicationShiftDua(diff > 0 ? 1 : -1);
    });
  });
  return `<section class="uq-dedication-page uq-sanctuary-v4" aria-labelledby="uq-tribute-title">
    <div class="uq-lg-ambient" aria-hidden="true">
      <div class="uq-lg-photo"></div>
      <div class="uq-lg-orb uq-lg-orb-1"></div>
      <div class="uq-lg-orb uq-lg-orb-2"></div>
      <div class="uq-lg-orb uq-lg-orb-3"></div>
    </div>
    <div class="uq-lg-stack">
      <div class="uq-lg-card uq-lg-hero">
        <div class="uq-lg-crown"><span class="uq-lg-crown-dot" aria-hidden="true"></span><span>أثرٌ لا ينقطع · صدقة جارية</span></div>
        <div class="uq-lg-mihrab-ring">
          <div class="uq-lg-mihrab-bezel">
            ${dedicationPortrait("uq-dedication-large")}
          </div>
        </div>
        <span class="uq-dedication-kicker">عن روح المرحوم</span>
        <h2 id="uq-tribute-title">عادل الحضري</h2>
        <div class="uq-lg-blessing-row"><i aria-hidden="true"></i><p class="uq-dedication-blessing">رحمه الله وأسكنه فسيح جناته</p><i aria-hidden="true"></i></div>
        <p class="uq-tribute-message">أُهدي هذا العمل إلى روحه، رجاءً أن يكون كل حرف يُتلى، وكل علم يُنتفع به، نورًا له وأجرًا لا ينقطع.</p>
      </div>

      <div class="uq-lg-card uq-verse-plaque">
        <p class="uq-verse-arabic">﴿ إِنَّا نَحْنُ نُحْيِي الْمَوْتَىٰ وَنَكْتُبُ مَا قَدَّمُوا وَآثَارَهُمْ ﴾</p>
        <span class="uq-verse-ref">سورة يس · الآية ١٢</span>
      </div>

      <div class="uq-lg-card uq-tribute-dua uq-dua-plaque" id="uq-dua-plaque">
        <div class="uq-live-counter-pill">
          <span class="uq-pulse-dot" aria-hidden="true"></span>
          <span>دعا له بالرحمة عبر الموقع</span>
          <strong id="uq-dua-global-count">${dedicationToAr(cachedCount)}</strong>
          <span>دعوة</span>
        </div>
        <div class="uq-dua-top">
          <span id="uq-dua-label">${cur.label}</span>
          <div class="uq-dua-arrows">
            <button type="button" class="uq-dua-arrow" data-act="prevDedicationDua" aria-label="الدعاء السابق">${icSm("chev",14)}</button>
            <button type="button" class="uq-dua-arrow uq-dua-arrow-next" data-act="nextDedicationDua" aria-label="الدعاء التالي">${icSm("chev",14)}</button>
          </div>
        </div>
        <p id="uq-dua-text">${cur.text}</p>
        <div class="uq-dua-dots" role="tablist" aria-label="أدعية مأثورة">${dots}</div>
        <button type="button" class="uq-tribute-ameen" data-act="prayDedication">آمين · دعوتُ له بالرحمة</button>
      </div>

      <div class="uq-lg-card uq-lg-audio-card">
        ${dedicationPlayer()}
        <div class="uq-tribute-actions">
          <button type="button" class="uq-tribute-share" data-act="openDedicationCard">${icSm("share",17)} مشاركة بطاقة الدعاء</button>
          <a class="uq-tribute-home" href="#/">${icSm("book",17)} تصفح ألترا قرآن</a>
        </div>
      </div>
    </div>
  </section>`;
}

// Chrome on Android can tell whether the Ultra Quran app is already installed (app 1.0.1+)
if (!NATIVE && IS_ANDROID && navigator.getInstalledRelatedApps) {
  navigator.getInstalledRelatedApps().then((apps) => {
    if (apps.some((a) => a.id === "com.k3bora.ultraquran")) { S.appInstalled = 1; save(); $(".royal-app-android")?.remove(); }
  }).catch(() => {});
}

let APP_UPDATE_INFO = null, APP_UPDATE_PROMISE = null, APP_UPDATE_AT = 0;
function versionCmp(a,b) {
  if (!/^\d+\.\d+\.\d+$/.test(a) || !/^\d+\.\d+\.\d+$/.test(b)) return 0;
  const pa=a.split(".").map(Number), pb=b.split(".").map(Number);
  for(let i=0;i<3;i++) if(pa[i]!==pb[i]) return pa[i]-pb[i];
  return 0;
}
async function checkAndroidUpdate() {
  if (!NATIVE) return;
  const slot = $("#uq-app-update");
  try {
    if (!APP_UPDATE_PROMISE && Date.now() - APP_UPDATE_AT > 300000 && navigator.onLine !== false) {
      APP_UPDATE_PROMISE = (async()=>{
        const ctrl = new AbortController(), timeout=setTimeout(()=>ctrl.abort(),4500);
        try {
          const r=await fetch("app/version.json", {cache:"no-store",signal:ctrl.signal});
          if(r.ok) {
            const x=await r.json();
            if (/^\d+\.\d+\.\d+$/.test(x.version) && x.url==="app/UltraQuran.apk" && Number.isInteger(x.versionCode)) APP_UPDATE_INFO=x;
          }
          APP_UPDATE_AT=Date.now();
        } catch {} finally {clearTimeout(timeout);}
      })().finally(()=>{APP_UPDATE_PROMISE=null;});
    }
    if (APP_UPDATE_PROMISE) await APP_UPDATE_PROMISE;
    if (!slot?.isConnected) return;
    const info=APP_UPDATE_INFO, current=String(NATIVE.version?.() || "").trim();
    if (!info || versionCmp(info.version,current)<=0) return;
    slot.hidden=false;
    slot.innerHTML='<div class="install-card uq-upd-card"><span class="install-ic"><img src="icons/royal-icon-192.png?v=3" alt=""></span><span class="grow"><b>تحديث أندرويد '+esc(info.version)+'</b><small>'+esc(info.notes||"مزايا وتحسينات جديدة")+'</small></span><span class="install-btns"><button class="btn" data-act="downloadAndroidUpdate">تحديث</button></span></div>';
  } catch {}
}
function downloadAndroidUpdate() {
  // Use the verified, pre-existing APK URL; native opens the system browser for installation.
  const u = new URL("app/UltraQuran.apk",location.href).href;
  if (NATIVE && typeof NATIVE.openAppUpdate === "function") { NATIVE.openAppUpdate(); return; }
  if (NATIVE) { location.href="https://raw.githubusercontent.com/K3bOra/UltraQuran/main/docs/app/UltraQuran.apk"; return; }
  const a=document.createElement("a");a.href=u;a.download="UltraQuran.apk";document.body.append(a);a.click();a.remove();
}

function appPromo() {
  if (NATIVE) return "";
  const cards=[];
  const logo='<img src="icons/royal-icon-192.png?v=3" alt="" width="46" height="46">';
  const card=(kind,label,detail,action,hide,actLabel)=>`<article class="royal-app-card royal-app-${kind}">
    <div class="royal-app-top"><span class="royal-app-icon">${logo}</span><button type="button" class="royal-app-close" data-act="${hide}" aria-label="إخفاء ${label}">${icSm("x",13)}</button></div>
    <b>${label}</b><small>${detail}</small>
    ${action}
    </article>`;
  if (!isStandalone()&&!S.installHidden) cards.push(card("pwa","ثبّت التطبيق","على الشاشة الرئيسية",`<button type="button" class="royal-app-action" data-act="install">${icSm("dl",16)} تثبيت</button>`,"installHide"));
  if (!S.promoOff&&!S.appInstalled) cards.push(card("android","تطبيق أندرويد","الأذان حتى والتطبيق مقفول",`<a class="royal-app-action" href="${APK_URL}" download="UltraQuran.apk" type="application/vnd.android.package-archive" data-act="promoGot">${icSm("dl",16)} تحميل APK</a>`,"promoHide"));
  return cards.length?`<div class="royal-app-grid">${cards.join("")}</div>`:"";
}
function hideAppCard(el){
  const card=el.closest(".royal-app-card"),grid=card?.parentElement;
  card?.remove();if(grid&&!grid.children.length)grid.remove();
}

/* ---------------- RECITERS ---------------- */
async function quranGallery(parts) {
  const g = parts[0] === "m" ? "m" : "q";
  setTop(g === "m" ? "المبتهلون" : "القرآن الكريم");
  const people = RECITERS.filter((r) => r[2] === g);
  const chips = `<div class="chips" role="group" aria-label="التصنيف">
    <a class="chip" href="#/quran" aria-pressed="${g === "q"}">القراء · ${n2a(RECITERS.filter((r) => r[2] === "q").length)}</a>
    <a class="chip" href="#/quran/m" aria-pressed="${g === "m"}">المبتهلون · ${n2a(RECITERS.filter((r) => r[2] === "m").length)}</a>
    <a class="chip" href="#/r/950" aria-pressed="false">الشيخ كشك</a>
    <a class="chip" href="#/mushaf" aria-pressed="false">المصحف المصوّر</a></div>`;
  after(() => {
    const inp = $("#q");
    inp.addEventListener("input", () => {
      const v = smartNorm106(inp.value), names=new Set(readerMatches108(inp.value).map(r=>r[1]));
      let shown = 0;
      $$(".person").forEach((p) => { const ok = !v || names.has(p.dataset.name) || smartNorm106(p.dataset.name).includes(v); p.hidden = !ok; shown += ok; });
      $("#none").hidden = shown > 0;
    });
  });
  return `${chips}
  <div class="uq104-search-row"><label class="search">${ic("search")}<input id="q" type="search" placeholder="${g === "m" ? "ابحث باسم المبتهل" : "ابحث باسم القارئ"}" autocomplete="off"></label></div>
  <div class="gallery royal-v118-gallery">${people.map((r) => {
    const badgeTxt = r[3] === 2 ? "تسجيلان" :
      (r[3] >= 3 && r[3] <= 10) ? `${n2a(r[3])} تسجيلات` :
      r[3] > 10 ? `${n2a(r[3])} تسجيلًا` :
      (g === "m" ? (r[4] === 1 ? "ابتهال واحد" : r[4] === 2 ? "ابتهالان" : `${n2a(r[4])} ${r[4] <= 10 ? "ابتهالات" : "ابتهالًا"}`) :
      (r[4] === 1 ? "سورة واحدة" : r[4] === 2 ? "سورتان" : `${n2a(r[4])} ${r[4] <= 10 ? "سور" : "سورة"}`));
    const subTxt = r[3] > 1 ? `${n2a(r[4])} ${g === "m" ? "ابتهال" : "تلاوة"}` : (g === "m" ? "منشد ومبتهل" : "قارئ");
    return `<a class="person royal-v118-card" href="#/r/${r[0]}" data-name="${esc(r[1])}">${avatar(r[0], r[1])}<span class="uq-v118-badge">${badgeTxt}</span><span class="uq-v118-info"><b>${esc(r[1])}</b><small><span class="uq-v118-gem" aria-hidden="true"></span><span>${subTxt}</span></small></span></a>`;
  }).join("")}</div>
  <div class="empty" id="none" hidden><b>مفيش نتيجة</b>جرّب تكتب جزء من الاسم بس.</div>`;
}

function norm(s) {
  return String(s || "").replace(/[ً-ٰٟ]/g, "").replace(/[أإآٱ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه").replace(/^ال|\sال/g, " ").toLowerCase().trim();
}

/* ---------------- shared card helpers ---------------- */
const RIWAYAT = [
  ["حفص", "حفص"], ["شعبة", "شعبة"], ["ورش", "ورش"], ["قالون", "قالون"], ["الدوري", "الدوري"], ["دوري", "الدوري"],
  ["السوسي", "السوسي"], ["البزي", "البزي"], ["قنبل", "قنبل"], ["خلف", "خلف"], ["خلاد", "خلاد"],
  ["ابن ذكوان", "ابن ذكوان"], ["هشام", "هشام"], ["الكسائي", "الكسائي"], ["يعقوب", "يعقوب"], ["رويس", "رويس"], ["روح", "روح"],
];
function riwayaOf(name) {
  for (const [k, v] of RIWAYAT) if (name.includes(k)) return v;
  return "حفص";
}
const REC_KINDS = {
  murattal: { label: "المصاحف المرتلة", one: "مرتل", ic: "book" },
  mujawwad: { label: "المصاحف المجودة", one: "مجود", ic: "mic" },
  muallim: { label: "المصحف المعلم", one: "معلم", ic: "kid" },
  rare: { label: "تسجيلات نادرة ومحافل", one: "نادر", ic: "star" },
  alt: { label: "مصادر بديلة", one: "مصدر بديل", ic: "radio" },
};
function kindOf(rec) {
  const n = rec.name;
  if (/مصدر بديل|QuranicAudio/.test(n)) return "alt";
  if ((rec.urls && !rec.siteAudio) || /المكتبة الكاملة|نادر|محافل|حفلات|تسجيلات/.test(n)) return "rare";
  if (/معلم|المعلم/.test(n)) return "muallim";
  if (/مجود/.test(n)) return "mujawwad";
  return "murattal";
}
function recTitle(rec) {
  return rec.name.replace(/^المكتبة الكاملة\s*·\s*/, "").replace(/\s*·\s*(مصدر بديل\s*\(QuranicAudio\)|QuranicAudio)\s*$/, " · QuranicAudio");
}
const archiveId = (u) => (String(u).match(/^https:\/\/archive\.org\/download\/([^/]+)\//) || [])[1] || "";
const thumbOf = (id) => (id ? `https://archive.org/services/img/${encodeURIComponent(id)}` : "");
const icSm = (n, px = 18) => `<svg class="icon" aria-hidden="true" style="width:${px}px;height:${px}px"><use href="#i-${n}"/></svg>`;

function heroHTML({ id, name, facts, stats, bg, src: own, playRef, playLabel, hasBio, badge, shareHash, shareTitle }) {
  const src = own || portrait(id);
  const initChar = esc(initial(name));
  const shortBadge = !badge ? "" :
    /قارئ/.test(badge) ? "القارئ" :
    /خطب/.test(badge) ? "الخطيب" :
    /ابتهال/.test(badge) ? "المنشد" : badge;
  const yrMatches = String(facts || "").match(/\d{4}/g);
  const shortFacts = (yrMatches && yrMatches.length >= 2)
    ? `${yrMatches[0]} – ${yrMatches[yrMatches.length - 1]}`
    : (yrMatches && yrMatches.length === 1 ? yrMatches[0] : (facts || ""));
  const monoFallback = `<div class="uq-v117-mono-fb" aria-hidden="true"><svg viewBox="0 0 80 80" fill="none"><rect x="14" y="14" width="52" height="52" rx="6" stroke="currentColor" stroke-opacity=".38" stroke-width="1.5"/><rect x="14" y="14" width="52" height="52" rx="6" transform="rotate(45 40 40)" stroke="currentColor" stroke-opacity=".38" stroke-width="1.5"/></svg><span>${initChar}</span></div>`;
  const posterInner = src
    ? `<img src="${esc(src)}" alt="${esc(name)}" decoding="async" onerror="this.closest('.uq-v117-poster-in').classList.add('is-fallback');this.remove();">${monoFallback}`
    : monoFallback;
  const posterCls = src ? "uq-v117-poster-in" : "uq-v117-poster-in is-fallback";
  const statsHtml = stats?.length
    ? `<div class="uq-v117-stats-clean">${stats.map(([v, l]) => `<div class="uq-v117-st-row"><span class="uq-v117-st-lbl">${esc(l)}</span><b class="uq-v117-st-num">${esc(v)}</b></div>`).join("")}</div>`
    : "";
  const orbs = [];
  if (hasBio) orbs.push(`<button class="uq-v117-orb" type="button" data-act="jump-bio" aria-label="السيرة الذاتية" title="السيرة الذاتية">${icSm("book", 16)}</button>`);
  if (shareHash) orbs.push(`<button class="uq-v117-orb" type="button" data-act="sharePerson" data-share-hash="${esc(shareHash)}" data-share-title="${esc(shareTitle || name)}" aria-label="مشاركة ${esc(name)}" title="مشاركة">${icSm("share", 16)}</button>`);
  const actsHtml = (playRef || orbs.length)
    ? `<div class="uq-v117-acts">
        ${playRef ? `<button class="uq-v117-btn-gold" type="button" data-play="${esc(playRef)}">${icSm("play", 14)}<span>${esc(playLabel || "تشغيل الآن")}</span></button>` : ""}
        ${orbs.join("")}
      </div>`
    : "";
  return `<section class="uq-lg-pane uq-lg-hero royal-v117-hero" data-hero-src="${esc(src || "")}">
    <div class="uq-v117-grid">
      <div class="uq-v117-poster-frame"><div class="${posterCls}">${posterInner}</div></div>
      <div class="uq-v117-info">
        <div class="uq-v117-head-grp">
          ${shortBadge ? `<span class="uq-v117-role-cap">${icSm("star", 11)}<span>${esc(shortBadge)}</span></span>` : ""}
          <h2 class="uq-v117-name">${esc(name)}</h2>
          ${shortFacts ? `<div class="uq-v117-date-line"><span>${esc(shortFacts)}</span><span class="uq-v117-date-rule" aria-hidden="true"></span></div>` : ""}
        </div>
        ${statsHtml}
      </div>
    </div>
    ${actsHtml}
  </section>`;
}

function bioHTML(bio) {
  if (!bio || !bio.summary) return "";
  return `<div class="bio clamp" id="bio"><p>${esc(bio.summary)}</p>
    <button class="more" data-act="bio">اقرأ السيرة كاملة</button>
    ${bio.source ? `<div class="src">المصدر: ${esc(bio.source)}</div>` : ""}</div>`;
}

function bioTeaserHTML(bio) {
  if (!bio || !bio.summary) return "";
  const life = [bio.born, bio.died].filter(Boolean).join(" – ");
  const metaParts = [];
  if (life) metaParts.push(`<span class="uq-v114-meta-hi">${esc(life)}</span>`);
  if (bio.source) metaParts.push(`<span>المصدر: ${esc(bio.source)}</span>`);
  const metaHtml = metaParts.length
    ? `<div class="uq-v114-bio-meta">${metaParts.join('<span class="uq-v114-meta-dot" aria-hidden="true"></span>')}</div>`
    : "";
  const starSvg = `<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2l2.3 5.2L19.5 7l-2 5 2 5-5.2-.2L12 22l-2.3-5.2L4.5 17l2-5-2-5 5.2.2z"/></svg>`;
  const wmSvg = `<svg class="uq-v114-bio-wm" viewBox="0 0 80 80" fill="none" aria-hidden="true"><rect x="14" y="14" width="52" height="52" rx="4" stroke="currentColor" stroke-width="2"/><rect x="14" y="14" width="52" height="52" rx="4" stroke="currentColor" stroke-width="2" transform="rotate(45 40 40)"/></svg>`;
  return `<section class="uq-lg-pane uq-lg-bio-teaser royal-v114-bio" id="uqBioTeaser">
    ${wmSvg}
    <div class="uq-v114-bio-head">
      <span class="uq-v114-bio-title-wrap">
        <span class="uq-v114-bio-emblem">${starSvg}</span>
        <span class="uq-v114-bio-tag">نبذة عن الشيخ</span>
      </span>
      <button class="uq-lg-bio-toggle uq-v114-bio-cta" type="button" data-act="bio-teaser">اقرأ السيرة كاملة</button>
    </div>
    <p class="uq-lg-bio-text uq-v114-bio-body clamp" id="uqBioTeaserText">${esc(bio.summary)}</p>
    ${metaHtml}
  </section>`;
}

function bioFullHTML(bio) {
  if (!bio || !bio.summary) return "";
  const paras = String(bio.summary).split(/\n+/).map((p) => p.trim()).filter(Boolean);
  const facts = [];
  if (bio.born) facts.push(["تاريخ الميلاد", bio.born]);
  if (bio.died) facts.push(["تاريخ الوفاة", bio.died]);
  if (bio.source) facts.push(["المصدر", bio.source]);
  return `<section class="uq-lg-pane uq-lg-bio-full">
    ${facts.length ? `<div class="uq-lg-facts-grid">${facts.map(([k, v]) => `<div class="uq-lg-fact-box"><small>${esc(k)}</small><strong>${esc(v)}</strong></div>`).join("")}</div>` : ""}
    <div class="uq-lg-bio-paras">${paras.map((p) => `<p>${esc(p)}</p>`).join("")}</div>
  </section>`;
}

function pageWithSide(hero, bio, main) {
  const m = String(hero || "").match(/data-hero-src="([^"]*)"/);
  const echoSrc = m ? m[1] : "";
  const ambient = `<div class="uq-lg-person-ambient" aria-hidden="true">
    ${echoSrc ? `<div class="uq-lg-echo" style="background-image:url('${echoSrc}')"></div>` : ""}
    <div class="uq-lg-porb o1"></div><div class="uq-lg-porb o2"></div><div class="uq-lg-porb o3"></div>
  </div>`;
  const teaser = bio && bio.summary ? bioTeaserHTML(bio) : "";
  return `<div class="rpage uq-lg-page">${ambient}<div class="uq-lg-shell">${hero}${teaser}<div class="rmain uq-lg-main">${main}</div></div></div>`;
}

function bioBlock(bio) {
  if (!bio || !bio.summary) return "";
  return bioTeaserHTML(bio);
}

function videoCard(t, L, i, opts = {}) {
  const th = opts.thumb;
  return `<button class="vcard ${th ? "" : "nothumb"}" data-play="${L}:${i}">
    <span class="vthumb">${th ? `<img src="${esc(th)}" alt="" loading="lazy" decoding="async" onerror="this.remove()">` : `<span class="vnum">${esc(opts.label || n2a(i + 1))}</span>`}
      <span class="vplay">${icSm("play", 20)}</span>${t.dur ? `<span class="vdur">${esc(t.dur)}</span>` : ""}</span>
    <span class="vt">${esc(t.t)}</span></button>`;
}

/* ---------------- RECITER (True Liquid Glass V100) ---------------- */
async function reciter(parts) {
  const id = +parts[0];
  const d = await getJSON(`data/r/${id}.json`);
  const sub = parts[1];
  if (sub === "v") return reciterVideos(d);
  if (sub) return recordingView(d, d.recs.find((r) => String(r.id) === sub) || d.recs[0]);
  setTop(d.name);
  const audioTabLabel = d.group === "k" ? "الخطب" : d.group === "m" ? "الابتهالات" : "المصاحف";
  const total = d.recs.reduce((a, r) => a + r.ch.length, 0);
  const facts = d.bio ? [d.bio.born, d.bio.died].filter(Boolean).join(" · ") : "";
  const materialLabel = d.recs.some(r => r.audioParts) ? "مواد صوتية" :
    d.group === "k" ? "الخطب" : d.group === "m" ? "الابتهالات" :
    d.recs.some(r => kindOf(r) === "rare" || r.ch.length > 114) ? "المقاطع والتلاوات" : "السور";
  const stats = [[n2a(d.recs.length), "التسجيلات"], [n2a(total), materialLabel]];
  const img = portrait(id);
  const playable = (rec) => recTracks(d, rec, img);
  const yk = ytKeyOf(d.group, id);
  const ytRows = d.audioOnly ? [] : await ytRowsOf(yk);
  const totalVideos = ytRows.length + d.videos.length;
  if (totalVideos) stats.push([n2a(totalVideos), "مرئي"]);

  // Primary CTA recording (prefer main murattal or first recording)
  const primaryRec = d.recs.find((r) => d.group === "q" && kindOf(r) === "murattal") || d.recs[0];
  const primaryListId = primaryRec ? reg(playable(primaryRec)) : null;
  const primaryPlayLabel = d.group === "k" ? "تشغيل الخطب" : d.group === "m" ? "تشغيل الابتهالات" : "تشغيل المصحف المرتل";

  // Build unified Videos panel (YouTube + Archive cleanly separated from audio)
  let videosPanelHtml = "";
  if (totalVideos) {
    const who = ytWho(yk);
    const ytTracks = ytRows.length ? ytRowsToTracks(ytRows, who) : [];
    const ytL = ytTracks.length ? reg(ytTracks) : null;
    const archTracks = d.videos.length ? d.videos.map((v) => ({ t: v[0], s: d.name, d: "فيديو", u: v[1], dur: v[2], img, v: true, th: thumbOf(v[3] || archiveId(v[1])) })) : [];
    const archL = archTracks.length ? reg(archTracks) : null;

    const vidCards = [];
    if (ytTracks.length) {
      ytTracks.slice(0, 24).forEach((t, i) => {
        vidCards.push(`<div class="uq-vid-item" data-vsrc="yt" data-vtxt="${esc(norm(t.t + " " + (t.ch || "")))}">${ytCard(t, ytL, i, { sub: true })}</div>`);
      });
    }
    if (archTracks.length) {
      archTracks.slice(0, 24).forEach((t, i) => {
        vidCards.push(`<div class="uq-vid-item" data-vsrc="arch" data-vtxt="${esc(norm(t.t))}">${videoCard(t, archL, i, { thumb: t.th })}</div>`);
      });
    }
    const moreLinks = [];
    if (ytTracks.length > 24) moreLinks.push(`<a class="uq-lg-btn-glass uq-lg-sm-btn" href="#/watch/${yk}">${icSm("video", 15)}فولدر يوتيوب كامل · ${n2a(ytTracks.length)}</a>`);
    if (archTracks.length > 24) moreLinks.push(`<a class="uq-lg-btn-glass uq-lg-sm-btn" href="#/r/${id}/v">${icSm("video", 15)}أرشيف الفيديوهات · ${n2a(archTracks.length)}</a>`);

    videosPanelHtml = `
      <label class="uq-lg-search">${ic("search")}<input id="uqRecVidQ" type="search" placeholder="ابحث في مرئيات ${esc(d.name)}..." autocomplete="off"></label>
      ${(ytTracks.length && archTracks.length) ? `<div class="uq-v114-chips-fade"><div class="uq-sub-filters uq-v114-chips" id="uqVidSrcF" role="group" aria-label="مصدر المرئيات">
        <button class="uq-fchip active" type="button" data-vsrcf="all">الكل (${n2a(totalVideos)})</button>
        <button class="uq-fchip" type="button" data-vsrcf="yt">يوتيوب (${n2a(ytTracks.length)})</button>
        <button class="uq-fchip" type="button" data-vsrcf="arch">نوادر الأرشيف (${n2a(archTracks.length)})</button>
      </div></div>` : ""}
      <div class="vgrid uq-lg-vgrid" id="uqRecVidGrid">${vidCards.join("")}</div>
      ${moreLinks.length ? `<div class="uq-lg-more-row">${moreLinks.join("")}</div>` : ""}`;
  }

  // Build Audio Panel (Grouped Liquid Glass List Rows — ZERO big/small square boxes!)
  let audioPanelHtml = "";
  if (d.recs.length === 1) {
    audioPanelHtml = `<div class="uq-lg-pane uq-lg-tracks-pane">${trackList(playable(d.recs[0]))}</div>`;
  } else {
    const uqKindIcon = (k) => {
      const frame = `<svg class="uq-octa-frame" viewBox="0 0 40 40" fill="none" aria-hidden="true"><rect x="6" y="6" width="28" height="28" rx="4" fill="currentColor" fill-opacity=".07" stroke="currentColor" stroke-opacity=".48" stroke-width="1.2"/><rect x="6" y="6" width="28" height="28" rx="4" transform="rotate(45 20 20)" fill="currentColor" fill-opacity=".07" stroke="currentColor" stroke-opacity=".48" stroke-width="1.2"/></svg>`;
      const g = k === "murattal"
        ? `<svg class="uq-octa-glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 4h6a4 4 0 0 1 4 4v12a3 3 0 0 0-3-3H2z"/><path d="M22 4h-6a4 4 0 0 0-4 4v12a3 3 0 0 1 3-3h7z"/></svg>`
        : k === "mujawwad"
        ? `<svg class="uq-octa-glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="22"/></svg>`
        : k === "muallim"
        ? `<svg class="uq-octa-glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 10L12 5 2 10l10 5 10-5z"/><path d="M6 12v5c3 3 9 3 12 0v-5"/></svg>`
        : k === "rare"
        ? `<svg class="uq-octa-glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><path d="M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4"/></svg>`
        : `<svg class="uq-octa-glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`;
      return frame + g;
    };
    const uqPlayFillSVG = `<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="7,4 20,12 7,20"/></svg>`;
    const uqCleanRecTitle = (raw, riw) => {
      let s = String(raw || "").trim();
      if (riw) {
        s = s.replace(new RegExp(`^${riw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:\s+عن\s+[^\-·]+)?\s*[\-·]\s*`), "").trim();
      }
      if (/^مرتل(\s|$)/.test(s)) s = "المصحف ال" + s;
      return s || raw;
    };
    const rowFor = (rec, kindKey) => {
      const L = reg(playable(rec));
      const riw = d.group === "q" ? riwayaOf(rec.name) : "";
      const fullTitle = recTitle(rec);
      const displayTitle = uqCleanRecTitle(fullTitle, riw);
      const units = rec.audioParts ? ["جزء", "جزآن", "أجزاء", "جزءًا"] :
        d.group === "k" ? ["خطبة", "خطبتان", "خطب", "خطبة"] :
        d.group === "m" ? ["ابتهال", "ابتهالان", "ابتهالات", "ابتهالًا"] :
        (kindKey === "rare" || rec.ch.length > 114) ? ["مقطع", "مقطعان", "مقاطع", "مقطعًا"] :
        ["سورة", "سورتان", "سور", "سورة"];
      const count = rec.ch.length;
      const cnt = count === 1 ? units[0] + (units[0].endsWith("ة") ? " واحدة" : " واحد") :
        count === 2 ? units[1] : `${n2a(count)} ${count >= 3 && count <= 10 ? units[2] : units[3]}`;
      return `<div class="uq-lg-row royal-v113-row" data-riw="${esc(riw)}" data-kind="${esc(kindKey)}">
        <a class="uq-lg-row-link" href="#/r/${id}/${rec.id}" aria-label="${esc(fullTitle)}"></a>
        <span class="uq-lg-row-ic uq-octa ic-${esc(kindKey)}">${uqKindIcon(kindKey)}</span>
        <div class="uq-lg-row-main">
          <div class="uq-lg-row-title">${esc(displayTitle)}</div>
          <div class="uq-lg-row-sub">${riw ? `<span class="uq-lg-row-riw">${esc(riw)}</span><span>·</span>` : ""}<span>${esc(cnt)}</span></div>
        </div>
        <div class="uq-lg-row-acts">
          <button class="uq-lg-play-orb" type="button" data-play="${L}:0" aria-label="تشغيل ${esc(fullTitle)}">${uqPlayFillSVG}</button>
          <span class="uq-lg-chev" aria-hidden="true">${icSm("chev", 14).replace('class="icon"', 'class="icon flip"')}</span>
        </div>
      </div>`;
    };

    if (d.group === "q") {
      const groups = {};
      d.recs.forEach((r) => (groups[kindOf(r)] ||= []).push(r));
      const mainKinds = ["murattal", "mujawwad", "muallim", "rare"].filter((k) => groups[k]?.length);
      const altRecs = groups.alt || [];
      const riws = [...new Set(d.recs.map((r) => riwayaOf(r.name)))];

      if (mainKinds.length > 1) {
        const allMainCnt = mainKinds.reduce((s, k) => s + (groups[k]?.length || 0), 0);
        audioPanelHtml += `<div class="uq-v114-chips-fade"><div class="uq-sub-filters uq-v114-chips" id="uqKindF" role="group" aria-label="تصنيف المصاحف">
          <button class="uq-fchip active" type="button" data-kindf=""><span>الكل</span><span class="uq-cnum">${n2a(allMainCnt)}</span></button>
          ${mainKinds.map((k) => `<button class="uq-fchip" type="button" data-kindf="${k}"><span>${esc(REC_KINDS[k].label)}</span><span class="uq-cnum">${n2a(groups[k].length)}</span></button>`).join("")}
        </div></div>`;
      }
      if (riws.length > 1) {
        audioPanelHtml += `<div class="uq-v114-chips-fade"><div class="uq-sub-filters uq-riw-filters uq-v114-chips" id="uqRiwF" role="group" aria-label="الرواية">
          <button class="uq-fchip active" type="button" data-riwf=""><span>كل الروايات</span></button>
          ${riws.map((r) => `<button class="uq-fchip" type="button" data-riwf="${esc(r)}"><span>${esc(r)}</span></button>`).join("")}
        </div></div>`;
      }

      for (const k of mainKinds) {
        audioPanelHtml += `<section class="uq-lg-group rgroup" data-kind="${k}">
          <div class="uq-lg-group-head">
            <h3 class="uq-lg-group-title"><span class="uq-lg-dot"></span>${esc(REC_KINDS[k].label)}</h3>
            <span class="uq-lg-group-cnt">${n2a(groups[k].length)}</span>
          </div>
          <div class="uq-lg-pane uq-lg-list">${groups[k].map((r) => rowFor(r, k)).join("")}</div>
        </section>`;
      }

      if (altRecs.length) {
        audioPanelHtml += `<section class="uq-lg-group uq-lg-alt-group" id="uqAltGroup">
          <div class="uq-lg-pane uq-lg-list">
            <button class="uq-lg-alt-toggle" type="button" id="uqAltToggle" aria-expanded="false">
              <span>${icSm("radio", 16)} مصادر بث بديلة (${n2a(altRecs.length)})</span>
              <span class="uq-lg-alt-state">عرض ▾</span>
            </button>
            <div class="uq-lg-alt-body" id="uqAltBody" hidden>
              ${altRecs.map((r) => rowFor(r, "alt")).join("")}
            </div>
          </div>
        </section>`;
      }
    } else {
      const grpLabel = d.group === "k" ? "أقسام الخطب" : "مجلدات الابتهالات";
      audioPanelHtml += `<section class="uq-lg-group">
        <div class="uq-lg-group-head">
          <h3 class="uq-lg-group-title"><span class="uq-lg-dot"></span>${esc(grpLabel)}</h3>
          <span class="uq-lg-group-cnt">${n2a(d.recs.length)}</span>
        </div>
        <div class="uq-lg-pane uq-lg-list">${d.recs.map((r) => rowFor(r, "rare")).join("")}</div>
      </section>`;
    }
  }

  const hasBio = !!(d.bio && d.bio.summary);
  const uqTabSub = (id, cnt) => id === "audio" ? `${cnt} تسجيل` : id === "videos" ? `${cnt} مقطع` : "النشأة والأثر";
  const uqTabSvg = (id) => id === "audio"
    ? `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 4h7a4 4 0 0 1 4 4v12a3 3 0 0 0-3-3H2z"/><path d="M22 4h-7a4 4 0 0 0-4 4v12a3 3 0 0 1 3-3h8z"/></svg>`
    : id === "videos"
    ? `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="3"/><polygon points="10,9 16,12 10,15" fill="currentColor" stroke="none"/></svg>`
    : `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M19 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2z"/><path d="M9 8h8M9 12h8M9 16h5"/></svg>`;
  const tabs = [{ id: "audio", label: audioTabLabel, count: n2a(d.recs.length) }];
  if (totalVideos) tabs.push({ id: "videos", label: "المرئيات", count: n2a(totalVideos) });
  if (hasBio) tabs.push({ id: "bio", label: "السيرة", count: "" });

  let body = "";
  if (tabs.length > 1) {
    body += `<nav class="uq-seg-wrap royal-v114-tabs" role="tablist" aria-label="أقسام صفحة الشيخ" id="uqRecSeg" style="--cols:${tabs.length}">
      <span class="uq-v114-tab-slider" id="uqTabSlider" aria-hidden="true"></span>
      ${tabs.map((t, idx) => `<button class="uq-seg-tab uq-v114-cap ${idx === 0 ? "active" : ""}" type="button" role="tab" aria-selected="${idx === 0 ? "true" : "false"}" data-rtab="${t.id}" data-tidx="${idx}">
        <span class="uq-v114-cap-top">${uqTabSvg(t.id)}<span>${esc(t.label)}</span></span>
        <span class="uq-v114-cap-sub">${esc(uqTabSub(t.id, t.count))}</span>
      </button>`).join("")}
    </nav>`;
  }

  body += `<div class="uq-rtab-panel active" id="uq-rpanel-audio">${audioPanelHtml}</div>`;
  if (totalVideos) body += `<div class="uq-rtab-panel" id="uq-rpanel-videos" hidden>${videosPanelHtml}</div>`;
  if (hasBio) body += `<div class="uq-rtab-panel" id="uq-rpanel-bio" hidden>${bioFullHTML(d.bio)}</div>`;

  after(() => {
    const switchTab = (tabId) => {
      let activeIdx = 0;
      $$("#uqRecSeg [data-rtab]").forEach((b, i) => {
        const on = b.dataset.rtab === tabId;
        if (on) activeIdx = Number(b.dataset.tidx ?? i);
        b.classList.toggle("active", on);
        b.setAttribute("aria-selected", String(on));
      });
      const slider = $("#uqTabSlider");
      if (slider) slider.style.transform = `translateX(${-activeIdx * 100}%)`;
      $$(".uq-rtab-panel").forEach((p) => {
        const on = p.id === `uq-rpanel-${tabId}`;
        p.classList.toggle("active", on);
        p.hidden = !on;
      });
      const teaser = $("#uqBioTeaser");
      if (teaser) teaser.hidden = tabId === "bio";
    };

    $("#uqRecSeg")?.addEventListener("click", (e) => {
      const b = e.target.closest("[data-rtab]");
      if (b) switchTab(b.dataset.rtab);
    });

    const jumpBioBtn = $('[data-act="jump-bio"]');
    if (jumpBioBtn) {
      jumpBioBtn.addEventListener("click", () => {
        if ($("#uq-rpanel-bio")) {
          switchTab("bio");
          $("#uqRecSeg")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
        } else {
          const t = $("#uqBioTeaserText");
          if (t) t.classList.remove("clamp");
          $("#uqBioTeaser")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
        }
      });
    }

    const kindF = $("#uqKindF");
    if (kindF) {
      kindF.addEventListener("click", (e) => {
        const b = e.target.closest("[data-kindf]");
        if (!b) return;
        const val = b.dataset.kindf;
        $$("[data-kindf]", kindF).forEach((x) => x.classList.toggle("active", x === b));
        $$(".uq-lg-group.rgroup").forEach((g) => { g.hidden = !!(val && g.dataset.kind !== val); });
        const altG = $("#uqAltGroup");
        if (altG) altG.hidden = !!val;
      });
    }

    const riwF = $("#uqRiwF");
    if (riwF) {
      riwF.addEventListener("click", (e) => {
        const b = e.target.closest("[data-riwf]");
        if (!b) return;
        const r = b.dataset.riwf;
        $$("[data-riwf]", riwF).forEach((x) => x.classList.toggle("active", x === b));
        $$(".uq-lg-row").forEach((row) => { row.hidden = !!(r && row.dataset.riw !== r); });
        $$(".uq-lg-group.rgroup").forEach((g) => { g.hidden = !$$(".uq-lg-row", g).some((row) => !row.hidden); });
      });
    }

    const altBtn = $("#uqAltToggle");
    if (altBtn) {
      altBtn.addEventListener("click", () => {
        const bodyEl = $("#uqAltBody");
        if (!bodyEl) return;
        const open = bodyEl.hidden;
        bodyEl.hidden = !open;
        altBtn.setAttribute("aria-expanded", String(open));
        const st = $(".uq-lg-alt-state", altBtn);
        if (st) st.textContent = open ? "إخفاء ▴" : "عرض ▾";
      });
    }

    // Video tab search & source filter
    let activeVSrc = "all";
    const filterVids = () => {
      const q = norm($("#uqRecVidQ")?.value || "");
      $$("#uqRecVidGrid .uq-vid-item").forEach((item) => {
        const matchSrc = activeVSrc === "all" || item.dataset.vsrc === activeVSrc;
        const matchQ = !q || (item.dataset.vtxt || "").includes(q);
        item.hidden = !(matchSrc && matchQ);
      });
    };
    $("#uqRecVidQ")?.addEventListener("input", filterVids);
    $("#uqVidSrcF")?.addEventListener("click", (e) => {
      const b = e.target.closest("[data-vsrcf]");
      if (!b) return;
      activeVSrc = b.dataset.vsrcf;
      $$("[data-vsrcf]", $("#uqVidSrcF")).forEach((x) => x.classList.toggle("active", x === b));
      filterVids();
    });
  });

  const badge = d.group === "k" ? "خطب ودروس" : d.group === "m" ? "ابتهالات وتواشيح" : "قارئ القرآن الكريم";
  return pageWithSide(heroHTML({
    id, name: d.name, facts, stats, badge,
    playRef: primaryListId ? `${primaryListId}:0` : "",
    playLabel: primaryPlayLabel,
    hasBio,
    shareHash: `#/r/${id}`,
    shareTitle: `ألترا قرآن · ${d.name}`
  }), d.bio, body);
}

function recTracks(d, rec, img) {
  const custom = !!rec.urls && (!rec.siteAudio || rec.audioParts);
  const word = rec.audioParts ? "جزء" : d.group === "k" ? "خطبة" : d.group === "m" ? "ابتهال" : "تلاوة";
  return rec.ch.map((ch) => {
    const title = rec.titles?.[ch] || (custom ? `${word} رقم ${n2a(ch)}` : `سورة ${META.chapters[ch - 1]}`);
    let dur = rec.dur?.[ch];
    if (!dur && !custom) {
      dur = META.durations[ch - 1];
      if (/مجود/.test(rec.name)) dur *= 1.45; else if (/المعلم/.test(rec.name)) dur *= 1.6;
    }
    const info = custom ? `${word} ${n2a(ch)} من ${n2a(rec.ch.length)}` : `${META.madani.includes(ch) ? "مدنية" : "مكية"} · ${n2a(META.verses[ch - 1])} آية`;
    return { t: title, s: d.name, d: recTitle(rec), u: audioUrl(rec, ch), img, info, dur, ch, custom, rid: d.id, recId: rec.id, mj: /مجود/.test(rec.name) };
  });
}

function uqRubSVG(numTxt, size) {
  const s = size || 30;
  const fs = String(numTxt || "").length >= 3 ? "11.5" : "13";
  return `<svg class="scard-rub-svg" width="${s}" height="${s}" viewBox="0 0 40 40" fill="none" aria-hidden="true"><rect x="7.5" y="7.5" width="25" height="25" rx="3" fill="currentColor" fill-opacity=".07" stroke="currentColor" stroke-opacity=".56" stroke-width="1.35"/><rect x="7.5" y="7.5" width="25" height="25" rx="3" transform="rotate(45 20 20)" fill="currentColor" fill-opacity=".07" stroke="currentColor" stroke-opacity=".56" stroke-width="1.35"/><text class="scard-rub-txt" x="20" y="20.6" text-anchor="middle" dominant-baseline="central" font-size="${fs}" font-weight="700">${esc(numTxt)}</text></svg>`;
}
function trackCard(t, L, i, num) {
  const dur = t.dur ? (typeof t.dur === "number" ? fmtTime(t.dur) : t.dur) : "";
  const info = t.live ? "" : (t.info && t.info !== t.t ? t.info : "");
  const isSurahTitle = /^سورة\s+/.test(t.t || "");
  const shortTitle = isSurahTitle ? t.t.replace(/^سورة\s+/, "") : t.t;
  const numTxt = t.live ? "" : String(num);
  const infoHtml = info ? String(info).split(" · ").map(esc).join(' <span class="scard-dot" aria-hidden="true">·</span> ') : "";
  const bodyHref = typeof t.bodyHref === "string" && t.bodyHref.startsWith("#/") ? esc(t.bodyHref) : "";
  const downloadable = !!audioKey(t);
  return `<li data-n="${esc(t.t)}" data-num="${t.live ? "" : esc(num)}"><div class="scard royal-v111" data-u="${esc(t.u)}">
    <button class="scard-main" data-play="${L}:${i}" aria-label="تشغيل ${esc(t.t)}">
      <span class="scard-top">
        <span class="scard-num">${t.live ? icSm("radio", 16) : uqRubSVG(numTxt, 30)}</span>
      </span>
      <span class="scard-body">
        <span class="scard-t">${esc(shortTitle)}</span>
        ${infoHtml ? `<span class="scard-s">${infoHtml}</span>` : ""}
      </span>
      <span class="scard-foot">${t.live ? `<span class="live-badge">مباشر</span>` : dur ? `<span class="scard-dur">${esc(dur)}</span>` : "<span></span>"}<span class="scard-play" aria-hidden="true">${icSm("play", 13)}</span></span>
    </button>
    <span class="scard-tools">${bodyHref ? `<a href="${bodyHref}" aria-label="اقرأ النص" title="اقرأ النص">${icSm("text", 14)}</a>` : ""}${downloadable ? `<button type="button" class="direct-download" data-act="downloadTrack" data-track-download data-list="${L}" data-index="${i}" aria-label="تحميل بدون نت" title="تحميل بدون نت">${icSm("dl", 14)}</button>` : ""}<button type="button" data-fav="${L}:${i}" class="${isFav(t.u) ? "on" : ""}" aria-label="المفضلة" title="المفضلة" aria-pressed="${isFav(t.u)}">${icSm("heart", 14)}</button></span>
    ${downloadable ? `<small class="download-badge" data-download-badge hidden></small><label class="download-pick" hidden><input type="checkbox" value="${i}" aria-label="تحديد ${esc(t.t)}"> تحديد</label>` : ""}
    <span class="scard-progress" aria-hidden="true"><span></span></span>
  </div></li>`;
}
function updateBatchControls() {
  const batch = $("#batch-controls");
  if (!batch || batch.hidden) return;
  const picks = $$("#tracks li:not([hidden]) .download-pick input:not(:disabled)");
  const total = $$("#tracks .download-pick input:checked").length;
  $("#batch-all").disabled = picks.length === 0;
  $("#batch-all").textContent = picks.length && picks.every((p) => p.checked) ? "إلغاء تحديد الظاهر" : "حدد الظاهر";
  $("#batch-download").disabled = total === 0;
  $("#batch-download").textContent = total ? `حمّل ${n2a(total)}` : "حمّل المحدد";
}

function trackMatches110(title, num, value) {
  const query = String(value || "").trim().replace(/[٠-٩۰-۹]/g, d => String("٠١٢٣٤٥٦٧٨٩".includes(d) ? d.charCodeAt(0) - 0x660 : d.charCodeAt(0) - 0x6f0));
  const numeric = query.match(/^(?:(?:سورة|رقم)\s+)?([0-9]+)$/);
  return !query || (numeric ? num !== "" && Number(num) === Number(numeric[1]) : norm(title).includes(norm(query)));
}
function trackList(tracks) {
  const list = reg(tracks);
  const downloadable = tracks.some(audioKey);
  after(() => {
    const filter = $("#tq"), grid = $("#tracks"), batch = $("#batch-controls");
    const vToggle = $("#uq-view-toggle");
    const applyTrackView = (mode) => {
      if (!grid) return;
      const isList = mode === "list";
      grid.classList.toggle("is-list", isList);
      if (vToggle) {
        $$("button[data-tview]", vToggle).forEach((b) => {
          const on = b.dataset.tview === (isList ? "list" : "grid");
          b.classList.toggle("on", on);
          b.setAttribute("aria-pressed", String(on));
        });
      }
      try { localStorage.setItem("uq_track_view", isList ? "list" : "grid"); } catch {}
    };
    let savedView = "grid";
    try { savedView = localStorage.getItem("uq_track_view") || "grid"; } catch {}
    applyTrackView(savedView);
    if (vToggle) {
      vToggle.addEventListener("click", (ev) => {
        const btn = ev.target.closest("button[data-tview]");
        if (btn) applyTrackView(btn.dataset.tview);
      });
    }
    filter?.addEventListener("input", () => {
      $$("li", grid).forEach((li) => { li.hidden = !trackMatches110(li.dataset.n, li.dataset.num, filter.value); });
      updateBatchControls();
    });
    if (!batch) return;
    $("#batch-toggle").onclick = (event) => {
      batch.hidden = !batch.hidden;
      event.currentTarget.setAttribute("aria-expanded", String(!batch.hidden));
      $$(".download-pick", grid).forEach((label) => { label.hidden = batch.hidden; });
      updateDownloadUI();
    };
    grid.addEventListener("change", updateBatchControls);
    $("#batch-all").onclick = () => {
      const picks = $$("li:not([hidden]) .download-pick input:not(:disabled)", grid);
      const selected = !picks.every((p) => p.checked);
      picks.forEach((p) => { p.checked = selected; });
      updateBatchControls();
    };
    $("#batch-download").onclick = () => {
      const items = $$(".download-pick input:checked", grid).map((p) => tracks[+p.value]);
      if (!items.length) return;
      enqueueDownloads(items);
      location.hash = "#/saved/downloads";
    };
    updateDownloadUI();
  });
  return `<div class="btn-row">
    <button class="btn" data-play="${list}:0">${ic("play")}تشغيل الكل</button>
    ${tracks.length > 1 ? `<button class="btn ghost" data-act="shuffle" data-list="${list}">عشوائي</button>` : ""}
    ${downloadable ? `<button class="btn ghost" id="batch-toggle" aria-controls="batch-controls" aria-expanded="false">${ic("dl")}تحديد وتحميل</button>` : ""}
    </div>
    ${downloadable ? `<div class="btn-row personal-actions" id="batch-controls" hidden><button class="chip" id="batch-all">حدد الظاهر</button><button class="btn" id="batch-download" disabled>حمّل المحدد</button></div>` : ""}
    <div class="uq-tracks-bar">
      ${tracks.length > 1 ? `<label class="search uq-tracks-search">${ic("search")}<input id="tq" type="search" placeholder="ابحث عن سورة أو رقم..." autocomplete="off"></label>` : `<span class="uq-tracks-count">✦ ${n2a(tracks.length)} ${tracks.length === 1 ? "تسجيل" : tracks.length <= 10 ? "تسجيلات" : "تسجيلًا"}</span>`}
      <div class="uq-view-toggle" id="uq-view-toggle" role="group" aria-label="نمط عرض السور">
        <button type="button" data-tview="grid" class="on" aria-label="عرض كروت ملكية" title="كروت ملكية" aria-pressed="true"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg></button>
        <button type="button" data-tview="list" aria-label="عرض قائمة مذهّبة" title="قائمة مذهّبة" aria-pressed="false"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><circle cx="4" cy="6" r="1"/><circle cx="4" cy="12" r="1"/><circle cx="4" cy="18" r="1"/></svg></button>
      </div>
    </div>
    <ul class="scard-grid" id="tracks">${tracks.map((t, i) => trackCard(t, list, i, t.custom || !t.ch ? i + 1 : t.ch)).join("")}</ul>`;
}

function recordingView(d, rec) {
  setTop(d.name);
  const img = portrait(d.id);
  const kind = d.group === "q" ? kindOf(rec) : "rare";
  const word = rec.audioParts ? "جزء" : d.group === "k" ? "خطبة" : d.group === "m" ? "ابتهال" : "سورة";
  const riw = d.group === "q" ? riwayaOf(rec.name) : "";
  const head = `<section class="rhead k-${kind}">
    ${avatar(d.id, d.name)}
    <div><span class="kind">${esc(d.group === "q" ? REC_KINDS[kind].one : d.name)}${riw ? ` · رواية ${esc(riw)}` : ""}</span>
    <h2>${esc(recTitle(rec))}</h2><p>${esc(d.name)} · ${n2a(rec.ch.length)} ${word}</p></div></section>`;
  const others = d.recs.length > 1 ? `<div class="chips" aria-label="تسجيلات أخرى">${d.recs.map((r) => `<a class="chip" href="#/r/${d.id}/${r.id}" aria-pressed="${r === rec}">${esc(recTitle(r))}</a>`).join("")}</div>` : "";
  after(() => { const on = $('.chips .chip[aria-pressed="true"]'); if (on) on.scrollIntoView({ inline: "center", block: "nearest" }); });
  return head + others + trackList(recTracks(d, rec, img));
}

function reciterVideos(d) {
  setTop(`فيديوهات ${d.name}`);
  const img = portrait(d.id);
  const vt = d.videos.map((v) => ({ t: v[0], s: d.name, d: "فيديو", u: v[1], dur: v[2], img, v: true, th: thumbOf(v[3] || archiveId(v[1])) }));
  const L = reg(vt);
  after(() => {
    const inp = $("#vq");
    inp?.addEventListener("input", () => {
      const v = norm(inp.value);
      $$(".vgrid .vcard").forEach((c) => { c.hidden = v && !norm(c.textContent).includes(v); });
    });
  });
  return `${vt.length > 8 ? `<label class="search">${ic("search")}<input id="vq" type="search" placeholder="ابحث في الفيديوهات" autocomplete="off"></label>` : ""}
    <div class="vgrid">${vt.map((t, i) => videoCard(t, L, i, { thumb: t.th })).join("")}</div>`;
}

/* ---------------- YOUTUBE: دولة التلاوة + المكتبة المرئية ---------------- */
const ytThumb = (id, q = "mqdefault") => `https://i.ytimg.com/vi/${id}/${q}.jpg`;
function ytTrack(id, t, s, dur, extra = {}) {
  return { t, s, d: "فيديو", u: `https://www.youtube.com/watch?v=${id}`, yt: id, v: true, dur: dur ? fmtTime(dur) : "", th: ytThumb(id), ...extra };
}
const ytSeen = (id) => !!(S.ytSeen && S.ytSeen[id]);
const ytKeyOf = (group, id) => `${group}${id}`;
let YT_META = {};   // preachers' folders: [count, ids, groups, name, library path, poster]
function ytWho(key) {
  if (key === "s1") return { name: "الشيخ محمد متولي الشعراوي", pid: 999, href: "#/lib/1" };
  if (key[0] === "p") {
    const m = YT_META[key] || [];
    return { name: m[3] || "", pid: null, href: m[4] ? `#/lib/${m[4]}` : "#/lib/9", lp: m[5] || "" };
  }
  const id = +key.slice(1);
  const r = RECITERS.find((x) => x[0] === id);
  return { name: r ? r[1] : "", pid: id, href: `#/r/${id}` };
}
// index.json: {key: [count, [first 3 video ids], [folders]]}; s/<key>.json: that sheikh's videos
async function ytIndex() {
  try { return (YT_META = (await getJSON("data/yt/index.json")).keys || {}); } catch { return {}; }
}
// a preacher's picture: his gallery poster when he has one, else the first letter of his name
const whoAvatar = (who) => (who.lp ? `<span class="avatar"><img src="${lpImg(who.lp)}" alt="" loading="lazy" decoding="async"></span>` : avatar(who.pid, who.name));
async function ytRowsOf(key) {
  if (!(await ytIndex())[key]) return [];
  try { return await getJSON(`data/yt/s/${key}.json`); } catch { return []; }
}
function ytCard(t, L, i, opts = {}) {
  return `<button class="vcard yt ${ytSeen(t.yt) ? "seen" : ""}" data-play="${L}:${i}" data-yt="${t.yt}" data-g="${esc(t.g || "")}">
    <span class="vthumb"><img src="${esc(t.th)}" data-fb="${esc(t.img || "")}" alt="" loading="lazy" decoding="async" onload="if(this.naturalWidth<=120){if(this.dataset.fb&&this.src!==this.dataset.fb){this.src=this.dataset.fb;this.classList.add('fb-art');}else this.remove();}" onerror="if(this.dataset.fb&&this.src!==this.dataset.fb){this.src=this.dataset.fb;this.classList.add('fb-art');}else this.remove();">
      <span class="vplay">${icSm("play", 20)}</span>${t.dur ? `<span class="vdur">${esc(t.dur)}</span>` : ""}${ytSeen(t.yt) ? `<span class="vseen">${icSm("check", 12)} شاهدتها</span>` : ""}</span>
    <span class="vt" dir="auto">${esc(t.t)}</span>${opts.sub && t.ch ? `<span class="vs" dir="auto">${esc(t.ch)}</span>` : ""}</button>`;
}
function ytRowsToTracks(rows, who) {
  return rows.map((r) => ytTrack(r[0], r[1], who.name, r[2], { ch: r[4], g: r[5] || "", img: portrait(who.pid) || lpImg(who.lp) || ytThumb(r[0]) }));
}
function ytSection(key, rows, limit = 12) {
  if (!rows || !rows.length) return "";
  const who = ytWho(key);
  const vt = ytRowsToTracks(rows, who);
  const L = reg(vt);
  return `<section class="ytsec"><div class="sec-h"><h2>مرئيات مختارة</h2><a href="#/watch/${key}">فولدر المرئيات · ${n2a(vt.length)}</a></div>
    <div class="vrow">${vt.slice(0, limit).map((t, i) => ytCard(t, L, i, { sub: true })).join("")}</div></section>`;
}

// a folder that opens the sheikh's videos (for Shaarawy, Kishk and the munshids, next to their other folders)
function ytFolder(key, rows) {
  if (!rows || !rows.length) return "";
  const groups = [...new Set(rows.map((r) => r[5]).filter(Boolean))];
  return `<a class="ytfolder" href="#/watch/${key}">
    <span class="wf-thumbs">${rows.slice(0, 3).map((r) => `<img src="${ytThumb(r[0])}" alt="" loading="lazy" decoding="async" onerror="this.style.visibility='hidden'">`).join("")}
      <span class="wf-count">${icSm("video", 13)} ${n2a(rows.length)}</span></span>
    <span class="ytf-t"><span class="rcard-ic">${icSm("video", 20)}</span><b>المرئيات</b><small>${n2a(rows.length)} فيديو بالصوت والصورة${groups.length > 1 ? ` · ${esc(groups.join(" · "))}` : ""}</small>
      <span class="ytf-go">افتح الفولدر ${icSm("chev", 15).replace('class="icon"', 'class="icon flip"')}</span></span></a>`;
}

/* الدعاة: كارت بصورته، وفولدرات برامجه ومواضيعه */
const PREACH_HON = /^(الشيخ|د\.|الحبيب|الإمام)\s+/;
const TOPIC_IC = { "خطب الجمعة": "mic", "مقارنة الأديان": "people", "الإعجاز العلمي": "atom", "قصص الأنبياء": "ship", "الصحابة وآل البيت": "shield",
  "السيرة النبوية": "dome", "التاريخ الإسلامي": "books", "الدار الآخرة": "palm", "رمضان والصيام": "moon", "القرآن وتفسيره": "tafsir", "العبادات": "beads",
  "فتاوى وأحكام": "quote", "الأسرة والمرأة والتربية": "kid", "العقيدة والإيمان": "star", "الرقائق والتزكية": "heart", "الأخلاق والحياة": "lantern",
  "مترجمة ومدبلجة بالعربي": "text", "محاضرات بالإنجليزية": "text", "مواعظ متنوعة": "folder" };
// a drawn cover for a preacher who has no picture in the gallery
function preachArt(name) {
  const m = name.match(PREACH_HON), title = m ? (m[1] === "د." ? "الدكتور" : m[1]) : "";
  return `<span class="lp-art" aria-hidden="true"><svg class="lp-arch" viewBox="0 0 100 150" preserveAspectRatio="none"><path d="M8 150 V62 Q8 24 50 6 Q92 24 92 62 V150"/><path d="M17 150 V64 Q17 33 50 17 Q83 33 83 64 V150"/></svg>
    <span class="lp-star">${icSm("star", 20)}</span>${title ? `<small>${title}</small>` : ""}<b>${esc(name.replace(PREACH_HON, ""))}</b></span>`;
}
function preachCard(k, href) {
  const [count, , groups, name, , poster, about] = YT_META[k];
  return `<a class="lpcard pcard ftile" href="${href}" data-n="${esc(name + " " + (about || ""))}">
    <span class="lp-pic">${poster ? `<img src="${lpImg(poster)}" alt="" loading="lazy" decoding="async" onerror="this.remove()">` : preachArt(name)}
      <span class="lp-badge">${icSm("play", 11)} ${n2a(count)}</span></span>
    <span class="lp-plate"><b>${esc(name)}</b>${about ? `<small class="lp-about">${esc(about)}</small>` : ""}<small>${n2a(count)} فيديو · ${n2a(groups.length)} قسم</small></span></a>`;
}
// the folders of one preacher: his programs first, then the topics
function ytTopicFolders(key, rows) {
  const series = new Set((YT_META[key] || [])[7] || []);
  const gs = [...new Set(rows.map((r) => r[5]).filter(Boolean))];
  const card = (g) => {
    const gi = gs.indexOf(g), rs = rows.filter((r) => r[5] === g), isS = series.has(g);
    const top = [...rs].sort((a, b) => b[3] - a[3]).slice(0, 3);
    return `<a class="wfold tfold ${isS ? "series" : ""}" href="#/watch/${key}/${gi}">
      <span class="wf-thumbs">${top.map((r) => `<img src="${ytThumb(r[0])}" alt="" loading="lazy" decoding="async" onerror="this.style.visibility='hidden'">`).join("")}
        <span class="wf-count">${icSm("video", 13)} ${n2a(rs.length)}</span>${isS ? `<span class="tf-tag">برنامج</span>` : ""}</span>
      <span class="tf-t"><span class="tf-ic">${icSm(isS ? "tv" : TOPIC_IC[g] || "folder", 17)}</span><span><b>${esc(g)}</b><small>${n2a(rs.length)} ${isS ? "حلقة" : "فيديو"}</small></span></span></a>`;
  };
  const S = gs.filter((g) => series.has(g)), T = gs.filter((g) => !series.has(g));
  return { S: S.map(card).join(""), T: T.map(card).join(""), nS: S.length, nT: T.length };
}

/* دولة التلاوة */
const DAWLA_ART = `<span class="dawla-art" aria-hidden="true"><svg viewBox="0 0 200 120"><g fill="none" stroke="currentColor" stroke-width="1.4">
  <path d="M100 8 L112 20 L100 32 L88 20 Z"/><path d="M60 118 V70 a40 40 0 0 1 80 0 V118"/><path d="M72 118 V74 a28 28 0 0 1 56 0 V118"/>
  <path d="M20 118 V88 a18 18 0 0 1 36 0 V118 M144 118 V88 a18 18 0 0 1 36 0 V118"/><circle cx="100" cy="20" r="3"/></g></svg></span>`;
async function dawla(parts) {
  setTop("دولة التلاوة");
  const d = await getJSON("data/yt/dawla.json");
  const seasons = d.seasons || [];
  if (!seasons.length) return `<div class="empty"><b>الحلقات لسه بتتجهز</b>جرّب كمان شوية.</div>`;
  const sn = +parts[0] || seasons[0].n;
  const season = seasons.find((s) => s.n === sn) || seasons[0];
  const nowS = seasons[0];
  const latest = nowS.eps[nowS.eps.length - 1];
  const all = seasons.flatMap((s) => s.eps);
  const hours = Math.round(all.reduce((a, e) => a + (e.d || 0), 0) / 3600);
  const toTracks = (s) => s.eps.map((e) => ytTrack(e.id, `${s.title} · ${e.label}`, e.sub || "دولة التلاوة", e.d, { ep: e, img: ytThumb(e.id) }));
  const nowL = reg(toTracks(nowS));
  const L = season === nowS ? nowL : reg(toTracks(season));
  const tracks = LISTS[L];
  // first episode of the season the viewer hasn't watched yet
  const nextUp = nowS.eps.findIndex((e) => !ytSeen(e.id));
  const resume = nextUp > 0 && nextUp < nowS.eps.length - 1 ? nextUp : -1;
  const cards = tracks.map((t, i) => {
    const e = t.ep, final = e.n === 0, seen = ytSeen(e.id);
    return `<button class="epcard ${seen ? "seen" : ""} ${final ? "final" : ""}" data-play="${L}:${i}" data-yt="${e.id}">
      <span class="ep-thumb"><img src="${esc(t.th)}" alt="" loading="lazy" decoding="async" onerror="this.remove()">
        <span class="ep-no">${final ? icSm("star", 16) : `<small>حلقة</small>${n2a(e.n)}`}</span>
        <span class="vplay">${icSm("play", 20)}</span>${t.dur ? `<span class="vdur">${esc(t.dur)}</span>` : ""}
        ${seen ? `<span class="vseen">${icSm("check", 12)} شاهدتها</span>` : ""}</span>
      <span class="ep-txt"><b>${esc(e.label)}</b>${e.sub ? `<small>${esc(e.sub)}</small>` : ""}</span></button>`;
  }).join("");
  return `<section class="dhero">
      <img class="dhero-bg" src="${ytThumb(latest.id, "hqdefault")}" alt="" decoding="async">
      <span class="pl-corner tl"></span><span class="pl-corner tr"></span><span class="pl-corner bl"></span><span class="pl-corner br"></span>
      <div class="dhero-in">
        <span class="dh-k">${icSm("star", 12)} ${esc(nowS.title)} يُعرض الآن</span>
        <h2 class="dh-t">دولة التلاوة</h2>
        <p class="dh-s">${esc(d.sub || "")}</p>
        <div class="dh-stats"><span><b>${n2a(seasons.length)}</b>${seasons.length === 1 ? "موسم" : "مواسم"}</span><span><b>${n2a(all.length)}</b>حلقة</span><span><b>${n2a(hours)}</b>ساعة</span></div>
        <div class="dh-btns">
          <button class="btn" data-play="${nowL}:${nowS.eps.length - 1}">${ic("play")}أحدث حلقة · ${esc(latest.label)}</button>
          ${resume >= 0 ? `<button class="btn ghost" data-play="${nowL}:${resume}">كمّل من ${esc(nowS.eps[resume].label)}</button>` : ""}
        </div>
      </div>
      <button class="dh-feature" data-play="${nowL}:${nowS.eps.length - 1}" aria-label="شاهد ${esc(latest.label)}">
        <img src="${ytThumb(latest.id, "hqdefault")}" alt="" decoding="async"><span class="vplay">${icSm("play", 26)}</span>
        <span class="dh-feat-cap"><small>${esc(nowS.title)} · أحدث حلقة</small><b>${esc(latest.label)}</b></span></button>
    </section>
    ${seasons.length > 1 ? `<div class="chips season-chips" role="group" aria-label="المواسم">${seasons.map((s) => `<a class="chip" href="#/tv/${s.n}" aria-pressed="${s === season}">${esc(s.title)} · ${n2a(s.eps.length)} ${s.eps.length > 10 ? "حلقة" : "حلقات"}</a>`).join("")}</div>` : ""}
    <div class="sec-h"><h2>${esc(season.title)}</h2><span class="count">${esc(season.years || "")}</span></div>
    <div class="epgrid">${cards}</div>
    <div class="btn-row"><a class="btn ghost" href="#/lib/16">${icSm("video", 16)}مقتطفات وتصفيات الموسمَين</a></div>
    <p class="yt-src">${icSm("video", 14)} الحلقات من القناة الرسمية للبرنامج على يوتيوب · ${esc(d.by || "")}</p>`;
}

/* المكتبة المرئية: دولة التلاوة + مختارات المشايخ */
const WATCH_GROUPS = [
  ["أعلام التلاوة المصرية", (k) => k[0] === "q"],
  ["الشيخ محمد متولي الشعراوي", (k) => k === "s1"],
  ["الشيخ عبد الحميد كشك", (k) => k[0] === "k"],
  ["المبتهلون", (k) => k[0] === "m"],
  ["الدعاة والعلماء", (k) => k[0] === "p"],
];
async function watch(parts) {
  if (parts[0]?.[0] === "p") return watchPreacher(parts[0], await ytRowsOf(parts[0]), parts[1]);
  if (parts[0]) return watchOne(parts[0], await ytRowsOf(parts[0]));
  const idx = await ytIndex();
  setTop("المكتبة المرئية");
  let dawlaCard = "";
  try {
    const d = await getJSON("data/yt/dawla.json");
    const s = d.seasons[0], e = s.eps[s.eps.length - 1];
    const n = d.seasons.reduce((a, x) => a + x.eps.length, 0);
    dawlaCard = `<a class="wfeature" href="#/tv"><img src="${ytThumb(e.id, "hqdefault")}" alt="" decoding="async">
      <span class="wf-in"><span class="dh-k">${icSm("star", 12)} ${esc(s.title)} يُعرض الآن</span><b>دولة التلاوة</b><small>الموسمين كاملين · ${n2a(n)} حلقة</small>
      <span class="feature-go">شاهد الحلقات ${icSm("chev", 16).replace('class="icon"', 'class="icon flip"')}</span></span></a>`;
  } catch {}
  const keys = Object.keys(idx).filter((k) => idx[k][0]);
  const order = (k) => { if (k[0] === "p") return +k.slice(1); const i = RECITERS.findIndex((r) => r[0] === +k.slice(1)); return i < 0 ? 999 : i; };
  let body = "", total = 0;
  for (const [title, pick] of WATCH_GROUPS) {
    const ks = keys.filter(pick).sort((a, b) => order(a) - order(b));
    if (!ks.length) continue;
    const n = ks.reduce((a, k) => a + idx[k][0], 0);
    total += n;
    body += `<div class="sec-h wgroup-h"><h2>${esc(title)}</h2><span class="count">${ks.length > 1 ? `${n2a(ks.length)} فولدر · ` : ""}${n2a(n)} فيديو</span></div>
      <div class="wfolders ${ks.length === 1 ? "one" : ""}">${ks.map((k) => {
        const who = ytWho(k), [count, ids, groups] = idx[k];
        return `<a class="wfold" href="#/watch/${k}">
          <span class="wf-thumbs">${ids.map((id) => `<img src="${ytThumb(id)}" alt="" loading="lazy" decoding="async" onerror="this.style.visibility='hidden'">`).join("")}
            <span class="wf-count">${icSm("video", 13)} ${n2a(count)}</span></span>
          <span class="wf-who">${whoAvatar(who)}<span><b>${esc(who.name)}</b><small>${esc((k[0] === "p" && idx[k][6]) || groups.slice(0, 3).join(" · ") || "مرئيات مختارة")}</small></span></span></a>`;
      }).join("")}</div>`;
  }
  return `${dawlaCard}<p class="lead">مختارات بالصوت والصورة لأعلام التلاوة المصرية والشعراوي وكشك والمبتهلين${total ? ` · ${n2a(total)} فيديو` : ""}. كل شيخ ليه فولدر، وجوه الفولدر حاجته متقسمة.</p>${body}
    <p class="yt-src">${icSm("video", 14)} الفيديوهات من يوتيوب، ومختارة من الأكتر مشاهدة لكل شيخ، وبتشتغل هنا على طول.</p>`;
}
function watchOne(key, rows, folder) {
  const who = ytWho(key);
  setTop(folder || (who.name ? `مرئيات ${who.name}` : "المكتبة المرئية"));
  const vt = ytRowsToTracks(rows, who), L = reg(vt);
  const groups = [...new Set(vt.map((t) => t.g).filter(Boolean))];
  const cnt = (g) => vt.filter((t) => t.g === g).length;
  const PAGE = 60;
  after(() => {
    const inp = $("#vq"), chips = $("#gF"), grid = $("#wgrid"), more = $("#wmore");
    let g = "", limit = PAGE;
    const apply = () => {
      const v = norm(inp?.value || "");
      const hits = [];
      vt.forEach((t, i) => { if ((!g || t.g === g) && (!v || norm(t.t + " " + (t.ch || "")).includes(v))) hits.push(i); });
      grid.innerHTML = hits.slice(0, limit).map((i) => ytCard(vt[i], L, i, { sub: true })).join("");
      $("#none").hidden = hits.length > 0;
      more.hidden = hits.length <= limit;
      more.textContent = `اعرض المزيد · فاضل ${n2a(hits.length - limit)}`;
    };
    more.addEventListener("click", () => { limit += PAGE * 2; apply(); });
    inp?.addEventListener("input", () => { limit = PAGE; apply(); });
    chips?.addEventListener("click", (e) => {
      const b = e.target.closest("[data-gf]");
      if (!b) return;
      g = b.dataset.gf; limit = PAGE;
      $$("[data-gf]", chips).forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
      apply();
    });
  });
  const series = folder && ((YT_META[key] || [])[7] || []).includes(folder);
  return `<section class="rhead k-mujawwad">${whoAvatar(who)}<div><span class="kind">${folder ? esc(who.name) : "المكتبة المرئية"}</span><h2>${esc(folder || who.name)}</h2>
      <p>${n2a(vt.length)} ${series ? "حلقة" : "فيديو"} · ${folder ? `<a href="#/watch/${key}">كل أقسام الشيخ</a>` : `<a href="${who.href}">${who.lp || who.pid ? "صفحة الشيخ" : "المرئيات الإسلامية"}</a>`}</p></div></section>
    ${groups.length > 1 ? `<div class="chips sticky-chips" role="group" aria-label="الأقسام" id="gF">
      <button class="chip" aria-pressed="true" data-gf="">الكل · ${n2a(vt.length)}</button>
      ${groups.map((g) => `<button class="chip" aria-pressed="false" data-gf="${esc(g)}">${esc(g)} · ${n2a(cnt(g))}</button>`).join("")}</div>` : ""}
    ${vt.length > 8 ? `<label class="search">${ic("search")}<input id="vq" type="search" placeholder="ابحث في الفيديوهات" autocomplete="off"></label>` : ""}
    <div class="vgrid" id="wgrid">${vt.slice(0, PAGE).map((t, i) => ytCard(t, L, i, { sub: true })).join("")}</div>
    <div class="btn-row more-row"><button class="btn ghost" id="wmore" ${vt.length > PAGE ? "" : "hidden"}>اعرض المزيد · فاضل ${n2a(vt.length - PAGE)}</button></div>
    <div class="empty" id="none" hidden><b>مفيش نتيجة</b>جرّب كلمة تانية أو قسم تاني.</div>`;
}

function watchPreacher(key, rows, gi) {
  const gs = [...new Set(rows.map((r) => r[5]).filter(Boolean))];
  if (gi != null && gs[+gi]) return watchOne(key, rows.filter((r) => r[5] === gs[+gi]), gs[+gi]);
  const who = ytWho(key), m = YT_META[key] || [], f = ytTopicFolders(key, rows);
  setTop(who.name);
  const vt = ytRowsToTracks(rows, who), L = reg(vt);
  after(() => {
    const inp = $("#vq"), grid = $("#wgrid"), folders = $("#tfs");
    inp.addEventListener("input", () => {
      const v = norm(inp.value);
      const hits = v ? vt.map((t, i) => [t, i]).filter(([t]) => norm(t.t + " " + (t.ch || "") + " " + t.g).includes(v)) : [];
      folders.hidden = !!v; grid.hidden = !v;
      grid.innerHTML = hits.slice(0, 90).map(([t, i]) => ytCard(t, L, i, { sub: true })).join("");
      $("#none").hidden = !v || hits.length > 0;
    });
  });
  return `<section class="rhead k-mujawwad">${whoAvatar(who)}<div><span class="kind">الدعاة والعلماء</span><h2>${esc(who.name)}</h2>
      <p>${n2a(rows.length)} فيديو${f.nS ? ` · ${n2a(f.nS)} برنامج` : ""} · ${n2a(f.nT)} موضوع${m[4] ? ` · <a href="${who.href}">مكتبته</a>` : ""}</p></div></section>
    ${m[6] ? `<p class="lead">${esc(m[6])}</p>` : ""}
    <label class="search">${ic("search")}<input id="vq" type="search" placeholder="ابحث في كل فيديوهات الشيخ" autocomplete="off"></label>
    <div id="tfs">
      ${f.nS ? `<div class="sec-h"><h2>البرامج والسلاسل</h2><span class="count">${n2a(f.nS)}</span></div><div class="wfolders">${f.S}</div>` : ""}
      ${f.nT ? `<div class="sec-h"><h2>حسب الموضوع</h2><span class="count">${n2a(f.nT)}</span></div><div class="wfolders">${f.T}</div>` : ""}
    </div>
    <div class="vgrid" id="wgrid" hidden></div>
    <div class="empty" id="none" hidden><b>مفيش نتيجة</b>جرّب كلمة تانية.</div>
    <p class="yt-src">${icSm("video", 14)} من قناة الشيخ الرسمية والقنوات الإسلامية على يوتيوب، ومتقسمة على برامجه ومواضيعه.</p>`;
}

/* ---------------- RADIO ---------------- */
const CAIRO_RADIO = { t: "إذاعة القرآن الكريم من القاهرة", s: "جمهورية مصر العربية", d: "بث مباشر · الإذاعة المصرية", live: true, cairo: true,
  u: "https://stream.radiojar.com/8s5u5tpdtwzuv", alt: ["https://radio.xecod.com/station/quran-cairo"], img: "img/cairo-radio.svg" };
function playCairo() { playList([{ ...CAIRO_RADIO }], 0); }
let SHEIKH_INDEX = null;
const nameKey = (t) => qnorm(String(t || "")).replace(/^(اذاعه|الشيخه|الشيخ|القارئ|القاري|شيخ)\s+/, "").replace(/\s*-.*$/, "").replace(/[^\u0621-\u064A\s]/g, " ").replace(/\s+/g, " ").trim();
function sheikhIdFor(name) {
  if (!SHEIKH_INDEX) {
    SHEIKH_INDEX = RECITERS.filter((r) => r[5]).map((r) => {
      const k = nameKey(r[1]);
      const toks = k.split(" ").filter((w) => w !== "بن" && w !== "ابن");
      return { id: r[0], flat: k.replace(/ /g, ""), first: toks[0], last: toks[toks.length - 1], n: toks.length };
    });
  }
  const full = qnorm(String(name || "")).replace(/[^\u0621-\u064A]/g, "");
  const k = nameKey(name), flat = k.replace(/ /g, "");
  const toks = k.split(" ").filter((w) => w !== "بن" && w !== "ابن");
  let hit = SHEIKH_INDEX.find((x) => x.flat === flat);
  if (!hit && toks.length >= 2) hit = SHEIKH_INDEX.find((x) => x.n >= 2 && x.first === toks[0] && x.last === toks[toks.length - 1]);
  if (!hit) hit = SHEIKH_INDEX.find((x) => x.flat.length >= 8 && full.includes(x.flat));
  return hit ? hit.id : null;
}
async function radio() {
  setTop("إذاعات القرآن");
  const rs = await getJSON("data/radios.json");
  const tracks = rs.map((r) => ({ t: r[0], s: "إذاعة القرآن الكريم", d: "بث مباشر على مدار الساعة", u: r[1], live: true, img: portrait(sheikhIdFor(r[0])) }));
  const L = reg(tracks);
  const CL = reg([{ ...CAIRO_RADIO }]);
  after(() => {
    const inp = $("#q");
    inp.addEventListener("input", () => {
      const v = norm(inp.value);
      $("#cairo").hidden = v && !norm(CAIRO_RADIO.t + " مصر القاهره").includes(v);
      $$("#radios > li").forEach((li) => { li.hidden = v && !norm(li.dataset.name).includes(v); });
    });
  });
  return `<section class="shero"><span class="medal">${icSm("radio", 34)}</span><h2>إذاعات القرآن الكريم</h2>
    <p>${n2a(rs.length)} إذاعة بث مباشر على مدار الساعة، بتفضل شغالة في الخلفية حتى لو قفلت الشاشة</p></section>
  <label class="search">${ic("search")}<input id="q" type="search" placeholder="ابحث باسم القارئ أو الإذاعة" autocomplete="off"></label>
  <div class="rad cairo" id="cairo" data-u="${esc(CAIRO_RADIO.u)}">
    <button class="cairo-main" data-play="${CL}:0" aria-label="تشغيل ${esc(CAIRO_RADIO.t)}">
      <span class="rad-art"><img src="${CAIRO_RADIO.img}" alt=""><span class="rad-on"></span></span>
      <span class="cairo-txt"><small>الإذاعة الأولى · مصر <span class="eq" aria-hidden="true"><i></i><i></i><i></i><i></i></span></small><b>${esc(CAIRO_RADIO.t)}</b><span class="live-badge">بث مباشر على مدار الساعة</span></span>
      <span class="cairo-play">${icSm("play", 26)}</span></button>
    <button class="rad-fav ${isFav(CAIRO_RADIO.u) ? "on" : ""}" data-fav="${CL}:0" aria-label="المفضلة">${ic("heart")}</button></div>
  <ul class="radio-grid" id="radios">${tracks.map((t, i) => `<li data-name="${esc(t.t)}"><div class="rad" data-u="${esc(t.u)}">
    <button class="rad-main" data-play="${L}:${i}" aria-label="تشغيل ${esc(t.t)}">
      <span class="rad-art">${t.img ? `<img src="${esc(t.img)}" alt="" loading="lazy">` : icSm("radio", 26)}<span class="rad-on"></span></span>
      <span class="rad-t">${esc(t.t)}</span><span class="live-badge">مباشر</span></button>
    <button class="rad-fav ${isFav(t.u) ? "on" : ""}" data-fav="${L}:${i}" aria-label="المفضلة">${ic("heart")}</button></div></li>`).join("")}</ul>`;
}

/* ---------------- LIBRARY ---------------- */
const kidsOf = (n) => n && (n.folders || n.items || n.children || null);
const nodeTitle = (n) => n.title || "";
const SEC_ICON = { 1: "mic", 2: "tafsir", 3: "quote", 4: "lantern", 5: "palm", 6: "ship", 7: "dome", 8: "beads", 9: "video", 11: "books", 12: "kid", 13: "moon",
  15: "atom", 16: "tv", 17: "film", 18: "daf", 23: "wave", 24: "mic", 25: "shield", 26: "lantern", 27: "p-noon", 28: "dome", 29: "radio",
  30: "star", 33: "heart", 34: "quote" };
// cover picture of a whole section (the plugin's gallery posters, img/lp/<name>.webp)
const SEC_ART = { 15: "l15-mahmoud", 24: "l24-lectures", 29: "l29-legacy" };
const lpImg = (name) => (name ? `img/lp/${name}.webp` : null);
const ytSecs = (d) => { const p = String(d || "").split(":").map(Number); return p.some(isNaN) ? 0 : p.reduce((a, v) => a * 60 + v, 0); };
// the source page of an item (Miraath al-Anbiya …): the receiver shows a QR code, the site a link
const srcBtn = (k) => (typeof k.src === "string" && /^https:\/\//.test(k.src) ? `<a class="btn ghost src-btn" href="${esc(k.src)}" target="_blank" rel="noopener">${icSm("share", 17)}${/miraath\.net/.test(k.src) ? "افتح المصدر على موقع ميراث الأنبياء" : "افتح صفحة المصدر"}</a>` : "");
const isYt = (k) => !kidsOf(k) && typeof k.youtube_id === "string" && typeof k.audio !== "string";

function countLeaves(n) {
  const k = kidsOf(n);
  if (!k) return { a: typeof n.audio === "string" && !n.video ? 1 : 0,
    v: n.episode_count || (n.video || n.youtube_id ? 1 : 0),
    t: !n.audio && !n.youtube_id && !n.series_ref && n.body ? 1 : 0 };
  return k.reduce((acc, c) => { const x = countLeaves(c); acc.a += x.a; acc.v += x.v; acc.t += x.t; return acc; }, { a: 0, v: 0, t: 0 });
}
function folderKind(n) {
  const c = countLeaves(n);
  if (c.v && !c.a) return "video";
  if (c.a) return "audio";
  return "text";
}
const KIND_IC = { video: "video", audio: "mic", text: "text" };

// big folders (preachers' archives, hadith books) live in their own file and load when opened
const REF_RE = /^(?:visual-r7-[a-z0-9-]+|hadith-(?:bukhari|muslim|nawawi)-\d+)$/;
async function refKids(n) {
  if (!n || kidsOf(n)) return n;
  if (n.series_ref) {
    const library = await getJSON("data/lib/17.json");
    const series = library.items.find((item) => item.id === n.series_ref);
    n.items = kidsOf(series) || [];
  } else if (typeof n.folder_ref === "string" && REF_RE.test(n.folder_ref)) {
    const d = await getJSON(`data/lib/${n.folder_ref}.json`);
    n.items = (d && d.items) || [];
  }
  return n;
}

async function lib(parts) {
  const sec = parts[0];
  if (sec === "14") { location.replace("#/quiz"); return null; }
  const root = await getJSON(`data/lib/${sec}.json`);
  let node = root; const trail = [];
  for (const p of parts.slice(1)) { await refKids(node); const k = kidsOf(node); if (!k || !k[+p]) break; node = k[+p]; trail.push(+p); }
  await refKids(node);
  const kids = kidsOf(node);
  setTop(nodeTitle(node));
  const base = `#/lib/${sec}${trail.length ? "/" + trail.join("/") : ""}`;
  if (sec === "12" && Array.isArray(node.questions)) return quizView(node, true);
  if (node.link && !kids) { location.replace(node.link); return null; }
  if (!kids && Array.isArray(node.steps)) return lessonView(node, root);
  if (!kids) return leafView(node, base, root);

  const posterId = node.poster_id || (root.bio && sec === "1" ? 999 : null);
  const img = portrait(posterId) || lpImg(node.poster) || lpImg(SEC_ART[sec]);
  const c = countLeaves(node);
  if (node === root && sec === "9") { const idx = await ytIndex(); c.v += Object.keys(idx).filter((k) => k[0] === "p").reduce((a, k) => a + idx[k][0], 0); }
  const stats = [];
  if (c.a) stats.push([n2a(c.a), "صوتية"]);
  if (c.v) stats.push([n2a(c.v), "فيديو"]);
  if (c.t) stats.push([n2a(c.t), "موضوع"]);

  // ---- header
  let head;
  if (node === root) {
    if (root.bio) {
      head = heroHTML({ id: posterId, src: img, name: root.bio.name, facts: [root.bio.born, root.bio.died].filter(Boolean).join(" · "), stats, badge: root.title, hasBio: !!root.bio.summary, shareHash: base, shareTitle: `ألترا قرآن · ${root.bio.name}` });
    } else {
      head = `<section class="shero"><span class="medal">${icSm(SEC_ICON[sec] || "star", 34)}</span>
        <h2>${esc(root.title)}</h2>${root.sub ? `<p>${esc(root.sub)}</p>` : ""}
        ${stats.length ? `<div class="stats">${stats.map(([v, l]) => `<span><b>${esc(v)}</b>${esc(l)}</span>`).join("")}</div>` : ""}</section>`;
    }
  } else {
    const kind = folderKind(node);
    head = `<section class="rhead k-${kind === "video" ? "mujawwad" : kind === "audio" ? "murattal" : "muallim"}">
      ${img ? `<span class="avatar"><img src="${img}" alt="" decoding="async"></span>` : `<span class="avatar">${icSm(KIND_IC[kind], 34)}</span>`}
      <div><span class="kind">${esc(node.type_label || root.title)}</span><h2>${esc(node.title)}</h2>
      <p>${esc(node.badge || node.count_label || "")}</p></div></section>
      ${node.summary || node.body ? `<p class="lead">${esc(node.summary || node.body)}</p>` : ""}
      ${srcBtn(node) ? `<div class="btn-row">${srcBtn(node)}</div>` : ""}`;
  }

  // ---- body: folders as cards, leaves as list or video grid
  let folders = [], leaves = [];
  kids.forEach((k, i) => (kidsOf(k) || k.series_ref || (k.folder_ref && REF_RE.test(k.folder_ref))
    || (sec === "12" && k.poster && (k.link || k.questions)) ? folders : leaves).push([k, i]));
  let body = "", preach = "";
  if (node === root && sec === "9") {
    const idx = await ytIndex();
    const ks = Object.keys(idx).filter((k) => k[0] === "p").sort((a, b) => +a.slice(1) - +b.slice(1));
    const inLib = new Set();
    const cards = ks.map((k) => {
      const m = String(idx[k][4] || "").match(/^9\/(\d+)$/);
      if (m) inLib.add(+m[1]);
      return preachCard(k, m ? `${base}/${m[1]}` : `#/watch/${k}`);
    });
    if (ks.length) {
      const n = ks.reduce((a, k) => a + idx[k][0], 0);
      folders = folders.filter(([, i]) => !inLib.has(i));
      preach = `<div class="sec-h"><h2>الدعاة والعلماء</h2><span class="count">${n2a(ks.length)} داعية · ${n2a(n)} فيديو</span></div>
        <label class="search">${ic("search")}<input id="pq" type="search" placeholder="ابحث باسم الشيخ أو الموضوع" autocomplete="off"></label>
        <div class="lpgrid" id="ptiles">${cards.join("")}</div>`;
      after(() => {
        const inp = $("#pq");
        inp?.addEventListener("input", () => {
          const v = norm(inp.value);
          $$("#ptiles .ftile").forEach((t) => { t.hidden = v && !norm(t.dataset.n).includes(v); });
        });
      });
    }
  }
  if (folders.length) {
    const compact = folders.length > 10;
    const big = folders.length <= 3 && node === root && root.bio;
    const gallery = folders.filter(([k]) => k.poster).length >= Math.max(2, folders.length * 0.6);
    body += `<div class="sec-h"><h2>${preach ? "برامج وسلاسل" : compact && !gallery ? "الفولدرات" : "الأقسام"}</h2><span class="count">${n2a(folders.length)}</span></div>`;
    if (gallery) {
      body += `${compact ? `<label class="search">${ic("search")}<input id="fq" type="search" placeholder="ابحث بالاسم" autocomplete="off"></label>` : ""}
        <div class="lpgrid" id="ftiles">${folders.map(([k, i]) => `<a class="lpcard ftile" href="${esc(k.link || `${base}/${i}`)}" data-n="${esc(k.title)}">
          <span class="lp-pic">${k.poster ? `<img src="${lpImg(k.poster)}" alt="" loading="lazy" decoding="async" onerror="this.remove()">` : ""}<span class="lp-ic">${icSm(KIND_IC[folderKind(k)], 26)}</span></span>
          <span class="lp-plate"><b>${esc(k.title)}</b><small>${esc(k.count_label || k.badge || "")}</small></span></a>`).join("")}</div>`;
      if (compact) after(() => {
        const inp = $("#fq");
        inp.addEventListener("input", () => {
          const v = norm(inp.value);
          $$("#ftiles .ftile").forEach((t) => { t.hidden = v && !norm(t.dataset.n).includes(v); });
        });
      });
    } else if (big) {
      body += `<div class="poster-grid">${folders.map(([k, i]) => {
        const kind = folderKind(k);
        return `<a class="poster k-${kind}" href="${base}/${i}">
          ${img ? `<span class="poster-bg" style="background-image:url('${img}')"></span>` : ""}
          <span class="poster-ic">${icSm(KIND_IC[kind], 30)}</span>
          <span class="poster-t">${esc(k.title)}</span>
          <span class="poster-m">${esc(k.badge || "")}</span>
          <span class="poster-s">${esc(k.subtitle || "")}</span>
          <span class="poster-go">افتح ${icSm("chev", 16).replace('class="icon"', 'class="icon flip"')}</span></a>`;
      }).join("")}</div>`;
    } else if (compact) {
      body += `<label class="search">${ic("search")}<input id="fq" type="search" placeholder="ابحث في الفولدرات" autocomplete="off"></label>
        <div class="ftiles" id="ftiles">${folders.map(([k, i], n) => `<a class="ftile" href="${base}/${i}" data-n="${esc(k.title)}">
          <span class="fnum">${n2a(n + 1)}</span><b>${esc(k.title.replace(/^(خواطر|تفسير)\s+/, ""))}</b><small>${esc(k.count_label || k.badge || "")}${k.riwayas_label && k.riwayas_label !== k.count_label ? ` · ${esc(k.riwayas_label)}` : ""}</small></a>`).join("")}</div>`;
      after(() => {
        const inp = $("#fq");
        inp.addEventListener("input", () => {
          const v = norm(inp.value);
          $$("#ftiles .ftile").forEach((t) => { t.hidden = v && !norm(t.dataset.n).includes(v); });
        });
      });
    } else {
      body += `<div class="fgrid">${folders.map(([k, i]) => {
        const kind = folderKind(k);
        return `<a class="fcard k-${kind}" href="${base}/${i}">
          <span class="fcard-top"><span class="rcard-ic">${icSm(KIND_IC[kind], 20)}</span>${k.type_label ? `<span class="pill">${esc(k.type_label)}</span>` : ""}</span>
          <b>${esc(k.title)}</b>
          ${k.subtitle ? `<small class="fsub">${esc(k.subtitle)}</small>` : ""}
          <span class="fmeta">${esc(k.count_label || k.badge || "")}${k.riwayas_label && k.count_label ? `<i>${esc(k.riwayas_label)}</i>` : ""}</span></a>`;
      }).join("")}</div>`;
    }
  }
  if (["12", "16", "17"].includes(sec) && leaves.length && leaves.every(([k]) => isYt(k) || (k.video && typeof k.audio === "string"))) {
    return head + libraryEpisodes(leaves.map(([k]) => k), node, img);
  }
  const yts = leaves.filter(([k]) => isYt(k));
  const others = leaves.filter(([k]) => typeof k.audio !== "string" && !isYt(k));
  if (leaves.length) {
    const videos = leaves.filter(([k]) => k.video && typeof k.audio === "string");
    const audios = leaves.filter(([k]) => typeof k.audio === "string" && !k.video);
    if (others.length) {
      body += `<div class="sec-h"><h2>${others.some(([k]) => k.counter) ? "المسبحة والأذكار" : "المواضيع"}</h2><span class="count">${n2a(others.length)}</span></div>
        <div class="fgrid">${others.map(([k, i]) => {
          const go = k.link || (k.edition ? `#/r/${META.edmap[k.edition] || ""}/${k.edition}` : `${base}/${i}`);
          const icon = k.counter ? "beads" : k.link ? "star" : k.steps ? "book" : k.edition ? "play" : "text";
          return `<a class="fcard k-${k.counter ? "mujawwad" : k.edition || k.link ? "audio" : "text"}" href="${go}">
            <span class="fcard-top"><span class="rcard-ic">${icSm(icon, 20)}</span>${k.counter ? `<span class="pill">${(S.tasbih && S.tasbih[`${base}/${i}`]) ? `${n2a(S.tasbih[`${base}/${i}`])} / ` : ""}${n2a(k.counter)} مرة</span>` : ""}</span>
            <b>${esc(k.title)}</b>${k.subtitle || k.badge ? `<small class="fsub">${esc(k.badge || k.subtitle)}</small>` : ""}</a>`;
        }).join("")}</div>`;
    }
    if (audios.length) {
      const tracks = audios.map(([k, i]) => ({ t: k.title, s: root.bio ? root.bio.name : root.title, d: k.subtitle || "", u: k.audio, img, live: !!k.live, dur: k.duration || "", info: k.subtitle && k.subtitle !== k.title ? k.subtitle : (k.badge || ""), bodyHref: k.body ? `${base}/${i}` : "" }));
      body += `${folders.length || others.length ? `<div class="sec-h"><h2>الصوتيات</h2><span class="count">${n2a(tracks.length)}</span></div>` : ""}` + trackListLib(tracks);
    }
    if (videos.length) {
      const vt = videos.map(([k]) => ({ t: k.title, s: root.bio ? root.bio.name : root.title, d: "فيديو", u: k.audio, img, v: true, dur: k.duration || "", id: archiveId(k.audio) }));
      const unique = new Set(vt.map((x) => x.id)).size === vt.length;
      const L = reg(vt);
      body += `${audios.length || folders.length ? `<div class="sec-h"><h2>الفيديو</h2><span class="count">${n2a(vt.length)}</span></div>` : ""}
        <div class="vgrid">${vt.map((t, n) => videoCard(t, L, n, { thumb: unique ? thumbOf(t.id) : "", label: (t.t.match(/الآيا?ت?\s*([\d–\-]+)/) || [])[1] || n2a(n + 1) })).join("")}</div>`;
    }
  }
  if (yts.length) {
    const who = root.bio ? root.bio.name : root.title;
    const vt = yts.map(([k]) => ytTrack(k.youtube_id, k.title, who, ytSecs(k.duration), { img: img || ytThumb(k.youtube_id), g: k.group || "" }));
    const L = reg(vt);
    if (vt.length > 12) after(() => {
      const inp = $("#yq");
      inp?.addEventListener("input", () => {
        const v = norm(inp.value);
        $$("#ytgrid .vcard").forEach((c) => { c.hidden = v && !norm(c.textContent).includes(v); });
      });
    });
    body += `${folders.length || others.length ? `<div class="sec-h"><h2>الفيديو</h2><span class="count">${n2a(vt.length)}</span></div>` : ""}
      <div class="btn-row"><button class="btn" data-play="${L}:0">${ic("play")}${vt.length > 1 ? "شغّل من الأول" : "شاهد"}</button></div>
      ${vt.length > 12 ? `<label class="search">${ic("search")}<input id="yq" type="search" placeholder="ابحث في الحلقات" autocomplete="off"></label>` : ""}
      <div class="vgrid" id="ytgrid">${vt.map((t, n) => ytCard(t, L, n)).join("")}</div>`;
  }
  {
    const idx = await ytIndex();
    const here = trail.length ? `${sec}/${trail.join("/")}` : "";
    const mine = Object.keys(idx).find((k) => k[0] === "p" && idx[k][4] && idx[k][4] === here);
    if (mine) {
      const rows = await ytRowsOf(mine), f = ytTopicFolders(mine, rows);
      body = `<div class="sec-h"><h2>مرئياته على يوتيوب</h2><a href="#/watch/${mine}">كل الفيديوهات · ${n2a(rows.length)}</a></div>
        ${f.nS ? `<h3 class="tf-h">${icSm("tv", 16)} البرامج والسلاسل <span>${n2a(f.nS)}</span></h3><div class="wfolders">${f.S}</div>` : ""}
        ${f.nT ? `<h3 class="tf-h">${icSm("folder", 16)} حسب الموضوع <span>${n2a(f.nT)}</span></h3><div class="wfolders">${f.T}</div>` : ""}
        ${body ? `<div class="sec-sep"></div>` : ""}` + body;
    }
    body = preach + body;
  }
  if (node === root && sec === "1") {
    const rows = await ytRowsOf("s1");
    if (rows.length && body.includes('<div class="poster-grid">')) {
      body = body.replace(/(<div class="poster-grid">[\s\S]*?)(<\/div>)(?![\s\S]*poster-grid)/, (m0, a, b) => a + `<a class="poster k-video" href="#/watch/s1">
          <span class="poster-bg" style="background-image:url('${ytThumb(rows[0][0], "hqdefault")}')"></span>
          <span class="poster-ic">${icSm("video", 30)}</span><span class="poster-t">المرئيات</span>
          <span class="poster-m">${n2a(rows.length)} فيديو من يوتيوب</span><span class="poster-s">تفسير وخواطر · لقاءات · قصص · دروس</span>
          <span class="poster-go">افتح ${icSm("chev", 16).replace('class="icon"', 'class="icon flip"')}</span></a>` + b);
    } else body = ytFolder("s1", rows) + body;
  }
  if (node === root && sec === "16") return head + `<div class="btn-row"><a class="btn ghost" href="#/tv">${icSm("tv", 16)}الحلقات الكاملة</a></div>` + body;
  if (node === root) return pageWithSide(head, root.bio || null, body);
  return head + body;
}

function libraryEpisodes(episodes, folder, img) {
  const tracks = episodes.map((ep) => {
    const title = ep.subtitle && ep.subtitle !== ep.title ? `${ep.title} · ${ep.subtitle}` : ep.title;
    const owner = ep.owner || folder.title;
    if (isYt(ep)) return ytTrack(ep.youtube_id, title, owner, ytSecs(ep.duration), { img: img || ytThumb(ep.youtube_id) });
    return { t: title, s: owner, d: "فيديو", u: ep.audio, img, v: true, dur: ep.duration || "" };
  });
  const list = reg(tracks);
  const card = (t, i) => t.yt ? ytCard(t, list, i) : videoCard(t, list, i, { thumb: img, label: n2a(i + 1) });
  const pageSize = 60;
  if (tracks.length > 12) after(() => {
    const input = $("#series-search"), grid = $("#series-videos"), more = $("#series-more");
    let max = pageSize;
    const render = () => {
      const q = norm(input.value);
      const hits = tracks.map((t, i) => [t, i]).filter(([t]) => norm(t.t).includes(q));
      grid.innerHTML = hits.slice(0, max).map(([t, i]) => card(t, i)).join("");
      if (!hits.length) grid.textContent = "مفيش نتائج للاسم ده";
      more.hidden = hits.length <= max;
    };
    input.addEventListener("input", () => { max = pageSize; render(); });
    more.onclick = () => { max += pageSize; render(); };
  });
  return `<div class="btn-row"><button class="btn" data-play="${list}:0">${ic("play")}${tracks.length > 1 ? "شغّل من الأول" : "شاهد"}</button></div>
    ${tracks.length > 12 ? `<label class="search">${ic("search")}<input id="series-search" type="search" placeholder="ابحث في الحلقات" autocomplete="off"></label>` : ""}
    <div class="vgrid" id="series-videos">${tracks.slice(0, pageSize).map(card).join("")}</div>
    ${tracks.length > 12 ? `<div class="btn-row"><button class="btn ghost" id="series-more"${tracks.length <= pageSize ? " hidden" : ""}>عرض المزيد</button></div>` : ""}`;
}

function trackListLib(tracks) {
  const L = reg(tracks);
  if (tracks.length > 12) {
    after(() => {
      const inp = $("#tq");
      inp?.addEventListener("input", () => {
        const v = norm(inp.value);
        $$("#tracks li").forEach((li) => { li.hidden = v && !norm(li.dataset.n).includes(v); });
      });
    });
  }
  return `<div class="btn-row">${tracks.length > 1 ? `<button class="btn" data-play="${L}:0">${ic("play")}تشغيل الكل</button><button class="btn ghost" data-act="shuffle" data-list="${L}">عشوائي</button>` : `<button class="btn" data-play="${L}:0">${ic("play")}استمع</button>`}</div>
    ${tracks.length > 12 ? `<label class="search">${ic("search")}<input id="tq" type="search" placeholder="ابحث في القائمة" autocomplete="off"></label>` : ""}
    <ul class="scard-grid" id="tracks">${tracks.map((t, i) => trackCard(t, L, i, i + 1)).join("")}</ul>`;
}

function leafView(node, base, root) {
  // swipeable cards: every readable sibling of this item (Names of Allah, adhkar, tasbih, articles…)
  const parentPath = base.split("/").slice(0, -1).join("/");
  const myIndex = +base.split("/").pop();
  let parent = root;
  const trail = parentPath.replace(/^#\/lib\/\d+\/?/, "").split("/").filter(Boolean).map(Number);
  for (const i of trail) parent = kidsOf(parent)[i];
  const sibs = (kidsOf(parent) || []).map((k, i) => [k, i]).filter(([k]) => !kidsOf(k) && !k.link && !k.steps && (k.body || k.counter || (k.audio && k.body)));
  if (!sibs.some(([, i]) => i === myIndex)) sibs.splice(0, sibs.length, [node, myIndex]);
  const start = Math.max(0, sibs.findIndex(([, i]) => i === myIndex));
  const total = sibs.length;
  const slide = ([k, i], n) => {
    let track = "";
    if (typeof k.audio === "string") {
      const t = { t: k.title, s: root.title, d: k.subtitle || k.badge || "", u: k.audio, live: !!k.live, v: !!k.video };
      track = `<div class="btn-row"><button class="btn" data-play="${reg([t])}:0">${ic(t.v ? "video" : "play")}${t.v ? "شاهد الفيديو" : "استمع"}</button></div>`;
    }
    else if (isYt(k)) {
      const t = ytTrack(k.youtube_id, k.title, root.title, ytSecs(k.duration));
      track = `<div class="btn-row"><button class="btn" data-play="${reg([t])}:0">${ic("video")}شاهد الفيديو</button></div>`;
    }
    if (srcBtn(k)) track = track ? track.replace('</div>', `${srcBtn(k)}</div>`) : `<div class="btn-row">${srcBtn(k)}</div>`;
    const key = `${parentPath}/${i}`;
    const c0 = (S.tasbih && S.tasbih[key]) || 0;
    const tas = k.counter ? `<div class="tasbih"><button class="bead ${c0 && c0 % k.counter === 0 ? "done" : ""}" data-bead="${k.counter}" data-key="${esc(key)}" data-c="${c0}" aria-label="اضغط للتسبيح"><span><span class="cnt">${n2a(c0)}</span><small class="rounds">${c0 >= k.counter ? `أتممت ${n2a(Math.floor(c0 / k.counter))} مرة` : `الهدف ${n2a(k.counter)}`}</small></span></button>
      <button class="btn ghost" data-act="beadReset">ابدأ من جديد</button></div>` : "";
    return `<div class="tslide" data-i="${i}" data-title="${esc(k.title)}"><div class="tslide-in">
      ${tas}<article class="reader"><div class="reader-top"><span class="rnum">${n2a(n + 1)}</span>${(k.body || k.text) ? `<button type="button" class="chip reader-share" data-act="shareQuoteCard" data-text="${esc(k.body || k.text)}" data-cite="${esc(k.title || "ألترا قرآن")}">${icSm("share", 14)} مشاركة بطاقة</button>` : ""}</div><h2>${esc(k.title)}</h2>
      <div class="sub">${esc([k.subtitle, k.badge].filter(Boolean).join(" · "))}</div>${track}
      ${k.body ? `<div class="body">${esc(k.body)}</div>` : ""}</article></div></div>`;
  };
  after(() => {
    const deck = $("#deck");
    const go = (n, smooth) => { const el = deck.children[n]; if (el) deck.scrollTo({ left: el.offsetLeft - deck.offsetLeft, behavior: smooth ? "smooth" : "instant" }); };
    go(start, false);
    let cur = start, t = 0;
    deck.addEventListener("scroll", () => {
      clearTimeout(t);
      t = setTimeout(() => {
        if (!document.body.contains(deck)) return;
        const n = Math.round(Math.abs(deck.scrollLeft) / (deck.clientWidth || 1));
        if (n === cur || !deck.children[n]) return;
        cur = n;
        const el = deck.children[n];
        history.replaceState(history.state, "", `${parentPath}/${el.dataset.i}`);
        setTop(el.dataset.title);
        $("#dkPos").textContent = `${n2a(n + 1)} / ${n2a(total)}`;
        $("#dkBar").style.width = `${((n + 1) / total) * 100}%`;
      }, 80);
    }, { passive: true });
    $("#dkPrev").onclick = () => go(cur - 1, true);
    $("#dkNext").onclick = () => go(cur + 1, true);
    deck.addEventListener("keydown", (e) => { if (e.key === "ArrowLeft") go(cur + 1, true); if (e.key === "ArrowRight") go(cur - 1, true); });
    if (total > 1 && !S.deckHint) { S.deckHint = 1; save(); toast("اسحب يمين وشمال عشان تتنقل بينهم", 3000); }
  });
  return `<div class="deckbar">
      <button class="navbtn" id="dkPrev" aria-label="السابق">${ic("chev")}</button>
      <div class="grow"><b id="dkPos">${n2a(start + 1)} / ${n2a(total)}</b><span class="dkprog"><i id="dkBar" style="width:${((start + 1) / total) * 100}%"></i></span></div>
      <button class="chip fs" data-act="fs" data-d="-1" aria-label="تصغير الخط">أ-</button>
      <button class="chip fs" data-act="fs" data-d="1" aria-label="تكبير الخط">أ+</button>
      <button class="navbtn" id="dkNext" aria-label="التالي">${ic("chev").replace('class="icon"', 'class="icon flip"')}</button>
    </div>
    <div class="deck" id="deck" dir="rtl" tabindex="0" style="--rfs:${S.fs || 1}">${sibs.map(slide).join("")}</div>`;
}

/* ---------------- RECEIVER TOOLS ON THE SITE: memorization, Ramadan khatma, picture lessons ---------------- */
// verse-by-verse recordings (everyayah.com, every folder checked complete) — Egyptian sheikhs first, like the plugin
const HIFZ_RECITERS = [
  ["محمود خليل الحصري", "Husary_64kbps"], ["الحصري · المصحف المعلّم", "Husary_Muallim_128kbps"], ["الحصري · مجوّد", "Husary_128kbps_Mujawwad"],
  ["محمد صديق المنشاوي", "Minshawy_Murattal_128kbps"], ["المنشاوي · المعلّم مع الأطفال", "Minshawy_Teacher_128kbps"], ["المنشاوي · مجوّد", "Minshawy_Mujawwad_192kbps"],
  ["عبد الباسط عبد الصمد", "Abdul_Basit_Murattal_64kbps"], ["عبد الباسط · مجوّد", "Abdul_Basit_Mujawwad_128kbps"], ["محمد محمود الطبلاوي", "Mohammad_al_Tablaway_128kbps"],
  ["محمود علي البنا", "Mahmoud_Ali_Al_Banna_32kbps"], ["أحمد نعينع", "Ahmed_Neana_128kbps"], ["محمد جبريل", "Muhammad_Jibreel_64kbps"], ["مشاري راشد العفاسي", "Alafasy_64kbps"],
];
const HIFZ_REP = [1, 2, 3, 5, 10], HIFZ_GAP = [0, 2, 4, 6, 10];
let HIFZ = null;
const pad3 = (n) => String(n).padStart(3, "0");
function hifzCfg() {
  S.hifz ||= { s: 1, a: 1, r: HIFZ_RECITERS[0][1], n: 3, g: 4, auto: true };
  if (!HIFZ_RECITERS.some((x) => x[1] === S.hifz.r)) S.hifz.r = HIFZ_RECITERS[0][1];
  return S.hifz;
}
function hifzStatus(text, on) {
  const el = $("#hst"); if (el) el.textContent = text;
  const b = $("#hplay"); if (b) b.innerHTML = on ? `${ic("pause")}إيقاف` : `${ic("play")}استمع وردّد`;
}
function hifzStop(msg) {
  if (!HIFZ) return;
  clearTimeout(HIFZ.timer); HIFZ.on = false; HIFZ.audio.pause();
  hifzStatus(msg || "الموضع محفوظ · دوس «استمع وردّد» تبدأ", false);
}
function hifzOnce() {
  const c = hifzCfg();
  if (!HIFZ.on) return;
  HIFZ.played++;
  HIFZ.audio.src = `https://everyayah.com/data/${c.r}/${pad3(c.s)}${pad3(c.a)}.mp3`;
  HIFZ.audio.play().catch(() => hifzStop("تعذّر تشغيل التلاوة · اتأكد من النت وجرّب تاني"));
  hifzStatus(HIFZ.review ? `بنسمع آية ${n2a(c.a)} من النطاق` : `بنسمع الآية · المرة ${n2a(HIFZ.played)} من ${n2a(c.n)}`, true);
}
function hifzBounds(c) {
  const total = META.verses[c.s - 1];
  const first = Math.min(total, Math.max(1, Math.trunc(c.first) || 1));
  return c.practice ? [first, Math.min(total, Math.max(first, Math.trunc(c.end) || total))] : [1, total];
}

function hifzPlay(review = false) {
  stopDedication();
  if (HIFZ?.on) { hifzStop(); if (!review) return; }
  if (!A.paused) A.pause();
  if (review) {
    const c = hifzCfg();
    c.a = hifzBounds(c)[0];
    save(true); hifzShow();
  }
  if (!HIFZ) {
    HIFZ = { audio: new Audio(), on: false, played: 0, timer: 0 };
    HIFZ.audio.addEventListener("ended", () => {
      const c = hifzCfg();
      if (!HIFZ.on) return;
      if (!HIFZ.review && HIFZ.played < c.n) {
        hifzStatus(`دورك تردّد… (${n2a(c.g)} ثوانٍ)`, true);
        HIFZ.timer = setTimeout(hifzOnce, Math.max(150, c.g * 1000));
        return;
      }
      if ((HIFZ.review || c.auto) && c.a < hifzBounds(c)[1]) {
        const advance = () => {
          if (!HIFZ.on) return;
          c.a++; save(true); hifzShow(); HIFZ.played = 0; hifzOnce();
        };
        if (HIFZ.review) advance();
        else {
          hifzStatus("دورك تردّد… وبعدها الآية اللي بعدها", true);
          HIFZ.timer = setTimeout(advance, Math.max(150, c.g * 1000));
        }
        return;
      }
      hifzStop(HIFZ.review || c.practice ? "خلص الاستماع للنطاق أو التكرار المحدد" : "خلّصت التكرار · دوس «التالية» وكمّل");
    });
    HIFZ.audio.addEventListener("error", () => { if (HIFZ.on) hifzStop("تعذّر تشغيل التلاوة · اتأكد من النت وجرّب تاني"); });
  }
  HIFZ.on = true; HIFZ.review = review; HIFZ.played = 0; hifzOnce();
}
function hifzShow() {
  const c = hifzCfg();
  const total = META.verses[c.s - 1];
  const [first, end] = hifzBounds(c);
  c.a = Math.min(Math.max(first, c.a | 0), end);
  const row = QURAN.find((r) => r[0] === c.s && r[1] === c.a);
  const t = $("#hayah"); if (!t) return;
  const fullTxt = row ? row[3].replace(/^﻿/, "") : "";
  t.dataset.full = fullTxt;
  t.dataset.wordsShown = "0";
  t.textContent = fullTxt;
  t.hidden = !!c.practice;
  $("#hreveal").hidden = !c.practice;
  $("#hreveal").setAttribute("aria-expanded", String(!t.hidden));
  $("#hreveal").textContent = "اظهر الآية";
  const peek = $("#hpeek");
  if (peek) peek.hidden = !c.practice;
  hifzRenderReview();
  $("#hrange").hidden = !c.practice;
  $("#hfirst").max = total; $("#hfirst").value = first;
  $("#hend").max = total; $("#hend").min = first; $("#hend").value = end;
  $("#hprev").disabled = c.a <= first;
  $("#hnext").disabled = c.a >= end;
  $("#hpos").textContent = `سورة ${META.chapters[c.s - 1]} · الآية ${n2a(c.a)} من ${n2a(total)}`;
  $("#hbar").style.width = `${(c.a / total) * 100}%`;
  $("#hnum").value = c.a; $("#hnum").min = first; $("#hnum").max = end;
  $("#hread").href = `#/mushaf/${row ? row[2] : META.spages[c.s - 1]}?ayah=${c.s}:${c.a}&riwaya=hafs`;
}
async function hifz() {
  setTop("تحفيظ القرآن");
  QURAN ||= await getJSON("data/quran.json");
  const c = hifzCfg();
  const opt = (arr, cur, label) => arr.map((v, i) => `<option value="${i}" ${v === cur ? "selected" : ""}>${label(v)}</option>`).join("");
  after(() => {
    hifzShow();
    const step = (d) => { hifzStop(); c.a += d; save(true); hifzShow(); };
    $("#hprev").onclick = () => step(-1);
    $("#hnext").onclick = () => step(1);
    $("#hplay").onclick = () => hifzPlay();
    $("#hreview").onclick = () => hifzPlay(true);
    $("#hreveal").onclick = (e) => {
      const text = $("#hayah");
      if (text.hidden || +(text.dataset.wordsShown || 0) > 0) {
        text.textContent = text.dataset.full || "";
        text.dataset.wordsShown = "0";
        text.hidden = false;
        e.currentTarget.setAttribute("aria-expanded", "true");
        e.currentTarget.textContent = "اخفي الآية";
      } else {
        text.hidden = true;
        e.currentTarget.setAttribute("aria-expanded", "false");
        e.currentTarget.textContent = "اظهر الآية";
      }
    };
    $("#hpeek").onclick = () => {
      const text = $("#hayah");
      const words = (text.dataset.full || "").split(/\s+/).filter(Boolean);
      if (!words.length) return;
      const n = Math.min(words.length, (+(text.dataset.wordsShown || 0)) + 1);
      text.dataset.wordsShown = String(n);
      text.hidden = false;
      text.textContent = words.slice(0, n).join(" ") + (n < words.length ? " …" : "");
      if (n >= words.length) {
        text.dataset.wordsShown = "0";
        $("#hreveal").textContent = "اخفي الآية";
      }
    };
    $("#hmaster").onclick = () => {
      const k = `${c.s}:${c.a}`;
      S.hifzReview = (S.hifzReview || []).filter((x) => x !== k);
      save(true); hifzRenderReview(); toast("أحسنت! تم تأكيد إتقان الآية ✓");
    };
    $("#hmarkrev").onclick = () => {
      const k = `${c.s}:${c.a}`;
      S.hifzReview ||= [];
      if (!S.hifzReview.includes(k)) S.hifzReview.push(k);
      save(true); hifzRenderReview(); toast("أُضيفت الآية لقائمة المراجعة ↺");
    };
    $("#hpractice").onchange = (e) => { hifzStop(); c.practice = e.target.checked; hifzShow(); save(true); };
    const setRange = () => {
      hifzStop();
      c.first = +$("#hfirst").value; c.end = +$("#hend").value;
      c.a = hifzBounds(c)[0];
      hifzShow(); save(true);
    };
    $("#hfirst").onchange = setRange;
    $("#hend").onchange = setRange;
    $("#hsura").onchange = (e) => {
      hifzStop(); c.s = +e.target.value + 1; c.a = 1; c.first = 1; c.end = META.verses[c.s - 1];
      hifzShow(); save(true);
    };
    $("#hrec").onchange = (e) => { hifzStop(); c.r = HIFZ_RECITERS[+e.target.value][1]; save(true); };
    $("#hrep").onchange = (e) => { c.n = HIFZ_REP[+e.target.value]; save(true); };
    $("#hgap").onchange = (e) => { c.g = HIFZ_GAP[+e.target.value]; save(true); };
    $("#hauto").onchange = (e) => { c.auto = e.target.checked; save(true); };
    $("#hnum").onchange = (e) => { hifzStop(); c.a = +e.target.value || 1; hifzShow(); save(true); };
    if (HIFZ?.on) hifzStatus("بنسمع الآية…", true);
  });
  return `<section class="shero"><span class="medal">${icSm("repeat", 34)}</span><h2>تحفيظ القرآن</h2>
      <p>اسمع الآية من الشيخ، وردّدها وراه في وقت الترديد، وكمّل آية بآية. الموقع بيحفظ آخر آية وقفت عندها.</p></section>
    <article class="reader hifz-card">
      <div class="sub" id="hpos"></div><span class="dkprog"><i id="hbar"></i></span>
      <div class="hifz-ayah" id="hayah" dir="rtl"></div>
      <div class="btn-row">
        <button class="chip" id="hpeek" type="button" hidden>كشف كلمة بكلمة</button>
        <button class="chip" id="hreveal" type="button" aria-controls="hayah" hidden>اظهر الآية</button>
      </div>
      <div class="btn-row hifz-grade">
        <button class="chip" id="hmaster" type="button">أتقنتها ✓</button>
        <button class="chip" id="hmarkrev" type="button">تحتاج مراجعة ↺</button>
      </div>
      <div id="hrevbox" class="hifz-revbox"></div>
      <p class="hifz-st" id="hst">الموضع محفوظ · دوس «استمع وردّد» تبدأ</p>
      <div class="btn-row hifz-nav"><button class="btn ghost" id="hprev">${icSm("chev", 16).replace('class="icon"', 'class="icon"')}السابقة</button>
        <button class="btn" id="hplay">${ic("play")}استمع وردّد</button>
        <button class="btn ghost" id="hnext">التالية${icSm("chev", 16).replace('class="icon"', 'class="icon flip"')}</button></div>
    </article>
    <div class="sec-h"><h2>الإعدادات</h2></div>
    <label class="setting"><span class="grow"><b>سمّع لنفسك</b><small>حدّد نطاق الآيات وخلي النص مخفي لحد ما تحتاجه.</small></span><input id="hpractice" type="checkbox"${c.practice ? " checked" : ""}></label>
    <div id="hrange" class="personal-range" hidden>
      <label>من آية<input id="hfirst" type="number" min="1" inputmode="numeric"></label>
      <label>إلى آية<input id="hend" type="number" min="1" inputmode="numeric"></label>
      <button class="chip" id="hreview" type="button">${ic("play")}اسمع النطاق كله</button>
    </div>
    <label class="setting"><span class="grow"><b>السورة</b></span><select id="hsura">${META.chapters.map((n, i) => `<option value="${i}" ${i + 1 === c.s ? "selected" : ""}>${n2a(i + 1)} · ${esc(n)}</option>`).join("")}</select></label>
    <label class="setting"><span class="grow"><b>روح لآية رقم</b></span><input id="hnum" type="number" min="1" inputmode="numeric" style="width:90px"></label>
    <label class="setting"><span class="grow"><b>القارئ</b><small>المشايخ المصريين الأول</small></span><select id="hrec">${HIFZ_RECITERS.map((r, i) => `<option value="${i}" ${r[1] === c.r ? "selected" : ""}>${esc(r[0])}</option>`).join("")}</select></label>
    <label class="setting"><span class="grow"><b>عدد مرات التكرار</b></span><select id="hrep">${opt(HIFZ_REP, c.n, (v) => `${n2a(v)} ${v === 1 ? "مرة" : "مرات"}`)}</select></label>
    <label class="setting"><span class="grow"><b>ثواني الترديد</b><small>الوقت اللي بتردّد فيه بعد الشيخ</small></span><select id="hgap">${opt(HIFZ_GAP, c.g, (v) => `${n2a(v)} ثوانٍ`)}</select></label>
    <label class="setting"><span class="grow"><b>كمّل للآية اللي بعدها لوحده</b></span><input id="hauto" type="checkbox" ${c.auto ? "checked" : ""}></label>
    <div class="btn-row"><a class="btn ghost" id="hread" href="#/mushaf/1">${icSm("book", 17)}افتح الصفحة في المصحف</a></div>
    <p class="note">التلاوات آية بآية من موقع everyayah.com.</p>`;
}

// ---- Ramadan khatma: one or two khatmas in 29 or 30 days, split by Mushaf pages (same plan as the plugin)
function khatmaRanges(plan, day) {
  const total = 604 * plan.count, out = [];
  let first = Math.floor(((day - 1) * total) / plan.days);
  const end = Math.floor((day * total) / plan.days);
  while (first < end) {
    const cycle = Math.floor(first / 604), bound = Math.min(end, (cycle + 1) * 604);
    out.push([cycle + 1, (first % 604) + 1, bound - cycle * 604]);
    first = bound;
  }
  return out;
}
function ramadanDay() {
  try {
    const p = new Intl.DateTimeFormat("en-u-ca-islamic-umalqura-nu-latn", { day: "numeric", month: "numeric" }).formatToParts(new Date());
    const m = +p.find((x) => x.type === "month").value, d = +p.find((x) => x.type === "day").value;
    return m === 9 ? d : 0;
  } catch { return 0; }
}
async function khatma(parts,qs) {
  setTop("ختمتي");
  if (parts[0] === "daily") return dailyKhatma();
  if (parts[0] === "family") return familyPage(parts,qs);
  const plan = S.khatma;
  after(() => {
    $$("[data-kplan]").forEach((b) => b.onclick = () => {
      const [count, days] = b.dataset.kplan.split(",").map(Number);
      if (S.khatma && !confirm("هتبدأ خطة جديدة ويتمسح تقدّم الخطة الحالية. موافق؟")) return;
      S.khatma = { count, days, done: [] }; save(true); sessionStorage.setItem("keep-scroll", "1"); route();
    });
    $$("[data-kdone]").forEach((b) => b.onclick = () => {
      const d = +b.dataset.kdone, done = S.khatma.done;
      const i = done.indexOf(d); if (i >= 0) done.splice(i, 1); else { done.push(d); recordReadDay(); toast(`تمّ ورد اليوم ${n2a(d)} ✓`); }
      save(true); sessionStorage.setItem("keep-scroll", "1"); route();
    });
  });
  const setup = `<div class="sec-h"><h2>${plan ? "خطة جديدة" : "اختار خطتك"}</h2></div><div class="chips">${[[1, 30], [1, 29], [2, 30], [2, 29]].map(([c, d]) =>
    `<button class="chip" data-kplan="${c},${d}" aria-pressed="${!!plan && plan.count === c && plan.days === d}">${c === 1 ? "ختمة واحدة" : "ختمتان"} · ${n2a(d)} يوم</button>`).join("")}</div>`;
  const head = `${khatmaNav(false)}${khatmaStreakHTML()}<section class="shero"><span class="medal">${icSm("lantern", 34)}</span><h2>ختمتي في رمضان</h2>
    <p>الموقع بيقسّم صفحات المصحف على أيام الشهر، وانت بتعلّم على كل ورد لما تخلّصه.</p>
    ${plan ? `<div class="stats"><span><b>${n2a(plan.done.length)}</b>من ${n2a(plan.days)} ورد</span><span><b>${n2a(plan.count)}</b>${plan.count === 1 ? "ختمة" : "ختمات"}</span></div>` : ""}</section>`;
  if (!plan) return head + setup;
  const rd = ramadanDay();
  const today = rd && rd <= plan.days ? rd : (Array.from({ length: plan.days }, (_, i) => i + 1).find((d) => !plan.done.includes(d)) || plan.days);
  const row = (d) => {
    const parts = khatmaRanges(plan, d), done = plan.done.includes(d);
    return `<div class="setting kday ${done ? "done" : ""} ${d === today ? "today" : ""}"><span class="grow"><b>${d === today ? "ورد النهارده · " : ""}اليوم ${n2a(d)}</b>
      <small>${parts.map(([c, a, b]) => `${plan.count > 1 ? `الختمة ${n2a(c)}: ` : ""}صفحة ${n2a(a)}–${n2a(b)}`).join("  ·  ")}</small></span>
      <a class="btn ghost" href="#/mushaf/${parts[0] ? parts[0][1] : 1}">${icSm("book", 16)}اقرأ</a>
      <button class="btn ${done ? "" : "ghost"}" data-kdone="${d}">${done ? `${icSm("check", 16)}تمّ` : "علّم تمّ"}</button></div>`;
  };
  return head + `<div class="sec-h"><h2>الأوراد</h2><span class="count">${n2a(plan.days)}</span></div>
    ${row(today)}${Array.from({ length: plan.days }, (_, i) => i + 1).filter((d) => d !== today).map(row).join("")}` + setup;
}

function khatmaNav(daily,family=false) {
  return `<nav class="chips" aria-label="خطط الختمة"><a class="chip" href="#/khatma" aria-pressed="${!daily&&!family}">ختمة رمضان</a>
    <a class="chip" href="#/khatma/daily" aria-pressed="${daily}">ورد يومي</a><a class="chip" href="#/khatma/family" aria-pressed="${family}">ختمة عائلية</a></nav>`;
}


let readDwell = 0;
function scheduleReadDay(p, book) {
  clearTimeout(readDwell);
  if(document.hidden) return;
  readDwell=setTimeout(()=>{
    if(!document.hidden && book.isConnected && BOOK?.page === p && location.hash.startsWith("#/mushaf")) recordReadDay();
  },30000);
}
document.addEventListener("visibilitychange",()=>{
  clearTimeout(readDwell);
  if(!document.hidden && BOOK?.el?.isConnected) scheduleReadDay(BOOK.page,BOOK.el);
});
function recordReadDay() {
  const d = calendarDay();
  if(BOOK?.page){const stat=statDay105(d);if(!stat.pages.includes(BOOK.page)){stat.pages.push(BOOK.page);save();}}

  const days = Array.isArray(S.readDays) ? S.readDays : (S.readDays = []);
  if (!days.includes(d)) {
    days.push(d);
    if (days.length > 366) S.readDays = days.slice(-366);
    save();
  }
}
function khatmaStreakHTML() {
  const today = calendarDay();
  const set = new Set(Array.isArray(S.readDays) ? S.readDays : []);
  let streak = 0;
  let curD = set.has(today) ? today : today - 1;
  while (set.has(curD)) { streak++; curD--; }
  const cells = Array.from({ length: 14 }, (_, idx) => {
    const d = today - (13 - idx);
    const on = set.has(d);
    const label = new Intl.DateTimeFormat("ar-EG", { day: "numeric", month: "numeric", timeZone: "UTC" }).format(d * 86400000);
    return `<span class="kstr-day ${on ? "on" : ""} ${d === today ? "now" : ""}" title="${label}"><i></i><small>${n2a(new Date(d * 86400000).getUTCDate())}</small></span>`;
  }).join("");
  return `<section class="kstr-card"><div class="kstr-head"><b>سلسلة التزامك اليومي</b><span>${streak ? `${n2a(streak)} ${streak === 1 ? "يوم" : streak === 2 ? "يومان" : streak <= 10 ? "أيام" : "يوماً"} متواصل` : "ابدأ وردك النهارده"}</span></div><div class="kstr-grid">${cells}</div></section>`;
}

function calendarDay() {
  const now = new Date();
  return Math.floor(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86400000);
}

function dailyKhatma() {
  const plan = S.dailyKhatma;
  const today = calendarDay();
  const dateLabel = (day) => new Intl.DateTimeFormat("ar-EG", { day: "numeric", month: "long", timeZone: "UTC" }).format(day * 86400000);
  const ready = plan && plan.next <= 604 && plan.due <= today;
  const end = plan && Math.min(604, plan.next + plan.pace - 1);
  after(() => {
    $("#daily-form").onsubmit = (e) => {
      e.preventDefault();
      const values = new FormData(e.currentTarget);
      const pace = +values.get("pages"), first = +values.get("start");
      if (!Number.isInteger(pace) || pace < 1 || pace > 604 || !Number.isInteger(first) || first < 1 || first > 604) return;
      if (plan && plan.next <= 604 && !confirm("تبدأ خطة جديدة للورد اليومي؟")) return;
      S.dailyKhatma = { first, next: first, pace, due: today, deadline: today + Math.ceil((605 - first) / pace) - 1 };
      save(true); route();
    };
    const done = $("#daily-done");
    if (done) done.onclick = () => {
      plan.next = end + 1;
      plan.due = today + 1; recordReadDay();
      save(true); route();
    };
    const replan = $("#daily-replan");
    if (replan) replan.onclick = () => {
      const left = 605 - plan.next, days = plan.deadline - today + 1;
      if (days > 0) plan.pace = Math.ceil(left / days);
      else plan.deadline = today + Math.ceil(left / plan.pace) - 1;
      plan.due = today;
      save(true); route();
      toast(`الورد بقى ${n2a(plan.pace)} صفحة يوميًا`);
    };
  });
  const progress = plan ? plan.next - plan.first : 0;
  return `${khatmaNav(true)}${khatmaStreakHTML()}<section class="shero"><h2>وردي اليومي</h2>
    ${plan ? `<p>قرأت ${n2a(progress)} من ${n2a(605 - plan.first)} صفحة في الخطة</p>` : '<p>اختار تبدأ من صفحة كام وتقرا كام صفحة في اليوم.</p>'}</section>
    ${plan ? `<section class="setting"><div class="grow">
      <b>${plan.next > 604 ? "أتممت الخطة" : ready ? `ورد النهارده · صفحة ${n2a(plan.next)} إلى ${n2a(end)}` : "خلصت ورد النهارده"}</b>
      ${plan.next <= 604 ? `<small>${n2a(plan.pace)} صفحة يوميًا · الموعد المستهدف ${dateLabel(plan.deadline)}</small>` : ""}</div></section>
      <div class="btn-row">${ready ? `<a class="btn" href="#/mushaf/${plan.next}">اقرأ الورد</a><button class="chip" id="daily-done">خلصت الورد</button>` : ""}
      ${ready && plan.due < today ? '<button class="chip" id="daily-replan">وزّع المتبقي من النهارده</button>' : ""}</div>` : ""}
    <form class="personal-form daily-setup" id="daily-form"><h2>${plan ? "خطة جديدة" : "ابدأ الخطة"}</h2>
      <div class="personal-range"><label>عدد الصفحات في اليوم<input name="pages" required type="number" min="1" max="604" inputmode="numeric" value="${plan?.pace || 5}"></label>
      <label>ابدأ من صفحة<input name="start" required type="number" min="1" max="604" inputmode="numeric" value="${S.page || 1}"></label></div>
      <div class="btn-row"><button class="btn" type="submit">ابدأ الورد اليومي</button></div>
    </form>`;
}

// ---- lessons with photos (prayer & wudu, Hajj & Umrah): steps, narration and a short quiz
let LESSON_VOICE = null;
function lessonView(node, root) {
  const steps = node.steps || [], qs = node.questions || [];
  after(() => {
    $$("[data-voice]").forEach((b) => b.onclick = () => {
      stopDedication();
      LESSON_VOICE ||= new Audio();
      if (!A.paused) A.pause();
      LESSON_VOICE.src = `data/study-voices/${b.dataset.voice}.mp3`;
      LESSON_VOICE.play().catch(() => toast("الصوت مشتغلش"));
    });
    $$("[data-lq]").forEach((b) => b.onclick = () => {
      const box = b.closest(".lq"), q = qs[+box.dataset.q];
      if (box.classList.contains("answered")) return;
      box.classList.add("answered");
      $$("button", box).forEach((x) => x.classList.add(+x.dataset.lq === q.answer ? "right" : x === b ? "wrong" : "dim"));
      box.querySelector(".lq-ex").hidden = false;
      box.querySelector(".lq-ex").textContent = (+b.dataset.lq === q.answer ? "إجابة صحيحة ✓ " : "الإجابة الصح متعلّمة بالأخضر. ") + (q.explanation || "");
    });
  });
  const icon = { water: "p-dawn", mat: "p-noon", hajj: "dome", kaaba: "dome" }[node.icon] || "book";
  return `<section class="shero"><span class="medal">${icSm(icon, 34)}</span><h2>${esc(node.title)}</h2>
      <p>${esc(node.subtitle || "")}</p><div class="stats"><span><b>${n2a(steps.length)}</b>خطوة</span>${qs.length ? `<span><b>${n2a(qs.length)}</b>سؤال</span>` : ""}</div></section>
    <ol class="lsteps">${steps.map((st, i) => `<li class="lstep">
      ${st.picture ? `<span class="lph"><img src="img/study/${esc(st.picture)}.webp?v=3" alt="${esc(st.title)}" loading="lazy" decoding="async"></span>`
        : `<span class="lph lph-empty" aria-hidden="true"><b>${n2a(i + 1)}</b><small>${esc(st.title)}</small></span>`}
      <div class="lstep-t"><span class="rnum">${n2a(i + 1)}</span><b>${esc(st.title)}</b>
      ${st.voice ? `<button class="btn ghost" data-voice="${esc(st.voice)}" aria-label="اسمع الخطوة">${icSm("play", 15)}اسمع</button>` : ""}</div>
      <p>${esc(st.body || "")}</p>${st.hint ? `<small>${esc(st.hint)}</small>` : ""}</li>`).join("")}</ol>
    ${qs.length ? `<div class="sec-h"><h2>اختبر نفسك</h2><span class="count">${n2a(qs.length)}</span></div>${qs.map((q, i) => `<div class="lq" data-q="${i}"><b>${esc(q.q)}</b>
      <div class="lq-o">${q.options.map((o, j) => `<button class="chip" data-lq="${j}">${esc(o)}</button>`).join("")}</div><p class="lq-ex" hidden></p></div>`).join("")}` : ""}
    ${node.source ? `<p class="note">المصدر: ${esc(node.source)}</p>` : ""}`;
}

// ---- hadith search (Bukhari, Muslim, the Forty): a compact index loaded only when it is used
let HIDX = null;
async function hadithIndex() {
  if (HIDX) return HIDX;
  const [rows, root] = await Promise.all([getJSON("data/hadith-index.json"), getJSON("data/lib/34.json")]);
  const where = {};
  kidsOf(root).forEach((book, b) => (kidsOf(book) || []).forEach((f, j) => { if (f.folder_ref) where[f.folder_ref] = [b, j, book.title, f.title]; }));
  HIDX = rows.map((r) => ({ ref: r[0], i: r[1], num: r[2], text: r[3], n: qnorm(r[3]), at: where[r[0]] }));
  return HIDX;
}
async function hadithSearch(q) {
  const all = await hadithIndex();
  const v = qnorm(q);
  const hits = /^[0-9٠-٩]+$/.test(v) ? all.filter((h) => qnorm(h.num) === v.replace(/[٠-٩]/g, (d) => "٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    : (() => { const w = v.split(" ").filter(Boolean); return all.filter((h) => w.every((x) => h.n.includes(x))); })();
  return hits;
}

/* ---------------- QUIZ ---------------- */
async function quiz() {
  setTop("المسابقات");
  return quizView(await getJSON("data/lib/14.json"), false);
}

function quizView(d, forKids) {
  const ids = d.questions.map((_, i) => i);
  const qs = forKids ? ids : ids.sort(() => Math.random() - 0.5).slice(0, 10);
  const bestKey = forKids ? "kidsQuizBest" : "quizBest";
  let k = 0, score = 0;
  const draw = () => {
    const box = $("#quiz");
    if (k >= qs.length) {
      if (score > (S[bestKey] || 0)) { S[bestKey] = score; save(true); }
      const result = score === qs.length ? "ما شاء الله! إجابات كاملة." :
        score >= qs.length * 0.7 ? "نتيجة ممتازة، بارك الله فيك." : forKids ? "جرّب تاني واستفد من الشرح." : "حاول تاني، كل مرة أسئلة مختلفة.";
      box.innerHTML = `<div class="empty"><b>نتيجتك ${n2a(score)} من ${n2a(qs.length)}</b>${result}<br>أفضل نتيجة ليك: ${n2a(S[bestKey] || 0)}
        <div class="btn-row" style="justify-content:center"><button class="btn" id="again">جولة جديدة</button></div></div>`;
      $("#again").onclick = () => route();
      return;
    }
    const q = d.questions[qs[k]];
    box.innerHTML = `<div class="bar"><i style="width:${(k / qs.length) * 100}%"></i></div>
      <div class="meta"><span>سؤال ${n2a(k + 1)} من ${n2a(qs.length)}</span><span>النتيجة ${n2a(score)}</span></div>
      <div class="q">${esc(q.q)}</div>
      ${q.options.map((o, i) => `<button class="opt" data-i="${i}">${esc(o)}</button>`).join("")}
      <div id="exp"></div>`;
    $$(".opt", box).forEach((b) => b.addEventListener("click", () => {
      if (box.dataset.done === "1") return;
      box.dataset.done = "1";
      const i = +b.dataset.i;
      if (i === q.answer) score++;
      $$(".opt", box).forEach((x) => { if (+x.dataset.i === q.answer) x.classList.add("right"); else if (x === b) x.classList.add("wrong"); });
      $("#exp").innerHTML = `<p class="note">${esc(q.explanation)}</p><div class="btn-row"><button class="btn" id="nx">${k + 1 < qs.length ? "السؤال التالي" : "شوف النتيجة"}</button></div>`;
      $("#nx").onclick = () => { k++; box.dataset.done = "0"; draw(); window.scrollTo(0, 0); };
    }));
  };
  after(draw);
  return `<p class="note">${esc(d.sub || d.body || "")} · ${n2a(d.questions.length)} سؤال${forKids ? "، مع شرح بعد كل إجابة." : "، كل جولة 10 أسئلة عشوائية."}</p><div class="quiz" id="quiz"></div>`;
}

/* ---------------- MUSHAF ---------------- */
const PAGE_SRC = {
  hafs: [
    (p) => `https://cdn.jsdelivr.net/gh/GovarJabbar/Quran-PNG@master/${String(p).padStart(3, "0")}.png`,
    (p) => `https://raw.githubusercontent.com/GovarJabbar/Quran-PNG/master/${String(p).padStart(3, "0")}.png`,
    (p) => `https://files.quran.app/hafs/madani/width_1920/page${String(p).padStart(3, "0")}.png`,
  ],
  warsh: [
    (p) => `https://raw.githubusercontent.com/samaneng2002/nurani-warsh-mushaf/main/pages/page_warsh_${String(p).padStart(3, "0")}.png`,
    (p) => `https://cdn.jsdelivr.net/gh/samaneng2002/nurani-warsh-mushaf@main/pages/page_warsh_${String(p).padStart(3, "0")}.png`,
  ],
};
const surahOfPage = (p) => { let s = 0; META.spages.forEach((sp, i) => { if (sp <= p) s = i; }); return s; };
const juzOfPage = (p) => { let j = 0; META.jpages.forEach((jp, i) => { if (jp <= p) j = i; }); return j + 1; };

async function mushaf(parts, qs) {
  const riwaya = qs.get("riwaya");
  if (riwaya === "warsh" || riwaya === "hafs") S.riwaya = riwaya;
  const verse = qs.get("ayah");
  let verseRow = null;
  if (verse && /^\d{1,3}:\d{1,3}$/.test(verse)) {
    const [surah, ayah] = verse.split(":").map(Number);
    try {
      QURAN ||= await getJSON("data/quran.json");
      verseRow = QURAN.find((row) => row[0] === surah && row[1] === ayah) || null;
    } catch {}
  }
  const page = Math.min(604, Math.max(1, verseRow?.[2] || Math.trunc(+parts[0]) || S.page || 1));
  S.page = page; S.readAt = Date.now(); save();
  setTop(`سورة ${META.chapters[surahOfPage(page)]}`);
  const riw = S.riwaya;
  const mr = MUSHAF_RECITERS.find((x) => x[0] === S.mReciter) || MUSHAF_RECITERS[0];
  const mode = mushafMode();
  const leaves = Array.from({ length: 604 }, (_, i) => `<div class="leaf" data-p="${i + 1}"><div class="leaf-in ${mode === "text" ? "txt" : mode === "qpc" ? "qpc" : ""}"></div></div>`).join("");
  after(() => setupBook(page));
  return `
  ${verseRow ? `<section class="personal-verse"><b>سورة ${esc(META.chapters[verseRow[0] - 1])} · آية ${n2a(verseRow[1])}</b><p>${esc(verseRow[3].replace(/^﻿/, ""))}</p></section>` : ""}
  <div class="mushaf-bar">
    <button class="navbtn" data-act="pgPrev" aria-label="الصفحة السابقة">${ic("chev")}</button>
    <div class="grow"><b id="mbPage">صفحة ${n2a(page)}</b><span id="mbInfo">الجزء ${n2a(juzOfPage(page))} · ${riw === "hafs" ? "حفص عن عاصم" : "ورش عن نافع"}</span></div>
    <button class="navbtn" data-act="pgNext" aria-label="الصفحة التالية">${ic("chev").replace('class="icon"', 'class="icon flip"')}</button>
  </div>
  <div class="chips" role="group" aria-label="خيارات المصحف">
    <button class="chip" data-act="listenSurah" aria-pressed="false">${icSm("play", 15)} ${hasWords(mr[0]) && mode === "qpc" ? "اقرأ مع" : "استمع ·"} ${esc(mr[2])}</button>
    <button class="chip" data-act="pickMReciter" aria-pressed="false" aria-label="تغيير القارئ">${icSm("people", 15)}</button>
    <a class="chip" href="#/index" aria-pressed="false">${icSm("list", 15)} الفهرس</a>
    <a class="chip" href="#/search?in=quran" aria-pressed="false">${icSm("search", 15)} بحث في الآيات</a>
    <button class="chip" data-act="shareAyah">${icSm("share", 15)} شارك آية</button>
    <button class="chip" data-act="bookmark" id="bmChip" aria-pressed="${!!bookmarkAt(page)}">${icSm("bookmark", 15)} علامة</button>
    <a class="chip" href="#/tadabbur?s=${verseRow?.[0]||surahOfPage(page)+1}&a=${verseRow?.[1]||1}">${icSm("book",15)} تدبّر آية</a>
    <button class="chip" data-act="ayahNote" aria-pressed="false">${icSm("quote", 15)} تدبّر</button>
    <button class="chip" data-act="highlightMode" aria-pressed="${S.highlightMode==="verse"}">${S.highlightMode==="verse"?"تظليل الآية":"تظليل الكلمة"}</button>
    <button class="chip" data-act="royalFrame" id="rfChip" aria-pressed="${S.royalFrame !== false}">إطار مذهّب</button>
    <button class="chip" data-act="keepScreen" aria-pressed="${S.keepScreen !== false}">إبقاء الشاشة مضيئة</button>
    <button class="chip" data-act="nightDim" id="dimChip" aria-pressed="${(S.nightDim || 0) > 0}">تعتيم ليلي</button>
    <button class="chip" data-act="immersive" aria-pressed="false">${icSm("expand", 15)} ملء الشاشة</button>
    <button class="chip" data-act="riwaya" aria-pressed="${riw === "warsh"}">رواية ورش</button>
    <button class="chip" data-act="mode" aria-pressed="false">${icSm("book", 15)} ${{ qpc: "المصحف التفاعلي", img: "صور المصحف", text: "نص عادي" }[mode]}</button>
    <button class="chip" data-act="tafsirT" aria-pressed="${S.tafsir}">التفسير الميسّر</button>
    <button class="chip" data-act="saveMushaf" aria-pressed="false">حفظ بدون نت</button>
  </div>
  <div class="book${S.royalFrame !== false ? " royal-frame" : ""}" id="book" dir="rtl" tabindex="0" aria-label="صفحات المصحف، اسحب يمين وشمال">${leaves}</div>
  <button class="imm-exit" data-act="immersive" aria-label="خروج من ملء الشاشة">${icSm("x", 20)}</button>
  <section class="tafsir" id="tafsir" ${S.tafsir ? "" : "hidden"}></section>`;
}

// [key, our recording id (for sheikhs without word timing), name]. Keys in QDC_IDS / QDC_EXTRA light up word by word.
const MUSHAF_RECITERS = [
  [118, 118, "الحصري"], [112, 112, "المنشاوي"], [51, 53, "عبد الباسط"], ["51j", 53, "عبد الباسط · مجوّد"],
  ["118l", 118, "الحصري · المعلّم"], [123, 123, "العفاسي"], [54, 54, "السديس"], [31, 31, "الشريم"], [92, 92, "ياسر الدوسري"],
  [4, 4, "الشاطري"], [89, 89, "هاني الرفاعي"], [24, 24, "خليفة الطنيجي"],
  [125, 125, "مصطفى إسماعيل"], [121, 121, "البنا"], [106, 106, "الطبلاوي"], [102, 102, "المعيقلي"],
];
const hasWords = (key) => !!(QDC_IDS[key] || QDC_EXTRA[key]);
const ridOfKey = (key) => (QDC_EXTRA[key] ? QDC_EXTRA[key][0] : +key);
let BOOK = null;
function setupBook(page) {
  const book = $("#book");
  if (!book) return;
  BOOK = { el: book, page, loaded: new Set() };
  const leafOf = (p) => book.children[p - 1];
  const leafW = () => book.children[0].getBoundingClientRect().width || book.clientWidth || 1;
  const twoUp = () => leafW() < book.clientWidth * 0.75;
  const goTo = (p, smooth) => {
    p = Math.min(604, Math.max(1, p));
    if (twoUp() && p % 2 === 0) p -= 1;   // open book: the odd page sits on the right
    book.scrollTo({ left: -(p - 1) * leafW(), behavior: smooth ? "smooth" : "instant" });
  };
  BOOK.goTo = goTo;
  BOOK.step = () => (twoUp() ? 2 : 1);
  goTo(page, false);
  const ensure = (p) => { for (const q of [p, p + 1, p - 1, p + 2, p + 3]) if (q >= 1 && q <= 604) fillLeaf(leafOf(q), q); };
  ensure(page); scheduleReadDay(page,book); setWakeLock(true); if (S.nightDim) setNightDim(S.nightDim, false);
  if (S.tafsir) drawTafsir(page);
  let t = 0;
  const settle = () => {
    if (!document.body.contains(book)) return;
    const p = Math.min(604, Math.max(1, Math.round(Math.abs(book.scrollLeft) / leafW()) + 1));
    ensure(p);
    if (p === BOOK.page) return;
    BOOK.page = p;
    S.page = p; S.readAt = Date.now(); scheduleReadDay(p,book); save();
    history.replaceState(history.state, "", `#/mushaf/${p}`);
    setTop(`سورة ${META.chapters[surahOfPage(p)]}`);
    $("#mbPage").textContent = `صفحة ${n2a(p)}`;
    $("#mbInfo").textContent = `الجزء ${n2a(juzOfPage(p))} · ${S.riwaya === "hafs" ? "حفص عن عاصم" : "ورش عن نافع"}`;
    $("#bmChip")?.setAttribute("aria-pressed", String(!!bookmarkAt(p)));
    if (S.tafsir) drawTafsir(p);
  };
  book.addEventListener("scroll", () => { clearTimeout(t); t = setTimeout(settle, 90); }, { passive: true });
  book.addEventListener("click", (e) => {
    const w = e.target.closest(".mw,.me");
    if (w && cur()?.qdc && FOLLOW.on) { const [a, b, pos] = w.dataset.k.split(":"); playFromWord(`${a}:${b}`, +pos); return; }
    if (e.target.closest(".leaf-in")) toggleImmersive();
  });
  // long press (or right click) on a word: the mushaf reciter reads from it
  book.addEventListener("contextmenu", (e) => {
    const w = e.target.closest(".mw,.me");
    if (!w) return;
    e.preventDefault();
    const [a, b, pos] = w.dataset.k.split(":");
    playFromWord(`${a}:${b}`, +pos).then((ok) => { if (ok === false) toast("اختار قارئ من اللي الكلمات بتنوّر معاهم"); });
  });
  window.addEventListener("resize", () => { if (BOOK?.el === book) goTo(BOOK.page, false); });
  if (!S.swipeHint) { S.swipeHint = 1; save(); toast("اسحب الصفحة يمين وشمال عشان تقلّب زي المصحف", 3500); }
}
function fillLeaf(leaf, p) {
  if (!leaf || leaf.dataset.done) return;
  leaf.dataset.done = "1";
  const box = leaf.firstElementChild;
  box.innerHTML = `<div class="loading">صفحة ${n2a(p)}…</div>`;
  const mode = mushafMode();
  if (mode === "text") return fillText(box, p);
  if (mode === "qpc") return fillQpc(box, p);
  const srcs = PAGE_SRC[S.riwaya];
  let k = 0;
  const img = new Image();
  img.alt = `صفحة ${p} من المصحف الشريف`;
  img.decoding = "async";
  img.draggable = false;
  img.onload = () => { box.innerHTML = ""; box.appendChild(img); };
  img.onerror = () => { k++; if(k<srcs.length)img.src=srcs[k](p);else if(S.riwaya==="hafs")fillText(box,p);else{box.innerHTML='<p class="note">صفحة رواية ورش غير متاحة الآن. اتصل بالإنترنت وحاول مجدداً.</p>';delete leaf.dataset.done;} };
  img.src = srcs[0](p);
}
async function fillText(box, p) {
  box.classList.add("txt");
  try {
    if(S.riwaya!=="hafs")throw Error("riwaya");
    let d;
    try{
      const cached=await (await caches.open("uq-data")).match(new URL("data/quran.json",location.href).href);
      if(cached){QURAN ||= await cached.json();const rows=QURAN.filter(r=>r[2]===p);
        if(rows.length)d={data:{ayahs:rows.map(r=>({text:r[3],numberInSurah:r[1],surah:{number:r[0]}}))}};}
    }catch{}
    d ||= await getJSON(`https://api.alquran.cloud/v1/page/${p}/quran-uthmani`);
    let html = "";
    for (const a of d.data.ayahs) {
      let txt = a.text;
      if (a.numberInSurah === 1) {
        html += `<span class="sh">سورة ${esc(META.chapters[a.surah.number - 1])}</span>`;
        if (a.surah.number !== 1 && a.surah.number !== 9) txt = txt.replace(/^بِسْمِ ٱللَّهِ ٱلرَّحْمَٰنِ ٱلرَّحِيمِ\s*/, "");
      }
      html += `${esc(txt)} <span class="an">﴿${n2a(a.numberInSurah)}﴾</span> `;
    }
    box.innerHTML = `<div class="page-text">${html}<div class="pfoot">${n2a(p)}</div></div>`;
  } catch {
    box.innerHTML = `<div class="loading">الصفحة دي محتاجة نت أول مرة</div>`;
    delete box.parentElement.dataset.done;
  }
}
/* ---------------- المصحف التفاعلي ----------------
   Each page is drawn with the King Fahd Complex page font (QPC V1, the same as the printed Madinah mushaf),
   so every word is its own element: it can light up while the sheikh recites it, and a tap can jump to it. */
// S.mmode: "qpc" (default) / "img" / "text". The old S.mode only remembers a choice of plain text.
const mushafMode = () => {
  const m = S.mmode || (S.mode === "text" ? "text" : "qpc");
  return S.riwaya === "hafs" ? m : "img";
};
const QPC_FONT = (p) => `https://static.qurancdn.com/fonts/quran/hafs/v1/woff2/p${p}.woff2`;
const QPC_FONTS = {};
function qpcFont(p) {
  if (!QPC_FONTS[p]) {
    const f = new FontFace(`qpc${p}`, `url(${QPC_FONT(p)}) format("woff2")`, { display: "block" });
    QPC_FONTS[p] = f.load().then((ff) => { document.fonts.add(ff); return ff; }).catch((e) => { delete QPC_FONTS[p]; throw e; });
  }
  return QPC_FONTS[p];
}
// the basmala drawn with the Fatiha page's own glyphs (verse 1:1), exactly as in the printed mushaf
const BASMALA = `<span class="qbs" style="font-family:qpc1">ﭑﭒﭓﭔ</span>`;
async function fillQpc(box, p) {
  box.classList.add("qpc");
  let d;
  try { [d] = await Promise.all([getJSON(`data/qpc/${p}.json`), qpcFont(p), qpcFont(1)]); }
  catch {
    // offline and never opened before: fall back to the page image
    box.classList.remove("qpc");
    const img = new Image(); img.alt = `صفحة ${p}`; img.draggable = false;
    img.onload = () => { box.innerHTML = ""; box.appendChild(img); };
    img.onerror = () => { box.innerHTML = `<div class="loading">الصفحة دي محتاجة نت أول مرة</div>`; delete box.parentElement.dataset.done; };
    img.src = PAGE_SRC.hafs[0](p);
    return;
  }
  const lines = {};
  d.w.forEach((w) => (lines[w[0]] ||= []).push(w));
  const heads = {};
  d.v.forEach((vk, i) => {
    const [ch, a] = vk.split(":").map(Number);
    if (a !== 1) return;
    const first = d.w.find((w) => w[1] === i);
    if (!first) return;
    if (ch === 1 || ch === 9) heads[first[0] - 1] = ["h", ch];
    else { heads[first[0] - 1] = ["b", ch]; heads[first[0] - 2] = ["h", ch]; }
  });
  const n = p <= 2 ? 8 : 15;
  let html = "";
  for (let L = p <= 2 ? 1 : 1; L <= n; L++) {
    if (lines[L]) {
      html += `<div class="ql">${lines[L].map((w) => `<span class="${w[4] ? "me" : "mw"}" data-k="${d.v[w[1]]}:${w[2]}" data-v="${d.v[w[1]]}">${w[3]}</span>`).join("")}</div>`;
    } else if (heads[L]?.[0] === "h") {
      html += `<div class="ql qh"><span class="qh-in"><i></i>سورة ${esc(META.chapters[heads[L][1] - 1])}<i></i></span></div>`;
    } else if (heads[L]?.[0] === "b") {
      html += `<div class="ql qb">${BASMALA}</div>`;
    } else if (p > 2) html += `<div class="ql"></div>`;
  }
  const s0 = +d.v[0].split(":")[0];
  box.innerHTML = `<div class="qframe"><div class="qtop"><span>${esc(META.chapters[s0 - 1])}</span><span>الجزء ${n2a(juzOfPage(p))}</span></div>
    <div class="qpage ${p <= 2 ? "opening" : ""}" style="font-family:qpc${p}" data-p="${p}">${html}</div>
    <div class="qnum">${n2a(p)}</div></div>`;
  fitQpc(box);
  if (WS.k) markWord(box);
  const verse = new URLSearchParams(location.hash.split("?")[1]).get("ayah");
  if (verse && /^\d{1,3}:\d{1,3}$/.test(verse)) $$('[data-v="' + verse + '"]', box).forEach((word) => word.classList.add("shared-verse-word"));
}
// font size so the longest line fills the page width (and 15 lines fit its height)
function fitQpc(box) {
  const pg = box.querySelector(".qpage");
  if (!pg) return;
  const W = pg.clientWidth, H = pg.clientHeight;
  if (!W || !H) return;
  pg.style.fontSize = "100px";
  pg.classList.add("measure");
  const ls = [...pg.querySelectorAll(".ql")].filter((l) => l.querySelector(".mw,.me"));
  const ws = ls.map((l) => l.scrollWidth);
  pg.classList.remove("measure");
  const max = Math.max(...ws, 1);
  const rows = pg.classList.contains("opening") ? 8 : 15;
  // the page glyphs draw about 1.9em tall; 1.55em per line keeps them apart like the printed page
  const f = Math.min((100 * W) / max * 0.985, H / (rows === 8 ? 15 : rows) / 1.55);
  pg.style.fontSize = `${f.toFixed(2)}px`;
  // short lines (end of a surah, the opening pages) sit in the middle instead of stretching
  ls.forEach((l, i) => l.classList.toggle("short", ws[i] < max * 0.8));
}
function refitQpc() { $$(".leaf-in.qpc").forEach(fitQpc); }
window.addEventListener("resize", () => { clearTimeout(refitQpc.t); refitQpc.t = setTimeout(refitQpc, 120); });

/* word-by-word sync: quran.com has the time of every word for these recordings */
const QDC_IDS = { 118: 6, 112: 9, 51: 2, 123: 7, 54: 3, 31: 10, 4: 4, 89: 5, 92: 174, 24: 161 };
// Minshawi mujawwad (Madinah recording 8) was removed from its server (every file 404, Nov 2026): it is
// no longer offered; a saved choice falls back to Minshawi murattal, which still lights word by word
const QDC_EXTRA = { "51j": [51, 1, "عبد الباسط · مجوّد"], "118l": [118, 12, "الحصري · المصحف المعلّم"] };
if (S.mReciter === "112j") S.mReciter = 112;
const WS = { k: "", v: "", raf: 0, seg: null, segKey: "" };
async function qdcSegments(rec, ch) {
  const d = await getJSON(`https://api.quran.com/api/v4/chapter_recitations/${rec}/${ch}?segments=true`);
  return d.audio_file.timestamps.map((t) => [t.verse_key, t.timestamp_from, t.timestamp_to, t.segments || []]);
}
async function qdcTracks(rid, rec, label) {
  const d = await getJSON(`https://api.quran.com/api/v4/chapter_recitations/${rec}`);
  const name = RECITERS.find((r) => r[0] === rid)?.[1] || label;
  const img = portrait(rid);
  return d.audio_files.sort((a, b) => a.chapter_id - b.chapter_id).map((f) => ({
    t: `سورة ${META.chapters[f.chapter_id - 1]}`, s: name, d: `${label || name} · الكلمات بتنوّر مع الشيخ`, u: f.audio_url, img, ch: f.chapter_id,
    info: `${META.madani.includes(f.chapter_id) ? "مدنية" : "مكية"} · ${n2a(META.verses[f.chapter_id - 1])} آية`, qdc: rec, dur: META.durations[f.chapter_id - 1],
  }));
}
async function ensureSeg(t) {
  const key = `${t.qdc}:${t.ch}`;
  if (WS.segKey === key) return WS.seg;
  WS.segKey = key; WS.seg = null;
  try { const seg = await qdcSegments(t.qdc, t.ch); if (WS.segKey === key) WS.seg = seg; } catch { WS.segKey = ""; }
  return WS.seg;
}
function wordAt(seg, ms) {
  let lo = 0, hi = seg.length - 1, v = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (seg[m][1] <= ms) { v = m; lo = m + 1; } else hi = m - 1; }
  if (v < 0) return null;
  const [vk, , , ws] = seg[v];
  let pos = 0;
  for (const w of ws) { if (w[1] <= ms) pos = w[0]; else break; }
  return { vk, pos };
}
function markWord(root = document) {
  $$(".mw.on, .me.on, .mw.av, .me.av", root).forEach((e) => e.classList.remove("on", "av"));
  if (!WS.v) return;
  $$(`[data-v="${WS.v}"]`, root).forEach((e) => e.classList.add("av"));
  if (WS.k && S.highlightMode !== "verse") $$(`[data-k="${WS.k}"]`, root).forEach((e) => e.classList.add("on"));
}
// verse -> page of the Madinah mushaf, from the same data the pages are drawn with
async function pageOfVerse(vk) {
  const m = await getJSON("data/qpc/vpages.json");
  const [s, a] = vk.split(":").map(Number);
  let p = 0;
  for (const [first, page] of m[s] || []) { if (first <= a) p = page; else break; }
  return p || META.spages[s - 1];
}
function syncLoop() {
  cancelAnimationFrame(WS.raf);
  const t = cur();
  if (!t?.qdc || !location.hash.startsWith("#/mushaf") || mushafMode() !== "qpc") { if (WS.k) { WS.k = WS.v = ""; markWord(); } return; }
  const step = async () => {
    const tt = cur();
    if (!tt?.qdc || !location.hash.startsWith("#/mushaf")) return;
    const seg = await ensureSeg(tt);
    if (seg) {
      const w = wordAt(seg, A.currentTime * 1000);
      const k = w && w.pos ? `${w.vk}:${w.pos}` : "", v = w ? w.vk : "";
      if (k !== WS.k || v !== WS.v) {
        const newVerse = v !== WS.v;
        WS.k = k; WS.v = v; markWord();
        if (newVerse && v && FOLLOW.on && !FOLLOW.paused && BOOK && document.body.contains(BOOK.el)) {
          const p = await pageOfVerse(v);
          const shown = (BOOK.step?.() || 1) === 2 && p % 2 === 0 ? p - 1 : p;
          if (p && BOOK.page !== shown) { FOLLOW.auto = shown; BOOK.goTo(p, true); }
        }
        if (WS.k && !$(`[data-k="${WS.k}"]`)) { /* page not drawn yet */ }
      }
    }
    if (!A.paused) WS.raf = requestAnimationFrame(step);
  };
  step();
}
A.addEventListener("play", syncLoop);
A.addEventListener("seeked", syncLoop);
A.addEventListener("pause", () => cancelAnimationFrame(WS.raf));
// play the mushaf reciter from a verse (and word) of the page in view
async function playFromWord(vk, pos, forceKey) {
  const [ch] = vk.split(":").map(Number);
  let t = cur();
  if (forceKey || !(t?.qdc && t.ch === ch)) {
    const key = forceKey || S.mReciter || 118;
    const ex = QDC_EXTRA[key];
    const rid = ex ? ex[0] : key, rec = ex ? ex[1] : QDC_IDS[key];
    if (!rec) return false;
    const tracks = await qdcTracks(rid, rec, ex?.[2]);
    playList(tracks, ch - 1);
    t = cur();
  }
  const seg = await ensureSeg(t);
  const row = seg?.find((r) => r[0] === vk);
  if (!row) return true;
  const w = row[3].find((x) => x[0] === pos);
  const ms = w ? w[1] : row[1];
  const go = () => { A.currentTime = ms / 1000; A.play().catch(() => {}); };
  if (A.readyState >= 1) go(); else A.addEventListener("loadedmetadata", go, { once: true });
  FOLLOW.on = true; FOLLOW.paused = false; FOLLOW.auto = BOOK?.page || 0;
  drawFollowBar();
  return true;
}

function goPage(p) {
  if (p < 1 || p > 604) return;
  if (BOOK && document.body.contains(BOOK.el)) return BOOK.goTo(p, true);
  location.hash = `#/mushaf/${p}`;
}
function toggleImmersive(force) {
  const on = document.body.classList.toggle("immersive", force);
  if (on && !S.immHint) { S.immHint = 1; save(); toast("قلّب يمين وشمال، ودوس على الصفحة تاني عشان تخرج", 3000); }
  // real full screen where the browser allows it (the Android app is already full screen)
  try {
    if (!NATIVE && on && !document.fullscreenElement) document.documentElement.requestFullscreen?.({ navigationUI: "hide" }).catch(() => {});
    if (!on && document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
  } catch {}
  const p = BOOK?.page;
  const fix = () => { refitQpc(); if (BOOK && p) BOOK.goTo(p, false); };
  setTimeout(fix, 60); setTimeout(fix, 350);
}
document.addEventListener("fullscreenchange", () => { if (!document.fullscreenElement && document.body.classList.contains("immersive")) toggleImmersive(false); });
/* ---------------- READ ALONG: the mushaf follows the reciter ----------------
   Recordings carry no per-ayah timings, so the position in the surah is estimated from how far the
   recitation has gone, weighted by each ayah's length. Pages turn on their own; if the reader turns a
   page by hand, following pauses until they tap "رجوع للآية". */
function isSurahTrack(t) { return !!(t && t.ch && !t.custom && !t.live && !t.adhan && t.ch >= 1 && t.ch <= 114); }
const FOLLOW = { on: false, auto: 0, timer: 0, weights: null, ch: 0 };
async function surahWeights(ch) {
  QURAN ||= await getJSON("data/quran.json");
  const rows = QURAN.filter((r) => r[0] === ch);
  const lead = ch === 1 || ch === 9 ? 0 : 26;           // spoken basmala before the first ayah
  let acc = lead; const marks = [];
  for (const r of rows) { const w = r[4].replace(/\s+/g, "").length + 8; marks.push([acc, acc + w, r[2], r[1]]); acc += w; }
  return { total: acc, marks, first: rows[0]?.[2] || META.spages[ch - 1] };
}
function followPage() {
  const t = cur();
  if (!isSurahTrack(t) || !FOLLOW.weights || FOLLOW.ch !== t.ch) return null;
  const d = A.duration && isFinite(A.duration) ? A.duration : t.dur || 0;
  if (!d) return FOLLOW.weights.first;
  const x = Math.max(0, Math.min(1, A.currentTime / d)) * FOLLOW.weights.total;
  const m = FOLLOW.weights.marks.find((k) => x < k[1]) || FOLLOW.weights.marks[FOLLOW.weights.marks.length - 1];
  return m ? m[2] : FOLLOW.weights.first;
}
async function followTick() {
  if (!FOLLOW.on || !location.hash.startsWith("#/mushaf")) return;
  const t = cur();
  if (!isSurahTrack(t)) return drawFollowBar();
  if (t.qdc && mushafMode() === "qpc") { drawFollowBar(); if (A.paused) return; if (!WS.raf) syncLoop(); return; }
  if (FOLLOW.ch !== t.ch) { FOLLOW.ch = t.ch; FOLLOW.weights = await surahWeights(t.ch); FOLLOW.paused = false; }
  const p = followPage();
  drawFollowBar();
  if (!p || FOLLOW.paused || !BOOK || !document.body.contains(BOOK.el)) return;
  if (FOLLOW.auto && BOOK.page !== FOLLOW.auto && Math.abs(BOOK.page - FOLLOW.auto) > (BOOK.step?.() || 1) - 1) { FOLLOW.paused = true; return drawFollowBar(); }
  const step = BOOK.step?.() || 1;
  const shown = step === 2 && p % 2 === 0 ? p - 1 : p;
  if (BOOK.page !== shown) BOOK.goTo(p, true);
  FOLLOW.auto = shown;
}
function drawFollowBar() {
  let bar = $("#followBar");
  const onMushaf = location.hash.startsWith("#/mushaf");
  // while the Mushaf follows the sheikh nothing covers the page; the bar only comes back when the reader
  // turned away from the verse, to offer the way back
  if (!FOLLOW.on || !onMushaf || !FOLLOW.paused) { bar?.remove(); return; }
  if (!bar) { bar = document.createElement("div"); bar.id = "followBar"; bar.className = "follow-bar"; document.body.appendChild(bar); }
  const t = cur();
  const name = isSurahTrack(t) ? `سورة ${META.chapters[t.ch - 1]} · ${t.s || ""}` : "شغّل سورة عشان المصحف يمشي معاها";
  const words = t?.qdc && mushafMode() === "qpc";
  bar.innerHTML = `<span class="fb-dot ${FOLLOW.paused ? "off" : ""}"></span><span class="fb-t"><b>${FOLLOW.paused ? "المتابعة واقفة" : words ? "الكلمات بتنوّر مع الشيخ" : "المصحف ماشي مع القارئ"}</b><small>${esc(name)}</small></span>
    ${FOLLOW.paused ? `<button data-act="followResume">${icSm("book", 15)} رجوع للآية</button>` : ""}
    <button class="fb-x" data-act="followStop" aria-label="إيقاف المتابعة">${icSm("x", 15)}</button>`;
}
async function readAlong() {
  const t = cur();
  if (!isSurahTrack(t)) return;
  const key = t.qdc ? null : t.rid === 51 && t.mj ? "51j" : t.rid === 112 && t.mj ? null : QDC_IDS[t.rid] ? t.rid : null;
  if ((t.qdc || key) && S.riwaya === "hafs" && mushafMode() === "qpc") {
    // same sheikh, the Madinah recording that has the time of every word; continue from the verse he's on
    let vk = `${t.ch}:1`;
    if (!t.qdc) {
      const w = await surahWeights(t.ch);
      const dd = A.duration && isFinite(A.duration) ? A.duration : t.dur || 0;
      const x = dd ? Math.max(0, Math.min(1, A.currentTime / dd)) * w.total : 0;
      const m = w.marks.find((k) => x < k[1]);
      if (m) vk = `${t.ch}:${m[3]}`;
    } else if (WS.v) vk = WS.v;
    const page = (await pageOfVerse(vk)) || META.spages[t.ch - 1];
    closeSheet();
    FOLLOW.on = true; FOLLOW.paused = false; FOLLOW.ch = t.ch;
    clearInterval(FOLLOW.timer); FOLLOW.timer = setInterval(followTick, 1500);
    setTimeout(async () => {
      location.hash = `#/mushaf/${page}`;
      if (!t.qdc) await playFromWord(vk, 1, key);
      setTimeout(() => { FOLLOW.auto = BOOK?.page || page; syncLoop(); drawFollowBar(); }, 500);
      toast(t.qdc ? "الكلمة اللي الشيخ بيقولها بتنوّر، ودوس على أي كلمة يقرأ من عندها" : "اتحوّلت لتسجيل مصحف المدينة لنفس الشيخ عشان كل كلمة تنوّر وهو بيقولها", 4500);
    }, 60);
    return;
  }
  FOLLOW.on = true; FOLLOW.paused = false; FOLLOW.ch = t.ch; FOLLOW.auto = 0;
  FOLLOW.weights = await surahWeights(t.ch);
  const p = followPage() || FOLLOW.weights.first;
  if (S.riwaya !== "hafs") { S.riwaya = "hafs"; save(); }
  closeSheet();
  setTimeout(() => {
    location.hash = `#/mushaf/${p}`;
    clearInterval(FOLLOW.timer); FOLLOW.timer = setInterval(followTick, 1500);
    setTimeout(() => { FOLLOW.auto = BOOK?.page || p; followTick(); }, 700);
    toast("المصحف هيقلّب لوحده مع القارئ، ولو قلّبت بإيدك المتابعة بتقف لحد ما تدوس «رجوع للآية»", 4500);
  }, 60);
}
function stopFollow() { FOLLOW.on = false; clearInterval(FOLLOW.timer); FOLLOW.timer = 0; drawFollowBar(); }

async function listenSurah() {
  const mr = MUSHAF_RECITERS.find((x) => String(x[0]) === String(S.mReciter)) || MUSHAF_RECITERS[0];
  const s = surahOfPage(BOOK?.page || S.page) + 1;
  if (hasWords(mr[0]) && mushafMode() === "qpc") {
    // start at the first verse on the page in view
    const d = await getJSON(`data/qpc/${BOOK?.page || S.page}.json`).catch(() => null);
    const vk = d?.v.find((k) => +k.split(":")[0] === s) || `${s}:1`;
    await playFromWord(vk, 1);
    toast(`سورة ${META.chapters[s - 1]} بصوت ${mr[2]} · الكلمات بتنوّر معاه`);
    return;
  }
  const d = await getJSON(`data/r/${ridOfKey(mr[0])}.json`);
  const rec = d.recs.find((r) => r.id === mr[1]) || d.recs[0];
  const tracks = recTracks(d, rec, portrait(ridOfKey(mr[0])));
  const i = Math.max(0, tracks.findIndex((t) => t.ch === s));
  playList(tracks, i);
  toast(`سورة ${META.chapters[s - 1]} بصوت ${d.name}`);
}
function pickMReciter() {
  const on = String(S.mReciter || 118);
  const btn = (r) => `<button class="mpick-i ${String(r[0]) === on ? "on" : ""}" data-act="setMReciter" data-id="${r[0]}">${avatar(ridOfKey(r[0]), r[2])}<span>${esc(r[2])}</span></button>`;
  openModal(`<h2>قارئ المصحف</h2><p class="note" style="margin:0 0 10px">زرار «استمع» بيشغّل السورة اللي انت فيها. مع المشايخ اللي في الأول، الكلمة اللي الشيخ بيقولها بتنوّر في المصحف، وتقدر تدوس على أي كلمة يقرأ من عندها.</p>
    <h3 class="mpick-h">${icSm("star", 14)} الكلمات بتنوّر مع الشيخ</h3><div class="mpick">${MUSHAF_RECITERS.filter((r) => hasWords(r[0])).map(btn).join("")}</div>
    <h3 class="mpick-h">المصحف بيقلّب مع الشيخ</h3><div class="mpick">${MUSHAF_RECITERS.filter((r) => !hasWords(r[0])).map(btn).join("")}</div>`);
}
const TAFSIR_SOURCES = [
  ["muyassar","التفسير الميسّر",""],
  ["saadi","تفسير السعدي","ar-tafsir-as-saadi","https://qul.tarteel.ai/resources/tafsir/308"],
  ["jalalayn","تفسير الجلالين","ar-tafsir-al-jalalayn","https://qul.tarteel.ai/resources/tafsir/523"],
];
const TAFSIR_CACHE = new Map();
let tafsirTicket=0;
async function externalTafsirSurah(slug, surah) {
  const key=slug+":"+surah;
  if(TAFSIR_CACHE.has(key)) return TAFSIR_CACHE.get(key);
  const req=(async()=>{
    const ctrl=new AbortController(), timeout=setTimeout(()=>ctrl.abort(),6500);
    try {
      const url="https://cdn.jsdelivr.net/gh/spa5k/tafsir_api@v1.4.1/tafsir/"+slug+"/"+surah+".json";
      const response=await fetch(url,{signal:ctrl.signal});
      if(!response.ok) throw Error("source");
      const data=await response.json();
      if(!Array.isArray(data)||!data.length||!data.every(a=>a.surah===surah&&Number.isInteger(a.ayah)&&typeof a.text==="string")) throw Error("format");
      return new Map(data.map(a=>[a.ayah,a.text]));
    } finally {clearTimeout(timeout);}
  })().catch(e=>{TAFSIR_CACHE.delete(key);throw e;});
  if(TAFSIR_CACHE.size>=12) TAFSIR_CACHE.delete(TAFSIR_CACHE.keys().next().value);
  TAFSIR_CACHE.set(key,req); return req;
}
async function drawTafsir(p) {
  const box=$("#tafsir");
  if(!box) return;
  const ticket=++tafsirTicket;
  const src=TAFSIR_SOURCES.find(x=>x[0]===S.tafsirSrc)||TAFSIR_SOURCES[0], surahName=META.chapters[surahOfPage(p)]||"";
  const live=()=>ticket===tafsirTicket&&box.isConnected&&BOOK?.page===p;
  const tabs='<div class="tafsir-bar"><div class="chips">'+TAFSIR_SOURCES.map(([id,label])=>'<button type="button" class="chip" data-act="tafsirSrc" data-src="'+id+'" aria-pressed="'+(id===src[0])+'">'+label+'</button>').join("")+'</div><a class="chip tafsir-sh" href="#/search?q='+encodeURIComponent("الشعراوي "+surahName)+'">'+icSm("mic",14)+' خواطر الشعراوي · '+esc(surahName)+'</a></div>';
  const heading='<div class="sec-h"><h2>'+src[1]+'</h2></div>'+tabs;
  box.innerHTML=heading+'<p class="note">جاري تحميل التفسير…</p>';
  try {
    const d=await getJSON("data/tafsir/"+Math.floor((p-1)/20)+".json",6500);
    let rows=d[String(p)]||[];
    if(!rows.length) throw Error("page");
    if(src[2]) {
      const ids=[...new Set(rows.map(r=>META.chapters.findIndex(n=>norm(n)===norm(r[0]))+1))];
      if(ids.some(x=>!x)) throw Error("mapping");
      const maps=new Map(await Promise.all(ids.map(async id=>[id,await externalTafsirSurah(src[2],id)])));
      rows=rows.map(r=>[r[0],r[1],maps.get(META.chapters.findIndex(n=>norm(n)===norm(r[0]))+1)?.get(r[1])||""]);
    }
    if(!live()) return;
    box.innerHTML=heading+(src[3]?'<p class="tf-source"><a target="_blank" rel="noopener" href="'+src[3]+'">مصدر النص</a> · يُحفظ عند فتحه بنجاح</p>':"")+rows.map(r=>'<article><div class="tf-head"><h3>'+esc(r[0])+' · الآية '+n2a(r[1])+'</h3>'+(r[2]?'<button type="button" class="btn-icon tf-share" data-act="shareQuoteCard" data-text="'+esc(r[2])+'" data-cite="'+esc(r[0]+' · الآية '+n2a(r[1])+' ('+src[1]+')')+'" aria-label="شارك مقتطف التفسير">'+icSm("share",15)+'</button>':"")+'</div><p>'+esc(r[2]||"لم يتوفر نص التفسير لهذه الآية من المصدر.")+'</p></article>').join("");
  } catch {
    if(live()) box.innerHTML=heading+'<p class="note">التفسير غير متاح حالياً. افتحه أول مرة بالإنترنت ليُحفظ، أو اختر التفسير الميسّر إذا سبق تحميله.</p><button class="chip" data-act="tafsirSrc" data-src="'+src[0]+'">حاول تاني</button>';
  }
}

async function saveMushaf() {
  if (!("caches" in window)) return toast("المتصفح ده مبيدعمش الحفظ بدون نت");
  if (navigator.storage?.persist) navigator.storage.persist();
  const cache = await caches.open("uq-pages");
  const riw = S.riwaya, mode=mushafMode();
  let done = 0, fail = 0, i = 1;
  toast("جاري حفظ المصحف…", 600000);
  const worker = async () => {
    while (i <= 604) {
      const p = i++;
      const urls = mode === "qpc" ? [QPC_FONT(p), new URL(`data/qpc/${p}.json`, location.href).href] : mode==="text"?["https://api.alquran.cloud/v1/page/"+p+"/quran-uthmani"]:[PAGE_SRC[riw][0](p)];
      try {
        for (const url of urls) {
          const c = url.includes("/data/") ? await caches.open("uq-data") : cache;
          if (!(await c.match(url))) { const r = await fetch(url, { mode: "cors" }); if (!r.ok) throw 0; await c.put(url, r); }
        }
        done++;
      } catch { fail++; }
      if ((done + fail) % 8 === 0) toast(`جاري حفظ المصحف ${n2a(done + fail)} / ${n2a(604)}`, 600000);
    }
  };
  await Promise.all([worker(), worker()]);
  toast(fail ? `اتحفظ ${n2a(done)} صفحة، و${n2a(fail)} ماتحفظوش. جرّب تاني لما النت يتحسن.` : "المصحف كله اتحفظ ✓ يفتح من غير نت", 5000);
}

async function mushafIndex() {
  setTop("فهرس المصحف");
  const sur = META.chapters.map((n, i) => `<li><a class="row" href="#/mushaf/${META.spages[i]}"><span class="num">${n2a(i + 1)}</span><span class="grow"><span class="t">سورة ${esc(n)}</span><span class="s">${META.madani.includes(i + 1) ? "مدنية" : "مكية"} · ${n2a(META.verses[i])} آية · ص ${n2a(META.spages[i])}</span></span></a></li>`).join("");
  const juz = META.jpages.map((p, i) => `<a class="chip" href="#/mushaf/${p}" aria-pressed="false">الجزء ${n2a(i + 1)}</a>`).join("");
  after(() => {
    const inp = $("#q");
    inp.addEventListener("input", () => {
      const v = norm(inp.value);
      $$("#surahs li").forEach((li) => { li.hidden = v && !norm(li.textContent).includes(v); });
    });
    $("#goPage").addEventListener("submit", (e) => { e.preventDefault(); const p = +$("#pg").value; if (p >= 1 && p <= 604) location.hash = `#/mushaf/${p}`; });
  });
  return `<div class="chips">${juz}</div>
    <form id="goPage" class="search"><input id="pg" type="number" inputmode="numeric" min="1" max="604" placeholder="اكتب رقم الصفحة (1 - 604)"><button class="btn" style="height:36px;padding:0 14px">افتح</button></form>
    <label class="search">${ic("search")}<input id="q" type="search" placeholder="ابحث باسم السورة" autocomplete="off"></label>
    <ul class="list" id="surahs">${sur}</ul>`;
}

/* ---------------- PRAYER TIMES & ADHAN ---------------- */
const PRAYERS = [
  ["fajr", "الفجر"], ["sunrise", "الشروق"], ["dhuhr", "الظهر"], ["asr", "العصر"], ["maghrib", "المغرب"], ["isha", "العشاء"],
];
const PNAME = Object.fromEntries(PRAYERS);
const CITIES = [
  ["القاهرة", 30.0444, 31.2357, "Africa/Cairo", "egypt"], ["الجيزة", 30.0131, 31.2089, "Africa/Cairo", "egypt"],
  ["الإسكندرية", 31.2001, 29.9187, "Africa/Cairo", "egypt"], ["المنصورة", 31.0409, 31.3785, "Africa/Cairo", "egypt"],
  ["طنطا", 30.7865, 31.0004, "Africa/Cairo", "egypt"], ["الزقازيق", 30.5877, 31.502, "Africa/Cairo", "egypt"],
  ["دمنهور", 31.0341, 30.4682, "Africa/Cairo", "egypt"], ["كفر الشيخ", 31.1107, 30.9388, "Africa/Cairo", "egypt"],
  ["شبين الكوم", 30.5585, 31.0101, "Africa/Cairo", "egypt"], ["بنها", 30.4659, 31.1848, "Africa/Cairo", "egypt"],
  ["دمياط", 31.4165, 31.8133, "Africa/Cairo", "egypt"], ["بورسعيد", 31.2653, 32.3019, "Africa/Cairo", "egypt"],
  ["الإسماعيلية", 30.5965, 32.2715, "Africa/Cairo", "egypt"], ["السويس", 29.9668, 32.5498, "Africa/Cairo", "egypt"],
  ["الفيوم", 29.3084, 30.8428, "Africa/Cairo", "egypt"], ["بني سويف", 29.0661, 31.0994, "Africa/Cairo", "egypt"],
  ["المنيا", 28.0871, 30.7618, "Africa/Cairo", "egypt"], ["أسيوط", 27.1783, 31.1859, "Africa/Cairo", "egypt"],
  ["سوهاج", 26.5591, 31.6957, "Africa/Cairo", "egypt"], ["قنا", 26.1551, 32.716, "Africa/Cairo", "egypt"],
  ["الأقصر", 25.6872, 32.6396, "Africa/Cairo", "egypt"], ["أسوان", 24.0889, 32.8998, "Africa/Cairo", "egypt"],
  ["الغردقة", 27.2579, 33.8116, "Africa/Cairo", "egypt"], ["شرم الشيخ", 27.9158, 34.33, "Africa/Cairo", "egypt"],
  ["العريش", 31.1316, 33.7984, "Africa/Cairo", "egypt"], ["مرسى مطروح", 31.3543, 27.2373, "Africa/Cairo", "egypt"],
  ["مكة المكرمة", 21.4225, 39.8262, "Asia/Riyadh", "makkah"], ["المدينة المنورة", 24.4672, 39.6111, "Asia/Riyadh", "makkah"],
  ["الرياض", 24.7136, 46.6753, "Asia/Riyadh", "makkah"], ["جدة", 21.4858, 39.1925, "Asia/Riyadh", "makkah"],
  ["الدمام", 26.4207, 50.0888, "Asia/Riyadh", "makkah"], ["الكويت", 29.3759, 47.9774, "Asia/Kuwait", "kuwait"],
  ["دبي", 25.2048, 55.2708, "Asia/Dubai", "dubai"], ["أبوظبي", 24.4539, 54.3773, "Asia/Dubai", "dubai"],
  ["الدوحة", 25.2854, 51.531, "Asia/Qatar", "qatar"], ["المنامة", 26.2285, 50.586, "Asia/Bahrain", "makkah"],
  ["مسقط", 23.588, 58.3829, "Asia/Muscat", "makkah"], ["عمّان", 31.9454, 35.9284, "Asia/Amman", "mwl"],
  ["القدس", 31.7683, 35.2137, "Asia/Jerusalem", "mwl"], ["بيروت", 33.8938, 35.5018, "Asia/Beirut", "mwl"],
  ["دمشق", 33.5138, 36.2765, "Asia/Damascus", "egypt"], ["بغداد", 33.3152, 44.3661, "Asia/Baghdad", "mwl"],
  ["الخرطوم", 15.5007, 32.5599, "Africa/Khartoum", "egypt"], ["طرابلس", 32.8872, 13.1913, "Africa/Tripoli", "egypt"],
  ["تونس", 36.8065, 10.1815, "Africa/Tunis", "tunisia"], ["الجزائر", 36.7538, 3.0588, "Africa/Algiers", "algeria"],
  ["الرباط", 34.0209, -6.8416, "Africa/Casablanca", "morocco"], ["الدار البيضاء", 33.5731, -7.5898, "Africa/Casablanca", "morocco"],
  ["إسطنبول", 41.0082, 28.9784, "Europe/Istanbul", "turkey"], ["لندن", 51.5074, -0.1278, "Europe/London", "mwl"],
  ["باريس", 48.8566, 2.3522, "Europe/Paris", "mwl"], ["برلين", 52.52, 13.405, "Europe/Berlin", "mwl"],
  ["نيويورك", 40.7128, -74.006, "America/New_York", "isna"],
];
const DEFAULT_MUEZZIN = { u: "https://archive.org/download/Encyclopedia-of-Sheikh.Mohammed-Rifat/00-%D8%A7%D9%84%D8%A7%D8%B0%D8%A7%D9%86/00-1-%D8%A7%D9%84%D8%A7%D8%B0%D8%A7%D9%86%20%D8%A7%D9%84%D8%A7%D9%88%D9%84%20%D8%A7%D9%84%D9%85%D8%B4%D9%87%D9%88%D8%B1%20%D9%85%D9%86%20%D8%A7%D9%84%D8%AA%D9%84%D9%81%D8%B2%D9%8A%D9%88%D9%86%20%D8%A7%D9%84%D9%85%D8%B5%D8%B1%D9%89%20%D8%A7%D9%84%D8%AB%D9%85%D8%A7%D9%86%D9%8A%D9%86%D9%8A%D8%A7%D8%AA.mp3", t: "الاذان الاول المشهور من التلفزيون المصرى الثمانينيات", pid: 241, n: "محمد رفعت" };

function prayerCfg() {
  S.pray ||= {};
  const c = S.pray;
  c.on ||= { fajr: true, dhuhr: true, asr: true, maghrib: true, isha: true };
  c.method ||= "egypt";
  c.asr ||= 1;
  return c;
}
function ymdIn(tz, date = new Date()) {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(date).split("-").map(Number);
  return p;
}
function dayTimes(offsetDays = 0) {
  const c = prayerCfg();
  if (c.lat == null) return null;
  const tz = c.tz || Intl.DateTimeFormat().resolvedOptions().timeZone;
  const d = new Date(Date.now() + offsetDays * 864e5);
  return PrayerCalc.times(ymdIn(tz, d), c.lat, c.lng, c.method, c.asr);
}
const fmtClock = (d) => {
  const c = prayerCfg();
  try { return new Intl.DateTimeFormat("ar-EG-u-nu-latn", { hour: "numeric", minute: "2-digit", timeZone: c.tz || undefined }).format(d); }
  catch { return new Intl.DateTimeFormat("ar-EG-u-nu-latn", { hour: "numeric", minute: "2-digit" }).format(d); }
};
function nextPrayer() {
  const now = Date.now();
  const today = dayTimes(0);
  if (!today) return null;
  const order = ["fajr", "sunrise", "dhuhr", "asr", "maghrib", "isha"];
  let prev = null;
  for (const k of order) {
    if (today[k].getTime() > now) {
      if (!prev) { const y = dayTimes(-1); prev = { k: "isha", t: y.isha }; }
      return { k, t: today[k], prev, today };
    }
    prev = { k, t: today[k] };
  }
  const tm = dayTimes(1);
  return { k: "fajr", t: tm.fajr, prev, today, tomorrow: true };
}
function countdown(ms) {
  ms = Math.max(0, ms);
  const h = Math.floor(ms / 3600e3), m = Math.floor((ms % 3600e3) / 60e3), s = Math.floor((ms % 60e3) / 1000);
  const p = (x) => String(x).padStart(2, "0");
  return `${h}:${p(m)}:${p(s)}`;
}

/* --- adhan engine: runs while the app is open (or alive in the background) --- */
let ADHANS = null;
async function adhanList() { return ADHANS || (ADHANS = await getJSON("data/adhan.json")); }
function muezzinFor(key) {
  const c = prayerCfg();
  return (key === "fajr" && c.fajrMuezzin) || c.muezzin || null;
}
async function resolveMuezzin(key) {
  let m = muezzinFor(key);
  if (!m || !m.u) {
    const list = await adhanList();
    const a = list.find((x) => x[2] === DEFAULT_MUEZZIN.t) || list[0];
    m = { u: a[3], t: a[2], pid: a[0], n: a[1] };
  }
  return m;
}
const SHORT_ADHAN_VOICES = [
  { id: "banna", name: "الشيخ محمود علي البنا", pid: 121 },
  { id: "abdelbaset", name: "الشيخ عبد الباسط عبد الصمد", pid: 51 },
  { id: "minshawi", name: "الشيخ محمد صديق المنشاوي", pid: 112 },
  { id: "mustafa", name: "الشيخ مصطفى إسماعيل", pid: 125 },
];

function migrateShortAdhan() {
  const c = prayerCfg();
  if (ANDROID_LEGACY_ADHAN && !c.legacyShortAdhan) {
    c.adhanMode = NATIVE.shortAdhanEnabled() ? "short" : "full";
    c.legacyShortAdhan = true;
    save(true);
  } else if (ANDROID_NAMED_ADHAN && c.legacyShortAdhan) {
    NATIVE.setShortAdhanEnabled(c.adhanMode !== "full");
    if (c.shortAdhanVoice) NATIVE.setShortAdhanVoice(c.shortAdhanVoice);
    delete c.legacyShortAdhan;
    save(true);
  }
}

function shortAdhanEnabled() {
  return ANDROID_NAMED_ADHAN ? NATIVE.shortAdhanEnabled() : prayerCfg().adhanMode !== "full";
}

function shortAdhanVoice() {
  const id = ANDROID_NAMED_ADHAN ? NATIVE.shortAdhanVoice() : prayerCfg().shortAdhanVoice;
  return SHORT_ADHAN_VOICES.find((voice) => voice.id === id) || SHORT_ADHAN_VOICES[0];
}

function shortAdhanUrl(voice) {
  return new URL(`adhan/${voice.id}.mp3`, location.href).href;
}

async function playAdhan(key, test) {
  const voice = shortAdhanVoice();
  const m = shortAdhanEnabled() ? { n: voice.name, u: shortAdhanUrl(voice), pid: voice.pid } : await resolveMuezzin(key);
  const track = { t: `أذان ${PNAME[key] || ""}`.trim(), s: m.n, d: test ? "تجربة الأذان" : `حان الآن موعد صلاة ${PNAME[key]}`, u: m.u, img: portrait(m.pid), adhan: true };
  playList([track], 0);
}
let lastPlanSig = "";
async function syncNative() {
  wardWidget();
  if (!NATIVE || !META) return;
  const c = prayerCfg();
  try {
    if (c.lat == null || c.auto) {
      if (lastPlanSig !== "none") {
        NATIVE.clearPrayers();
        if (ANDROID_LEGACY_ADHAN) NATIVE.setShortAdhanEnabled(false);
        lastPlanSig = "none";
      }
      return;
    }
    // Older app builds can play the original recording from a URL. New Android builds bundle it.
    const webTakbir = !ANDROID_NAMED_ADHAN && shortAdhanEnabled();
    const normal = webTakbir ? shortAdhanUrl(shortAdhanVoice()) : c.muezzin?.u || DEFAULT_MUEZZIN.u;
    const fajr = webTakbir ? normal : c.fajrMuezzin?.u || normal;
    const today = ymdIn(c.tz || Intl.DateTimeFormat().resolvedOptions().timeZone).join("-");
    const sig = JSON.stringify([c.lat, c.lng, c.tz, c.method, c.asr, c.on, normal, fajr, today]);
    if (sig === lastPlanSig) return;
    const items = [];
    for (let d = 0; d < 30; d++) {
      const t = dayTimes(d);
      for (const [k, name] of PRAYERS) {
        if (k === "sunrise" || (!ANDROID_REMINDERS && !c.on[k])) continue;
        const entry = { t: t[k].getTime(), k, name, url: k === "fajr" ? fajr : normal };
        if (ANDROID_REMINDERS) entry.adhan = !!c.on[k];
        items.push(entry);
      }
    }
    NATIVE.schedulePrayers(JSON.stringify({ city: c.name || "", items }));
    if (ANDROID_LEGACY_ADHAN) NATIVE.setShortAdhanEnabled(false);
    lastPlanSig = sig;
  } catch {}
}
function adhanTick() {
  if (!META || NATIVE) return;
  const c = prayerCfg();
  if (c.lat == null) return;
  const t = dayTimes(0);
  const now = Date.now();
  const stamp = ymdIn(c.tz || Intl.DateTimeFormat().resolvedOptions().timeZone).join("-");
  c.fired ||= {};
  for (const [k] of PRAYERS) {
    if (k === "sunrise" || !c.on[k] || c.auto) continue;
    const at = t[k].getTime();
    const id = stamp + k;
    if (now >= at && now - at < 4 * 60e3 && !c.fired[id]) {
      c.fired = { [id]: 1 };
      save(true);
      playAdhan(k);
      notifyPrayer(k, t[k]);
    }
  }
}
// the countdowns on the home page and the prayer page tick every second on every platform. They used to
// be refreshed at the end of adhanTick, which returns early inside the Android app / Windows program
// (the adhan is played natively there) and before a city is chosen, so the numbers stood still.
function clockTick() {
  if (!META) return;
  try {
    if ($("#pcount")) refreshCountdown();
    if ($("#hcount")) refreshHomePrayer();
  } catch {}
}
setInterval(clockTick, 1000);
async function notifyPrayer(k, at) {
  if (!("Notification" in window) || Notification.permission !== "granted" || !prayerCfg().notify) return;
  const body = `حان الآن موعد أذان ${PNAME[k]} · ${fmtClock(at)}`;
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) reg.showNotification(`صلاة ${PNAME[k]}`, { body, icon: "icons/royal-icon-192.png?v=3", badge: "icons/royal-icon-192.png?v=3", tag: "adhan", renotify: true, vibrate: [300, 120, 300] });
    else new Notification(`صلاة ${PNAME[k]}`, { body, icon: "icons/royal-icon-192.png?v=3" });
  } catch {}
}
setInterval(adhanTick, 1000);

// Site reminders are driven by the loaded page. Android's own alarms take over in the native app.
const WEB_REMINDER_SETTINGS = "uq.reminder-settings.v1";
const WEB_REMINDER_HISTORY = "uq.reminder-history.v1";
const REMINDER_MINUTE = 60_000;
let webSettingsFallback = {};
let webHistoryFallback = { readingSlot: -1, readingIndex: 0, prayer: {} };
let webReminderRunning = false;

function webReminderSettings() {
  try { return JSON.parse(localStorage.getItem(WEB_REMINDER_SETTINGS)) || webSettingsFallback; }
  catch { return webSettingsFallback; }
}

function rememberWebSettings(settings) {
  webSettingsFallback = settings;
  try { localStorage.setItem(WEB_REMINDER_SETTINGS, JSON.stringify(settings)); } catch {}
}

function storeReminderHistory(history) {
  webHistoryFallback = history;
  try { localStorage.setItem(WEB_REMINDER_HISTORY, JSON.stringify(history)); } catch {}
}

function prayerReminderEvents(cfg, key, adhanAt) {
  const events = [];
  const name = PNAME[key];
  if (cfg.before) {
    events.push({ key: `before-${key}`, time: adhanAt - 5 * REMINDER_MINUTE, expires: adhanAt,
      title: `اقترب موعد صلاة ${name}`, body: `أذان ${name} الساعة ${fmtClock(new Date(adhanAt))}` });
  }
  const delay = Number(cfg.iqama?.[key]);
  if (Number.isInteger(delay) && delay > 0 && delay <= 90) {
    const time = adhanAt + delay * REMINDER_MINUTE;
    events.push({ key: `iqama-${key}`, time, expires: time + 5 * REMINDER_MINUTE,
      title: `موعد إقامة ${name}`, body: `حسب إعدادك، الإقامة بعد ${n2a(delay)} دقيقة من الأذان` });
  }
  return events;
}

function webReadingSlot(cfg, now) {
  const start = cfg.start ?? 480;
  const end = cfg.end ?? 1320;
  const interval = ([30, 60, 120].includes(cfg.interval) ? cfg.interval : 30) * REMINDER_MINUTE;
  const anchor = new Date(now);
  const minute = anchor.getHours() * 60 + anchor.getMinutes();
  if (start !== end && (start < end ? minute < start || minute >= end : minute < start && minute >= end)) return null;
  anchor.setHours(Math.floor(start / 60), start % 60, 0, 0);
  if (anchor.getTime() > now) anchor.setDate(anchor.getDate() - 1);
  return anchor.getTime() + Math.floor((now - anchor.getTime()) / interval) * interval;
}

async function deliverWebReminder(title, body, routeHash, tag, silent = false) {
  if (typeof Notification !== "undefined" && Notification.permission === "granted") {
    const options = { body, icon: "icons/royal-icon-192.png?v=3", tag, silent, data: { route: routeHash } };
    try {
      const registration = await navigator.serviceWorker?.getRegistration();
      if (registration?.active) await registration.showNotification(title, options);
      else {
        const note = new Notification(title, options);
        note.onclick = () => { window.focus(); location.hash = routeHash; note.close(); };
      }
      return;
    } catch {}
  }
  toast(`${title} · ${body}`, 9000);
}

async function requestWebReminderPermission() {
  if (typeof Notification === "undefined") {
    return toast(isIOS() ? "عشان توصلك إشعارات من المتصفح، ضيف الموقع للشاشة الرئيسية." : "التذكير هيظهر جوّه الصفحة في المتصفح ده.", 4500);
  }
  try {
    const granted = await Notification.requestPermission() === "granted";
    toast(granted ? "تم تفعيل إشعارات المتصفح" : "تقدر تسمح بالإشعارات من إعدادات الموقع.", 4500);
  } catch { toast("التذكير هيظهر جوّه الصفحة في المتصفح ده.", 4500); }
}

async function deliverDueWebReminders(cfg) {
  const now = Date.now();
  let last = webHistoryFallback;
  try { last = JSON.parse(localStorage.getItem(WEB_REMINDER_HISTORY)) || last; } catch {}
  const city = prayerCfg();
  if (city.lat != null && !city.auto && (cfg.before || Object.values(cfg.iqama || {}).some((value) => value > 0))) {
    for (const day of [-1, 0, 1]) {
      const times = dayTimes(day);
      for (const [key] of PRAYERS) {
        if (key === "sunrise") continue;
        for (const event of prayerReminderEvents(cfg, key, times[key].getTime())) {
          if (now < event.time || now >= event.expires || last.prayer[event.key] === event.time) continue;
          last.prayer[event.key] = event.time;
          storeReminderHistory(last);
          void deliverWebReminder(event.title, event.body, "#/prayer", event.key);
        }
      }
    }
  }
  if (!cfg.reading || !cfg.topics) return;
  const slot = webReadingSlot(cfg, now);
  if (slot == null || slot === last.readingSlot || now - slot >= 3 * REMINDER_MINUTE) return;
  const choices = (await getJSON("prayer-reminders.json")).filter((item) => cfg.topics & item.topic);
  if (!choices.length) return;
  const item = choices[last.readingIndex % choices.length];
  last.readingIndex++;
  last.readingSlot = slot;
  storeReminderHistory(last);
  void deliverWebReminder(item.title, `${item.text} · ${item.source}`, `#/prayer/reminders/read/${item.id}`, "reading-reminder", true);
}

async function webReminderTick() {
  if (ANDROID_REMINDERS || webReminderRunning) return;
  const cfg = webReminderSettings();
  if (!cfg.reading && !cfg.before && !Object.values(cfg.iqama || {}).some((value) => value > 0)) return;
  webReminderRunning = true;
  try {
    if (navigator.locks) {
      await navigator.locks.request("uq-reminders", { ifAvailable: true }, (lock) => {
        if (lock) return deliverDueWebReminders(cfg);
      });
    } else {
      await deliverDueWebReminders(cfg);
    }
  } catch {} finally { webReminderRunning = false; }
}

if (!ANDROID_REMINDERS) {
  setInterval(webReminderTick, 15_000);
  window.addEventListener("pageshow", webReminderTick);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) webReminderTick(); });
}

function refreshCountdown() {
  const n = nextPrayer();
  if (!n) return;
  const el = $("#pcount");
  el.textContent = countdown(n.t - Date.now());
  const span = n.t - n.prev.t, done = Date.now() - n.prev.t;
  const arc = $("#parc");
  if (arc) arc.style.strokeDashoffset = String(100 - Math.max(0, Math.min(100, (done / span) * 100)));
  if ($("#pnext").dataset.k !== n.k) route();
}
function refreshHomePrayer() {
  const n = nextPrayer();
  if (!n) return;
  $("#hcount").textContent = countdown(n.t - Date.now());
  const ring = $("#hring");
  if (ring) ring.style.strokeDashoffset = String(100 - Math.max(0, Math.min(100, ((Date.now() - n.prev.t) / (n.t - n.prev.t)) * 100)));
  if ($("#hnext").dataset.k !== n.k) route();
  refreshRamadan();
}

/* --- Ramadan card on the home prayer panel --- */
function hijriParts(date, tz) {
  const o = {};
  try {
    for (const p of new Intl.DateTimeFormat("en-u-ca-islamic-umalqura-nu-latn", { day: "numeric", month: "numeric", year: "numeric", timeZone: tz }).formatToParts(date))
      if (p.type !== "literal") o[p.type] = parseInt(p.value, 10);
  } catch {}
  return { d: o.day, m: o.month, y: o.year || o.relatedYear };
}
// 00:00 of `date`'s calendar day in time zone `tz`, as a Date
function midnightIn(tz, date) {
  const [y, m, d] = ymdIn(tz, date);
  const guess = Date.UTC(y, m - 1, d);
  const off = (t) => {
    const o = {};
    for (const p of new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" }).formatToParts(new Date(t)))
      if (p.type !== "literal") o[p.type] = +p.value;
    return Date.UTC(o.year, o.month - 1, o.day, o.hour, o.minute, o.second) - t;
  };
  let t = guess - off(guess);
  t = guess - off(t);                 // second pass settles a daylight-saving change on that day
  return new Date(t);
}
let RMD = null;
function ramadanPlan() {
  const c = prayerCfg();
  const tz = c.tz || Intl.DateTimeFormat().resolvedOptions().timeZone;
  const key = [ymdIn(tz).join("-"), c.lat, c.lng, c.method, c.asr].join("|");
  if (RMD && RMD.key === key) return RMD;
  const h = hijriParts(new Date(), tz);
  if (!h.m) return (RMD = { key, ok: false });
  let i = 0, p = null;
  for (; i < 400; i++) { p = hijriParts(new Date(Date.now() + i * 864e5), tz); if (p.m === 9 && p.d === 1) break; }
  if (i >= 400) return (RMD = { key, ok: false });
  // the count runs to 12 midnight that starts the first day of fasting (the way people count it), in the
  // user's time zone; it used to run to the maghrib before, so the hours looked 7 hours off
  const firstDay = new Date(Date.now() + i * 864e5);
  const eve = midnightIn(tz, firstDay);
  let date = "";
  try { date = new Intl.DateTimeFormat("ar-EG-u-nu-latn", { weekday: "long", day: "numeric", month: "long", timeZone: tz }).format(firstDay); } catch {}
  return (RMD = { key, ok: true, h, year: p.y, eve: eve.getTime(), date, tz });
}
function ramadanState() {
  const r = ramadanPlan();
  if (!r.ok) return null;
  const now = Date.now();
  const inMonth = r.h.m === 9;
  const eveNight = !inMonth && now >= r.eve;
  if (inMonth || eveNight) {
    const t0 = dayTimes(0), t1 = dayTimes(1);
    const day = inMonth ? r.h.d : 1;
    let label, target;
    if (eveNight) { label = "باقي على الإمساك"; target = t1.fajr.getTime(); }
    else if (now < t0.fajr.getTime()) { label = "باقي على الإمساك"; target = t0.fajr.getTime(); }
    else if (now < t0.maghrib.getTime()) { label = "باقي على الإفطار"; target = t0.maghrib.getTime(); }
    else { label = "باقي على الإمساك"; target = t1.fajr.getTime(); }
    return { mode: "in", day, label, ms: target - now, pct: Math.min(100, (day / 30) * 100),
      title: "رمضان كريم", sub: eveNight ? "ليلة أول رمضان" : `اليوم ${day} من رمضان` };
  }
  const ms = r.eve - now;
  const eid = r.h.m === 10 && r.h.d <= 3;
  return { mode: "wait", ms, days: Math.floor(ms / 864e5), pct: Math.max(2, Math.min(100, 100 - (ms / (354 * 864e5)) * 100)),
    kicker: eid ? "عيد فطر مبارك" : "باقي على رمضان", title: `رمضان ${r.year}`, sub: r.date ? `أول أيام الصيام · ${r.date}` : "" };
}
// three stacked layers: the swinging lanterns are their own <svg> elements, so the GPU moves them
// (animating groups inside one SVG repainted and re-laid out the home page every frame)
const RMD_ART = `<span class="rmd-art" aria-hidden="true">
<svg class="rmd-base" viewBox="0 0 120 150">
  <defs>
    <linearGradient id="rmdGold" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff1c9"/><stop offset=".5" stop-color="#f0cf86"/><stop offset="1" stop-color="#c99a4e"/></linearGradient>
    <radialGradient id="rmdLight" cx="50%" cy="55%" r="60%"><stop offset="0" stop-color="#fff1c9" stop-opacity=".95"/><stop offset="1" stop-color="#d9b36c" stop-opacity=".15"/></radialGradient>
    <mask id="rmdM"><rect width="120" height="150" fill="#fff"/><circle cx="101" cy="24" r="15" fill="#000"/></mask>
  </defs>
  <circle class="rmd-moon" cx="94" cy="31" r="17" mask="url(#rmdM)"/>
  <path class="rmd-spark" d="M106 52l1.6 4 4 1.6-4 1.6-1.6 4-1.6-4-4-1.6 4-1.6z"/>
</svg>
<svg class="rmd-sw s1" viewBox="0 0 120 150"><g class="rmd-lan l1"><line x1="40" y1="0" x2="40" y2="38"/><circle class="ring" cx="40" cy="41" r="3"/>
    <path class="cap" d="M29 55 Q40 40 51 55 Z"/><path class="body" d="M29 56 h22 l5 11 v24 l-5 11 h-22 l-5 -11 v-24 Z"/>
    <path class="glass" d="M32 63 h16 l2.5 5 v22 l-2.5 5 h-16 l-2.5 -5 v-22 Z"/><path class="arch" d="M35 88 v-12 a5 5 0 0 1 10 0 v12"/>
    <path class="cap" d="M31 102 h18 l-4 6 h-10 Z"/><path class="tip" d="M40 108 l2.5 4 -2.5 4 -2.5 -4 Z"/></g></svg>
<svg class="rmd-sw s2" viewBox="0 0 120 150"><g class="rmd-lan l2"><line x1="73" y1="0" x2="73" y2="70"/><circle class="ring" cx="73" cy="72.5" r="2.4"/>
    <path class="cap" d="M65 83 Q73 72 81 83 Z"/><path class="body" d="M65 84 h16 l3.6 8 v17 l-3.6 8 h-16 l-3.6 -8 v-17 Z"/>
    <path class="glass" d="M67 89 h12 l2 4 v15 l-2 4 h-12 l-2 -4 v-15 Z"/><path class="arch" d="M69.5 107 v-8 a3.5 3.5 0 0 1 7 0 v8"/>
    <path class="cap" d="M67 117 h12 l-3 4.5 h-6 Z"/><path class="tip" d="M73 121.5 l2 3 -2 3 -2 -3 Z"/></g></svg>
</span>`;
function rmdSegs(ms) {
  ms = Math.max(0, ms % 864e5);
  const p = (x) => String(x).padStart(2, "0");
  const seg = (v, l) => `<span><b>${p(v)}</b><i>${l}</i></span>`;
  return seg(Math.floor(ms / 3600e3), "ساعة") + seg(Math.floor((ms % 3600e3) / 60e3), "دقيقة") + seg(Math.floor((ms % 60e3) / 1000), "ثانية");
}
const dayWord = (n) => (n === 2 ? "يومين" : n >= 3 && n <= 10 ? "أيام" : "يوم");
function ramadanCard() {
  const s = ramadanState();
  if (!s) return "";
  const head = s.mode === "in"
    ? `<span class="rmd-k">${s.sub}</span><b class="rmd-t">${s.title}</b>`
    : `<span class="rmd-k">${s.kicker}</span><b class="rmd-t">${s.title}</b>`;
  const big = s.mode === "in"
    ? `<span class="rmd-lbl" id="rmdL">${s.label}</span><span class="rmd-clock big" id="rmdC">${countdown(s.ms)}</span>`
    : `<span class="rmd-big"><b id="rmdD">${s.days}</b><i>${dayWord(s.days)}</i></span><span class="rmd-segs" id="rmdC">${rmdSegs(s.ms)}</span>`;
  return `<div class="rmd ${s.mode}" id="rmd" data-mode="${s.mode}">
    <i class="rmd-gem" aria-hidden="true"></i>${RMD_ART}
    <span class="rmd-txt">${head}</span>
    <span class="rmd-num">${big}</span>
    <span class="rmd-bar" aria-hidden="true"><i id="rmdP" style="width:${s.pct.toFixed(1)}%"></i></span>
    ${s.sub && s.mode === "wait" ? `<small class="rmd-date">${esc(s.sub)}</small>` : ""}
  </div>`;
}
/* زينة رمضان في الرئيسية: حبل زينة خيامية بفوانيس، من 3 شهور قبل رمضان لحد تالت يوم العيد */
const ZINA_DAYS = 90;
function zinaMode() {
  const s = ramadanState();
  if (!s) return null;
  if (s.mode === "in") return "in";
  if (s.kicker === "عيد فطر مبارك") return "eid";
  return s.days <= ZINA_DAYS ? "wait" : null;
}
const ZINA_COLORS = ["#c8432f", "#e9b949", "#1f8a5b", "#2f6fb0", "#efe0bc", "#b8336a", "#e07b2e"];
const ZINA_GLASS = ["#e0533f", "#2f9d6a", "#3b7fd0", "#e9b949"];
// the rope is drawn for the real width of the card, so the flags keep their shape on any screen
function drawZina() {
  const box = $("#zina");
  if (!box) return;
  const W = Math.round(box.clientWidth);
  const key = W + (matchMedia("(min-width: 1024px)").matches && !!$(".home > .cont-row") ? "c" : "");
  if (!W || box.dataset.w === key) return;
  box.dataset.w = key;
  // on a wide screen the card is one short row when "continue" cards are shown: a flatter rope and the
  // lanterns at the two sides, away from the ayah
  const compact = matchMedia("(min-width: 1024px)").matches && !!$(".home > .cont-row");
  const H = 92, top = 4, sag = compact ? 12 : W < 500 ? 26 : 34;
  const n = Math.max(3, Math.round(W / (W < 500 ? 130 : 210))), seg = W / n;
  let rope = "", flags = "", lans = "";
  for (let i = 0; i < n; i++) {
    const x0 = i * seg, x1 = x0 + seg, cx = x0 + seg / 2, cy = top + sag * 2;
    rope += `M${x0.toFixed(1)} ${top}Q${cx.toFixed(1)} ${cy} ${x1.toFixed(1)} ${top}`;
    const k = Math.max(5, Math.round(seg / 21));
    for (let j = 1; j < k; j++) {
      const t = j / k, u = 1 - t;
      const x = u * u * x0 + 2 * u * t * cx + t * t * x1, y = u * u * top + 2 * u * t * cy + t * t * top;
      const a = (Math.atan2(2 * u * (cy - top) + 2 * t * (top - cy), 2 * u * (cx - x0) + 2 * t * (x1 - cx)) * 180) / Math.PI;
      const c = ZINA_COLORS[(i * 3 + j) % ZINA_COLORS.length];
      flags += `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${a.toFixed(1)})"><path d="M-7.5 0H7.5L0 16Z" fill="${c}"/><path d="M-7.5 0H7.5L0 16Z" fill="url(#zDots)"/><path d="M-7.5 0H7.5" stroke="#fff6" stroke-width="1"/></g>`;
    }
  }
  // a lantern hangs where two loops of the rope meet
  const spots = compact ? [[seg * 0.22, 0], [W - seg * 0.22, 1]] : Array.from({ length: n - 1 }, (_, i) => [(i + 1) * seg, i + 1]);
  for (const [lx, i] of spots) {
    const g = ZINA_GLASS[i % ZINA_GLASS.length], len = compact ? 8 + i * 10 : 14 + ((i * 11) % 3) * 9;
    const tt = (lx % seg) / seg, ly = compact ? top + 2 * tt * (1 - tt) * sag * 2 : top;
    lans += `<span class="zl" style="left:${lx.toFixed(1)}px;top:${ly.toFixed(1)}px;--d:${(-i * 1.3).toFixed(1)}s;--t:${(4.2 + (i % 3) * 0.7).toFixed(1)}s">
      <svg viewBox="0 0 26 ${60 + len}" width="26" height="${60 + len}"><line x1="13" y1="0" x2="13" y2="${len}" stroke="#d9b36c" stroke-width="1.2"/>
      <g transform="translate(0 ${len})"><circle cx="13" cy="2.5" r="2.3" fill="none" stroke="#d9b36c" stroke-width="1.2"/>
      <path d="M5 13Q13 2 21 13Z" fill="#d9b36c"/><path d="M5 14H21L24 21V36L21 43H5L2 36V21Z" fill="${g}" stroke="#e8c47c" stroke-width="1.1"/>
      <path d="M7 18H19L21 22V35L19 39H7L5 35V22Z" fill="#fff1c4" opacity=".55"/><path d="M13 19V38M5 28.5H21" stroke="#9a6e2e" stroke-width="1"/>
      <path d="M6 43H20L17 48H9Z" fill="#d9b36c"/><path d="M13 48L15 51.5 13 55 11 51.5Z" fill="#f3d58f"/></g></svg></span>`;
  }
  box.innerHTML = `<svg class="z-rope" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}"><defs>
      <pattern id="zDots" width="5" height="5" patternUnits="userSpaceOnUse"><circle cx="2.5" cy="2.5" r=".9" fill="#fff" opacity=".35"/></pattern></defs>
      <path d="${rope}" fill="none" stroke="#d9b36c" stroke-width="1.5"/>${flags}</svg>${lans}`;
}
window.addEventListener("resize", () => { clearTimeout(drawZina.t); drawZina.t = setTimeout(drawZina, 150); });

function refreshRamadan() {
  const el = $("#rmd");
  if (!el) return;
  const s = ramadanState();
  if (!s || s.mode !== el.dataset.mode) return route();
  if (s.mode === "in") { $("#rmdC").textContent = countdown(s.ms); $("#rmdL").textContent = s.label; }
  else {
    const d = $("#rmdD");
    if (d.textContent !== String(s.days)) { d.textContent = s.days; d.nextElementSibling.textContent = dayWord(s.days); }
    $("#rmdC").innerHTML = rmdSegs(s.ms);
  }
}
function autoCity() {
  const c = prayerCfg();
  if (c.lat != null) return;
  let tz = "";
  try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone; } catch {}
  const x = CITIES.find((y) => y[3] === tz);
  if (!x) return;
  Object.assign(c, { name: x[0], lat: x[1], lng: x[2], tz: x[3], method: x[4], auto: true });
  save(true);
}
const P_ICON = { fajr: "p-dawn", sunrise: "p-sunrise", dhuhr: "p-noon", asr: "p-asr", maghrib: "p-sunset", isha: "p-night" };
function homePrayerPanel() {
  autoCity();
  const c = prayerCfg();
  if (c.lat == null) {
    return `<a class="ppanel setup" href="#/prayer"><span class="pstrip-ic">${icSm("dome", 26)}</span>
      <b>مواقيت الصلاة والأذان</b><small>حدد مدينتك والأذان يشتغل بصوت الشيخ محمد رفعت أو مؤذنك المفضل</small><span class="btn" style="margin-top:8px">حدد مدينتك</span></a>`;
  }
  const n = nextPrayer();
  const t = n.today;
  const span = n.t - n.prev.t, done = Date.now() - n.prev.t;
  const pct = Math.max(0, Math.min(100, (done / span) * 100));
  const ampm = (d) => (fmtClock(d).match(/[صم]$/) || [""])[0];
  const clock = (d) => fmtClock(d).replace(/\s*[صم]$/, "");
  const cells = PRAYERS.map(([k, name]) => {
    const isNext = k === n.k && !n.tomorrow;
    const past = t[k] < Date.now() && !isNext;
    return `<span class="pq ${isNext ? "next" : ""} ${past ? "past" : ""} ${k === "sunrise" ? "sun" : ""}">
      <svg class="pq-ic" aria-hidden="true"><use href="#i-${P_ICON[k]}"/></svg>
      <span class="pq-n">${name}</span><span class="pq-t">${clock(t[k])}<i>${ampm(t[k])}</i></span></span>`;
  }).join("");
  let hijri = "";
  try { hijri = new Intl.DateTimeFormat("ar-SA-u-ca-islamic-umalqura-nu-latn", { day: "numeric", month: "long", timeZone: c.tz || undefined }).format(new Date()); } catch {}
  return `<section class="ppanel lux">
    <span class="pl-corner tl"></span><span class="pl-corner tr"></span><span class="pl-corner bl"></span><span class="pl-corner br"></span>
    <div class="pl-top">
    <a class="pl-head" href="#/prayer">
      <span class="pl-ring">
        <svg viewBox="0 0 120 120" aria-hidden="true"><circle class="trk" cx="60" cy="60" r="52"/><circle class="arc" id="hring" cx="60" cy="60" r="52" pathLength="100" style="stroke-dashoffset:${100 - pct}"/></svg>
        <svg class="pl-ring-ic" aria-hidden="true"><use href="#i-${P_ICON[n.k]}"/></svg>
      </span>
      <span class="pl-info">
        <small>${n.tomorrow ? "غداً" : "الصلاة القادمة"}</small>
        <b><span id="hnext" data-k="${n.k}">${PNAME[n.k]}</span></b>
        <span class="pl-count" id="hcount">${countdown(n.t - Date.now())}</span>
        <span class="pl-at">الأذان ${fmtClock(n.t)}</span>
      </span>
    </a>
    ${ramadanCard()}
    </div>
    <div class="pq-row">${cells}</div>
    <div class="pl-foot">
      <a href="#/prayer">${icSm("pin", 14)} ${esc(c.name || "")}${c.auto ? " · أكّد مدينتك" : ""}${hijri ? ` · ${esc(hijri)}` : ""}</a>
      <a href="#/prayer/qibla">${icSm("dome", 14)} القبلة ${n2a(Math.round(qiblaBearing(c.lat, c.lng)))}°</a>
    </div>
  </section>`;
}

function reminderLink() {
  return `<a class="setting" href="#/prayer/reminders"><span class="grow"><b>تذكيرات الصلاة والأذكار</b><small>قبل الصلاة والإقامة، وأذكار وأحاديث وآيات على مدار اليوم</small></span>${icSm("bell", 20)}</a>`;
}

async function remindersPage(parts) {
  setTop("تذكيرات الصلاة والأذكار");
  if (parts[0] === "read") {
    const id = Number(parts[1]);
    const item = Number.isInteger(id) && id >= 0
      ? ANDROID_REMINDERS ? JSON.parse(NATIVE.reminderReading(id)) : (await getJSON("prayer-reminders.json")).find((row) => row.id === id)
      : null;
    if (!item?.title) return `<p class="note">التذكير ده مش متاح.</p>`;
    setTop(item.title);
    return `<section class="shero"><span class="medal">${icSm("book", 30)}</span><h2>${esc(item.text)}</h2><p>${esc(item.source)}</p></section>
      <div class="btn-row"><a class="btn ghost" href="#/prayer/reminders">إعدادات التذكيرات</a></div>`;
  }
  const cfg = ANDROID_REMINDERS ? JSON.parse(NATIVE.reminderSettings()) : webReminderSettings();
  const city = prayerCfg();
  const prayers = PRAYERS.filter(([k]) => k !== "sunrise");
  const option = (value, label, current) => `<option value="${value}" ${value === current ? "selected" : ""}>${label}</option>`;
  const timeOptions = (value) => Array.from({ length: 48 }, (_, i) => {
    const minute = i * 30;
    const time = new Date(2020, 0, 1, Math.floor(minute / 60), minute % 60);
    return option(minute, time.toLocaleTimeString("ar-EG", { hour: "numeric", minute: "2-digit" }), value);
  }).join("");
  after(() => {
    const form = $("#remindersForm");
    const readSettings = () => {
      const fields = new FormData(form);
      return {
        reading: fields.has("reading"),
        before: fields.has("before"),
        topics: fields.getAll("topic").reduce((mask, bit) => mask | Number(bit), 0),
        interval: Number(fields.get("interval")),
        start: Number(fields.get("start")),
        end: Number(fields.get("end")),
        iqama: Object.fromEntries(prayers.map(([key]) => [key, Number(fields.get(key))])),
      };
    };
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const settings = readSettings();
      if (settings.reading && !settings.topics) {
        toast("اختار نوع محتوى واحد على الأقل للتذكيرات الدينية");
        return;
      }
      if (ANDROID_REMINDERS) {
        if (!NATIVE.saveReminderSettings(JSON.stringify(settings))) return toast("التذكيرات ما اتحفظتش. جرّب تاني.");
      } else {
        rememberWebSettings(settings);
      }
      toast("تم حفظ التذكيرات");
    });
    $("#prayerReminderCalendar", form)?.addEventListener("click", () => {
      if (!form.reportValidity()) return;
      buildICS(readSettings());
    });
  });
  return `<form id="remindersForm">
    ${ANDROID_REMINDERS
      ? !NATIVE.notificationsEnabled() ? `<div class="setting"><span class="grow"><b>إشعارات التطبيق مقفولة</b><small>اسمح بالإشعارات من إعدادات الموبايل.</small></span><button type="button" class="btn ghost" data-act="appNotify">الإعدادات</button></div>` : ""
      : `<div class="setting"><span class="grow"><b>إشعارات المتصفح</b><small>التذكيرات تشتغل والصفحة مفتوحة. استخدم التقويم لتنبيهات الصلاة بعد إغلاقها.${typeof Notification === "undefined" ? " التذكيرات هتظهر جوّه الصفحة على المتصفح ده." : ""}</small></span>${typeof Notification !== "undefined" && Notification.permission !== "granted" ? '<button type="button" class="btn ghost" data-act="webReminderPermission">تفعيل الإشعارات</button>' : ""}</div>`}
    <div class="sec-h"><h2>تذكيرات الصلاة</h2></div>
    ${city.lat == null || city.auto ? `<p class="note">حدّد مدينتك وأكّدها في <a href="#/prayer">مواقيت الصلاة</a> عشان التذكيرات تتظبط.</p>` : ""}
    <label class="setting"><span class="grow"><b>قبل الأذان بخمس دقايق</b><small>تنبيه للصلوات الخمس</small></span><input type="checkbox" name="before" ${cfg.before ? "checked" : ""}></label>
    <div class="sec-h"><h2>تذكير الإقامة</h2></div>
    <p class="note">اكتب عدد الدقايق من الأذان للإقامة حسب مسجدك. اكتب ٠ لإيقاف تنبيه الصلاة دي.</p>
    ${prayers.map(([key, name]) => `<label class="setting"><span class="grow"><b>${name}</b><small>دقيقة بعد الأذان</small></span><input type="number" name="${key}" min="0" max="90" step="1" inputmode="numeric" value="${Number(cfg.iqama?.[key]) || 0}"></label>`).join("")}
    <div class="sec-h"><h2>أذكار وأحاديث وآيات</h2></div>
    <label class="setting"><span class="grow"><b>التذكيرات الدينية</b><small>إشعار هادي بمحتوى مختلف خلال اليوم</small></span><input type="checkbox" name="reading" ${cfg.reading ? "checked" : ""}></label>
    <label class="setting"><span class="grow"><b>التكرار</b></span><select name="interval">${[[30, "كل نص ساعة"], [60, "كل ساعة"], [120, "كل ساعتين"]].map(([value, label]) => option(value, label, cfg.interval ?? 30)).join("")}</select></label>
    ${[[1, "أذكار وأدعية"], [2, "أحاديث نبوية"], [4, "آيات من القرآن"]].map(([bit, label]) => `<label class="setting"><span class="grow"><b>${label}</b></span><input type="checkbox" name="topic" value="${bit}" ${(cfg.topics ?? 7) & bit ? "checked" : ""}></label>`).join("")}
    <label class="setting"><span class="grow"><b>تبدأ من</b></span><select name="start">${timeOptions(cfg.start ?? 480)}</select></label>
    <label class="setting"><span class="grow"><b>تتوقف عند</b><small>نفس الوقت في الخانتين يعني طول اليوم</small></span><select name="end">${timeOptions(cfg.end ?? 1320)}</select></label>
    <div class="btn-row"><button class="btn" type="submit">حفظ التذكيرات</button>
      ${ANDROID_REMINDERS ? "" : '<button class="btn ghost" id="prayerReminderCalendar" type="button">إضافة تذكيرات الصلاة للتقويم</button>'}</div>
  </form>`;
}

function adhanModeControls(shortAdhan) {
  after(() => {
    const refresh = () => { sessionStorage.setItem("keep-scroll", "1"); route(); };
    $("#adhanMode").addEventListener("change", (e) => {
      const short = e.target.value === "short";
      if (ANDROID_NAMED_ADHAN) NATIVE.setShortAdhanEnabled(short);
      else { prayerCfg().adhanMode = short ? "short" : "full"; save(true); }
      refresh();
    });
    $("#shortAdhanVoice")?.addEventListener("change", (e) => {
      if (ANDROID_NAMED_ADHAN) NATIVE.setShortAdhanVoice(e.target.value);
      else { prayerCfg().shortAdhanVoice = e.target.value; save(true); }
      refresh();
    });
  });
  const selected = shortAdhanVoice().id;
  return `<label class="setting"><span class="grow"><b>نوع الأذان</b></span>
    <select id="adhanMode"><option value="short" ${shortAdhan ? "selected" : ""}>الأذان المختصر (التكبيرات)</option><option value="full" ${shortAdhan ? "" : "selected"}>الأذان الكامل</option></select></label>
    ${shortAdhan ? `<label class="setting"><span class="grow"><b>صوت الأذان المختصر</b><small>تكبيرات البداية من تسجيل الأذان بصوت الشيخ</small></span>
      <select id="shortAdhanVoice">${SHORT_ADHAN_VOICES.map((voice) => `<option value="${voice.id}" ${selected === voice.id ? "selected" : ""}>${voice.name}</option>`).join("")}</select></label>` : ""}`;
}

async function prayer(parts) {
  if (parts[0] === "reminders") return remindersPage(parts.slice(1));
  if (parts[0] === "muezzin") return muezzinPicker(parts[1]);
  if (parts[0] === "qibla") return qibla();
  setTop("مواقيت الصلاة");
  const c = prayerCfg();
  const shortAdhan = shortAdhanEnabled();
  if (c.lat == null) return prayerSetup(true) + adhanModeControls(shortAdhan) + reminderLink();
  const n = nextPrayer();
  const t = n.today;
  let hijri = "";
  try { hijri = new Intl.DateTimeFormat("ar-SA-u-ca-islamic-umalqura-nu-latn", { day: "numeric", month: "long", year: "numeric", timeZone: c.tz || undefined }).format(new Date()); } catch {}
  const m = shortAdhan ? null : c.muezzin?.u ? c.muezzin : DEFAULT_MUEZZIN;
  const fm = c.fajrMuezzin;
  const rows = PRAYERS.map(([k, name]) => {
    const isNext = k === n.k && !n.tomorrow;
    const past = t[k] < Date.now() && !isNext;
    return `<li class="prow ${isNext ? "next" : ""} ${past ? "past" : ""}">
      <svg class="prow-ic" aria-hidden="true"><use href="#i-${P_ICON[k]}"/></svg>
      <span class="pname">${name}</span><span class="ptime">${fmtClock(t[k])}</span>
      ${k === "sunrise" ? `<span class="pbell off" aria-hidden="true"></span>` :
        `<button class="pbell ${c.on[k] ? "on" : ""}" data-act="pbell" data-k="${k}" aria-pressed="${!!c.on[k]}" aria-label="أذان ${name}">${icSm(c.on[k] ? "bell" : "bell-off", 20)}</button>`}</li>`;
  }).join("");
  after(() => refreshCountdown());
  return `<div class="ppage"><div class="pcol"><section class="pnext">
      <svg class="parc" viewBox="0 0 200 110" aria-hidden="true"><path d="M10 100 A90 90 0 0 1 190 100" pathLength="100" class="track"/><path id="parc" d="M10 100 A90 90 0 0 1 190 100" pathLength="100" class="fill" style="stroke-dashoffset:100"/></svg>
      <div class="pnext-in"><small>${n.tomorrow ? "غداً" : "الصلاة القادمة"}</small>
        <b id="pnext" data-k="${n.k}">${PNAME[n.k]}</b>
        <span class="pcount" id="pcount">${countdown(n.t - Date.now())}</span>
        <span class="pat">الأذان ${fmtClock(n.t)}</span></div>
      <div class="ploc">${icSm("pin", 16)} ${esc(c.name || "موقعي")}${hijri ? ` · ${esc(hijri)}` : ""}</div>
    </section>
    ${c.auto ? `<div class="setting confirm"><span class="grow"><b>${esc(c.name)} · اتحددت تلقائي</b><small>أكّد مدينتك أو اختار غيرها من الإعدادات تحت، عشان الأذان يشتغل في وقته</small></span><button class="btn" style="height:38px;padding:0 16px" data-act="confirmCity">تأكيد</button></div>` : ""}
    <ul class="plist">${rows}</ul></div><div class="pcol">
    <a class="mcard qcard" href="#/prayer/qibla"><span class="avatar">${icSm("pin", 28)}</span><span class="grow"><small>اتجاه القبلة</small><b>${n2a(Math.round(qiblaBearing(c.lat, c.lng)))}° من الشمال</b><span>بوصلة حية على الموبايل</span></span>${icSm("chev", 18).replace('class="icon"', 'class="icon flip"')}</a>
    <div class="sec-h"><h2>صوت الأذان</h2></div>
    ${adhanModeControls(shortAdhan)}
    ${m ? `<a class="mcard" href="#/prayer/muezzin">${avatar(m.pid, m.n)}<span class="grow"><small>أذان الصلوات</small><b>${esc(m.n)}</b><span>${esc(m.t)}</span></span>${icSm("chev", 18).replace('class="icon"', 'class="icon flip"')}</a>
    <a class="mcard" href="#/prayer/muezzin/fajr"><span class="avatar">${icSm("moon", 30)}</span><span class="grow"><small>أذان الفجر</small><b>${fm ? esc(fm.n) : "نفس مؤذن الصلوات"}</b>${fm ? `<span>${esc(fm.t)}</span>` : ""}</span>${icSm("chev", 18).replace('class="icon"', 'class="icon flip"')}</a>` : ""}
    <div class="btn-row"><button class="btn ghost" data-act="testAdhan">${ic("play")}جرّب الأذان</button></div>

    <div class="sec-h"><h2>التنبيهات</h2></div>
    ${reminderLink()}
    ${NATIVE ? `<div class="setting app-ok"><span class="grow"><b>${c.auto ? "أكّد مدينتك عشان الأذان يشتغل" : DESKTOP ? "الأذان شغال حتى والبرنامج مقفول ✓" : "الأذان شغال حتى والتطبيق مقفول ✓"}</b><small>${DESKTOP ? "البرنامج بيشغّل الأذان بكارت فخم في ميعاده حتى وهو مقفول جنب الساعة، وبيحفظ صوت الأذان على الكمبيوتر عشان يشتغل من غير نت" : shortAdhan ? "التطبيق بيشغّل التكبير في ميعاده حتى والشاشة مقفولة، والصوت محفوظ جوّه التطبيق." : "التطبيق بيشغّل الأذان بصوت الشيخ في ميعاده والشاشة مقفولة، وبيحفظ صوت الأذان على الموبايل عشان يشتغل من غير نت"}</small></span></div>
      ${(() => { try { return NATIVE.batteryFree() ? "" : `<div class="setting"><span class="grow"><b>اسمح للتطبيق يشتغل في الخلفية</b><small>بعض الموبايلات بتقفل التطبيقات لتوفير البطارية، وده ممكن يأخر الأذان</small></span><button class="btn" style="height:38px;padding:0 14px" data-act="battery">السماح</button></div>`; } catch { return ""; } })()}
      ${DESKTOP ? "" : `<div class="setting"><span class="grow"><b>إشعارات التطبيق</b><small>فعّل الإشعارات عشان يظهر تنبيه الأذان وزر الإيقاف</small></span><button class="btn ghost" style="height:38px;padding:0 14px" data-act="appNotify">الإعدادات</button></div>`}
      <div style="display:none">` : ""}
    <div class="setting"><span class="grow"><b>إشعار وقت الصلاة</b><small>إشعار على الموبايل مع الأذان</small></span>
      <button class="switch" data-act="notify" aria-pressed="${!!c.notify && typeof Notification !== "undefined" && Notification.permission === "granted"}" aria-label="إشعار وقت الصلاة"><i></i></button></div>
    <div class="setting"><span class="grow"><b>تنبيه أكيد حتى والتطبيق مقفول</b><small>يضيف مواعيد الصلاة لتقويم الموبايل لمدة 30 يوم، والتقويم بينبهك في كل صلاة</small></span>
      <button class="btn" style="height:38px;padding:0 14px" data-act="ics">إضافة</button></div>
    <p class="note">خلّي الصفحة مفتوحة عشان الأذان يشتغل. جرّب زر «جرّب الأذان» لو المتصفح محتاج إذن لتشغيل الصوت. لو هتقفل الصفحة، تقدر تضيف مواقيت الصلاة للتقويم.${IS_ANDROID && !NATIVE ? ` أو <a href="${APK_URL}" style="color:var(--gold)">حمّل تطبيق أندرويد</a> والأذان هيشتغل حتى وهو مقفول.` : ""}</p>
    ${NATIVE ? "</div>" : ""}

    <div class="sec-h"><h2>الإعدادات</h2></div>
    ${prayerSetup(false)}</div></div>`;
}

function prayerSetup(first) {
  const c = prayerCfg();
  const opts = Object.entries(PrayerCalc.METHODS).map(([k, v]) => `<option value="${k}" ${c.method === k ? "selected" : ""}>${esc(v.name)}</option>`).join("");
  const cities = CITIES.map((x, i) => `<option value="${i}" ${c.name === x[0] ? "selected" : ""}>${esc(x[0])}</option>`).join("");
  const html = `${first ? `<section class="shero"><span class="medal">${icSm("dome", 34)}</span><h2>مواقيت الصلاة والأذان</h2><p>حدد مكانك عشان نحسب المواعيد بدقة، والأذان يشتغل في وقته.</p></section>` : ""}
    <div class="setting"><span class="grow"><b>موقعي الحالي</b><small>${c.lat != null ? esc(c.name || "") : "الأدق: بيستخدم GPS الموبايل مرة واحدة"}</small></span>
      <button class="btn" style="height:38px;padding:0 14px" data-act="gps">${icSm("pin", 18)}حدد موقعي</button></div>
    <label class="setting"><span class="grow"><b>أو اختار مدينة</b></span>
      <select id="pcity"><option value="">— اختار —</option>${cities}</select></label>
    <label class="setting"><span class="grow"><b>طريقة الحساب</b></span><select id="pmethod">${opts}</select></label>
    <label class="setting"><span class="grow"><b>صلاة العصر</b></span>
      <select id="pasr"><option value="1" ${c.asr == 1 ? "selected" : ""}>الجمهور (شافعي، مالكي، حنبلي)</option><option value="2" ${c.asr == 2 ? "selected" : ""}>الحنفي</option></select></label>`;
  after(() => {
    $("#pcity").addEventListener("change", (e) => {
      const x = CITIES[+e.target.value];
      if (!x) return;
      Object.assign(c, { name: x[0], lat: x[1], lng: x[2], tz: x[3], method: x[4], auto: false });
      save(true); toast(`تم: ${x[0]}`); route();
    });
    $("#pmethod").addEventListener("change", (e) => { c.method = e.target.value; c.auto = false; save(true); route(); });
    $("#pasr").addEventListener("change", (e) => { c.asr = +e.target.value; save(true); route(); });
  });
  return html;
}

function locateMe() {
  if (!navigator.geolocation) return toast("الموبايل مش بيدعم تحديد الموقع، اختار مدينتك من القائمة");
  toast("جاري تحديد موقعك…", 15000);
  navigator.geolocation.getCurrentPosition(async (pos) => {
    const c = prayerCfg();
    c.lat = +pos.coords.latitude.toFixed(4); c.lng = +pos.coords.longitude.toFixed(4);
    c.tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    c.name = "موقعي الحالي"; c.auto = false;
    // pick the method of the nearest listed city
    let best = null, bd = 1e9;
    for (const x of CITIES) { const dd = (x[1] - c.lat) ** 2 + (x[2] - c.lng) ** 2; if (dd < bd) { bd = dd; best = x; } }
    if (best && bd < 60) c.method = best[4];
    try {
      const r = await fetch(`https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${c.lat}&longitude=${c.lng}&localityLanguage=ar`);
      const j = await r.json();
      c.name = j.city || j.locality || j.principalSubdivision || c.name;
    } catch {}
    save(true); toast(`تم تحديد موقعك: ${c.name}`); route();
  }, () => toast("مقدرناش نحدد موقعك. اسمح للموقع بالوصول للمكان أو اختار مدينتك من القائمة", 5000),
  { enableHighAccuracy: false, timeout: 15000, maximumAge: 6 * 3600e3 });
}

async function muezzinPicker(which) {
  const fajr = which === "fajr";
  setTop(fajr ? "مؤذن الفجر" : "اختار المؤذن");
  const list = await adhanList();
  const c = prayerCfg();
  const cur = fajr ? c.fajrMuezzin?.u : (c.muezzin?.u || (list.find((x) => x[2] === DEFAULT_MUEZZIN.t) || [])[3]);
  const by = new Map();
  list.forEach((a) => { if (!by.has(a[0])) by.set(a[0], []); by.get(a[0]).push(a); });
  const tracks = list.map((a) => ({ t: a[2], s: a[1], d: "أذان", u: a[3], img: portrait(a[0]) }));
  const L = reg(tracks);
  let idx = 0;
  const groups = [...by.entries()].map(([pid, arr]) => {
    const rows = arr.map((a) => {
      const i = idx++;
      const sel = a[3] === cur;
      return `<li><div class="row ${sel ? "now" : ""}" data-u="${esc(a[3])}">
        <button class="num" data-play="${L}:${i}" aria-label="استمع">${icSm("play", 16)}</button>
        <button class="grow" data-play="${L}:${i}" style="text-align:start"><span class="t">${esc(a[2])}</span><span class="s">${fmtTime(a[4])}${a[5] ? " · أذان فجر" : ""}</span></button>
        <span class="end"><button class="pick ${sel ? "on" : ""}" data-act="pickM" data-w="${fajr ? "fajr" : ""}" data-i="${i}">${sel ? "المختار" : "اختيار"}</button></span></div></li>`;
    }).join("");
    return `<section class="mgroup"><div class="mhead">${avatar(pid, arr[0][1])}<b>${esc(arr[0][1])}</b><span class="count">${n2a(arr.length)}</span></div><ul class="list">${rows}</ul></section>`;
  }).join("");
  window.__adhanPick = list;
  return `${fajr ? `<div class="setting"><span class="grow"><b>نفس مؤذن الصلوات</b><small>استخدم نفس الأذان للفجر</small></span><button class="btn ${c.fajrMuezzin ? "ghost" : ""}" style="height:38px;padding:0 14px" data-act="pickM" data-w="fajr" data-i="-1">${c.fajrMuezzin ? "استخدمه" : "مفعّل"}</button></div>` : ""}
    <p class="note">${n2a(list.length)} أذان بأصوات ${n2a(by.size)} من أعلام المقرئين. دوس ▶ تسمع، و«اختيار» يخليه أذانك.</p>${groups}`;
}

function buildICS(reminders = null) {
  const c = prayerCfg();
  if (c.lat == null || (reminders && c.auto)) return toast("اختار مدينتك الأول من مواقيت الصلاة");
  const pad = (x) => String(x).padStart(2, "0");
  const z = (d) => `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}00Z`;
  const now = z(new Date());
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//UltraQuran//Prayer//AR", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", "X-WR-CALNAME:مواقيت الصلاة · ألترا قرآن"];
  const headerLength = lines.length;
  for (let day = 0; day < 30; day++) {
    const t = dayTimes(day);
    for (const [k, name] of PRAYERS) {
      if (k === "sunrise") continue;
      const events = reminders
        ? prayerReminderEvents(reminders, k, t[k].getTime())
        : c.on[k] ? [{ key: k, time: t[k].getTime(), title: `🕌 أذان ${name}`, body: `حان الآن موعد صلاة ${name} · ${c.name || ""}` }] : [];
      for (const { key, time, title, body } of events) {
        const s = new Date(time), e = new Date(time + 10 * REMINDER_MINUTE);
        lines.push("BEGIN:VEVENT", `UID:uq-${key}-${z(s)}@ultraquran`, `DTSTAMP:${now}`, `DTSTART:${z(s)}`, `DTEND:${z(e)}`,
          `SUMMARY:${title}`, `DESCRIPTION:${body.replace(/[\\;,\n]/g, (c) => c === "\n" ? "\\n" : "\\" + c)}`, "TRANSP:TRANSPARENT",
          "BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${title}`, "TRIGGER:PT0M", "END:VALARM", "END:VEVENT");
      }
    }
  }
  if (reminders && lines.length === headerLength) return toast("فعّل تذكير قبل الأذان أو اكتب وقت إقامة لصلاة واحدة على الأقل");
  lines.push("END:VCALENDAR");
  const blob = new Blob([lines.join("\r\n")], { type: "text/calendar;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = reminders ? "tazkeer-alsalah.ics" : "mawaqit-alsalah.ics";
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  toast("افتح الملف اللي نزل واختار «إضافة الكل» للتقويم", 6000);
}

/* ---------------- INSTALL AS APP ---------------- */
let installEvt = null;
const isStandalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvt = e; $$(".install-card").forEach((x) => x.hidden = false); });
window.addEventListener("appinstalled", () => { installEvt = null; toast("اتثبت ✓ هتلاقي ألترا قرآن على الشاشة الرئيسية"); $$(".install-card, .royal-app-pwa").forEach((x) => x.remove()); });
function installCard(force) {
  if (NATIVE) return "";
  if (IS_ANDROID) return `<div class="install-card"><span class="install-ic"><img src="icons/royal-icon-192.png?v=3" alt=""></span>
    <span class="grow"><b>تطبيق ألترا قرآن لأندرويد</b><small>كل محتوى الموقع، والأذان بصوت الشيخ في ميعاده حتى والتطبيق مقفول</small></span>
    <span class="install-btns"><a class="btn" style="height:38px;padding:0 16px" href="${APK_URL}" download>تحميل</a></span></div>`;
  if (IS_WINDOWS) return `<div class="install-card"><span class="install-ic"><img src="icons/royal-icon-192.png?v=3" alt=""></span>
    <span class="grow"><b>برنامج ألترا قرآن للكمبيوتر</b><small>كل محتوى الموقع، والأذان بكارت فخم في ميعاده حتى والبرنامج مقفول جنب الساعة</small></span>
    <span class="install-btns"><a class="btn" style="height:38px;padding:0 16px" href="${WIN_URL}">تحميل للويندوز</a></span></div>`;
  if (isStandalone() || (!force && S.installHidden)) return "";
  return `<div class="install-card"><span class="install-ic"><img src="icons/royal-icon-192.png?v=3" alt=""></span>
    <span class="grow"><b>ثبّت ألترا قرآن كتطبيق</b><small>أيقونة على الشاشة الرئيسية، يفتح ملء الشاشة، والأذان والإشعارات يشتغلوا أحسن</small></span>
    <span class="install-btns"><button class="btn" style="height:38px;padding:0 16px" data-act="install">تثبيت</button>
    ${force ? "" : `<button class="xbtn" data-act="installHide" aria-label="إخفاء">${icSm("x", 16)}</button>`}</span></div>`;
}
async function doInstall() {
  if (installEvt) {
    installEvt.prompt();
    const r = await installEvt.userChoice.catch(() => null);
    installEvt = null;
    if (r && r.outcome === "accepted") return;
    return;
  }
  openModal(isIOS()
    ? `<h2>التثبيت على الآيفون</h2><ol class="steps">
        <li>افتح الموقع من <b>Safari</b></li>
        <li>دوس زرار المشاركة ${icSm("share", 18)} تحت</li>
        <li>اختار <b>«إضافة إلى الشاشة الرئيسية»</b></li>
        <li>دوس <b>«إضافة»</b> فوق على اليمين</li></ol>
        <p class="note">بعد التثبيت افتحه من الأيقونة، وفعّل إشعار وقت الصلاة من صفحة المواقيت.</p>`
    : `<h2>تثبيت التطبيق</h2><ol class="steps">
        <li>افتح قائمة المتصفح ⋮ فوق</li>
        <li>اختار <b>«تثبيت التطبيق»</b> أو <b>«إضافة إلى الشاشة الرئيسية»</b></li>
        <li>وافق، وهتلاقي الأيقونة على الشاشة الرئيسية</li></ol>`);
}
function openModal(html) {
  let m = $("#modal");
  if (!m) { m = document.createElement("div"); m.id = "modal"; m.className = "modal"; document.body.appendChild(m); }
  m.innerHTML = `<div class="modal-card" role="dialog" aria-modal="true">${html}<div class="btn-row" style="justify-content:center"><button class="btn" data-act="closeModal">تمام</button></div></div>`;
  m.classList.add("open");
}

/* ---------------- QIBLA ---------------- */
function qiblaBearing(lat, lng) {
  const k = [21.4225, 39.8262].map((x) => (x * Math.PI) / 180);
  const p = [lat, lng].map((x) => (x * Math.PI) / 180);
  const dl = k[1] - p[1];
  const b = Math.atan2(Math.sin(dl), Math.cos(p[0]) * Math.tan(k[0]) - Math.sin(p[0]) * Math.cos(dl));
  return ((b * 180) / Math.PI + 360) % 360;
}
function kaabaKm(lat, lng) {
  const R = 6371, r = (x) => (x * Math.PI) / 180;
  const dLat = r(21.4225 - lat), dLng = r(39.8262 - lng);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(r(lat)) * Math.cos(r(21.4225)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(a)));
}
let compassOn = null;
function stopCompass() {
  if (!compassOn) return;
  window.removeEventListener("deviceorientationabsolute", compassOn, true);
  window.removeEventListener("deviceorientation", compassOn, true);
  compassOn = null;
}
async function startCompass(bearing) {
  stopCompass();
  if (typeof DeviceOrientationEvent !== "undefined" && typeof DeviceOrientationEvent.requestPermission === "function") {
    try { if ((await DeviceOrientationEvent.requestPermission()) !== "granted") return toast("محتاجين إذن البوصلة عشان نحدد الاتجاه"); }
    catch { return toast("البوصلة مش متاحة على الجهاز ده"); }
  }
  let got = false;
  compassOn = (e) => {
    const dial = $("#qdial");
    if (!dial) return stopCompass();
    let heading = null;
    if (typeof e.webkitCompassHeading === "number") heading = e.webkitCompassHeading;
    else if (e.absolute && typeof e.alpha === "number") heading = 360 - e.alpha;
    if (heading == null) return;
    got = true;
    dial.style.transform = `rotate(${-heading}deg)`;
    const diff = Math.abs(((bearing - heading + 540) % 360) - 180);
    const ok = diff < 4;
    $("#qwrap").classList.toggle("aligned", ok);
    $("#qhint").textContent = ok ? "انت في اتجاه القبلة ✓" : `لف ${n2a(Math.round(diff))}° ${((bearing - heading + 360) % 360) < 180 ? "يمين" : "شمال"}`;
    if (ok && navigator.vibrate && !$("#qwrap").dataset.buzz) { $("#qwrap").dataset.buzz = 1; navigator.vibrate(40); }
    if (!ok) delete $("#qwrap").dataset.buzz;
  };
  window.addEventListener("deviceorientationabsolute", compassOn, true);
  window.addEventListener("deviceorientation", compassOn, true);
  setTimeout(() => { if (!got && $("#qhint")) $("#qhint").textContent = "البوصلة مش شغالة على الجهاز ده. استخدم الزاوية من الشمال."; }, 2500);
}
function qibla() {
  setTop("اتجاه القبلة");
  const c = prayerCfg();
  if (c.lat == null) return prayerSetup(true);
  const b = qiblaBearing(c.lat, c.lng);
  return `<section class="qibla" id="qwrap">
      <div class="qdial" id="qdial" style="transform:rotate(0deg)">
        <span class="qn">N</span><span class="qe">E</span><span class="qs">S</span><span class="qw">W</span>
        <span class="qneedle" style="transform:rotate(${b}deg)"><i></i><b>${icSm("dome", 22)}</b></span>
      </div>
      <span class="qphone" aria-hidden="true"></span>
    </section>
    <p class="qhint" id="qhint">دوس «شغّل البوصلة» وامسك الموبايل مفرود</p>
    <div class="btn-row" style="justify-content:center"><button class="btn" data-act="compass">${icSm("pin", 18)}شغّل البوصلة</button></div>
    <div class="setting"><span class="grow"><b>${n2a(Math.round(b))}° من الشمال</b><small>${esc(c.name || "")} · المسافة للكعبة حوالي ${n2a(kaabaKm(c.lat, c.lng))} كم</small></span></div>
    <p class="note">ابعد الموبايل عن الحاجات المعدنية والمغناطيس. لو الاتجاه مش مظبوط، حرّك الموبايل على شكل رقم 8 في الهوا عشان البوصلة تتظبط.</p>`;
}
/* ---------------- PERSONAL LIBRARY ---------------- */
async function shareLink(hash, title) {
  const link = new URL(location.pathname + hash, location.origin).href;
  if (navigator.share) {
    try { await navigator.share({ title, url: link }); return; }
    catch (err) { if (err?.name === "AbortError") return; }
  }
  try { await navigator.clipboard.writeText(link); toast("الرابط اتنسخ"); }
  catch {
    personalDialog("رابط المشاركة", `<label>انسخ الرابط<input value="${esc(link)}" readonly autofocus></label>`, "تم", () => {});
    $("#personal-dialog input")?.select();
  }
}

function shareTrack(t) {
  const qs = new URLSearchParams();
  if (t.recId && t.rid && t.ch) {
    qs.set("r", [t.rid, t.recId, t.ch].join("."));
  } else if (/^https?:/.test(t.u)) {
    qs.set("u", t.u);
    qs.set("title", t.t || "استمع");
    if (t.s) qs.set("reader", t.s);
    if (t.live) qs.set("live", "1");
  } else return shareLink("#/", "ألترا قرآن");
  if (!t.live && A.currentTime >= 1) qs.set("at", String(Math.floor(A.currentTime)));
  shareLink(`#/listen?${qs}`, t.t);
}

async function sharedListening(parts, qs) {
  let track;
  const ref = qs.get("r");
  if (ref && /^\d+\.\d+\.\d+$/.test(ref)) {
    const [reader, recording, chapter] = ref.split(".").map(Number);
    try {
      const d = await getJSON(`data/r/${reader}.json`);
      const rec = d.recs.find((item) => item.id === recording && item.ch.includes(chapter));
      if (rec) track = recTracks(d, { ...rec, ch: [chapter] }, portrait(reader))[0];
    } catch {}
  }
  if (!track && qs.has("u")) {
    try {
      const url = new URL(qs.get("u"));
      if (/^https?:$/.test(url.protocol) && !url.username && !url.password && url.href.length <= 2500) {
        track = { u: url.href, t: (qs.get("title") || "مقطع صوتي").slice(0, 160),
          s: (qs.get("reader") || "").slice(0, 120), live: qs.get("live") === "1" };
      }
    } catch {}
  }
  setTop("استمع");
  if (!track?.u) return '<p class="note">الرابط ده مش متاح دلوقتي.</p>';
  const list = reg([track]);
  const time = track.live ? 0 : Math.min(86400, Math.max(0, Math.trunc(+qs.get("at")) || 0));
  const end=Number(qs.get("end")), clip=!track.live&&Number.isInteger(end)&&end>time&&end-time<=120?end:0;
  return `<section class="shero"><h2>${esc(track.t)}</h2><p>${esc(track.s || "")}</p>
    <div class="btn-row"><button class="btn" data-act="playShared" data-list="${list}" data-time="${time}" data-end="${clip}">${ic("play")}${clip?"استمع للمقطع · "+fmtTime(time)+"–"+fmtTime(clip):time ? "شغّل من " + fmtTime(time) : "تشغيل"}</button></div></section>`;
}

async function openAyahShare() {
  const currentPage = BOOK?.page || S.page;
  try { QURAN ||= await getJSON("data/quran.json"); }
  catch { return toast("اتصل بالنت عشان تختار الآية"); }
  const rows = QURAN.filter((row) => row[2] === currentPage || (BOOK?.step?.() === 2 && row[2] === currentPage + 1));
  if (!rows.length) return;
  personalDialog("شارك آية",
    `<label>الآية<select name="ayah">${rows.map(([surah, verse, page, text]) =>
      `<option value="${surah}:${verse}:${page}">${esc(META.chapters[surah - 1])} ${n2a(verse)} · ${esc(text.replace(/^﻿/, "").slice(0, 54))}</option>`).join("")}</select></label>`,
    "إنشاء بطاقة فخمة", (values) => {
      const [surah, verse, page] = values.get("ayah").split(":");
      const row = rows.find((r) => r[0] === +surah && r[1] === +verse);
      const cite = `سورة ${META.chapters[surah - 1]} · الآية ${n2a(+verse)}`;
      const hash = `#/mushaf/${page}?ayah=${surah}:${verse}&riwaya=hafs`;
      if (window.UQ_ROYAL?.openCardModal && row) {
        window.UQ_ROYAL.openCardModal({
          text: row[3],
          cite,
          linkHash: hash,
          linkTitle: cite,
          onLink: () => shareLink(hash, cite),
        });
      } else {
        shareLink(hash, cite);
      }
    });
}

const savedTabs = [
  ["", "بدون نت"], ["downloads", "التحميلات"], ["playlists", "قوايم الاستماع"],
  ["bookmarks", "علامات المصحف"], ["notes", "دفتر تدبّري"], ["history", "آخر استماع"], ["favorites", "المفضلة"], ["backup", "نسخ احتياطي"],
];

function personalDialog(title, content, label, action) {
  $("#personal-dialog")?.close();
  const dialog = document.createElement("dialog");
  dialog.id = "personal-dialog";
  dialog.className = "personal-dialog";
  dialog.setAttribute("aria-labelledby", "personal-title");
  dialog.innerHTML = `<form class="personal-form">
    <h2 id="personal-title">${esc(title)}</h2>${content}
    <div class="btn-row"><button class="btn" type="submit">${esc(label)}</button><button class="btn ghost" type="button" data-cancel>إلغاء</button></div>
  </form>`;
  document.body.append(dialog);
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  $("[data-cancel]", dialog).onclick = () => dialog.close();
  $("form", dialog).onsubmit = (event) => {
    event.preventDefault();
    if (action(new FormData(event.currentTarget)) !== false) dialog.close();
  };
  dialog.showModal();
}

function personalLists() { return S.playlists ||= []; }
const BACKUP_KEYS=["fav","bookmarks","notes","hifzReview","playlists","listenHistory","readDays","khatma","dailyKhatma","familyKhatma","hifz","tasbih","page","readAt","riwaya"];
async function exportBackup(encrypted=false) {
  const data=Object.fromEntries(BACKUP_KEYS.filter(k=>S[k]!==undefined).map(k=>[k,S[k]]));
  data.bookmarks=bookmarks(); data.playlists=personalLists();
  const payload={app:"UltraQuran",schema:1,exportedAt:new Date().toISOString(),theme:window.UQ_ROYAL?.currentTheme?.()||"royal",data};
  let raw=JSON.stringify(payload,null,2);
  if(encrypted){
    const pass=$("#uq106-backup-pass")?.value||"";
    if(pass.length<10)return toast("اكتب كلمة مرور لا تقل عن 10 أحرف.");
    try{raw=JSON.stringify(await encryptBackup106(raw,pass));}
    catch{return toast("تعذر تشفير النسخة على هذا الجهاز.");}
  }
  if(raw.length>2000000) return toast("النسخة كبيرة؛ قلّل قوائم الاستماع أولاً");
  if(NATIVE && typeof NATIVE.backupSupported==="function") {
    try { if(window.prompt("uq-backup:save",raw)==="ok") return; } catch {}
    return toast("لم يتم حفظ النسخة الاحتياطية");
  }
  const blob=new Blob([raw],{type:"application/json"}),url=URL.createObjectURL(blob),a=document.createElement("a");
  a.href=url;a.download=encrypted?"UltraQuran-Encrypted-Backup.json":"UltraQuran-Backup.json";document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
}
// Portable end-to-end encrypted backup, no cloud service or password persistence.
const b64Backup106=bytes=>{let out="";for(let i=0;i<bytes.length;i+=16384)out+=String.fromCharCode(...bytes.subarray(i,i+16384));return btoa(out);};
const unb64Backup106=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
async function backupKey106(password,salt){
  const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(password),"PBKDF2",false,["deriveKey"]);
  return crypto.subtle.deriveKey({name:"PBKDF2",salt,iterations:310000,hash:"SHA-256"},key,{name:"AES-GCM",length:256},false,["encrypt","decrypt"]);
}
async function encryptBackup106(raw,password){
  const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12));
  const bytes=await crypto.subtle.encrypt({name:"AES-GCM",iv},await backupKey106(password,salt),new TextEncoder().encode(raw));
  return {app:"UltraQuran",schema:106,encrypted:true,salt:b64Backup106(salt),iv:b64Backup106(iv),ciphertext:b64Backup106(new Uint8Array(bytes))};
}
async function decryptBackup106(obj,password){
  if(obj?.app!=="UltraQuran"||obj.schema!==106||obj.encrypted!==true||typeof obj.ciphertext!=="string"||obj.ciphertext.length>4000000)throw Error("format");
  const salt=unb64Backup106(obj.salt),iv=unb64Backup106(obj.iv);if(salt.length!==16||iv.length!==12||password.length<10)throw Error("password");
  const bytes=await crypto.subtle.decrypt({name:"AES-GCM",iv},await backupKey106(password,salt),unb64Backup106(obj.ciphertext));
  return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
}
const plainObject=x=>!!x&&typeof x==="object"&&!Array.isArray(x);
const stringLimit=(v,n=200)=>typeof v==="string"?v.slice(0,n):"";
const validInteger=(v,a,b)=>Number.isInteger(v)&&v>=a&&v<=b;
function backupURL(v) {
  if(typeof v!=="string"||v.length>3000) return "";
  try {const u=new URL(v,location.href);return ["http:","https:"].includes(u.protocol)?v:"";}catch{return "";}
}
function backupTrack(t) {
  if(!plainObject(t)||!backupURL(t.u)||typeof t.t!=="string"||!t.t.trim()) throw Error("track");
  const out={u:t.u,t:stringLimit(t.t,500)};
  for(const k of ["s","d","g","yt","qdc","m","r","kind"]) if(typeof t[k]==="string") out[k]=stringLimit(t[k],500); else if(Number.isFinite(t[k])) out[k]=t[k];
  const img=backupURL(t.img); if(img) out.img=img;
  for(const k of ["live","v","cairo"]) if(typeof t[k]==="boolean") out[k]=t[k];
  for(const k of ["ch","rid","dur","qdc"]) if(Number.isFinite(t[k])) out[k]=t[k];
  if(typeof t.v==="string"&&backupURL(t.v)) out.v=t.v;
  return out;
}
function backupArray(v,max,fn) {
  if(v===undefined) return [];
  if(!Array.isArray(v)||v.length>max) throw Error("array");
  return v.map(fn);
}
function mergeBackup(parsed, restoreTheme=false) {
  if(!plainObject(parsed)||parsed.app!=="UltraQuran"||(parsed.schema!==undefined&&parsed.schema!==1)||!plainObject(parsed.data)) throw Error("format");
  const d=parsed.data, incoming={};
  incoming.fav=backupArray(d.fav,4000,backupTrack);
  incoming.bookmarks=backupArray(d.bookmarks,1000,m=>{
    if(!plainObject(m)||!validInteger(m.page,1,604)||!["hafs","warsh"].includes(m.riwaya)) throw Error("mark");
    return {id:personalID(),page:m.page,riwaya:m.riwaya,name:stringLimit(m.name,80)||"علامة"};
  });
  incoming.notes=backupArray(d.notes,1000,n=>{
    if(!plainObject(n)||!validInteger(n.page,1,604)||typeof n.text!=="string"||!n.text.trim()) throw Error("note");
    return {id:personalID(),page:n.page,riwaya:n.riwaya==="warsh"?"warsh":"hafs",cite:stringLimit(n.cite,120),tag:["gold","emerald","azure"].includes(n.tag)?n.tag:"gold",text:stringLimit(n.text,800),at:Number.isFinite(n.at)?n.at:Date.now()};
  });
  incoming.hifzReview=backupArray(d.hifzReview,1000,k=>{
    if(typeof k!=="string"||!/^\d{1,3}:\d{1,3}$/.test(k)) throw Error("hifzrev");
    return k;
  });
  incoming.playlists=backupArray(d.playlists,200,x=>{
    if(!plainObject(x)||typeof x.name!=="string") throw Error("list");
    return {id:personalID(),name:stringLimit(x.name,60)||"قائمة",tracks:backupArray(x.tracks,2000,backupTrack)};
  });
  incoming.listenHistory=backupArray(d.listenHistory,100,h=>{
    if(!plainObject(h)||!Number.isFinite(h.time)||!Number.isFinite(h.at)) throw Error("history");
    return {track:backupTrack(h.track),time:Math.max(0,h.time),at:Math.min(Date.now(),Math.max(0,h.at))};
  });
  incoming.readDays=backupArray(d.readDays,1000,x=>{if(!validInteger(x,0,calendarDay()))throw Error("day");return x;});
  if(d.khatma!==undefined) {
    const k=d.khatma;if(!plainObject(k)||!validInteger(k.count,1,2)||![29,30].includes(k.days)) throw Error("khatma");
    incoming.khatma={count:k.count,days:k.days,done:backupArray(k.done,60,x=>{if(!validInteger(x,1,k.days))throw Error("day");return x;})};
  }
  if(d.dailyKhatma!==undefined) {
    const k=d.dailyKhatma;if(!plainObject(k)||!validInteger(k.first,1,604)||!validInteger(k.next,k.first,605)||!validInteger(k.pace,1,604)||!validInteger(k.due,0,calendarDay()+3700)||!validInteger(k.deadline,0,calendarDay()+3700)) throw Error("daily");
    incoming.dailyKhatma={first:k.first,next:k.next,pace:k.pace,due:k.due,deadline:k.deadline};
  }
  if(d.hifz!==undefined) {
    const h=d.hifz;
    if(!plainObject(h)||!validInteger(h.s,1,114)||!validInteger(h.a,1,META?.verses?.[h.s-1]||286)||!HIFZ_RECITERS.some(x=>x[1]===h.r)) throw Error("hifz");
    incoming.hifz={s:h.s,a:h.a,r:h.r,n:validInteger(h.n,1,20)?h.n:3,g:validInteger(h.g,0,60)?h.g:4,auto:!!h.auto};
  }
  if(d.tasbih!==undefined) {
    if(!plainObject(d.tasbih)||Object.keys(d.tasbih).length>5000) throw Error("tasbih");
    incoming.tasbih=Object.fromEntries(Object.entries(d.tasbih).filter(([k,v])=>/^[\w/-]{1,120}$/.test(k)&&validInteger(v,0,1000000)));
  }
  function union(a,b,key) {const m=new Map();for(const item of [...a,...b]){const k=key(item);if(!m.has(k))m.set(k,item);}return [...m.values()];}
  const newFav=union(S.fav||[],incoming.fav,t=>t.u),newMarks=union(bookmarks(),incoming.bookmarks,m=>m.riwaya+":"+m.page+":"+m.name);
  const newLists=personalLists().map(x=>({...x,tracks:[...x.tracks]}));
  for(const l of incoming.playlists){const same=newLists.find(x=>x.name===l.name);if(same)same.tracks=union(same.tracks,l.tracks,t=>t.u);else newLists.push(l);}
  const hist=union([...historyItems(),...incoming.listenHistory].sort((a,b)=>b.at-a.at),[],x=>x.track.u).slice(0,60);
  const patch={fav:newFav,bookmarks:newMarks,notes:union(S.notes||[],incoming.notes,n=>(n.riwaya||"hafs")+":"+n.page+":"+n.text),hifzReview:union(S.hifzReview||[],incoming.hifzReview,x=>x),playlists:newLists,listenHistory:hist,readDays:[...new Set([...(S.readDays||[]),...incoming.readDays])].sort((a,b)=>a-b).slice(-366)};
  if(incoming.khatma){if(!S.khatma)patch.khatma=incoming.khatma;else if(S.khatma.days===incoming.khatma.days&&S.khatma.count===incoming.khatma.count)patch.khatma={...S.khatma,done:[...new Set([...S.khatma.done,...incoming.khatma.done])]};}
  if(d.familyKhatma!==undefined){const incomingFamily=cleanFamily(d.familyKhatma);if(!S.familyKhatma)patch.familyKhatma=incomingFamily;else if(S.familyKhatma.title===incomingFamily.title&&JSON.stringify(S.familyKhatma.names)===JSON.stringify(incomingFamily.names))patch.familyKhatma={...S.familyKhatma,done:[...new Set([...S.familyKhatma.done,...incomingFamily.done])]};}
  if(incoming.dailyKhatma&&(!S.dailyKhatma||(S.dailyKhatma.first===incoming.dailyKhatma.first&&S.dailyKhatma.pace===incoming.dailyKhatma.pace&&incoming.dailyKhatma.next>S.dailyKhatma.next)))patch.dailyKhatma=incoming.dailyKhatma;
  if(incoming.hifz&&!S.hifz)patch.hifz=incoming.hifz;
  if(incoming.tasbih){patch.tasbih={...S.tasbih};for(const [k,v] of Object.entries(incoming.tasbih))patch.tasbih[k]=Math.max(patch.tasbih[k]||0,v);}
  if((!S.readAt||(Number.isFinite(d.readAt)&&d.readAt>S.readAt))&&validInteger(d.page,1,604)){patch.page=d.page;patch.riwaya=d.riwaya==="warsh"?"warsh":"hafs";if(Number.isFinite(d.readAt))patch.readAt=d.readAt;}
  // Persist first; in case of quota/invalid file no imported changes are applied.
  const merged={...S,...patch}; localStorage.setItem(KEY,JSON.stringify(merged)); Object.assign(S,patch);
  if(restoreTheme&&["royal","emerald","light"].includes(parsed.theme))window.UQ_ROYAL?.applyTheme(parsed.theme,false);
  return true;
}
function listEditor(list, track) {
  personalDialog(list ? "اسم القايمة" : "قايمة استماع جديدة",
    `<label>الاسم<input name="name" required maxlength="60" value="${esc(list?.name || "")}" autofocus></label>`,
    "حفظ", (values) => {
      const name = values.get("name").trim();
      if (!name) return false;
      if (list) list.name = name;
      else personalLists().push({ id: personalID(), name, tracks: track ? [cleanTrack(track)] : [] });
      save(true);
      toast(track ? "اتضاف المقطع للقايمة" : "القايمة اتحفظت");
      if ($("#personal-playlists")) route();
    });
}

function personalID() {
  return typeof crypto.randomUUID === "function" ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2);
}

function addToPlaylist(track) {
  if (!track || track.adhan) return;
  const lists = personalLists();
  if (!lists.length) return listEditor(null, track);
  personalDialog("ضيف لقايمة استماع",
    `<label>القايمة<select name="list">${lists.map((list) => `<option value="${esc(list.id)}">${esc(list.name)}</option>`).join("")}<option value="">قايمة جديدة</option></select></label>`,
    "إضافة", (values) => {
      const id = values.get("list");
      if (!id) { setTimeout(() => listEditor(null, track)); return; }
      const list = lists.find((item) => item.id === id);
      if (!list || list.tracks.some((t) => t.u === track.u)) { toast("المقطع موجود في القايمة"); return; }
      list.tracks.push(cleanTrack(track));
      save(true);
      toast("اتضاف للقايمة");
    });
}

function bookmarks() {
  if (!S.bookmarks) {
    S.bookmarks = S.bookmark ? [{ id: personalID(), page: S.bookmark, riwaya: S.riwaya, name: `صفحة ${n2a(S.bookmark)}` }] : [];
    if (S.bookmark) save(true);
  }
  return S.bookmarks;
}
const bookmarkAt = (page, riwaya = S.riwaya) => bookmarks().find((mark) => mark.page === page && mark.riwaya === riwaya);

function bookmarkEditor(page, mark = bookmarkAt(page)) {
  const defaultName = `سورة ${META.chapters[surahOfPage(page)]} · صفحة ${n2a(page)}`;
  personalDialog(mark ? "تعديل العلامة" : "احفظ علامة",
    `<label>اسم العلامة<input name="name" required maxlength="80" value="${esc(mark?.name || defaultName)}" autofocus></label>`,
    "حفظ", (values) => {
      const name = values.get("name").trim();
      if (!name) return false;
      if (mark) mark.name = name;
      else bookmarks().push({ id: personalID(), page, riwaya: S.riwaya, name });
      S.bookmark = page;
      save(true);
      $("#bmChip")?.setAttribute("aria-pressed", "true");
      toast("العلامة اتحفظت");
      if (location.hash === "#/saved/bookmarks") route();
    });
}

function historyItems() {
  if (!S.listenHistory) {
    const track = S.last?.q?.[S.last.i];
    S.listenHistory = track && !track.live && !track.adhan ? [{ track: cleanTrack(track), time: S.last.time || 0, at: Date.now() }] : [];
  }
  return S.listenHistory;
}

function libraryRow(t, play, actions = "") {
  return `<li><div class="row" data-u="${esc(t.u)}">
    <button class="grow personal-track" ${play}><span class="t">${esc(t.t)}</span><span class="s">${esc([t.s, t.d].filter(Boolean).join(" · "))}</span></button>
    <span class="end personal-row-actions">${actions}</span>
  </div></li>`;
}
const deleteBtn = (attribute, label = "حذف") => `<button class="btn-icon" ${attribute} aria-label="${esc(label)}">${ic("trash")}</button>`;
function sizeText(bytes) {
  return `${n2a(Math.round(bytes / 104857.6) / 10)} ميجا`;
}

const offlineListId = "saved-offline";
let savedSelectionScope = "";

function savedReaderGroups(tracks) {
  const groups = new Map();
  for (const track of tracks) {
    const name = track.s || "تسجيلات أخرى";
    const key = norm(name) || name;
    if (!groups.has(key)) groups.set(key, { key, name, tracks: [], image: "" });
    const group = groups.get(key);
    group.tracks.push(track);
    group.image ||= portrait(track.rid) || (/^img\/p\/\d+\.webp$/.test(track.img || "") ? track.img : "");
  }
  for (const group of groups.values()) {
    if (group.image) continue;
    const reader = RECITERS?.find((row) => norm(row[1]) === group.key);
    if (reader) group.image = portrait(reader[0]);
  }
  return groups;
}

function savedReaderCount(tracks) {
  const surahs = new Set();
  let other = 0;
  for (const track of tracks) {
    if (isSurahTrack(track) || /^سورة\s/.test(track.t || "")) {
      surahs.add(norm(track.t?.replace(/^سورة\s+/, "")) || track.ch);
    } else other++;
  }
  const count = surahs.size;
  const label = count === 1 ? "سورة واحدة محفوظة"
    : count === 2 ? "سورتان محفوظتان"
    : count ? `${n2a(count)} ${count <= 10 ? "سور محفوظة" : "سورة محفوظة"}` : "";
  const otherLabel = other === 1 ? "مقطع محفوظ"
    : other === 2 ? "مقطعان محفوظان"
    : other ? `${n2a(other)} ${other <= 10 ? "مقاطع محفوظة" : "مقطع محفوظ"}` : "";
  return [label, otherLabel].filter(Boolean).join(" · ");
}

function savedReaderAvatar(group) {
  return `<span class="avatar" aria-hidden="true">${esc(initial(group.name))}${group.image
    ? `<img src="${esc(group.image)}" alt="" loading="lazy" decoding="async">` : ""}</span>`;
}

function redrawSavedAudio() {
  const target = $("#saved-audio");
  if (!target) return;
  const layout = target.dataset.layout;
  const all = [...offlineTracks.values()].sort((a, b) => b.at - a.at);
  const groups = savedReaderGroups(all);
  const term = norm(savedTerm);
  const matches = (t) => !term || norm(`${t.t} ${t.s || ""} ${t.d || ""}`).includes(term);
  const reader = layout === "reader" ? groups.get(target.dataset.reader) : null;
  const entries = layout === "reader" ? reader?.tracks || [] : all;
  const tracks = entries.filter(matches);
  LISTS[offlineListId] = tracks;
  const size = entries.reduce((total, t) => total + (Number(t.size) || 0), 0);
  $("#saved-size").textContent = entries.length ? `${n2a(entries.length)} ملف · ${sizeText(size)}` : "";
  const empty = `<p class="note">${term ? "مفيش نتائج للبحث ده."
    : layout === "reader" ? "مفيش سور أو مقاطع محفوظة للقارئ ده."
    : "حمّل السور من صفحة القارئ، أو من زر «تحميل بدون نت» في المشغّل."}</p>`;

  if (layout === "gallery") {
    const cards = [...groups.values()].filter((group) => group.tracks.some(matches));
    target.innerHTML = cards.length ? `<div class="gallery saved-reader-gallery">${cards.map((group) =>
      `<a class="person saved-reader-card" href="#/saved/reader/${encodeURIComponent(group.key)}">
        ${savedReaderAvatar(group)}<b>${esc(group.name)}</b><small>${savedReaderCount(group.tracks)}</small>
      </a>`).join("")}</div>` : empty;
  } else {
    const header = $("#saved-reader-heading");
    if (header) {
      header.innerHTML = reader ? `<div class="saved-reader-profile">${savedReaderAvatar(reader)}
        <div><h2>${esc(reader.name)}</h2><small>${savedReaderCount(reader.tracks)}</small></div>
      </div>` : "";
    }
    target.innerHTML = tracks.length ? `<ul class="list">${tracks.map((t, i) => {
      const key = offlineKey(t.u);
      const actions = `<small class="personal-size">${t.size ? sizeText(t.size) : ""}</small>
        <label class="personal-check"><input type="checkbox" data-offline-select="${esc(key)}" aria-label="تحديد ${esc(t.t)}"${selectedOffline.has(key) ? " checked" : ""}></label>
        ${deleteBtn(`data-unsave="${esc(t.u)}"`, `حذف ${t.t}`)}`;
      return libraryRow(reader ? { ...t, s: "" } : t, `data-play="${offlineListId}:${i}"`, actions);
    }).join("")}</ul>` : empty;
    $("#play-offline-all").hidden = tracks.length < 2;
    $("#select-offline-all").disabled = tracks.length === 0;
    updateSavedSelection();
  }

  $("#manage-saved")?.toggleAttribute("hidden", all.length === 0);
  $$("#saved-audio .avatar img, #saved-reader-heading .avatar img").forEach((img) => {
    if (img.complete && !img.naturalWidth) img.remove();
    else img.addEventListener("error", () => img.remove(), { once: true });
  });
}

function updateSavedSelection() {
  const button = $("#delete-offline-selected");
  if (!button) return;
  button.disabled = !selectedOffline.size;
  button.textContent = selectedOffline.size ? `احذف المحدد (${n2a(selectedOffline.size)})` : "احذف المحدد";
  const picks = $$("[data-offline-select]");
  $("#select-offline-all").textContent = picks.length && picks.every((p) => p.checked) ? "إلغاء تحديد الظاهر" : "حدد الظاهر";
}

async function saved(parts) {
  setTop("محفوظاتي");
  const tab = savedTabs.some(([id]) => id === parts[0]) ? parts[0] : "";
  const nav = `<nav class="chips personal-tabs" aria-label="أقسام محفوظاتي">${savedTabs.map(([id, label]) => `<a class="chip" href="#/saved${id ? "/" + id : ""}" aria-current="${id === tab ? "page" : "false"}" aria-pressed="${id === tab}">${label}</a>`).join("")}</nav>`;
  if (tab === "playlists") {
    const list = personalLists().find((item) => item.id === parts[1]);
    const L = list && reg(list.tracks);
    const rows = list ? list.tracks.map((t, i) => libraryRow(t, `data-play="${L}:${i}"`, `
      <button class="btn-icon" data-act="movePlaylist" data-id="${list.id}" data-index="${i}" data-by="-1" aria-label="طلّع ${esc(t.t)} لفوق"${i ? "" : " disabled"}>${icSm("down").replace('class="icon"', 'class="icon flip"')}</button>
      <button class="btn-icon" data-act="movePlaylist" data-id="${list.id}" data-index="${i}" data-by="1" aria-label="نزّل ${esc(t.t)} لتحت"${i + 1 < list.tracks.length ? "" : " disabled"}>${ic("down")}</button>
      ${deleteBtn(`data-act="removePlaylistTrack" data-id="${list.id}" data-index="${i}"`, `شيل ${t.t} من القايمة`)}`)).join("") : "";
    return nav + `<section id="personal-playlists">${list ? `<div class="sec-h"><h2>${esc(list.name)}</h2><a href="#/saved/playlists">كل القوايم</a></div>
      <div class="btn-row">${rows ? `<button class="btn" data-play="${L}:0">${ic("play")}تشغيل القايمة</button><button class="chip" data-act="downloadPlaylist" data-id="${esc(list.id)}">${icSm("dl",15)} تحميل القايمة</button>` : ""}
        <button class="chip" data-act="renamePlaylist" data-id="${list.id}">غيّر الاسم</button>
        <button class="chip" data-act="deletePlaylist" data-id="${list.id}">احذف القايمة</button></div>
      ${rows ? `<ul class="list">${rows}</ul>` : '<p class="note">ضيف مقاطع للقايمة من زر القوايم في المشغّل.</p>'}`
      : `<div class="btn-row"><button class="btn" data-act="newPlaylist">قايمة جديدة</button></div>
      ${personalLists().length ? `<ul class="list">${personalLists().map((item) => `<li><a class="row" href="#/saved/playlists/${item.id}"><span class="grow"><b>${esc(item.name)}</b><small>${n2a(item.tracks.length)} مقطع</small></span>${ic("chev")}</a></li>`).join("")}</ul>` : '<p class="note">اعمل قايمة لوردك أو للسور اللي بتراجعها.</p>'}`}</section>`;
  }
  if (tab === "bookmarks") return nav + (bookmarks().length ? `<ul class="list">${[...bookmarks()].reverse().map((mark) => `<li><div class="row">
    <a class="grow personal-track" href="#/mushaf/${mark.page}?riwaya=${mark.riwaya}"><b>${esc(mark.name)}</b><small>صفحة ${n2a(mark.page)} · ${mark.riwaya === "warsh" ? "ورش" : "حفص"}</small></a>
    <span class="end personal-row-actions"><button class="chip" data-act="editMark" data-id="${mark.id}">تعديل</button>${deleteBtn(`data-act="deleteMark" data-id="${mark.id}"`)}</span></div></li>`).join("")}</ul>`
    : '<p class="note">افتح المصحف ودوس «علامة» عشان تحفظ مكان باسم تختاره.</p>');
  if (tab === "notes") {
    const notes = S.notes || [];
    const tagLabel = { gold: "حفظ", emerald: "تدبّر", azure: "دعاء" };
    return nav + (notes.length ? `<div class="uq-notes-list">${[...notes].reverse().map((n) => `
      <article class="uq-note-card tag-${esc(n.tag || "gold")}">
        <div class="uq-note-top">
          <span class="uq-note-tag">${tagLabel[n.tag] || "تدبّر"}</span>
          <a href="#/mushaf/${n.page}?riwaya=${n.riwaya==="warsh"?"warsh":"hafs"}">${esc(n.cite || `صفحة ${n2a(n.page)}`)}</a>
        </div>
        <p>${esc(n.text)}</p>
        <div class="uq-note-actions">
          <button type="button" class="chip" data-act="shareQuoteCard" data-text="${esc(n.text)}" data-cite="${esc(n.cite || "دفتر تدبّري · ألترا قرآن")}">${icSm("share", 14)} بطاقة فخمة</button>
          ${deleteBtn(`data-act="deleteNote" data-id="${esc(n.id)}"`, "حذف الملاحظة")}
        </div>
      </article>`).join("")}</div>`
      : '<p class="note">افتح المصحف ودوس «تدبّر» لتدوين خواطرك وملاحظاتك على أي صفحة أو آية.</p>');
  }
  if (tab === "history") return nav + (historyItems().length ? `<ul class="list">${historyItems().map((item, i) => libraryRow(item.track,
    `data-act="playHistory" data-index="${i}"`, `<small>${item.time > 0 ? fmtTime(item.time) : "من الأول"}</small>${deleteBtn(`data-act="deleteHistory" data-index="${i}"`)}`)).join("")}</ul>` : '<p class="note">السور والمقاطع اللي سمعتها هتظهر هنا.</p>');
  if (tab === "favorites") {
    const list = reg(S.fav);
    return nav + (S.fav.length ? `${S.fav.length > 1 ? `<div class="btn-row"><button class="btn" data-play="${list}:0">تشغيل الكل</button></div>` : ""}
      <ul class="list">${S.fav.map((t, i) => libraryRow(t, `data-play="${list}:${i}"`, deleteBtn(`data-unfav="${esc(t.u)}"`))).join("")}</ul>` : '<p class="note">دوس على ♡ جنب أي سورة أو درس أو إذاعة.</p>');
  }
  if (tab === "backup") {
    const counts = {
      fav: (S.fav || []).length,
      marks: bookmarks().length,
      lists: personalLists().length,
      days: (S.readDays || []).length,
    };
    after(() => {
      const inp = $("#uq-backup-file");
      if (inp) inp.onchange = async () => {
        const f = inp.files?.[0];
        if (!f) return;
        try {
          if(f.size>4000000) throw Error("size");
          let parsed=JSON.parse(await f.text());
          if(parsed.encrypted)parsed=await decryptBackup106(parsed,$("#uq106-backup-pass")?.value||"");
          mergeBackup(parsed,!!$("#uq-backup-theme")?.checked);
          toast("تم دمج النسخة مع محفوظاتك بدون حذف ✓");
          route();
        } catch {
          toast("تعذر استرجاع النسخة؛ تحقق من الملف وكلمة المرور والمساحة المتاحة.");
          inp.value="";
        }
      };
    });
    return nav + `<section class="shero uq-backup-card">
      <h2>نسخ احتياطي ونقل بين الأجهزة</h2>
      <label class="uq106-pass-label">كلمة مرور النسخة المشفرة (اختيارية، 10 أحرف على الأقل)<input type="password" id="uq106-backup-pass" autocomplete="off" maxlength="256"></label><button class="chip" type="button" data-act="exportEncrypted106">تصدير نسخة مشفرة</button><p class="note">انقل الملف المشفر إلى جهازك الآخر واستورده بنفس كلمة المرور. لا يتم رفعه لأي خادم. لا يمكن استعادة كلمة المرور المفقودة.</p>
      <p>احفظ علامات المصحف والمفضلة وقوايم الاستماع وتقدم القراءة. الاسترجاع يدمج البيانات ويحافظ على الموجودة. ملفات الصوت المحمّلة تظل على جهازها ولا تُصدّر هنا.</p>
      <div class="stats"><span><b>${n2a(counts.fav)}</b>مفضلة</span><span><b>${n2a(counts.marks)}</b>علامة</span><span><b>${n2a(counts.lists)}</b>قايمة</span><span><b>${n2a(counts.days)}</b>يوم قراءة</span></div>
      <div class="btn-row" style="justify-content:center;margin-top:16px">
        <button type="button" class="btn" data-act="exportBackup">${icSm("dl", 16)} تصدير نسخة احتياطية</button>
        <label class="btn ghost" style="cursor:pointer">استيراد ملف نسخة<input type="file" id="uq-backup-file" accept="application/json,.json" hidden></label>
      </div>
      <label class="uq-backup-option"><input type="checkbox" id="uq-backup-theme"> استرجاع مظهر النسخة أيضاً</label><p class="note">الخطة الحالية تُحفظ إذا اختلفت عن الخطة المستوردة.</p>
    </section>`;
  }
  if (tab === "downloads") {
    after(()=>{updateDownloadUI();navigator.storage?.estimate?.().then(info=>{const el=$("#uq-storage-estimate");if(el&&Number.isFinite(info.quota)&&Number.isFinite(info.usage))el.textContent="المساحة المتبقية المتاحة للموقع تقريباً: "+sizeText(Math.max(0,info.quota-info.usage));}).catch(()=>{});});
    after(bindDownloadPrefs105);
    return nav + downloadPrefsHTML105()+`<section class="uq104-storage"><a class="chip" href="#/health">فحص سلامة الملفات وحماية التخزين</a><b id="uq-download-usage"></b><p id="uq-storage-estimate" class="note"></p><button class="chip" data-act="retryAllDownloads">إعادة محاولة جميع التحميلات المتوقفة</button></section><ol id="download-status" class="list personal-jobs"></ol><p id="download-empty" class="note">مفيش تحميلات جارية أو محتاجة إعادة محاولة.</p><div class="btn-row"><a class="btn ghost" href="#/saved">افتح الملفات المحفوظة</a></div>`;
  }
  const reader = parts[0] === "reader" ? parts[1] : "";
  const layout = reader ? "reader" : parts[0] === "files" ? "files" : "gallery";
  const managing = layout !== "gallery";
  const scope = reader ? `reader:${reader}` : layout;
  if (savedSelectionScope !== scope) {
    selectedOffline.clear();
    savedSelectionScope = scope; savedTerm = "";
  }
  after(() => {
    const target = $("#saved-audio");
    if (offlineTracks.size || offlineReady) redrawSavedAudio();
    refreshOfflineTracks().then(() => {
      if ($("#saved-audio") !== target) return;
      for (const key of selectedOffline) if (!offlineTracks.has(key)) selectedOffline.delete(key);
      target.removeAttribute("aria-busy");
      redrawSavedAudio();
    });
    $("#saved-search").oninput = (e) => { savedTerm = e.target.value; redrawSavedAudio(); };
    if (!managing) return;
    $("#saved-audio").onchange = (e) => {
      const key = e.target.dataset.offlineSelect;
      if (!key) return;
      e.target.checked ? selectedOffline.add(key) : selectedOffline.delete(key);
      updateSavedSelection();
    };
    $("#select-offline-all").onclick = () => {
      const picks = $$("[data-offline-select]");
      const select = !picks.every((p) => p.checked);
      for (const p of picks) {
        p.checked = select;
        select ? selectedOffline.add(p.dataset.offlineSelect) : selectedOffline.delete(p.dataset.offlineSelect);
      }
      updateSavedSelection();
    };
    $("#delete-offline-selected").onclick = () => {
      if (selectedOffline.size && confirm(`تمسح ${n2a(selectedOffline.size)} ملف من الحفظ بدون نت؟`)) removeOffline([...selectedOffline]);
    };
  });
  return nav + `<div class="sec-h saved-reader-tools">
    ${managing ? '<a href="#/saved">كل القرّاء</a>' : '<h2>محفوظ بدون نت</h2>'}
    <span id="saved-size" class="count"></span>
    ${managing ? "" : '<a href="#/saved/files" id="manage-saved" hidden>إدارة الملفات</a>'}
    </div>
    ${reader ? '<div id="saved-reader-heading"></div>' : ""}
    <label class="search">${ic("search")}<input id="saved-search" type="search" placeholder="${reader ? "ابحث في سور القارئ" : "ابحث باسم السورة أو القارئ"}" value="${esc(savedTerm)}"></label>
    ${managing ? `<div class="btn-row"><button class="btn" id="play-offline-all" data-play="${offlineListId}:0" hidden>تشغيل الكل</button>
    <button class="chip" id="select-offline-all" disabled>حدد الظاهر</button><button class="chip" id="delete-offline-selected" disabled>احذف المحدد</button></div>` : ""}
    <div id="saved-audio" data-layout="${layout}" data-reader="${esc(reader || "")}" aria-busy="true"><p class="note" role="status">جاري فتح المحفوظات…</p></div>`;
}

/* ---------------- SEARCH ---------------- */
let LIBINDEX = null, LIBINDEX_PENDING = null;
async function buildIndex() {
  if (LIBINDEX) return LIBINDEX;
  if(LIBINDEX_PENDING)return LIBINDEX_PENDING;
  LIBINDEX_PENDING=(async()=>{
  const secs = [1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 13, 15, 16, 17, 18, 23, 24, 25, 26, 27, 28, 29, 30, 33];
  const out = [];
  const roots = []; // bound requests and avoid a startup burst
  for(let i=0;i<secs.length;i+=5)roots.push(...await Promise.all(secs.slice(i,i+5).map(x=>getJSON(`data/lib/${x}.json`,4500).catch(()=>null))));
  roots.forEach((root, k) => {
    if (!root) return;
    const walk = (n, path) => {
      const kids = kidsOf(n);
      (kids || []).forEach((c, i) => {
        const p = path + "/" + i;
        out.push({ t: c.title, s: root.title, path: c.link || `#/lib/${secs[k]}${p}`, audio: typeof c.audio === "string" ? c.audio : null, yt: isYt(c) ? c.youtube_id : null, v: !!c.video, folder: !!(kidsOf(c) || c.series_ref), d: c.subtitle || c.badge || "", n: norm(c.title) });
        if (!c.series_ref) walk(c, p);
      });
    };
    walk(root, "");
  });
  if(roots.every(Boolean))LIBINDEX=out;
  return out;
  })().finally(()=>{LIBINDEX_PENDING=null;});
  return LIBINDEX_PENDING;
}
let QURAN = null;
const qnorm = (t) => String(t || "").replace(/[ؐ-ًؚ-ٰٟۖ-ۭـ]/g, "")
  .replace(/[أإآٱ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه").replace(/ؤ/g, "و").replace(/ئ/g, "ي").replace(/\s+/g, " ").trim();
const AYAH_NAMES = [
  ["ايه الكرسي", [[2, 255]]], ["خواتيم البقره", [[2, 285], [2, 286]]], ["اواخر البقره", [[2, 285], [2, 286]]],
  ["ايه الدين", [[2, 282]]], ["ايه النور", [[24, 35]]], ["ايه السيف", [[9, 5]]],
];
async function ayahSearch(q, limit) {
  QURAN ||= await getJSON("data/quran.json");
  const v = searchText108(q);
  if (v.length < 2) return { list: [], total: 0 };
  const named = AYAH_NAMES.find(([n]) => n.startsWith(v.replace(/^اي[هة]?\s*/, "ايه ")) || v.includes(n));
  if (named && v.length > 4) {
    const hits = named[1].map(([su, a]) => QURAN.find((r) => r[0] === su && r[1] === a)).filter(Boolean);
    return { list: hits, total: hits.length };
  }
  let hits = QURAN.filter((r) => r[4].includes(v));
  if (!hits.length) {
    const words = v.split(" ").filter((w) => w.length > 1);
    if (words.length > 1) hits = QURAN.filter((r) => words.every((w) => r[4].includes(w)));
  }
  return { list: hits.slice(0, limit), total: hits.length };
}
function ayahHTML(r) {
  return `<a class="ayah" href="#/mushaf/${r[2]}"><span class="ayah-t">﴿${esc(r[3])}﴾</span>
    <span class="ayah-m">سورة ${esc(META.chapters[r[0] - 1])} · الآية ${n2a(r[1])} <i>صفحة ${n2a(r[2])} ${icSm("chev", 14).replace('class="icon"', 'class="icon flip"')}</i></span></a>`;
}

// V108: independent reader/surah intent, Unicode-safe Egyptian Arabic, and verified
// catalogue bootstrap for common readers. Full catalogue still augments these results.
const SEARCH_SEED108 = {"9":{"id":9,"name":"أحمد نعينع","group":"q","recs":[{"id":9,"name":"حفص عن عاصم - مرتل","src":"https://cdn.mp3quran.net/audio/ahmad-naina/r1/","ch":[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40,41,42,43,44,45,46,47,48,49,50,51,52,53,54,55,56,57,58,59,60,61,62,63,64,65,66,67,68,69,70,71,72,73,74,75,76,77,78,79,80,81,82,83,84,85,86,87,88,89,90,91,92,93,94,95,96,97,98,99,100,101,102,103,104,105,106,107,108,109,110,111,112,113,114]},{"id":860070,"name":"حفص عن عاصم - المصحف المجود · تسجيل ستيريو","src":"https://archive.org/download/Ahmed_Nuaina-Mujawwad2_el-moslem.com/%03d.mp3","ch":[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40,41,42,43,44,45,46,47,48,49,50,51,52,53,54,55,56,57,58,59,60,61,62,63,64,65,66,67,68,69,70,71,72,73,74,75,76,77,78,79,80,81,82,83,84,85,86,87,88,89,90,91,92,93,94,95,96,97,98,99,100,101,102,103,104,105,106,107,108,109,110,111,112,113,114]}]},"30":{"id":30,"name":"سعد الغامدي","group":"q","recs":[{"id":30,"name":"حفص عن عاصم - مرتل","src":"https://cdn.mp3quran.net/audio/saad-ghamdi/r1/","ch":[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40,41,42,43,44,45,46,47,48,49,50,51,52,53,54,55,56,57,58,59,60,61,62,63,64,65,66,67,68,69,70,71,72,73,74,75,76,77,78,79,80,81,82,83,84,85,86,87,88,89,90,91,92,93,94,95,96,97,98,99,100,101,102,103,104,105,106,107,108,109,110,111,112,113,114]}]},"31":{"id":31,"name":"سعود الشريم","group":"q","recs":[{"id":31,"name":"حفص عن عاصم - مرتل","src":"https://cdn.mp3quran.net/audio/saud-shuraim/r1/","ch":[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40,41,42,43,44,45,46,47,48,49,50,51,52,53,54,55,56,57,58,59,60,61,62,63,64,65,66,67,68,69,70,71,72,73,74,75,76,77,78,79,80,81,82,83,84,85,86,87,88,89,90,91,92,93,94,95,96,97,98,99,100,101,102,103,104,105,106,107,108,109,110,111,112,113,114]}]},"51":{"id":51,"name":"عبد الباسط عبد الصمد","group":"q","recs":[{"id":53,"name":"حفص عن عاصم - مرتل","src":"https://cdn.mp3quran.net/audio/abdulbasit-abdulsamad/r3/","ch":[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40,41,42,43,44,45,46,47,48,49,50,51,52,53,54,55,56,57,58,59,60,61,62,63,64,65,66,67,68,69,70,71,72,73,74,75,76,77,78,79,80,81,82,83,84,85,86,87,88,89,90,91,92,93,94,95,96,97,98,99,100,101,102,103,104,105,106,107,108,109,110,111,112,113,114]},{"id":52,"name":"ورش عن نافع - مرتل","src":"https://cdn.mp3quran.net/audio/abdulbasit-abdulsamad/r2/","ch":[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40,41,42,43,44,45,46,47,48,49,50,51,52,53,54,55,56,57,58,59,60,61,62,63,64,65,66,67,68,69,70,71,72,73,74,75,76,77,78,79,80,81,82,83,84,85,86,87,88,89,90,91,92,93,94,95,96,97,98,99,100,101,102,103,104,105,106,107,108,109,110,111,112,113,114]},{"id":51,"name":"حفص عن عاصم - المصحف المجود","src":"https://cdn.mp3quran.net/audio/abdulbasit-abdulsamad/r1/","ch":[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40,41,42,43,44,45,46,47,48,49,50,51,52,53,54,55,56,57,58,59,60,61,62,63,64,65,66,67,68,69,70,71,72,73,74,75,76,77,78,79,80,81,82,83,84,85,86,87,88,89,90,91,92,93,94,95,96,97,98,99,100,101,102,103,104,105,106,107,108,109,110,111,112,113,114]}]},"54":{"id":54,"name":"عبدالرحمن السديس","group":"q","recs":[{"id":54,"name":"حفص عن عاصم - مرتل","src":"https://cdn.mp3quran.net/audio/abdulrahman-sudais/r1/","ch":[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40,41,42,43,44,45,46,47,48,49,50,51,52,53,54,55,56,57,58,59,60,61,62,63,64,65,66,67,68,69,70,71,72,73,74,75,76,77,78,79,80,81,82,83,84,85,86,87,88,89,90,91,92,93,94,95,96,97,98,99,100,101,102,103,104,105,106,107,108,109,110,111,112,113,114]}]},"81":{"id":81,"name":"فارس عباد","group":"q","recs":[{"id":81,"name":"حفص عن عاصم - مرتل","src":"https://cdn.mp3quran.net/audio/fares-abbad/r1/","ch":[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40,41,42,43,44,45,46,47,48,49,50,51,52,53,54,55,56,57,58,59,60,61,62,63,64,65,66,67,68,69,70,71,72,73,74,75,76,77,78,79,80,81,82,83,84,85,86,87,88,89,90,91,92,93,94,95,96,97,98,99,100,101,102,103,104,105,106,107,108,109,110,111,112,113,114]}]},"92":{"id":92,"name":"ياسر الدوسري","group":"q","recs":[{"id":92,"name":"حفص عن عاصم - مرتل","src":"https://cdn.mp3quran.net/audio/yasser-dosari/r1/","ch":[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40,41,42,43,44,45,46,47,48,49,50,51,52,53,54,55,56,57,58,59,60,61,62,63,64,65,66,67,68,69,70,71,72,73,74,75,76,77,78,79,80,81,82,83,84,85,86,87,88,89,90,91,92,93,94,95,96,97,98,99,100,101,102,103,104,105,106,107,108,109,110,111,112,113,114]}]},"102":{"id":102,"name":"ماهر المعيقلي","group":"q","recs":[{"id":133,"name":"حفص عن عاصم - المصحف المجود","src":"https://cdn.mp3quran.net/audio/maher-muaiqly/r3/","ch":[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40,41,42,43,44,45,46,47,48,49,50,51,52,53,54,55,56,57,58,59,60,61,62,63,64,65,66,67,68,69,70,71,72,73,74,75,76,77,78,79,80,81,82,83,84,85,86,87,88,89,90,91,92,93,94,95,96,97,98,99,100,101,102,103,104,105,106,107,108,109,110,111,112,113,114]},{"id":103,"name":"حفص عن عاصم - المصحف المعلم","src":"https://cdn.mp3quran.net/audio/maher-muaiqly/r2/","ch":[1,78,79,80,81,82,83,84,85,86,87,88,89,90,91,92,93,94,95,96,97,98,99,100,101,102,103,104,105,106,107,108,109,110,111,112,113,114]},{"id":102,"name":"حفص عن عاصم - مرتل","src":"https://cdn.mp3quran.net/audio/maher-muaiqly/r1/","ch":[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40,41,42,43,44,45,46,47,48,49,50,51,52,53,54,55,56,57,58,59,60,61,62,63,64,65,66,67,68,69,70,71,72,73,74,75,76,77,78,79,80,81,82,83,84,85,86,87,88,89,90,91,92,93,94,95,96,97,98,99,100,101,102,103,104,105,106,107,108,109,110,111,112,113,114]},{"id":870012,"name":"تلاوات 1422-1423هـ · QuranicAudio","src":"https://download.quranicaudio.com/quran/maher_almu3aiqly/year1422-1423/%03d.mp3","ch":[1,3,4,5,6,12,17,19,20,22,24,26,28,37]},{"id":870013,"name":"تلاوات متنوعة 1424-1425هـ · QuranicAudio","src":"https://download.quranicaudio.com/quran/maher_almu3aiqly/year1424-1425/%03d.mp3","ch":[3,4,5,6,8,9,11,12,13,14,15,16,17,19,20,24,28,32,33,34,35,42,43,44,45,46,47,48,49,50]}]},"106":{"id":106,"name":"محمد الطبلاوي","group":"q","recs":[{"id":10912,"name":"حفص عن عاصم - المصحف المجود","src":"https://cdn.mp3quran.net/audio/muhammad-tablawi/r2/","ch":[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40,41,42,43,44,45,46,47,48,49,50,51,52,53,54,55,56,57,58,59,60,61,62,63,64,65,66,67,68,69,70,71,72,73,74,75,76,77,78,79,80,81,82,83,84,85,86,87,88,89,90,91,92,93,94,95,96,97,98,99,100,101,102,103,104,105,106,107,108,109,110,111,112,113,114]},{"id":106,"name":"حفص عن عاصم - مرتل","src":"https://cdn.mp3quran.net/audio/muhammad-tablawi/r1/","ch":[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40,41,42,43,44,45,46,47,48,49,50,51,52,53,54,55,56,57,58,59,60,61,62,63,64,65,66,67,68,69,70,71,72,73,74,75,76,77,78,79,80,81,82,83,84,85,86,87,88,89,90,91,92,93,94,95,96,97,98,99,100,101,102,103,104,105,106,107,108,109,110,111,112,113,114]}]},"109":{"id":109,"name":"محمد أيوب","group":"q","recs":[{"id":320,"name":"حفص عن عاصم - تلاوة مميزة","src":"https://cdn.mp3quran.net/audio/muhammad-ayyub/r2/","ch":[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40,41,42,43,44,45,46,47,48,49,50,51,52,53,54,55,56,57,58,59,60,61,62,63,64,65,66,67,68,69,70,71,72,73,74,75,76,77,78,79,80,81,82,83,84,85,86,87,88,89,90,91,92,93,94,95,96,97,98,99,100,101,102,103,104,105,106,107,108,109,110,111,112,113,114]},{"id":109,"name":"حفص عن عاصم - مرتل","src":"https://cdn.mp3quran.net/audio/muhammad-ayyub/r1/","ch":[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40,41,42,43,44,45,46,47,48,49,50,51,52,53,54,55,56,57,58,59,60,61,62,63,64,65,66,67,68,69,70,71,72,73,74,75,76,77,78,79,80,81,82,83,84,85,86,87,88,89,90,91,92,93,94,95,96,97,98,99,100,101,102,103,104,105,106,107,108,109,110,111,112,113,114]},{"id":870016,"name":"تراويح المسجد النبوي · QuranicAudio","src":"https://download.quranicaudio.com/quran/muhammad_ayyoob_hq/%03d.mp3","ch":[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40,41,42,43,44,45,46,47,48,49,50,51,52,53,54,55,56,57,58,59,60,61,62,63,64,65,66,67,68,69,70,71,72,73,74,75,76,77,78,79,80,81,82,83,84,85,86,87,88,89,90,91,92,93,94,95,96,97,98,99,100,101,102,103,104,105,106,107,108,109,110,111,112,113,114]}]},"112":{"id":112,"name":"محمد صديق المنشاوي","group":"q","recs":[{"id":10924,"name":"حفص عن عاصم · ختمة 1387هـ - 1967م","src":"https://cdn.mp3quran.net/audio/muhammad-minshawi/r4/","ch":[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,17,18,19,20,21,22,25,26,27,28,29,30,31,32,33,34,36,37,38,39,40,41,42,43,44,45,46,47,48,49,50,51,52,53,54,55,56,57,58,59,60,61,62,63,64,65,66,67,68,69,70,71,72,73,74,75,76,77,78,79,80,81,82,83,84,85,86,87,88,89,90,91,92,93,94,95,96,97,98,99,100,101,102,103,104,105,106,107,108,109,110,111,112,113,114]},{"id":114,"name":"حفص عن عاصم - المصحف المعلم","src":"https://cdn.mp3quran.net/audio/muhammad-minshawi/r3/","ch":[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40,41,42,43,44,45,46,47,48,49,50,51,52,53,54,55,56,57,58,59,60,61,62,63,64,65,66,67,68,69,70,71,72,73,74,75,76,77,78,79,80,81,82,83,84,85,86,87,88,89,90,91,92,93,94,95,96,97,98,99,100,101,102,103,104,105,106,107,108,109,110,111,112,113,114]},{"id":113,"name":"حفص عن عاصم - المصحف المجود","src":"https://cdn.mp3quran.net/audio/muhammad-minshawi/r2/","ch":[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40,41,42,43,44,45,46,47,48,49,50,51,52,53,54,55,56,57,58,59,60,61,62,63,64,65,66,67,68,69,70,71,72,73,74,75,76,77,78,79,80,81,82,83,84,85,86,87,88,89,90,91,92,93,94,95,96,97,98,99,100,101,102,103,104,105,106,107,108,109,110,111,112,113,114]},{"id":112,"name":"حفص عن عاصم - مرتل","src":"https://cdn.mp3quran.net/audio/muhammad-minshawi/r1/","ch":[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40,41,42,43,44,45,46,47,48,49,50,51,52,53,54,55,56,57,58,59,60,61,62,63,64,65,66,67,68,69,70,71,72,73,74,75,76,77,78,79,80,81,82,83,84,85,86,87,88,89,90,91,92,93,94,95,96,97,98,99,100,101,102,103,104,105,106,107,108,109,110,111,112,113,114]},{"id":860028,"name":"حفص عن عاصم - مرتل · نسخة الإذاعة","src":"https://archive.org/download/MENSHAWYQURANRadio/%03d.mp3","ch":[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40,41,42,43,44,45,46,47,48,49,50,51,52,53,54,55,56,57,58,59,60,61,62,63,64,65,66,67,68,69,70,71,72,73,74,75,76,77,78,79,80,81,82,83,84,85,86,87,88,89,90,91,92,93,94,95,96,97,98,99,100,101,102,103,104,105,106,107,108,109,110,111,112,113,114]}]},"118":{"id":118,"name":"محمود خليل الحصري","group":"q","recs":[{"id":270,"name":"قالون عن نافع - مرتل","src":"https://cdn.mp3quran.net/audio/mahmoud-husary/r5/","ch":[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40,41,42,43,44,45,46,47,48,49,50,51,52,53,54,55,56,57,58,59,60,61,62,63,64,65,66,67,68,69,70,71,72,73,74,75,76,77,78,79,80,81,82,83,84,85,86,87,88,89,90,91,92,93,94,95,96,97,98,99,100,101,102,103,104,105,106,107,108,109,110,111,112,113,114]},{"id":269,"name":"الدوري عن أبي عمرو - مرتل","src":"https://cdn.mp3quran.net/audio/mahmoud-husary/r4/","ch":[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40,41,42,43,44,45,46,47,48,49,50,51,52,53,54,55,56,57,58,59,60,61,62,63,64,65,66,67,68,69,70,71,72,73,74,75,76,77,78,79,80,81,82,83,84,85,86,87,88,89,90,91,92,93,94,95,96,97,98,99,100,101,102,103,104,105,106,107,108,109,110,111,112,113,114]},{"id":120,"name":"ورش عن نافع - مرتل","src":"https://cdn.mp3quran.net/audio/mahmoud-husary/r3/","ch":[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40,41,42,43,44,45,46,47,48,49,50,51,52,53,54,55,56,57,58,59,60,61,62,63,64,65,66,67,68,69,70,71,72,73,74,75,76,77,78,79,80,81,82,83,84,85,86,87,88,89,90,91,92,93,94,95,96,97,98,99,100,101,102,103,104,105,106,107,108,109,110,111,112,113,114]},{"id":119,"name":"حفص عن عاصم - المصحف المجود","src":"https://cdn.mp3quran.net/audio/mahmoud-husary/r2/","ch":[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40,41,42,43,44,45,46,47,48,49,50,51,52,53,54,55,56,57,58,59,60,61,62,63,64,65,66,67,68,69,70,71,72,73,74,75,76,77,78,79,80,81,82,83,84,85,86,87,88,89,90,91,92,93,94,95,96,97,98,99,100,101,102,103,104,105,106,107,108,109,110,111,112,113,114]},{"id":118,"name":"حفص عن عاصم - مرتل","src":"https://cdn.mp3quran.net/audio/mahmoud-husary/r1/","ch":[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40,41,42,43,44,45,46,47,48,49,50,51,52,53,54,55,56,57,58,59,60,61,62,63,64,65,66,67,68,69,70,71,72,73,74,75,76,77,78,79,80,81,82,83,84,85,86,87,88,89,90,91,92,93,94,95,96,97,98,99,100,101,102,103,104,105,106,107,108,109,110,111,112,113,114]},{"id":860036,"name":"ورش عن نافع - المصحف المعلم","src":"https://archive.org/download/Hosaree-Moalem_Warsh-mp3/%03d.mp3","ch":[1,2,3,4,5,6,7,8,9,10,11,12,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,37,38,39,40,41,44,45,46,47,48,49,50,51,52,53,54,55,56,57,58,59,60,61,62,63,64,65,66,67,68,69,70,71,72,73,74,75,76,77,78,79,80,81,82,83,84,85,86,87,88,89,90,91,92,93,94,95,96,97,98,99,100,101,102,103,104,105,106,107,108,109,110,111,112,113,114]}]},"121":{"id":121,"name":"محمود علي البنا","group":"q","recs":[{"id":122,"name":"حفص عن عاصم - المصحف المجود","src":"https://cdn.mp3quran.net/audio/mahmoud-banna/r2/","ch":[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40,41,42,43,44,45,46,47,48,49,50,51,52,53,54,55,56,57,58,59,60,61,62,63,64,65,66,67,68,69,70,71,72,73,74,75,76,77,78,79,80,81,82,83,84,85,86,87,88,89,90,91,92,93,94,95,96,97,98,99,100,101,102,103,104,105,106,107,108,109,110,111,112,113,114]},{"id":121,"name":"حفص عن عاصم - مرتل","src":"https://cdn.mp3quran.net/audio/mahmoud-banna/r1/","ch":[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40,41,42,43,44,45,46,47,48,49,50,51,52,53,54,55,56,57,58,59,60,61,62,63,64,65,66,67,68,69,70,71,72,73,74,75,76,77,78,79,80,81,82,83,84,85,86,87,88,89,90,91,92,93,94,95,96,97,98,99,100,101,102,103,104,105,106,107,108,109,110,111,112,113,114]},{"id":860061,"name":"حفص عن عاصم - مرتل · نسخة الإذاعة المصرية","src":"https://archive.org/download/Mahmoud_Ali_Albanna_Radio-Masr_up-by-muslem/%03d.mp3","ch":[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40,41,42,43,44,45,46,47,48,49,50,51,52,53,54,55,56,57,58,59,60,61,62,63,64,65,66,67,68,69,70,71,72,73,74,75,76,77,78,79,80,81,82,83,84,85,86,87,88,89,90,91,92,93,94,95,96,97,98,99,100,101,102,103,104,105,106,107,108,109,110,111,112,113,114]}]},"123":{"id":123,"name":"مشاري العفاسي","group":"q","recs":[{"id":124,"name":"الدوري عن الكسائي - مرتل","src":"https://cdn.mp3quran.net/audio/mishary-alafasy/r2/","ch":[12,14,25,87,97,99]},{"id":123,"name":"حفص عن عاصم - مرتل","src":"https://cdn.mp3quran.net/audio/mishary-alafasy/r1/","ch":[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40,41,42,43,44,45,46,47,48,49,50,51,52,53,54,55,56,57,58,59,60,61,62,63,64,65,66,67,68,69,70,71,72,73,74,75,76,77,78,79,80,81,82,83,84,85,86,87,88,89,90,91,92,93,94,95,96,97,98,99,100,101,102,103,104,105,106,107,108,109,110,111,112,113,114]},{"id":870015,"name":"تراويح 1430هـ · QuranicAudio","src":"https://download.quranicaudio.com/quran/mishaari_california/%03d.mp3","ch":[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40,41,42,43,44,45,46,47,48,49,50,51,52,53,54,55,56,57,58,59,60,61,62,63,64,65,66,67,68,69,70,71,72,73,74,75,76,77,78,79,80,81,82,83,84,85,86,87,88,89,90,91,92,93,94,95,96,97,98,99,100,101,102,103,104,105,106,107,108,109,110,111,112,113,114]}]},"125":{"id":125,"name":"مصطفى إسماعيل","group":"q","recs":[{"id":288,"name":"حفص عن عاصم - المصحف المجود","src":"https://cdn.mp3quran.net/audio/mustafa-ismail/r2/","ch":[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40,41,42,43,44,45,46,47,48,49,50,51,52,53,54,55,56,57,58,59,60,61,62,63,64,65,66,67,68,69,70,71,72,73,74,75,76,77,78,79,80,81,82,83,84,85,86,87,88,89,90,91,92,93,94,95,96,97,98,99,100,101,102,103,104,105,106,107,108,109,110,111,112,113,114]},{"id":125,"name":"حفص عن عاصم - مرتل","src":"https://cdn.mp3quran.net/audio/mustafa-ismail/r1/","ch":[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40,41,42,43,44,45,46,47,48,49,50,51,52,53,54,55,56,57,58,59,60,61,62,63,64,65,66,67,68,69,70,71,72,73,74,75,76,77,78,79,80,81,82,83,84,85,86,87,88,89,90,91,92,93,94,95,96,97,98,99,100,101,102,103,104,105,106,107,108,109,110,111,112,113,114]},{"id":860053,"name":"حفص عن عاصم - مرتل · نسخة الإذاعة المصرية","src":"https://archive.org/download/Mustafa_Ismaiil_Murattal_Radio-Masr_up-by-muslem/%03d-Up-By-MusleM.mp3","ch":[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40,41,42,43,44,45,46,47,48,49,50,51,52,53,54,55,56,57,58,59,60,61,62,63,64,65,66,67,68,69,70,71,72,73,74,75,76,77,78,79,80,81,82,83,84,85,86,87,88,89,90,91,92,93,94,95,96,97,98,99,100,101,102,103,104,105,106,107,108,109,110,111,112,113,114]}]},"241":{"id":241,"name":"محمد رفعت","group":"q","recs":[{"id":241,"name":"حفص عن عاصم - مرتل","src":"https://cdn.mp3quran.net/audio/muhammad-refaat/r1/","ch":[1,10,11,12,17,18,19,20,48,54,55,56,69,72,73,75,76,77,78,79,81,82,83,85,86,87,88,89,96,98,100]}]},"253":{"id":253,"name":"إسلام صبحي","group":"q","recs":[{"id":253,"name":"حفص عن عاصم - مرتل","src":"https://cdn.mp3quran.net/audio/islam-sobhi/r1/","ch":[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,38,41,42,43,44,46,47,48,49,50,51,52,53,54,55,56,57,58,59,60,61,62,63,64,66,67,68,69,70,71,72,73,74,75,76,77,78,79,80,81,82,83,84,85,86,87,88,89,90,91,92,93,94,95,96,97,98,99,100,101,102,103,104,105,106,107,108,109,110,111,112,113,114]}]}};
function searchText108(v){
  return qnorm(String(v??"").normalize("NFKC").replace(/[\p{Cf}\p{M}]/gu,""))
    .replace(/[\p{P}\p{S}]/gu," ").replace(/[ک]/g,"ك").replace(/[یۍ]/g,"ي")
    .replace(/\s+/g," ").trim().toLowerCase();
}
function smartNorm106(v){
  return searchText108(v).split(" ").map(w=>w.replace(/^ال(?=.{2})/,"")).join(" ").trim();
}
const readerKey108=v=>smartNorm106(v).replace(/عبد\s*(?:ال)?/g,"عبد").replace(/\s+/g," ").trim();
function readerMatches108(term){
  const key=readerKey108(term);
  if(!key||key.length<2)return [];
  const words=key.split(" ").filter(Boolean);
  const ranked=RECITERS.map((r,index)=>{
    const name=readerKey108(r[1]).replace(/^(?:شيخ|قارئ)\s+/,""),tokens=name.split(" ");
    let score=0;
    for(const w of words){
      if(tokens.includes(w))score+=12;
      else if(w.length>=3&&tokens.some(t=>t.startsWith(w)))score+=7;
      else if(w.length>=4&&name.includes(w))score+=3;
      else return null;
    }
    if(name===key)score+=100;
    if(name.endsWith(" "+key))score+=5;
    return {r,score,index};
  }).filter(Boolean).sort((a,b)=>b.score-a.score||a.index-b.index);
  return ranked.map(x=>x.r);
}
function smartIntent106(q){
  const text=searchText108(q);
  const kind=/مجود/.test(text)?"mujawwad":/مرتل/.test(text)?"murattal":/معلم/.test(text)?"muallim":null;
  const explicitSurah=/(?:^| )سوره(?: |$)/.test(text);
  const spoken=/(?:^| )(?:بصوت|صوت|للقاري|للقارئ|للشيخ)(?: |$)/.test(text);
  // Keep the reader's name independent from the surah, even if the recognizer inserts punctuation.
  const cleanText=text.replace(/(?:^|\s)(?:عايز|عاوز|عايزه|اريد|ممكن|لو سمحت|من فضلك|شغللي|شغل لي|شغل|شغلي|شغّل|اسمع|استمع|اسمعني|افتح|ابحث عن|ابحث|بحث عن|بحث|بصوت الشيخ|بصوت القاري|بصوت|صوت|للقاري|للقارئ|للشيخ|الشيخ|شيخ|القاري|القارئ|قارئ|قاري|سوره|المصحف|مصحف|المجود|مجود|المرتل|مرتل|المعلم|معلم|تلاوه|تلاوات|كامله|كامل|قراءه|قراءة)(?=\s|$)/g," ")
    .replace(/(^| )لل(?=.{3})/g,"$1ال").replace(/\s+/g," ").trim();
  const v=smartNorm106(cleanText||text);
  const chapters=META.chapters.map((name,i)=>({name,i,n:smartNorm106(name)})).sort((a,b)=>b.n.length-a.n.length);
  const direct=readerMatches108(v);
  // An explicit chapter marker is authoritative: names like محمد, يونس and إبراهيم
  // inside the reader's name must never supersede the stated surah.
  const explicitTail=explicitSurah?smartNorm106(text.replace(/^.*?(?:^| )سوره(?: |$)/,"")):"";
  const beforeVoice=spoken?smartNorm106(text.split(/(?:^| )(?:بصوت|صوت|للقاري|للقارئ|للشيخ)(?: |$)/)[0]):"";
  let surah=chapters.find(x=>explicitTail&&(explicitTail===x.n||explicitTail.startsWith(x.n+" ")))||
    chapters.find(x=>beforeVoice&&(beforeVoice===x.n||beforeVoice.endsWith(" "+x.n)))||
    chapters.find(x=>v===x.n);
  // Do not mistake a reader named محمد or إبراهيم for the corresponding surah.
  if(!surah){
    surah=chapters.find(x=>{
      if(x.n.length<2&&!explicitSurah)return false;
      if(!(" "+v+" ").includes(" "+x.n+" "))return false;
      const rest=(" "+v+" ").replace(" "+x.n+" "," ").trim();
      return explicitSurah||spoken||(!direct.length&&readerMatches108(rest).length>0);
    });
  }
  if(surah&&direct.length&&!explicitSurah&&!spoken&&v!==surah.n)surah=undefined;
  const readerTerm=surah?(" "+v+" ").replace(" "+surah.n+" "," ").trim():v;
  const people=readerTerm?readerMatches108(readerTerm).slice(0,24):[];
  const surahs=surah?[[surah.name,surah.i]]:people.length?[]:chapters.filter(x=>v.length>=2&&x.n.startsWith(v)).slice(0,6).map(x=>[x.name,x.i]);
  const quick=[["اذكار الصباح","#/lib/8"],["اذكار المساء","#/lib/8"],["شعراوي","#/lib/1"],["دوله التلاوه","#/tv"],["اذاعات","#/radio"],["محفوظاتي","#/saved"],["الصلاه","#/prayer"],["قبله","#/prayer/qibla"],["ختمه","#/khatma"]].filter(([n])=>smartNorm106(n)===v);
  return {v,people,surahs,surah,kind,quick,readerTerm,requestedReader:!!surah&&!!readerTerm};
}
function localSearch106(intent){
  const {people,surahs,quick}=intent;
  return `${people.length?`<div class="sec-h"><h2>القراء والمشايخ</h2></div><div class="gallery">${people.map(r=>`<a class="person" href="#/r/${r[0]}">${avatar(r[0],r[1])}<b>${esc(r[1])}</b></a>`).join("")}</div>`:""}
  ${surahs.length?`<div class="sec-h"><h2>السور في المصحف</h2></div><ul class="list">${surahs.map(([n,i])=>`<li><a class="row" href="#/mushaf/${META.spages[i]}"><span class="num">${n2a(i+1)}</span><span class="grow"><span class="t">سورة ${esc(n)}</span><span class="s">صفحة ${n2a(META.spages[i])}</span></span></a></li>`).join("")}</ul>`:""}
  ${quick.length?`<div class="btn-row">${quick.map(([n,url])=>`<a class="btn" href="${url}">${esc(n)}</a>`).join("")}</div>`:""}`;
}
function matchedRecordings108(d,intent){
  if(!d||!Array.isArray(d.recs))return [];
  const rows=[];
  for(const rec of d.recs){
    if(!Array.isArray(rec.ch)||intent.kind&&kindOf(rec)!==intent.kind)continue;
    if(intent.surah){
      // Numbered rare items are not Quran chapter IDs. Accept only explicit surah titles.
      if(!rec.ch.includes(intent.surah.i+1)||rec.audioParts||rec.urls&&!rec.siteAudio)continue;
      try{
        for(const t of recTracks(d,{...rec,ch:[intent.surah.i+1]},portrait(d.id))){
          if(t.u&&smartNorm106(t.t).replace(/^سوره\s+/,"")===smartNorm106(intent.surah.name))rows.push({t,rec,d});
        }
      }catch{}
    }else rows.push({rec,d});
  }
  return rows.sort((a,b)=>Number(kindOf(a.rec)==="alt")-Number(kindOf(b.rec)==="alt")||Number(kindOf(b.rec)==="murattal")-Number(kindOf(a.rec)==="murattal")||Number(kindOf(b.rec)==="mujawwad")-Number(kindOf(a.rec)==="mujawwad")).slice(0,8);
}
async function recordingSearch106(intent,el,alive){
  if(!intent.surah&&!intent.kind)return;
  const people=(intent.people.length?intent.people:intent.requestedReader?[]:[112,51,118,123,102].map(id=>RIDX[id]).filter(Boolean)).filter(r=>r[2]==="q").slice(0,6);
  const current=()=>alive()&&el?.isConnected;
  if(!people.length){
    if(current())el.innerHTML='<p class="note">لم نتعرف على اسم القارئ. جرّب كتابة اسمه فقط أو اختر قارئًا من <a href="#/quran">قائمة القراء</a>.</p>';
    return;
  }
  const results=new Map(),failures=new Set(),pending=new Set(people.map(r=>r[0]));
  const local=[...offlineTracks.values()].filter(t=>intent.surah&&people.some(r=>+t.rid===r[0]||readerKey108(t.s)===readerKey108(r[1]))&&smartNorm106(t.t).replace(/^سوره\s+/,"")===smartNorm106(intent.surah.name)&&(!intent.kind||kindOf({name:t.d||""})===intent.kind));
  for(const r of people)if(SEARCH_SEED108[r[0]])results.set(r[0],matchedRecordings108(SEARCH_SEED108[r[0]],intent));
  let generation=0;
  const draw=()=>{
    if(!current())return;
    const gen=++generation,seen=new Set(),rows=[];
    for(const t of local){if(t.u&&!seen.has(t.u)){seen.add(t.u);rows.push({t,local:true});}}
    // Preserve per-reader order regardless of request completion order.
    for(const r of people)for(const row of results.get(r[0])||[]){const k=row.t?.u||row.rec.id;if(!seen.has(k)){seen.add(k);rows.push(row);}}
    const tracks=rows.filter(x=>x.t).map(x=>x.t),L=tracks.length?reg(tracks):"",renderRows=rows.map(({rec,d,t,local})=>{
      if(t){const i=tracks.indexOf(t);return `<li><button class="row" data-play="${L}:${i}" aria-label="تشغيل ${esc(t.t)} بصوت ${esc(t.s)}"><span class="ic">${ic("play")}</span><span class="grow"><span class="t">${esc(t.t)}</span><span class="s">${esc(t.s)} · ${esc(t.d||"")}${local?" · محفوظ بدون نت":""}</span></span></button></li>`;}
      return `<li><a class="row" href="#/r/${d.id}/${encodeURIComponent(rec.id)}"><span class="grow"><span class="t">${esc(recTitle(rec))}</span><span class="s">${esc(d.name)}</span></span></a></li>`;
    }).join("");
    el.innerHTML=(navigator.onLine===false?'<p class="note">يمكن البحث بدون نت؛ التشغيل بدون إنترنت للتلاوات المحفوظة فقط.</p>':"")+(rows.length?'<div class="sec-h"><h2>تسجيلات مطابقة</h2></div><ul class="list">'+renderRows+'</ul>':"")+
      (pending.size?'<p class="note" role="status">جاري البحث عن المزيد من التلاوات…</p>':failures.size?'<p class="note" role="status">بعض بيانات القراء لم تصل. النتائج المتاحة معروضة.</p><button type="button" class="chip" data-search-retry>إعادة محاولة البحث عن التلاوات</button>':!rows.length?'<p class="note">لا توجد تلاوة مطابقة في الفهرس الحالي. اختر قارئًا أو رواية أخرى.</p>':"");
    const retry=el.querySelector("[data-search-retry]");
    if(retry)retry.onclick=()=>{if(current()&&gen===generation)recordingSearch106(intent,el,alive);};
    updatePlayerUI(false);
  };
  draw();
  await Promise.all(people.map(async r=>{
    try{const d=await getJSON("data/r/"+r[0]+".json",12000);
      if(!current())return;
      const rows=matchedRecordings108(d,intent);
      // Authoritative fresh catalogue replaces the bootstrap when it has loaded.
      results.set(r[0],rows);
    }catch{failures.add(r[0]);}
    finally{pending.delete(r[0]);draw();}
  }));
}
async function search(parts, qs) {
  const onlyQuran = qs.get("in") === "quran", onlyHadith = qs.get("in") === "hadith";
  setTop(onlyQuran ? "البحث في القرآن" : onlyHadith ? "البحث في الأحاديث" : "بحث");
  const q0 = qs.get("q") || "";
  const hint = onlyQuran ? "اكتب كلمة أو جزء من آية، زي «الصابرين» أو «ربنا آتنا»."
    : onlyHadith ? "اكتب كلمات من الحديث زي «إنما الأعمال بالنيات»، أو رقم الحديث." : "اكتب اسم قارئ، سورة، شيخ، موضوع زي «الصبر»، أو كلمة من آية.";
  after(() => {
    const inp = $("#q");
    inp.value = q0;
    let t = 0;
    const execute=()=>{clearTimeout(t);if(inp.isConnected)run(inp.value);};
    inp.addEventListener("input", () => {clearTimeout(t); t=setTimeout(execute,140);});
    inp.addEventListener("uq-voice-final",execute);
    $("#uq-search-form").addEventListener("submit",e=>{e.preventDefault();execute();});
    if(q0)execute();
  });
  let requestSequence108=0;
  async function run(q, deep=false) {
    if(!location.hash.startsWith("#/search"))return;
    const req=++requestSequence108;
    for(const a of $$("[data-search-scope]")){const mode=a.dataset.searchScope;a.href="#/search?"+new URLSearchParams({...mode?{in:mode}:{},q});}
    history.replaceState(history.state, "", `#/search?${onlyQuran ? "in=quran&" : onlyHadith ? "in=hadith&" : ""}q=${encodeURIComponent(q)}`);
    const v = norm(q), box = $("#res");
    if (searchText108(q).length < 2 && !(!onlyQuran && !onlyHadith && /^[صق]$/.test(searchText108(q))) && !(onlyHadith && /^[0-9٠-٩]+$/.test(q.trim()))) { box.innerHTML = `<p class="note">${hint}</p>`; return; }
    const stamp=renderToken, alive=()=>req===requestSequence108&&stamp===renderToken&&box.isConnected&&$("#q")?.value===q;
    const intent=!onlyQuran&&!onlyHadith?smartIntent106(q):null;
    const local=intent?localSearch106(intent):"";
    box.innerHTML = '<div id="uq106-recordings"></div>'+local+'<div id="uq106-extra"><p class="note" role="status">جاري البحث في باقي الأقسام…</p></div>';
    const extra=$("#uq106-extra");
    if(intent)recordingSearch106(intent,$("#uq106-recordings"),alive).catch(()=>{if(alive())$("#uq106-recordings").innerHTML="<p class=\"note\">تعذر تحميل التلاوات. أعد البحث أو افتح صفحة القارئ.</p>";});
    if(!deep&&intent&&(intent.people.length||intent.surahs.length||intent.quick.length)){
      // Local matches never block on a complete library fetch. Explicit action for deeper search.
      extra.innerHTML='<button type="button" class="chip" id="uq106-deep">ابحث أيضًا في الدروس والآيات والإذاعات</button>';
      $("#uq106-deep").onclick=()=>{if(alive())run(q,true);};
      return;
    }
    if (onlyHadith) {
      let hits = [];
      try { hits = await hadithSearch(q); } catch { if(alive())box.innerHTML = `<div class="empty"><b>البحث مشتغلش</b>غالباً النت فصل. جرّب تاني.</div>`; return; }
      if (!alive()) return;
      const shown = hits.slice(0, 120);
      box.innerHTML = hits.length ? `<div class="sec-h"><h2>الأحاديث</h2><span class="count">${n2a(hits.length)}</span></div>
        <ul class="list">${shown.map((h) => `<li><a class="row folder" href="${h.at ? `#/lib/34/${h.at[0]}/${h.at[1]}/${h.i}` : "#/lib/34"}"><span class="ic">${ic("quote")}</span>
          <span class="grow"><span class="t">${esc(h.text.length > 170 ? h.text.slice(0, 170) + "…" : h.text)}</span>
          <span class="s">${esc(h.at ? `${h.at[2]} · ${h.at[3]}` : "")}${h.num ? ` · رقم ${esc(h.num)}` : ""}</span></span></a></li>`).join("")}</ul>
        ${hits.length > shown.length ? `<p class="note">ظاهر أول ${n2a(shown.length)} حديث. زوّد كلمة عشان تضيّق البحث.</p>` : ""}`
        : `<div class="empty"><b>مفيش أحاديث فيها «${esc(q)}»</b>جرّب كلمة واحدة، أو اكتبها من غير تشكيل.</div>`;
      return;
    }
    let ay, ayUnavailable=false;
    const pendingExtra=onlyQuran?null:Promise.all([getJSON("data/radios.json",4500).catch(()=>null),buildIndex().catch(()=>null)]);
    try { ay = await ayahSearch(q, onlyQuran ? 300 : 3); } catch { ay = { list: [], total: 0 }; ayUnavailable=true; }
    if (!alive()) return;
    const ayHTML = ay.total ? `<div class="sec-h"><h2>في آيات القرآن</h2><span class="count">${n2a(ay.total)}</span></div>
      <div class="ayahs">${ay.list.map(ayahHTML).join("")}</div>
      ${!onlyQuran && ay.total > ay.list.length ? `<div class="btn-row"><a class="btn ghost" href="#/search?in=quran&q=${encodeURIComponent(q)}">كل الآيات · ${n2a(ay.total)}</a></div>` : ""}
      ${onlyQuran && ay.total > ay.list.length ? `<p class="note">ظاهر أول ${n2a(ay.list.length)} آية. زوّد كلمة عشان تضيّق البحث.</p>` : ""}` : "";
    if (onlyQuran) {
      box.innerHTML = ayUnavailable?'<p class="note">نص الآيات غير متاح الآن. احفظ حزمة القرآن أو اتصل بالإنترنت.</p>':ayHTML || `<div class="empty"><b>مفيش آيات فيها «${esc(q)}»</b>جرّب كلمة واحدة، أو اكتبها من غير تشكيل.</div>`;
      return;
    }
    const [rs,idx]=await pendingExtra;
    if(!alive())return;
    const people=[],surahs=[];
    const term=intent?.v||v;
    const matches=n=>!!term&&(smartNorm106(n).includes(term)||!!v&&norm(n).includes(v));
    const radios = (rs||[]).filter((r) => matches(r[0])).slice(0, 10);
    const libs = (idx||[]).filter((x) => matches(x.t)).slice(0, 80);
    const rT = radios.map((r) => ({ t: r[0], s: "إذاعة القرآن الكريم", d: "بث مباشر", u: r[1], live: true }));
    const RL = reg(rT);
    const lT = libs.filter((x) => x.audio).map((x) => ({ t: x.t, s: x.s, d: x.d, u: x.audio, v: x.v }));
    const LL = reg(lT);
    let j = 0;
    if (!alive()) return;
    extra.innerHTML = (radios.length + libs.length + ay.total) === 0
      ? (ayUnavailable||!rs||!LIBINDEX?'<p class="note">لم تصل كل فهارس البحث بعد. أعد المحاولة عند اتصال أفضل.</p>':local?'<p class="note">لا توجد نتائج إضافية في الأقسام الأخرى.</p>':`<div class="empty"><b>مفيش نتايج لـ «${esc(q)}»</b>جرّب كلمة أقصر أو ابحث في قسم محدد.</div>`)
      : `${people.length ? `<div class="sec-h"><h2>القراء والمشايخ</h2></div><div class="gallery">${people.map((r) => `<a class="person" href="#/r/${r[0]}">${avatar(r[0], r[1])}<b>${esc(r[1])}</b></a>`).join("")}</div>` : ""}
        ${surahs.length ? `<div class="sec-h"><h2>السور في المصحف</h2></div><ul class="list">${surahs.map(([n, i]) => `<li><a class="row" href="#/mushaf/${META.spages[i]}"><span class="num">${n2a(i + 1)}</span><span class="grow"><span class="t">سورة ${esc(n)}</span><span class="s">صفحة ${n2a(META.spages[i])}</span></span></a></li>`).join("")}</ul>` : ""}
        ${ayHTML}
        ${radios.length ? `<div class="sec-h"><h2>الإذاعات</h2></div><ul class="list">${rT.map((t, i) => `<li><button class="row" data-play="${RL}:${i}" data-u="${esc(t.u)}"><span class="num">${ic("radio").replace('class="icon"', 'class="icon" style="width:18px;height:18px"')}</span><span class="grow"><span class="t">${esc(t.t)}</span><span class="s">بث مباشر</span></span></button></li>`).join("")}</ul>` : ""}
        ${libs.length ? `<div class="sec-h"><h2>الدروس والمواد</h2></div><ul class="list">${libs.map((x) => {
          if (x.audio) { const k = j++; return `<li><button class="row" data-play="${LL}:${k}" data-u="${esc(x.audio)}"><span class="num">${ic(x.v ? "video" : "play").replace('class="icon"', 'class="icon" style="width:16px;height:16px"')}</span><span class="grow"><span class="t">${esc(x.t)}</span><span class="s">${esc(x.s)}</span></span></button></li>`; }
          return `<li><a class="row folder" href="${x.path}"><span class="ic">${ic(x.folder ? "folder" : "text")}</span><span class="grow"><span class="t">${esc(x.t)}</span><span class="s">${esc(x.s)}</span></span></a></li>`;
        }).join("")}</ul>` : ""}`;
    if(ayUnavailable||!rs||!LIBINDEX)extra.insertAdjacentHTML("beforeend",'<p class="note">بعض الفهارس لم تُحمَّل. النتائج المتوفرة معروضة؛ جرّب مرة أخرى عند اتصال أفضل.</p>');
    updatePlayerUI(false);
  }
  return `<div class="chips" role="group" aria-label="نطاق البحث">
      <a class="chip" data-search-scope="" href="#/search${q0 ? `?q=${encodeURIComponent(q0)}` : ""}" aria-pressed="${!onlyQuran && !onlyHadith}">كل الأقسام</a>
      <a class="chip" data-search-scope="quran" href="#/search?in=quran${q0 ? `&q=${encodeURIComponent(q0)}` : ""}" aria-pressed="${onlyQuran}">آيات القرآن</a>
      <a class="chip" data-search-scope="hadith" href="#/search?in=hadith${q0 ? `&q=${encodeURIComponent(q0)}` : ""}" aria-pressed="${onlyHadith}">الأحاديث</a></div>
    <form class="uq104-search-row" id="uq-search-form"><label class="search"><button type="submit" class="uq108-submit" aria-label="تنفيذ البحث">${ic("search")}</button><input id="q" type="search" placeholder="${onlyQuran ? "ابحث بكلمة من الآية" : onlyHadith ? "ابحث بكلمة من الحديث أو رقمه" : "ابحث في كل الأقسام"}" autocomplete="off" enterkeyhint="search"></label><button type="button" class="btn-icon uq104-voice" id="uq-voice-search" data-act="voiceSearch" aria-label="بحث بالصوت" aria-pressed="false" title="بحث بالصوت">${ic("mic")}</button></form><p id="uq106-voice-status" class="note" role="status" aria-live="polite"></p><div id="res"><p class="note">${hint}</p></div>`;
}

/* ======================================================================
   EVENTS
   ====================================================================== */
document.addEventListener("click", async (e) => {
  if (e.target.closest(".cont-x")) e.preventDefault();
  const el = e.target.closest("[data-play],[data-fav],[data-act],[data-go],[data-qi],[data-unfav],[data-unsave],[data-bead],a[data-keep]");
  if (!el) return;
  if (el.matches("a[data-keep]")) { sessionStorage.setItem("keep-scroll", "1"); return; }
  if (el.dataset.play) {
    e.preventDefault();
    const [L, i] = el.dataset.play.split(":");
    const track = LISTS[L]?.[+i];
    if (track && el.classList.contains("scard-main") && !track.v && P.source === cur() && cur()?.u === track.u && !A.error) {
      if (A.ended) A.currentTime = 0;
      toggle();
    } else if (track) playList(LISTS[L], +i);
    return;
  }
  if (el.dataset.fav) {
    const [L, i] = el.dataset.fav.split(":");
    const t = LISTS[L]?.[+i];
    if (t) { toggleFav(t); el.classList.toggle("on", isFav(t.u)); if (el.hasAttribute("aria-pressed")) el.setAttribute("aria-pressed", String(isFav(t.u))); }
    return;
  }
  if (el.dataset.qi) { rememberPosition(); P.i = +el.dataset.qi; loadCur(true); return; }
  if (el.dataset.unfav) { S.fav = S.fav.filter((f) => f.u !== el.dataset.unfav); save(true); route(); return; }
  if (el.dataset.unsave) {
    await removeOffline([offlineKey(el.dataset.unsave)]);
    return;
  }
  if (el.dataset.go) { e.preventDefault(); location.hash = el.dataset.go; return; }
  if (el.dataset.bead) {
    const goal = +el.dataset.bead; const c = (+el.dataset.c || 0) + 1; el.dataset.c = c;
    if (navigator.vibrate) navigator.vibrate(c % goal === 0 ? [30, 60, 30] : 12);
    $(".cnt", el).textContent = n2a(c);
    el.classList.toggle("done", c % goal === 0);
    $(".rounds", el).textContent = c >= goal ? `أتممت ${n2a(Math.floor(c / goal))} مرة` : `الهدف ${n2a(goal)}`;
    if (el.dataset.key) { S.tasbih ||= {}; S.tasbih[el.dataset.key] = c; save(); }
    return;
  }
  const act = el.dataset.act, t = cur();
  switch (act) {
    case "seniorToggle": S.senior=!S.senior;save(true);applySenior();route();break;
    case "carPlay": if(cur())toggle();else if(S.last?.q?.length)playList(S.last.q,S.last.i,S.last.time||0);else location.hash="#/saved";break;
    case "openCar": closeSheet();setTimeout(()=>location.hash="#/car",80);break;
    case "familyDone": {const p=S.familyKhatma,n=+el.dataset.part;if(p&&Number.isInteger(n)&&n>=1&&n<=30){p.done=p.done.includes(n)?p.done.filter(x=>x!==n):[...p.done,n];save(true);sessionStorage.setItem("keep-scroll","1");route();}break;}
    case "familyShare": if(S.familyKhatma){const p=cleanFamily(S.familyKhatma);shareLink("#/khatma/family?plan="+encodeURIComponent(JSON.stringify(p)),p.title);}break;
    case "voiceSearch": voiceSearch();break;
    case "exportEncrypted106": await exportBackup(true);break;
    case "remoteOutput106": {
      if(!cur()) {toast("شغّل تلاوة أولاً، ثم اختر جهاز التشغيل.");break;}
      try{if(typeof A.webkitShowPlaybackTargetPicker==="function"){A.webkitShowPlaybackTargetPicker();break;}if(A.remote?.prompt){await A.remote.prompt();break;}}catch{}
      toast("اختيار جهاز خارجي غير متاح هنا. استخدم اختيار مخرج الصوت من النظام (بلوتوث أو AirPlay إن كان مدعوماً).",5000);break;
    }
    case "shareClip": if(t)shareClip(t);break;
    case "highlightMode": S.highlightMode=S.highlightMode==="verse"?"word":"verse";save(true);markWord();el.textContent=S.highlightMode==="verse"?"تظليل الآية":"تظليل الكلمة";el.setAttribute("aria-pressed",String(S.highlightMode==="verse"));break;
    case "studyMore": {const box=$("#uq-study-more");if(!box)break;box.textContent="جاري جلب التفسير…";try{const m=await externalTafsirSurah("ar-tafsir-al-jalalayn",+el.dataset.s);if(box.isConnected)box.textContent=m.get(+el.dataset.a)||"غير متاح";}catch{if(box.isConnected)box.textContent="لم يتوفر التفسير الآن.";}break;}
    case "studyNote": openAyahNoteEditor(+el.dataset.page);break;
    case "shareStudy": {const r=QURAN?.find(x=>x[0]===+el.dataset.s&&x[1]===+el.dataset.a);if(r)window.UQ_ROYAL?.openCardModal({text:r[3],cite:"سورة "+META.chapters[r[0]-1]+" · آية "+n2a(r[1]),linkHash:`#/tadabbur?s=${r[0]}&a=${r[1]}`});break;}
    case "retryAllDownloads": {const tracks=[...offlineJobs.values()].filter(j=>j.state==="failed").map(j=>j.track);if(tracks.length)enqueueDownloads(tracks);else toast("لا توجد تحميلات فاشلة لإعادة المحاولة");break;}
    case "downloadPlaylist": {const p=personalLists().find(x=>x.id===el.dataset.id);if(p)enqueueDownloads(p.tracks);break;}

    case "back": if (history.length > 1) history.back(); else location.hash = "#/"; break;
    case "reload": memo.clear(); route(); break;
    case "toggle": toggle(); break;
    case "next": next(); break;
    case "prev": prev(); break;
    case "fwd": seekBy(15); break;
    case "rew": seekBy(-15); break;
    case "closeSheet": closeSheet(); break;
    case "vPrev": stepVideo(-1); break;
    case "vNext": stepVideo(1); break;
    case "stopPlayer": closePlayer(); break;
    case "fav": if (t) { toggleFav(t); renderSheet(true); } break;
    case "rate": P.rate = RATES[(RATES.indexOf(P.rate) + 1) % RATES.length]; A.playbackRate = P.rate; renderSheet(true); break;
    case "repeat": P.repeat = (P.repeat + 1) % 3; renderSheet(true); break;
    case "offline": if(t)saveOffline(t);break;
    case "downloadTrack": {const track=LISTS[el.dataset.list]?.[+el.dataset.index];if(track)enqueueDownloads([track]);break;}
    case "playlistAdd": addToPlaylist(t); break;
    case "newPlaylist": listEditor(); break;
    case "renamePlaylist":
    case "deletePlaylist":
    case "movePlaylist":
    case "removePlaylistTrack": {
      const list = personalLists().find((item) => item.id === el.dataset.id);
      if (!list) break;
      if (act === "renamePlaylist") { listEditor(list); break; }
      if (act === "deletePlaylist") {
        if (!confirm(`تمسح قايمة «${list.name}»؟`)) break;
        S.playlists = personalLists().filter((item) => item !== list);
        save(true);
        location.hash = "#/saved/playlists";
        break;
      }
      const index = +el.dataset.index, to = index + +el.dataset.by;
      if (!list.tracks[index]) break;
      if (act === "removePlaylistTrack") list.tracks.splice(index, 1);
      else if (list.tracks[to]) [list.tracks[index], list.tracks[to]] = [list.tracks[to], list.tracks[index]];
      save(true); route(); break;
    }
    case "editMark":
    case "deleteMark": {
      const mark = bookmarks().find((item) => item.id === el.dataset.id);
      if (!mark) break;
      if (act === "editMark") { bookmarkEditor(mark.page, mark); break; }
      S.bookmarks = bookmarks().filter((item) => item !== mark);
      S.bookmark = S.bookmarks[S.bookmarks.length - 1]?.page || null;
      save(true); route(); break;
    }
    case "playHistory": {
      const item = historyItems()[+el.dataset.index];
      if (item) playList([item.track], 0, item.time);
      break;
    }
    case "deleteHistory": historyItems().splice(+el.dataset.index, 1); save(true); route(); break;
    case "prioritize105": {
      const key=el.closest("[data-key]")?.dataset.key,j=offlineJobs.get(key);
      if(j&&!j.native&&j.state==="queued"){const entries=[...offlineJobs];offlineJobs.clear();offlineJobs.set(key,j);for(const [k,v] of entries)if(k!==key)offlineJobs.set(k,v);const pending=Object.fromEntries([...offlineJobs].filter(([,v])=>!v.native).map(([k,v])=>[k,v.track]));S.downloadPending=pending;save(true);updateDownloadUI();runWebDownloads();}break;
    }
    case "cancel105": {
      const key=el.closest("[data-key]")?.dataset.key,j=offlineJobs.get(key);
      if(!j||offlineTracks.has(key)||!confirm("إلغاء هذا التحميل غير المكتمل؟"))break;
      if(j.native&&nativeOffline("remove",key)!==true){toast("تعذر الإلغاء");break;}
      j.cancelled=true;if(S.downloadPending)delete S.downloadPending[key];
      if(j.controller){j.state="delete";j.controller.abort();}
      else{offlineJobs.delete(key);if(!j.native)clearPartialSafely(key);}
      save(true);updateDownloadUI();break;
    }
    case "retryDownload":
    case "dismissDownload": {
      const key = el.closest("[data-key]").dataset.key, job = offlineJobs.get(key);
      if (job?.state !== "failed") break;
      if (act === "retryDownload") { enqueueDownloads([job.track]); break; }
      if (job.native && nativeOffline("remove", key) !== true) break;
      offlineJobs.delete(key);
      if (S.downloadPending) delete S.downloadPending[key];
      if(!job.native&&"caches" in window)clearPartialSafely(key);
      save(true); updateDownloadUI(); break;
    }
    case "sleep": {
      const box = $("#sleepBox");
      box.innerHTML = box.innerHTML ? "" : `<div class="sleep-menu">${[[15, "15 دقيقة"], [30, "30 دقيقة"], [60, "ساعة"], [-1, "نهاية المقطع"], [0, "إلغاء"]].map(([m, l]) => `<button class="chip" data-act="sleepSet" data-m="${m}">${l}</button>`).join("")}</div>`;
      break;
    }
    case "sleepSet": setSleep(+el.dataset.m); break;
    case "share": if (t) shareTrack(t); break;
    case "shareAyah": openAyahShare(); break;
    case "clarity": toggleClarity(); break;
    case "downloadAndroidUpdate": downloadAndroidUpdate(); break;
    case "tafsirSrc": S.tafsirSrc = el.dataset.src || "muyassar"; save(); drawTafsir(BOOK?.page || S.page); break;
    case "shareQuoteCard": {
      const value=(el.dataset.text||"").trim(); if(!value) break;
      const shortened=value.length>520;
      const text=shortened?value.slice(0,510).replace(/\s+\S*$/,"")+"…":value;
      window.UQ_ROYAL?.openCardModal({text,cite:(shortened?"مقتطف · ":"")+(el.dataset.cite||"ألترا قرآن"),quote:true,linkTitle:el.dataset.cite||"ألترا قرآن"}); break;
    }
    case "exportBackup": exportBackup(); break;
    case "openMood": openMoodModal(el.dataset.mood); break;
    case "playMoodSurah": playMoodSurah(+el.dataset.ch); break;
    case "switchReciter": openReciterSwitcher(); break;
    case "pickSwitchedReciter": playSwitchedReciter(+el.dataset.rid, +el.dataset.ch); break;
    case "royalFrame": {
      S.royalFrame = S.royalFrame === false ? true : false;
      save(true);
      $("#book")?.classList.toggle("royal-frame", S.royalFrame !== false);
      el.setAttribute("aria-pressed", String(S.royalFrame !== false));
      toast(S.royalFrame !== false ? "الإطار المذهّب مفعّل" : "تم إخفاء الإطار المذهّب");
      break;
    }
    case "keepScreen": {
      S.keepScreen = S.keepScreen === false;
      save(true); setWakeLock(S.keepScreen);
      el.setAttribute("aria-pressed", String(S.keepScreen));
      toast(S.keepScreen ? "إبقاء الشاشة مضيئة أثناء القراءة" : "تم إيقاف إبقاء الشاشة مضيئة");
      break;
    }
    case "nightDim": {
      const levels = [0, 0.25, 0.45, 0.6];
      const nextIdx = (levels.indexOf(S.nightDim || 0) + 1) % levels.length;
      S.nightDim = levels[nextIdx];
      save(true);
      setNightDim(S.nightDim, true);
      el.setAttribute("aria-pressed", String(S.nightDim > 0));
      break;
    }
    case "ayahNote": openAyahNoteEditor(BOOK?.page || S.page); break;
    case "deleteNote": {
      S.notes = (S.notes || []).filter((n) => n.id !== el.dataset.id);
      save(true); toast("اتحذفت الملاحظة"); route();
      break;
    }
    case "jumpHifzRev": {
      const [su, ay] = (el.dataset.k || "").split(":").map(Number);
      if (su && ay) {
        const c = hifzCfg(); hifzStop(); c.s = su; c.a = ay; c.first = 1; c.end = META.verses[su - 1];
        save(true); route();
      }
      break;
    }

    case "playDedication": dedicationRequested ? stopDedication() : startDedication(true); break;
    case "sharePerson": shareLink(el.dataset.shareHash || location.hash || "#/", el.dataset.shareTitle || "ألترا قرآن"); break;
    case "shareDedication": shareLink("#/dedication", "ألترا قرآن · صدقة جارية عن روح المرحوم عادل الحضري"); break;
    case "prevDedicationDua": dedicationShiftDua(-1); break;
    case "nextDedicationDua": dedicationShiftDua(1); break;
    case "pickDedicationDua": dedicationPickDua(+el.dataset.idx || 0); break;
    case "prayDedication": dedicationPray(); break;
    case "openDedicationCard": dedicationOpenCardModal(); break;
    case "copyDedicationDua": dedicationCopyDua(); break;
    case "cycleTheme": {
      if (window.UQ_ROYAL) openModal(`<h2>اختار مظهر ألترا قرآن</h2><div class="uq-theme-options">${window.UQ_ROYAL.themeOptions()}</div>`);
      break;
    }
    case "setTheme": {
      if (window.UQ_ROYAL) window.UQ_ROYAL.applyTheme(el.dataset.theme, true);
      $("#modal")?.classList.remove("open");
      break;
    }
    case "shareHomeAyah": window.UQ_ROYAL?.openCardModal({ text: el.dataset.text || "", cite: el.dataset.cite || "", linkTitle: el.dataset.cite || "ألترا قرآن" }); break;
    case "playShared": {
      const list = LISTS[el.dataset.list];
      if (list) {await playList(list,0,+el.dataset.time||0);if(+el.dataset.end>0&&cur()===list[0])clipBound={load:P.load,end:+el.dataset.end};}
      break;
    }
    case "trySource": chooseAlternative(); break;
    case "resume": {
      const L = S.last;
      if (L?.q?.length) playList(L.q, L.i, L.q[L.i]?.live ? 0 : L.time || 0);
      break;
    }
    case "shuffle": {
      const list = [...(LISTS[el.dataset.list] || [])].sort(() => Math.random() - 0.5);
      playList(list, 0);
      break;
    }
    case "bio": {
      const b = $("#bio"); if (!b) break; b.classList.toggle("clamp");
      el.textContent = b.classList.contains("clamp") ? "اقرأ السيرة كاملة" : "إخفاء";
      break;
    }
    case "bio-teaser": {
      const t = $("#uqBioTeaserText"); if (!t) break;
      const cl = t.classList.toggle("clamp");
      el.textContent = cl ? "اقرأ السيرة كاملة" : "إخفاء التفاصيل";
      break;
    }
    case "jump-bio": {
      if ($("#uq-rpanel-bio")) break;
      const t = $("#uqBioTeaserText");
      if (t) {
        t.classList.remove("clamp");
        const btn = $('[data-act="bio-teaser"]');
        if (btn) btn.textContent = "إخفاء التفاصيل";
      }
      $("#uqBioTeaser")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      break;
    }
    case "pg": goPage(+el.dataset.p); break;
    case "riwaya": S.riwaya = S.riwaya === "hafs" ? "warsh" : "hafs"; save(); sessionStorage.setItem("keep-scroll", "1"); route(); break;
    case "mode": {
      const order = S.riwaya === "hafs" ? ["qpc", "img", "text"] : ["img", "text"];
      S.mmode = order[(order.indexOf(mushafMode()) + 1) % order.length]; S.mode = S.mmode === "text" ? "text" : "img"; save();
      toast({ qpc: "المصحف التفاعلي: خط مصحف المدينة، والكلمات بتنوّر مع الشيخ", img: "صور صفحات المصحف", text: "نص عادي" }[S.mmode], 2600);
      sessionStorage.setItem("keep-scroll", "1"); route(); break;
    }
    case "tafsirT": S.tafsir = !S.tafsir; save(); el.setAttribute("aria-pressed", S.tafsir); $("#tafsir").hidden = !S.tafsir; if (S.tafsir) drawTafsir(S.page); break;
    case "saveMushaf": saveMushaf(); break;
    case "playCairo": e.preventDefault(); playCairo(); break;
    case "pgPrev": goPage((BOOK?.page || S.page) - (BOOK?.step?.() || 1)); break;
    case "pgNext": goPage((BOOK?.page || S.page) + (BOOK?.step?.() || 1)); break;
    case "listenSurah": listenSurah(); break;
    case "readAlong": readAlong(); break;
    case "mute": { if (clarityUserMuted() || A.volume === 0) setVolume(S.volBefore || 0.8); else { S.volBefore = A.volume; setVolume(0); } break; }
    case "promoGot": setTimeout(() => toast(IS_IOS ? "ملف التطبيق للأندرويد بس، ابعته لصاحبك اللي معاه أندرويد" : "التطبيق بيتحمل. افتحه من الإشعارات أو من التنزيلات وثبّته", 5000), 300); break;
    case "promoHide": S.promoOff = 1; save(true); hideAppCard(el); toast("اتخفى"); break;
    case "followStop": stopFollow(); toast("وقفت متابعة المصحف"); break;
    case "followResume": {
      FOLLOW.paused = false; FOLLOW.auto = 0;
      if (cur()?.qdc && WS.v) pageOfVerse(WS.v).then((p) => { if (p && BOOK) { BOOK.goTo(p, true); FOLLOW.auto = (BOOK.step?.() || 1) === 2 && p % 2 === 0 ? p - 1 : p; } drawFollowBar(); });
      else followTick();
      break;
    }
    case "pickMReciter": pickMReciter(); break;
    case "setMReciter": S.mReciter = isNaN(+el.dataset.id) ? el.dataset.id : +el.dataset.id; save(true); $("#modal").classList.remove("open"); sessionStorage.setItem("keep-scroll", "1"); route(); setTimeout(listenSurah, 300); break;
    case "bookmark": bookmarkEditor(BOOK?.page || S.page); break;
    case "immersive": toggleImmersive(); break;
    case "compass": { const c = prayerCfg(); startCompass(qiblaBearing(c.lat, c.lng)); break; }
    case "fs": { S.fs = Math.min(1.6, Math.max(0.8, +((S.fs || 1) + 0.1 * +el.dataset.d).toFixed(2))); save(); $("#deck")?.style.setProperty("--rfs", S.fs); break; }
    case "beadReset": { const b = el.parentElement.querySelector("[data-bead]"); b.dataset.c = 0; $(".cnt", b).textContent = "0"; b.classList.remove("done"); $(".rounds", b).textContent = `الهدف ${n2a(+b.dataset.bead)}`; if (b.dataset.key && S.tasbih) { delete S.tasbih[b.dataset.key]; save(true); } toast("العداد رجع صفر"); break; }
    case "pbell": { const c = prayerCfg(); const k = el.dataset.k; c.on[k] = !c.on[k]; save(true); toast(c.on[k] ? `أذان ${PNAME[k]} مفعّل` : `أذان ${PNAME[k]} متوقف`); sessionStorage.setItem("keep-scroll", "1"); route(); break; }
    case "testAdhan": {
      if (NATIVE) {
        const url = shortAdhanEnabled()
          ? ANDROID_NAMED_ADHAN ? "" : shortAdhanUrl(shortAdhanVoice())
          : (await resolveMuezzin("dhuhr")).u;
        NATIVE.testAdhan("تجربة", url, 8);
        toast(DESKTOP ? "كارت الأذان هيظهر بعد 8 ثواني. صغّر البرنامج أو اقفله وجرّب" : "الأذان هيشتغل بعد 8 ثواني. اقفل الشاشة وجرّب", 5000);
      }
      else playAdhan("dhuhr", true);
      break;
    }
    case "battery": if (NATIVE) NATIVE.openBatterySettings(); break;
    case "appNotify": if (NATIVE) NATIVE.openNotificationSettings(); break;
    case "gps": locateMe(); break;
    case "confirmCity": { const c = prayerCfg(); c.auto = false; save(true); toast(`تم ✓ الأذان هيشتغل على مواقيت ${c.name}`); route(); break; }
    case "ics": buildICS(); break;
    case "webReminderPermission":
      await requestWebReminderPermission();
      break;
    case "notify": {
      const c = prayerCfg();
      if (!("Notification" in window)) { toast(isIOS() ? "على الآيفون: ثبّت التطبيق على الشاشة الرئيسية الأول، وبعدين فعّل الإشعارات" : "المتصفح ده مبيدعمش الإشعارات", 5000); break; }
      if (c.notify && Notification.permission === "granted") { c.notify = false; save(true); el.setAttribute("aria-pressed", "false"); break; }
      const p = await Notification.requestPermission();
      c.notify = p === "granted"; save(true);
      el.setAttribute("aria-pressed", String(c.notify));
      toast(c.notify ? "الإشعارات اتفعلت ✓" : "الإشعارات مرفوضة من إعدادات الموبايل");
      break;
    }
    case "pickM": {
      const c = prayerCfg(); const i = +el.dataset.i; const fajr = el.dataset.w === "fajr";
      if (i < 0) { delete c.fajrMuezzin; save(true); toast("أذان الفجر هيبقى بنفس مؤذن الصلوات"); history.back(); break; }
      const a = window.__adhanPick[i];
      const m = { u: a[3], t: a[2], pid: a[0], n: a[1] };
      if (fajr) c.fajrMuezzin = m; else c.muezzin = m;
      save(true); toast(`تم اختيار أذان ${a[1]}`); history.back(); break;
    }
    case "install": doInstall(); break;
    case "installHide": S.installHidden = true; save(true); hideAppCard(el); (el.closest(".install-card") || el.closest(".cont"))?.remove(); toast("اتخفى"); break;
    case "closeModal": $("#modal").classList.remove("open"); break;
  }
});
$("#miniPP").addEventListener("click", toggle);
$("#miniX").addEventListener("click", closePlayer);
// desktop: clicking outside the floating player closes it
document.addEventListener("pointerdown", (e) => {
  const sh = $("#sheet");
  if (!sh.classList.contains("open") || innerWidth < 1024) return;
  if (e.target.closest("#sheet, #mini, .modal, .personal-dialog")) return;
  closeSheet();
});
$("#miniMeta").addEventListener("click", openSheet);
$("#miniArt").addEventListener("click", openSheet);
$("#vClose").addEventListener("click", () => closeVideo());
window.addEventListener("popstate", () => {
  if ($("#sheet").classList.contains("open") && !history.state?.sheet) closeSheet(true);
  if ($("#video").classList.contains("open") && !history.state?.video) { closeVideo(true); return; }
});
window.addEventListener("hashchange", route);
// desktop: horizontal strips scroll with the mouse wheel and by dragging
const H_STRIPS = ".vrow, .cont-row, .book, .deck";
document.addEventListener("wheel", (e) => {
  const el = e.target.closest(".vrow, .cont-row");
  if (!el || Math.abs(e.deltaX) > Math.abs(e.deltaY) || el.scrollWidth <= el.clientWidth) return;
  e.preventDefault();
  el.scrollBy({ left: -e.deltaY, behavior: "auto" });
}, { passive: false });
let drag = null;
document.addEventListener("pointerdown", (e) => {
  if (e.pointerType !== "mouse" || e.button !== 0) return;
  const el = e.target.closest(".vrow, .cont-row");
  if (!el || el.scrollWidth <= el.clientWidth) return;
  drag = { el, x: e.clientX, left: el.scrollLeft, moved: false };
});
document.addEventListener("pointermove", (e) => {
  if (!drag) return;
  const dx = e.clientX - drag.x;
  if (Math.abs(dx) > 5) { drag.moved = true; drag.el.classList.add("dragging"); }
  if (drag.moved) drag.el.scrollLeft = drag.left - dx;
});
document.addEventListener("pointerup", () => {
  if (!drag) return;
  const d = drag; drag = null; d.el.classList.remove("dragging");
  if (d.moved) { const stop = (ev) => { ev.stopPropagation(); ev.preventDefault(); }; document.addEventListener("click", stop, { capture: true, once: true }); setTimeout(() => document.removeEventListener("click", stop, { capture: true }), 50); }
});
document.addEventListener("visibilitychange", () => { if (document.hidden) { rememberPosition(); save(true); } });
window.addEventListener("pagehide", () => { rememberPosition(); save(true); });
document.addEventListener("keydown", (e) => {
  if (e.target.matches("input, textarea")) return;
  if (e.key === " " && cur()) { e.preventDefault(); toggle(); }
  if (cur() && !location.hash.startsWith("#/mushaf") && (e.key === "ArrowUp" || e.key === "ArrowDown") && !IS_IOS) {
    e.preventDefault(); setVolume((clarityUserMuted() ? 0 : A.volume) + (e.key === "ArrowUp" ? 0.1 : -0.1));
  }
  if ((e.key === "m" || e.key === "M" || e.key === "ء") && cur() && !IS_IOS) { if (clarityUserMuted() || A.volume === 0) setVolume(S.volBefore || 0.8); else { S.volBefore = A.volume; setVolume(0); } }
  if (location.hash.startsWith("#/mushaf")) {
    if (e.key === "ArrowLeft") goPage(S.page + (BOOK?.step?.() || 1));
    if (e.key === "ArrowRight") goPage(S.page - (BOOK?.step?.() || 1));
  }
  if (e.key === "Escape") { closeSheet(); closeVideo(); }
});

/* ---------------- VISITORS ---------------- */
const COUNTER = "https://abacus.jasoncameron.dev";
const COUNTER_NS = "ultraquran-k3bora";
async function visitors() {
  let firstDevice = false, newSession = false;
  try { firstDevice = !localStorage.getItem("uq.visited"); } catch {}
  try { newSession = !sessionStorage.getItem("uq.session"); sessionStorage.setItem("uq.session", "1"); } catch {}
  const call = (op, key) => fetch(`${COUNTER}/${op}/${COUNTER_NS}/${key}`, { cache: "no-store" }).then((r) => r.json()).catch(() => null);
  const [v, t] = await Promise.all([call(firstDevice ? "hit" : "get", "visitors"), call(newSession ? "hit" : "get", "visits")]);
  if (firstDevice && v) { try { localStorage.setItem("uq.visited", "1"); } catch {} }
  const nV = v && typeof v.value === "number" && v.value > 0 ? v.value : 0;
  const nT = t && typeof t.value === "number" && t.value > 0 ? t.value : 0;
  if (!nV && !nT) return;
  window.__visitors = nV ? n2a(nV) : "";
  window.__visits = nT ? n2a(nT) : "";
  $$("[data-visitors]").forEach((x) => { x.textContent = window.__visitors; });
  $$("[data-visits]").forEach((x) => { x.textContent = window.__visits; });
  $$(".visits").forEach((x) => x.removeAttribute("hidden"));
}
const visitsHTML = () => `<span class="visits" ${window.__visitors ? "" : "hidden"}>${icSm("people", 14)} <strong data-visitors>${window.__visitors || ""}</strong> زائر · <strong data-visits>${window.__visits || ""}</strong> زيارة</span>`;

/* ======================================================================
   BOOT
   ====================================================================== */
function showStartupError() {
  setTop("", { home: true });
  $("#view").innerHTML = `<div class="empty"><b>تعذّر فتح بيانات ألترا قرآن</b>جرّب تحديث الصفحة لما الاتصال يستقر.
    <div class="btn-row" style="justify-content:center"><button class="btn" onclick="window.__uqRetry ? window.__uqRetry() : location.reload()">جرّب تاني</button><a class="btn ghost" href="#/saved">محفوظاتي</a></div></div>`;
}

function mergeWebsiteContent(content) {
    if (content?.schema === 1 && Array.isArray(content.reciters) && Array.isArray(content.radios) && content.libraries) {
      websiteContent = content;
      const people = new Map(RECITERS.map((r) => [r[0], r]));
      for (const person of content.reciters) {
        const previous = people.get(person.id);
        if ((previous && previous[2] !== "q") || !Array.isArray(person.recs)) continue;
        const recs = person.recs.filter((rec) => !(rec.id in META.edmap))
          .map((rec) => ({ ...rec, siteAudio: true, audioParts: !!rec.titles }));
        if (!recs.length) continue;
        const count = recs.reduce((total, rec) => total + rec.ch.length, 0);
        if (previous) {
          previous[3] += recs.length;
          previous[4] += count;
          addedRecordings.set(person.id, recs);
        } else {
          const row = [person.id, person.name, "q", recs.length, count, 0, 0];
          RECITERS.push(row);
          people.set(person.id, row);
          addedReciters.set(person.id, { ...person, recs, group: "q", audioOnly: true, videos: [] });
        }
        recs.forEach((rec) => { META.edmap[rec.id] = person.id; });
      }
    }
  RECITERS.forEach(r=>{RIDX[r[0]]=r;});
}
let nativePollT=0;
function pollNativeDownloads(){
  if(!NATIVE_OFFLINE||document.hidden)return;
  collectNativeDownloads(nativeOffline("list"));
  clearTimeout(nativePollT);
  nativePollT=setTimeout(pollNativeDownloads,[...offlineJobs.values()].some(j=>j.native&&["active","queued","paused"].includes(j.state))?2200:15000);
}
/* ---------------- ROYAL V95: WAKE LOCK, NIGHT DIMMER, MOODS, RECITER SWITCHER, NOTES, HIFZ REVIEW, ZAKAT ---------------- */
let UQ_WAKE_LOCK = null, UQ_WAKE_PENDING = false, UQ_WAKE_WANTED = false;
function readingVisible(){return /^#\/mushaf(?:[/?]|$)/.test(location.hash)&&document.visibilityState==="visible"&&S.keepScreen!==false&&!!$("#book");}
async function setWakeLock(on) {
  UQ_WAKE_WANTED = !!on && readingVisible();
  try { NATIVE?.setKeepScreenOn?.(UQ_WAKE_WANTED); } catch {}
  if (!UQ_WAKE_WANTED) {
    const old = UQ_WAKE_LOCK; UQ_WAKE_LOCK = null;
    try { await old?.release(); } catch {}
    return;
  }
  if (!navigator.wakeLock || UQ_WAKE_PENDING || UQ_WAKE_LOCK) return;
  UQ_WAKE_PENDING = true;
  try {
    const lock = await navigator.wakeLock.request("screen");
    if (!UQ_WAKE_WANTED || !readingVisible()) { await lock.release(); return; }
    UQ_WAKE_LOCK = lock;
    lock.addEventListener("release", () => { if (UQ_WAKE_LOCK === lock) UQ_WAKE_LOCK = null; }, {once:true});
  } catch {} finally { UQ_WAKE_PENDING = false; }
}
document.addEventListener("visibilitychange", () => setWakeLock(readingVisible()));
window.addEventListener("pagehide", () => setWakeLock(false));
window.addEventListener("pageshow", () => setWakeLock(readingVisible()));

function setNightDim(level, announce = false) {
  let ov = $("#uq-dimmer");
  if (!level) {
    if (ov) ov.remove();
    if (announce) toast("التعتيم الليلي مغلق");
    return;
  }
  if (!ov) {
    ov = document.createElement("div");
    ov.id = "uq-dimmer";
    ov.setAttribute("aria-hidden", "true");
    document.body.append(ov);
  }
  ov.style.background = `rgba(0,0,0,${level})`;
  if (announce) toast(`تعتيم ليلي ${n2a(Math.round(level * 100))}%`);
}

const UQ_MOODS = {
  sakina: {
    title: "سكينة وطمأنينة",
    ayah: "أَلَا بِذِكْرِ اللَّهِ تَطْمَئِنُّ الْقُلُوبُ",
    cite: "سورة الرعد · الآية ٢٨",
    dua: "اللهم إني أسألك نفساً بك مطمئنة، تؤمن بلقائك، وترضى بقضائك، وتقنع بعطائك.",
    ch: 13, chName: "سورة الرعد"
  },
  faraj: {
    title: "تفريج هم",
    ayah: "فَإِنَّ مَعَ الْعُسْرِ يُسْرًا ۝ إِنَّ مَعَ الْعُسْرِ يُسْرًا",
    cite: "سورة الشرح · الآية ٥–٦",
    dua: "اللهم رحمتك أرجو فلا تكلني إلى نفسي طرفة عين، وأصلح لي شأني كله، لا إله إلا أنت.",
    ch: 94, chName: "سورة الشرح"
  },
  shukr: {
    title: "شكر وامتنان",
    ayah: "لَئِن شَكَرْتُمْ لَأَزِيدَنَّكُمْ",
    cite: "سورة إبراهيم · الآية ٧",
    dua: "اللهم أعنّي على ذكرك وشكرك وحسن عبادتك، وبارك لي فيما رزقتني.",
    ch: 55, chName: "سورة الرحمن"
  },
  sleep: {
    title: "قبل النوم",
    ayah: "تَبَارَكَ الَّذِي بِيَدِهِ الْمُلْكُ وَهُوَ عَلَىٰ كُلِّ شَيْءٍ قَدِيرٌ",
    cite: "سورة الملك · الآية ١",
    dua: "باسمك ربي وضعت جنبي وبك أرفعه، إن أمسكت نفسي فارحمها وإن أرسلتها فاحفظها بما تحفظ به عبادك الصالحين.",
    ch: 67, chName: "سورة الملك"
  },
  morning: {
    title: "بداية اليوم",
    ayah: "وَلَسَوْفَ يُعْطِيكَ رَبُّكَ فَتَرْضَىٰ",
    cite: "سورة الضحى · الآية ٥",
    dua: "اللهم بك أصبحنا وبك أمسينا، وبك نحيا وبك نموت وإليك النشور، اللهم افتح لنا أبواب رحمتك ورزقك.",
    ch: 36, chName: "سورة يس"
  }
};

function openMoodModal(id) {
  const m = UQ_MOODS[id] || UQ_MOODS.sakina;
  openModal(`
    <div class="uq-mood-modal">
      <span class="uq-mood-kicker">سكينة الآن · ${esc(m.title)}</span>
      <blockquote class="uq-mood-ayah">﴿ ${esc(m.ayah)} ﴾</blockquote>
      <div class="uq-mood-cite">${esc(m.cite)}</div>
      <p class="uq-mood-dua">${esc(m.dua)}</p>
      <div class="btn-row" style="justify-content:center;margin-top:14px">
        <button type="button" class="btn" data-act="playMoodSurah" data-ch="${m.ch}">${ic("play")} استمع إلى ${esc(m.chName)}</button>
        <button type="button" class="btn ghost" data-act="shareHomeAyah" data-text="${esc(m.ayah)}" data-cite="${esc(m.cite)}">${icSm("share", 15)} بطاقة فخمة</button>
      </div>
    </div>`);
}

async function playMoodSurah(ch) {
  $("#modal")?.classList.remove("open");
  await playSwitchedReciter(112, ch);
}

const SWITCH_RECITERS = [
  [112, "محمد صديق المنشاوي"], [118, "محمود خليل الحصري"], [51, "عبد الباسط عبد الصمد"],
  [121, "محمود علي البنا"], [125, "مصطفى إسماعيل"], [106, "محمد محمود الطبلاوي"],
  [123, "مشاري راشد العفاسي"], [54, "عبد الرحمن السديس"], [31, "سعود الشريم"],
  [102, "ماهر المعيقلي"], [92, "ياسر الدوسري"], [4, "أبو بكر الشاطري"],
];

function openReciterSwitcher() {
  const t = cur();
  if (!t || !isSurahTrack(t)) return;
  const ch = t.ch;
  const sName = META?.chapters?.[ch - 1] || t.t;
  openModal(`
    <h2>اسمع سورة ${esc(sName)} بصوت شيخ آخر</h2>
    <div class="uq-sw-grid">${SWITCH_RECITERS.map(([rid, name]) => `
      <button type="button" class="uq-sw-item" data-act="pickSwitchedReciter" data-rid="${rid}" data-ch="${ch}">
        ${avatar(rid, name)}<span>${esc(name)}</span>
      </button>`).join("")}</div>`);
}

let UQ_SWITCH_TICKET=0;
async function playSwitchedReciter(rid, ch) {
  if (!validInteger(ch,1,114) || !SWITCH_RECITERS.some(x=>x[0]===rid)) return;
  const ticket=++UQ_SWITCH_TICKET;
  $("#modal")?.classList.remove("open");
  try {
    // Use existing saved audio first, even when the catalogue is unavailable.
    if (offlineScan) await offlineScan.catch(()=>{});
    if(ticket!==UQ_SWITCH_TICKET)return;
    const local=[...offlineTracks.values()].map(x=>x.track||x).filter(x=>+x.rid===rid&&+x.ch===ch&&isSurahTrack(x));
    if (local.length) { await playList([local[0]],0); return; }
    if(navigator.onLine===false)return toast("هذه التلاوة غير محفوظة بدون نت");
    const original=cur();
    toast("جاري تحميل التلاوة…");
    const d = await getJSON(`data/r/${rid}.json`);
    const candidates = d.recs.filter(r => r.ch?.includes(ch));
    // Prefer the complete murattal, preserving established recitation URLs and offline keys.
    candidates.sort((a,b) => (kindOf(a)==="murattal"?0:1)-(kindOf(b)==="murattal"?0:1) || b.ch.length-a.ch.length);
    const rec = candidates.find(r => recTracks(d,r,portrait(rid)).some(x=>x.ch===ch&&isSurahTrack(x)));
    if (!rec) return toast("السورة غير متوفرة في هذا التسجيل، اختر قارئاً آخر");
    const tracks = recTracks(d,rec,portrait(rid)).filter(isSurahTrack);
    const idx = tracks.findIndex((x) => x.ch === ch);
    if (idx < 0) return toast("السورة غير متوفرة في هذا التسجيل، اختر قارئاً آخر");
    if(ticket!==UQ_SWITCH_TICKET||cur()!==original)return;
    await playList(tracks, idx);
    toast(`تلاوة ${d.name} · سورة ${META.chapters[ch - 1]}`);
  } catch {
    toast("تعذّر تحميل تلاوة القارئ، تأكد من الاتصال");
  }
}

function openAyahNoteEditor(page) {
  if(!validInteger(page,1,604))return;
  const riwaya=S.riwaya==="warsh"?"warsh":"hafs";
  const cite = `صفحة ${n2a(page)} · ${riwaya==="warsh"?"ورش":"حفص"}`;
  personalDialog("تدوين تدبّر / ملاحظة", `
    <p class="note" style="margin:0 0 8px">${esc(cite)}</p>
    <label>التصنيف
      <select name="tag">
        <option value="emerald">تدبّر وفائدة (زمردي)</option>
        <option value="gold">ملاحظة حفظ ومراجعة (ذهبي)</option>
        <option value="azure">دعاء ووقفة قلبية (لازوردي)</option>
      </select>
    </label>
    <label>خاطرتك أو ملاحظتك
      <textarea name="text" rows="4" required maxlength="800" placeholder="اكتب ما فتح الله به عليك عند هذه الصفحة أو الآية…" autofocus></textarea>
    </label>`,
    "حفظ في دفتر تدبّري", (values) => {
      const text = (values.get("text") || "").trim();
      if (!text) return false;
      S.notes ||= [];
      if(S.notes.length>=1000){toast("وصلت للحد الأقصى للملاحظات؛ احتفظ بنسخة احتياطية أولاً");return false;}
      S.notes.push({ id: personalID(), page, riwaya, cite, tag: values.get("tag") || "emerald", text, at: Date.now() });
      save(true);
      toast("تم الحفظ في «محفوظاتي ← دفتر تدبّري» ✓");
    });
}

function hifzRenderReview() {
  const box = $("#hrevbox");
  if (!box) return;
  const list = S.hifzReview || [];
  if (!list.length) { box.innerHTML = ""; return; }
  box.innerHTML = `<div class="hifz-rev-title">قائمة المراجعة (${n2a(list.length)})</div>
    <div class="chips">${list.slice(-12).map((k) => {
      const [su, ay] = k.split(":").map(Number);
      return `<button type="button" class="chip" data-act="jumpHifzRev" data-k="${esc(k)}">${esc(META.chapters[su - 1] || "")} · ${n2a(ay)}</button>`;
    }).join("")}</div>`;
}

function zakatEstimate({price,cash,g24,g21,g18,inv,debt,nisabK,eligible}) {
  const nums=[price,cash,g24,g21,g18,inv,debt];
  if(nums.some(v=>!Number.isFinite(v)||v<0)||price<=0)return null;
  const total=Math.max(0,cash+(g24+g21*21/24+g18*18/24)*price+inv-debt);
  const nisab=85*price*(nisabK===21?21/24:1);
  if(!Number.isFinite(total)||!Number.isFinite(nisab))return null;
  return {total,nisab,due:eligible?(total>=nisab?total*.025:0):null};
}
function zakatPage() {
  setTop("حاسبة الزكاة");
  after(()=>{
    const calc=()=>{
      const value=id=>Number($("#"+id).value);
      const v=zakatEstimate({price:value("zk-g24p"),cash:value("zk-cash"),g24:value("zk-g24"),g21:value("zk-g21"),g18:value("zk-g18"),inv:value("zk-inv"),debt:value("zk-debt"),nisabK:value("zk-nisab-karat"),eligible:$("#zk-hawl").checked});
      const fmt=n=>n.toLocaleString("ar-EG",{maximumFractionDigits:2});
      $("#zk-total").textContent=v?fmt(v.total):"—";
      $("#zk-nisab").textContent=v?fmt(v.nisab):"—";
      $("#zk-due").textContent=v?.due!=null?fmt(v.due):"—";
      $("#zk-state").textContent=!v?"أدخل سعر الذهب الحالي وقيمًا صحيحة غير سالبة.":v.due===null?"أكّد تحقق الشروط لعرض التقدير.":v.total>=v.nisab?"بلغ الوعاء النصاب وفق المعيار المختار. هذا تقدير حسابي، وليس فتوى شخصية.":"الوعاء أقل من النصاب المختار وفق المدخلات.";
    };
    $("#zakat-form").addEventListener("input",calc);calc();
  });
  return `<section class="shero"><span class="medal">${icSm("heart",34)}</span><h2>حاسبة الزكاة</h2>
  <p>تقدير زكاة المال والمدخرات والذهب الخاضع للزكاة، بدون إنترنت وبعملة واحدة.</p></section>
  <div id="zakat-form" class="uq-zakat-form">
    <label class="setting"><span class="grow"><b>سعر جرام الذهب عيار 24</b><small>أدخل السعر الحالي بنفس العملة المستخدمة في الحساب.</small></span><input id="zk-g24p" type="number" min="0" step="any" placeholder="السعر" inputmode="decimal"></label>
    <label class="setting"><span class="grow"><b>معيار النصاب</b></span><select id="zk-nisab-karat"><option value="21">85 جم عيار 21 (دار الإفتاء المصرية)</option><option value="24">85 جم عيار 24</option></select></label>
    ${[["cash","النقد والمدخرات الزكوية"],["g24","ذهب عيار 24 (جرام)"],["g21","ذهب عيار 21 (جرام)"],["g18","ذهب عيار 18 (جرام)"],["inv","القيمة الزكوية للأسهم والتجارة"],["debt","الديون الجائز خصمها شرعاً"]].map(([id,label])=>`<label class="setting"><span class="grow"><b>${label}</b></span><input id="zk-${id}" type="number" min="0" step="any" value="0" inputmode="decimal"></label>`).join("")}
    <label class="setting uq-zk-check"><input id="zk-hawl" type="checkbox"><span>تحقق الحول القمري وباقي شروط الزكاة على الأموال المدخلة.</span></label>
  </div>
  <section class="uq-zakat-res">
  <div class="uq-zk-row"><span>الوعاء الزكوي المقدّر</span><b id="zk-total">—</b></div>
  <div class="uq-zk-row"><span>قيمة النصاب</span><b id="zk-nisab">—</b></div>
  <div class="uq-zk-due"><span>تقدير الزكاة (2.5%)</span><strong id="zk-due">—</strong></div>
  <p class="note" id="zk-state" role="status"></p>
  <p class="note">أدخل فقط الأموال التي تنطبق عليها شروط الزكاة. تختلف أحكام حُلي الاستعمال والأسهم والديون بحسب الحالة؛ راجع أهل الفتوى قبل اعتماد الناتج. تقييم الذهب بالعيار تقريب حسابي.</p>
  <div class="btn-row"><a class="chip" href="#/lib/33">فتاوى وأحكام الزكاة</a><a class="chip" target="_blank" rel="noopener" href="https://www.dar-alifta.org/ar/Fatwa/Details/18349/نصاب-زكاة-المال-والمقدار-الواجب-في-إخراجها">مصدر النصاب · دار الإفتاء</a></div></section>`;
}

/* Royal V104 — accessible listening and study, kept separate from the dedication. */
function toolsPage() {
  setTop("أدوات ألترا قرآن");
  const items=[["#/health","star","صحة التطبيق","فحص وحماية المحفوظات"],["#/packs","dl","مكتبة بدون نت","حزم النصوص والتفسير"],["#/topics","search","بحث بالموضوع","آيات مختارة حسب الموضوع"],["#/stats","book","إحصائياتي","تقدم شخصي محلي"],["#/practice","mic","التسميع الذاتي","سجل واستمع إلى تلاوتك"],["#/myradio","radio","إذاعتي الشخصية","استماع متتابع من قوائمك"],["#/car","play","مشغّل السيارة","أزرار كبيرة واستماع متواصل"],["#/comfort","book","الوضع المبسّط","قراءة وتنقّل بحجم واضح"],["#/tadabbur","quote","تدبّر آية","الآية والتفسير والاستماع"],["#/khatma/family","people","ختمة عائلية","قسّم الأجزاء وتابع الإنجاز"],["#/saved/playlists","list","مكتبتي الشخصية","قوايم الاستماع الخاصة بك"],["#/saved/downloads","dl","مركز التحميل","إدارة الاستماع بدون إنترنت"],["#/search","mic","البحث بالصوت","البحث عن قارئ أو سورة"]];
  return `<div class="uq104-grid">${items.map(([url,icon,title,sub])=>`<a class="uq104-tile" href="${url}"><span class="ic">${ic(icon)}</span><b>${title}</b><small>${sub}</small></a>`).join("")}</div>`;
}
function comfortPage(){
  setTop("الوضع المبسّط");
  const links=[["#/mushaf","book","اقرأ القرآن"],["#/quran","people","اختر قارئاً"],["#/saved","heart","المحفوظات"],["#/prayer","clock","مواقيت الصلاة"],["#/lib/8","beads","الأذكار"],["#/khatma/daily","book","الورد اليومي"]];
  return `<section class="shero"><h2>قراءة واستماع بسهولة</h2><p>أزرار واضحة، وخط أكبر بدون تغيير تصميم المصحف المطبوع.</p><button class="btn" data-act="seniorToggle" aria-pressed="${!!S.senior}">${S.senior?"إلغاء الخط الكبير":"تفعيل الخط الكبير"}</button></section><div class="uq104-grid uq104-comfort">${links.map(([url,icon,title])=>`<a class="uq104-tile" href="${url}">${ic(icon)}<b>${title}</b></a>`).join("")}</div>`;
}
function applySenior(){document.body.classList.toggle("uq-senior",!!S.senior);}
function carPage(){
  setTop("مشغّل السيارة");
  after(updateCar);
  return `<section class="uq104-car"><span id="carArt" class="uq104-car-art">${ic("play")}</span><h2 id="carTitle">اختر تلاوة</h2><p id="carReader"></p><progress id="carProgress" max="100" value="0" aria-label="تقدّم التشغيل"></progress><p id="carTime"></p>
    <div class="uq104-car-controls"><button class="btn ghost" data-act="prev" aria-label="المقطع السابق">${ic("prev")}<span>السابق</span></button><button class="btn" data-act="carPlay" id="carPlay">${ic("play")} تشغيل</button><button class="btn ghost" data-act="next" aria-label="المقطع التالي">${ic("next")}<span>التالي</span></button></div>
    <div class="btn-row"><button class="chip" data-act="remoteOutput106">اختيار جهاز تشغيل خارجي</button></div><div class="uq104-car-links"><a class="btn ghost" href="#/saved">${ic("dl")} المحفوظات</a><a class="btn ghost" href="#/radio">${ic("radio")} الإذاعات</a><a class="btn ghost" href="#/saved/playlists">${ic("list")} قوايمي</a></div><p class="note">جهّز قائمة التشغيل قبل القيادة. استخدم أزرار السيارة أو اطلب من الراكب التحكم أثناء السير.</p></section>`;
}
function updateCar(){
  const title=$("#carTitle");if(!title)return;
  const t=cur()||S.last?.q?.[S.last.i], current=cur();
  const name=t?.t||"اختر تلاوة";
  title.textContent=name;$("#carReader").textContent=t?.s||"ابدأ من المحفوظات أو الإذاعات";
  const art=$("#carArt");if(art.dataset.key!==(t?.u||"none")){art.dataset.key=t?.u||"none";art.innerHTML=t?artHTML(t):ic("play");}
  const playing=!!current&&!A.paused;
  const b=$("#carPlay");b.innerHTML=ic(playing?"pause":"play")+(playing?" إيقاف":" تشغيل");b.setAttribute("aria-label",playing?"إيقاف مؤقت":"تشغيل");
  $$(".uq104-car-controls [data-act=prev],.uq104-car-controls [data-act=next]").forEach(el=>el.disabled=!current);
  updateCarTime();
}
function updateCarTime(){const bar=$("#carProgress");if(!bar)return;const t=cur(),d=A.duration;bar.value=t&&Number.isFinite(d)&&d>0?100*A.currentTime/d:0;$("#carTime").textContent=t?.live?"بث مباشر":t?fmtTime(A.currentTime)+" / "+(Number.isFinite(d)?fmtTime(d):"--:--"):"";}
function familyPlan(names,title){
  if(!Array.isArray(names)||!names.length||names.length>30)throw Error("members");
  return {title:String(title||"ختمة العائلة").trim().slice(0,80)||"ختمة العائلة",names:names.map(x=>String(x).trim().slice(0,40)),done:[]};
}
function familyAssignments(names){return Array.from({length:30},(_,i)=>({part:i+1,person:names[Math.min(names.length-1,Math.floor(i*names.length/30))]}));}
function cleanFamily(raw){if(!raw||typeof raw.title!=="string"||!Array.isArray(raw.names)||raw.names.some(n=>typeof n!=="string"||!n.trim()||n.length>40)||!Array.isArray(raw.done))throw Error("family");const p=familyPlan(raw.names,raw.title);p.done=[...new Set(raw.done.filter(n=>Number.isInteger(n)&&n>=1&&n<=30))];return p;}
function familyPage(parts,qs){
  setTop("ختمة عائلية");
  let preview=null;try{if(qs.has("plan")&&qs.get("plan").length<4000)preview=cleanFamily(JSON.parse(qs.get("plan")));}catch{}
  const plan=S.familyKhatma;
  after(()=>{
    $("#uq-family-form").onsubmit=e=>{e.preventDefault();const f=new FormData(e.currentTarget),names=String(f.get("names")||"").split(/[,،\n]+/).map(x=>x.trim()).filter(Boolean);
      if(!names.length||names.length>30||names.some(x=>x.length>40))return toast("اكتب من اسم إلى 30 اسماً، كل اسم في سطر");
      if(plan&&!confirm("تبدأ ختمة عائلية جديدة؟ لن تتأثر ختمتك الشخصية."))return;
      S.familyKhatma=familyPlan(names,f.get("title"));save(true);location.hash="#/khatma/family";route();};
    $("#uq-family-import")?.addEventListener("click",()=>{if(!preview)return;const same=plan&&plan.title===preview.title&&JSON.stringify(plan.names)===JSON.stringify(preview.names);if(plan&&!same&&!confirm("استبدال الختمة العائلية الحالية بهذه الخطة؟"))return;S.familyKhatma=same?{...plan,done:[...new Set([...plan.done,...preview.done])].sort((a,b)=>a-b)}:preview;save(true);location.hash="#/khatma/family";});
  });
  const rows=plan?familyAssignments(plan.names).map(({part,person})=>`<div class="setting uq104-family-row"><div class="grow"><b>الجزء ${n2a(part)} · ${esc(person)}</b><small>من صفحة ${n2a(META.jpages[part-1])}</small></div><a class="chip" href="#/mushaf/${META.jpages[part-1]}?riwaya=hafs">اقرأ</a><button class="chip" data-act="familyDone" data-part="${part}" aria-pressed="${plan.done.includes(part)}">${plan.done.includes(part)?"تمّ ✓":"لم يتمّ"}</button></div>`).join(""):"";
  return khatmaNav(false, true)+`<section class="shero"><h2>${esc(plan?.title||"ختمة العائلة")}</h2><p>قسّم الثلاثين جزءًا بالتساوي على أفراد الأسرة. الإنجاز يُحفظ على جهازك. شارك رابط التقدم مع الأسرة؛ استيراد نفس الخطة يدمج الإنجاز دون فقد الأجزاء السابقة. لا توجد مزامنة لحظية.</p>${plan?`<progress class="uq104-progress" max="30" value="${plan.done.length}"></progress><b>${n2a(plan.done.length)} من 30 جزءًا</b><div class="btn-row"><button class="btn" data-act="familyShare">${ic("share")} مشاركة الخطة</button></div>`:""}</section>
    ${preview?`<div class="setting"><span class="grow"><b>خطة واردة: ${esc(preview.title)}</b><small>${n2a(preview.names.length)} مشارك · ${n2a(preview.done.length)} جزء مكتمل</small></span><button class="btn" id="uq-family-import">استيراد</button></div>`:""}
    ${rows}<form id="uq-family-form" class="personal-form daily-setup"><h2>${plan?"خطة جديدة":"ابدأ ختمة عائلية"}</h2><label>اسم الختمة<input name="title" maxlength="80" value="ختمة العائلة" required></label><label>أسماء المشاركين (كل اسم في سطر)<textarea name="names" rows="4" maxlength="1250" placeholder="مثلاً: أحمد، محمد، مريم" required></textarea></label><button class="btn" type="submit">قسّم الأجزاء</button></form>`;
}
function verseSelection(s,a){s=Math.max(1,Math.min(114,Math.floor(+s)||1));a=Math.max(1,Math.min(META.verses[s-1],Math.floor(+a)||1));return [s,a];}
async function tadabburPage(parts,qs){
  setTop("تدبّر آية");
  const [s,a]=verseSelection(qs.get("s")||surahOfPage(S.page||1)+1,qs.get("a"));
  let row=null,explain="",brief="";
  try{QURAN ||= await getJSON("data/quran.json",6500);row=QURAN.find(r=>r[0]===s&&r[1]===a);
    if(row){const p=row[2],source=await getJSON("data/tafsir/"+Math.floor((p-1)/20)+".json",6500);explain=(source[String(p)]||[]).find(r=>norm(r[0])===norm(META.chapters[s-1])&&+r[1]===a)?.[2]||"";}
  }catch{}
  const track=row?{t:`سورة ${META.chapters[s-1]} · الآية ${n2a(a)}`,s:HIFZ_RECITERS[0][0],u:`https://everyayah.com/data/${HIFZ_RECITERS[0][1]}/${pad3(s)}${pad3(a)}.mp3`,custom:true}:null;
  const L=track&&reg([track]);
  after(()=>{
    const form=$("#uq-tadabbur-form");
    const sel=form.elements.s,ay=form.elements.a;
    sel.onchange=()=>{ay.max=META.verses[+sel.value-1];ay.value=1;};
    form.onsubmit=e=>{e.preventDefault();const [su,av]=verseSelection(sel.value,ay.value);location.hash=`#/tadabbur?s=${su}&a=${av}`;};
  });
  const nav=(su,av)=>`#/tadabbur?s=${su}&a=${av}`;
  return `<form id="uq-tadabbur-form" class="personal-form daily-setup"><div class="personal-range"><label>السورة<select name="s">${META.chapters.map((n,i)=>`<option value="${i+1}" ${i+1===s?"selected":""}>${esc(n)}</option>`).join("")}</select></label><label>الآية<input name="a" type="number" min="1" max="${META.verses[s-1]}" value="${a}" required></label></div><button class="btn" type="submit">اعرض الآية</button></form>
    ${row?`<section class="shero uq104-verse"><p>سورة ${esc(META.chapters[s-1])} · الآية ${n2a(a)}</p><blockquote>﴿${esc(row[3].replace(/^\uFEFF/,""))}﴾</blockquote><div class="btn-row"><button class="btn" data-play="${L}:0">${ic("play")} استمع للآية</button><a class="chip" href="#/mushaf/${row[2]}?ayah=${s}:${a}&riwaya=hafs">في المصحف</a><button class="chip" data-act="shareStudy" data-s="${s}" data-a="${a}">${ic("share")} بطاقة الآية</button></div></section>
    <article class="uq104-study"><h2>معنى الآية · التفسير الميسّر</h2><p>${esc(explain||"التفسير غير متاح الآن؛ أعد فتحه بالإنترنت.")}</p><button class="chip" data-act="studyMore" data-s="${s}" data-a="${a}">تفسير الجلالين · شرح إضافي</button><div id="uq-study-more"></div><button class="chip" data-act="studyNote" data-page="${row[2]}">أضف ملاحظة لدفتر تدبّري</button></article>`:'<p class="note">تعذّر جلب نص الآية حالياً. اتصل بالإنترنت وحاول مرة أخرى.</p>'}
    <div class="btn-row">${a>1?`<a class="btn ghost" href="${nav(s,a-1)}">الآية السابقة</a>`:s>1?`<a class="btn ghost" href="${nav(s-1,META.verses[s-2])}">الآية السابقة</a>`:""}${a<META.verses[s-1]?`<a class="btn" href="${nav(s,a+1)}">الآية التالية</a>`:s<114?`<a class="btn" href="${nav(s+1,1)}">الآية التالية</a>`:""}</div>`;
}
let voiceSession=null, voiceTimer106=0, nativeVoice106=false, voiceInput106=null;
function voiceStatus106(msg,active=false){
  const el=$("#uq106-voice-status");if(el)el.textContent=msg;
  $("#uq-voice-search")?.setAttribute("aria-pressed",String(active));
}
function cancelVoice106(){
  clearTimeout(voiceTimer106);nativeVoice106=false;voiceInput106=null;
  const rec=voiceSession;voiceSession=null;try{rec?.abort();}catch{}
}
function voiceResult(value){
  if(!location.hash.startsWith("#/search")||!voiceInput106?.isConnected||$("#q")!==voiceInput106)return;
  const text=String(value||"").trim().slice(0,160);
  if(!text){voiceStatus106("لم يصل نص واضح. جرّب ثانية أو ميكروفون لوحة المفاتيح.");return;}
  voiceInput106.value=text;voiceInput106.dispatchEvent(new Event("uq-voice-final",{bubbles:true}));
  voiceStatus106("سمعت: "+text);
}
window.__uqVoiceResult=(value,error)=>{
  if(!nativeVoice106)return;
  nativeVoice106=false;clearTimeout(voiceTimer106);
  if(error)voiceStatus106("لم يكتمل التعرف على الصوت. جرّب مرة أخرى أو استخدم ميكروفون لوحة المفاتيح.");
  else voiceResult(value);
  voiceInput106=null;
};
function voiceSearch(){
  const input=$("#q");if(!input)return;
  if(voiceSession||nativeVoice106){cancelVoice106();voiceStatus106("تم إيقاف البحث الصوتي.");return;}
  voiceInput106=input;
  if(navigator.onLine===false){voiceStatus106("التعرف الصوتي قد يحتاج الإنترنت. يمكنك البحث كتابةً بدون نت.");return;}
  if(NATIVE?.voiceSearchSupported?.()){
    try{nativeVoice106=true;voiceStatus106("جارٍ الاستماع عبر خدمة التعرف على الصوت…",true);
      const accepted=window.prompt("uq-voice:search","");
      if(accepted==="ok"){voiceTimer106=setTimeout(()=>{nativeVoice106=false;voiceInput106=null;voiceStatus106("لم تصل نتيجة. جرّب ميكروفون لوحة المفاتيح.");},45000);return;}
    }catch{}nativeVoice106=false;
  }
  const Recognition=window.SpeechRecognition||window.webkitSpeechRecognition;
  if(!Recognition){voiceStatus106("المتصفح لا يدعم البحث الصوتي هنا. اضغط الميكروفون في لوحة المفاتيح وأملِ النص.");return;}
  try{
    const rec=new Recognition();voiceSession=rec;rec.lang="ar-EG";rec.interimResults=true;rec.maxAlternatives=3;rec.continuous=false;
    let heard="",finalText="",failure="";
    voiceStatus106("بانتظار الميكروفون…",true);
    rec.onstart=()=>{if(voiceSession===rec)voiceStatus106("اتكلم الآن باسم القارئ أو السورة…",true);};
    rec.onresult=e=>{
      if(voiceSession!==rec)return;
      heard=Array.from(e.results||[]).map(r=>r[0]?.transcript||"").join(" ").trim();
      finalText=Array.from(e.results||[]).filter(r=>r.isFinal).map(r=>r[0]?.transcript||"").join(" ").trim();
      if(heard)voiceStatus106("سمعت: "+heard,true);
      // Some iOS speech implementations deliver a final result but delay or omit onend.
      if(finalText){voiceResult(finalText);voiceSession=null;clearTimeout(voiceTimer106);voiceInput106=null;try{rec.stop();}catch{}}
    };
    rec.onnomatch=()=>{failure="لم أتعرف على الكلمات. كرّر اسم القارئ أو السورة.";};
    rec.onerror=e=>{failure=({"not-allowed":"اسمح للمتصفح باستخدام الميكروفون.","service-not-allowed":"خدمة البحث الصوتي غير متاحة لهذا المتصفح.","audio-capture":"تعذر الوصول إلى الميكروفون.","network":"تعذر الاتصال بخدمة التعرف الصوتي.","no-speech":"لم يُسمع كلام واضح."})[e.error]||"تعذر التعرف على الصوت.";};
    rec.onend=()=>{if(voiceSession!==rec)return;voiceSession=null;clearTimeout(voiceTimer106);
      if(finalText||(!failure&&heard))voiceResult(finalText||heard);
      else voiceStatus106((failure||"لم يصل نص واضح.")+" يمكنك استخدام ميكروفون لوحة المفاتيح.");
      voiceInput106=null;};
    rec.start();
    if(voiceSession!==rec)return;
    voiceTimer106=setTimeout(()=>{if(voiceSession!==rec)return;try{rec.stop();}catch{};setTimeout(()=>{if(voiceSession===rec){cancelVoice106();voiceStatus106("انتهت مهلة الاستماع. جرّب مرة أخرى.");}},1200);},15000);
  }catch{cancelVoice106();voiceStatus106("تعذر تشغيل البحث الصوتي. استخدم ميكروفون لوحة المفاتيح.");}
}
function shareTrackParams(t){
  const qs=new URLSearchParams();
  if(t.recId&&t.rid&&t.ch)qs.set("r",[t.rid,t.recId,t.ch].join("."));
  else if(/^https?:/.test(t.u)){qs.set("u",t.u);qs.set("title",t.t||"استمع");if(t.s)qs.set("reader",t.s);if(t.live)qs.set("live","1");}else return null;
  return qs;
}
let clipBound=null;
function shareClip(t){
  const qs=shareTrackParams(t);
  if(!qs||t.live||t.adhan||!Number.isFinite(A.duration)||A.duration<2||P.source!==t)return toast("شغّل تلاوة محددة أولاً لتحديد المقطع.");
  const duration=Math.floor(A.duration),start=Math.max(0,Math.min(duration-1,Math.floor(A.currentTime)));
  personalDialog("مشاركة مقطع تلاوة",`<p class="note">حدد بداية ونهاية المقطع بالثواني (حتى دقيقتين). تُنشأ بطاقة ملكية ورابط يشغّل المقطع المحدد.</p><div class="personal-range"><label>البداية<input name="start" type="number" min="0" max="${duration-1}" value="${start}" required></label><label>النهاية<input name="end" type="number" min="1" max="${duration}" value="${Math.min(duration,start+30)}" required></label></div>`,"أنشئ البطاقة",(v)=>{
    const from=Number(v.get("start")),to=Number(v.get("end"));if(!Number.isInteger(from)||!Number.isInteger(to)||from<0||to>duration||to<=from||to-from>120){toast("اختر مدة صحيحة لا تزيد على 120 ثانية");return false;}
    qs.set("at",String(from));qs.set("end",String(to));const hash="#/listen?"+qs;
    setTimeout(()=>window.UQ_ROYAL?.openCardModal({quote:true,text:t.t,cite:`${t.s||"ألترا قرآن"} · ${fmtTime(from)}–${fmtTime(to)}`,linkHash:hash,linkTitle:t.t}),0);
  });
}
function checkClip(){if(clipBound&&P.load===clipBound.load&&P.source===cur()&&A.currentTime>=clipBound.end){clipBound=null;A.pause();toast("انتهى المقطع المشترك");}}
function wardWidget(){
  if(!NATIVE?.setWidgetWard)return;
  const p=S.dailyKhatma,day=calendarDay(),tomorrow=new Date();tomorrow.setHours(24,0,0,0);
  const label=!p?"افتح وردك اليومي":p.next>604?"أتممت خطة الورد":p.due>day?"تمّ ورد اليوم ✓":`ورد اليوم: ص ${n2a(p.next)}–${n2a(Math.min(604,p.next+p.pace-1))}`;
  try{NATIVE.setWidgetWard(label,tomorrow.getTime());}catch{}
}
/* Range resume only when the source supplies a strong ETag and verifiable byte range.
   Incomplete chunks have a separate index; the authoritative audio index is committed last. */
const RESUME_CACHE="uq-audio-partial-v1";
async function forgetPartial(key,part,remove=true){
  const partial=await caches.open(RESUME_CACHE);
  if(!part){try{part=await(await partial.match(key))?.json();}catch{}}
  if(remove&&part&&/^[a-z0-9-]+$/.test(part.id)&&Number.isSafeInteger(part.count)&&part.count>=0&&part.count<=10000){
    const c=await caches.open(UQAudio.CHUNKS);
    for(let i=0;i<part.count;i++)await c.delete(UQAudio.chunkURL(part.id,i)).catch(()=>{});
  }
  await partial.delete(key).catch(()=>{});
}
async function clearPartialSafely(key){
  if(!navigator.locks?.request||!("caches" in window))return;
  try{await navigator.locks.request("uq-download:"+key,{ifAvailable:true},async lock=>{
    if(!lock)return; // Another tab owns this download; do not touch its bytes.
    const partial=await caches.open(RESUME_CACHE);
    let p=null;try{p=await(await partial.match(key))?.json();}catch{}
    const index=await caches.open(AUDIO_INDEX);let complete=null;
    try{complete=await(await index.match(key))?.json();}catch{}
    await forgetPartial(key,p,!p||!UQAudio.valid(complete)||complete.chunkId!==p.id);
  });}catch{}
}
async function resumableDownload(key,track,progress,signal){
  const fallback=async()=>UQAudio.write(key,track,await fetch(key,{mode:"cors",signal}),progress,signal);
  // The existing writer remains the safe fallback for browsers without cross-tab locking.
  if(!navigator.locks?.request)return fallback();
  return navigator.locks.request("uq-download:"+key,{signal},async()=>{
    const partial=await caches.open(RESUME_CACHE),cache=await caches.open(UQAudio.CHUNKS),index=await caches.open(AUDIO_INDEX),B=UQAudio.CHUNK_SIZE;
    const already=await(await index.match(key))?.json().catch(()=>null);
    if(UQAudio.valid(already)){
      let complete=await UQAudio.verify(already);
      if(complete){await forgetPartial(key,null,false);return already;}
    }
    let p=null;try{p=await(await partial.match(key))?.json();}catch{}
    const usable=p&&/^[a-z0-9-]+$/.test(p.id)&&Number.isInteger(p.count)&&p.count>0&&p.count<=10000&&Number.isSafeInteger(p.total)&&p.total<=10000*B&&p.count*B<p.total&&/^"[^"]+"$/.test(p.etag)&&!p.encoding;
    if(usable){for(let i=0;i<p.count;i++){
      const part=await cache.match(UQAudio.chunkURL(p.id,i)),bytes=part&&new Uint8Array(await part.arrayBuffer());
      if(!bytes||bytes.length!==B||(p.hashes?.[i]&&await UQAudio.digest(bytes)!==p.hashes[i])){await forgetPartial(key,p);p=null;break;}
    }}
    else if(p){await forgetPartial(key,p);p=null;}
    let response;
    if(p){const offset=p.count*B;try{response=await fetch(key,{mode:"cors",headers:{Range:`bytes=${offset}-`,"If-Range":p.etag},signal});}catch(e){if(signal.aborted||navigator.onLine===false)throw e;response=null;}
      const range=response?.headers.get("Content-Range"),m=/^bytes (\d+)-(\d+)\/(\d+)$/.exec(range||"");
      if(!(response?.status===206&&m&&+m[1]===offset&&+m[2]===p.total-1&&+m[3]===p.total&&response.headers.get("ETag")===p.etag&&!response.headers.get("Content-Encoding"))){
        if(response?.status!==200){response?.body?.cancel().catch(()=>{});response=null;}
        await forgetPartial(key,p);p=null;
      }
    }
    if(!response)response=await fetch(key,{mode:"cors",signal});
    if(!p){
      const total=Number(response.headers.get("Content-Length")),etag=response.headers.get("ETag"),mime=response.headers.get("Content-Type")||"audio/mpeg",encoding=response.headers.get("Content-Encoding");
      if(!response.ok||response.status!==200||!response.body||!Number.isSafeInteger(total)||total<=B||total>10000*B||!/^"[^"]+"$/.test(etag||"")||encoding||/^(text\/|application\/(json|xml|xhtml))/i.test(mime))
        return UQAudio.write(key,track,response,progress,signal);
      p={id:Date.now().toString(36)+"-"+(crypto.randomUUID?.()||Math.random().toString(36).slice(2)),count:0,total,etag,mime,hashes:[]};
    }
    const reader=response.body.getReader();let used=0,total=p.count*B,buffer=new Uint8Array(B),last=0;
    const check=()=>{if(signal.aborted)throw new DOMException("download interrupted","AbortError");};
    const checkpoint=async(final=false)=>{
      check();if(!used)return;
      const part=buffer.slice(0,used);await cache.put(UQAudio.chunkURL(p.id,p.count),new Response(part));(p.hashes||=[])[p.count]=await UQAudio.digest(part);p.count++;
      if(!final&&total<p.total)await partial.put(key,UQAudio.metadata(p));
      used=0;buffer=new Uint8Array(B);
    };
    try{
      progress(total,p.total);
      while(true){check();const {done,value}=await reader.read();if(done)break;if(!value?.length)continue;
        for(let i=0;i<value.length;){const n=Math.min(B-used,value.length-i);buffer.set(value.subarray(i,i+n),used);used+=n;i+=n;total+=n;if(total>p.total)throw Error("range overflow");if(used===B)await checkpoint();}
        if(Date.now()-last>500){last=Date.now();progress(total,p.total);}
      }
      check();if(total!==p.total)throw Error("incomplete range");if(used)await checkpoint(true);
      const saved={...track,u:key,size:total,at:Date.now(),mime:p.mime,storage:"chunks-v1",chunkId:p.id,chunkCount:p.count,hashes:p.hashes};
      if(!UQAudio.valid(saved))throw Error("invalid final recording");
      await index.put(key,UQAudio.metadata(saved));await forgetPartial(key,p,false);progress(total,total);return saved;
    }catch(e){await reader.cancel().catch(()=>{});if(!p.count)await forgetPartial(key,p);throw e;}finally{reader.releaseLock();}
  });
}

/* V105 — local study tools and reliability. Existing stored data is never reset. */
function downloadPrefsHTML105(){
  const p=downloadPrefs(), after=Number(p.after)>Date.now()?new Date(p.after-60000*new Date(p.after).getTimezoneOffset()).toISOString().slice(0,16):"";
  return '<section class="uq105-panel"><h2>خيارات التحميل الذكي</h2><label><input id="uq105-wifi" type="checkbox" '+(p.wifi?"checked":"")+'> Wi-Fi فقط (إذا أمكن التحقق من نوع الاتصال)</label><label><input id="uq105-pause" type="checkbox" '+(p.paused?"checked":"")+'> أوقف بدء التحميلات الجديدة مؤقتاً</label><label>تأجيل بدء التحميل<input id="uq105-after" type="datetime-local" value="'+esc(after)+'"></label><div class="btn-row"><button class="chip" id="uq105-clear-date">بدون تأجيل</button></div><p class="note" id="uq105-download-hold" aria-live="polite"></p><p class="note">المتصفح يحتاج أن يكون مفتوحاً عند الموعد. التحميلات التي سلّمت بالفعل لنظام أندرويد يديرها النظام؛ يمكنك إلغاء التحميل غير المكتمل من القائمة. إذا لم يعرف المتصفح نوع الاتصال، يتوقف وضع Wi-Fi احتياطياً.</p></section>';
}
function bindDownloadPrefs105(){
  const p=downloadPrefs(),wifi=$("#uq105-wifi"),pause=$("#uq105-pause"),date=$("#uq105-after");
  if(!wifi||!pause||!date)return;
  const apply=()=>{
    const t=date.value?new Date(date.value).getTime():0;
    p.wifi=wifi.checked;p.paused=pause.checked;p.after=Number.isFinite(t)&&t>Date.now()?t:0;save(true);
    if(downloadHold())for(const j of offlineJobs.values())if(!j.native&&j.state==="active"){j.userHold=true;j.controller?.abort();}
    scheduleDownloadWake();updateDownloadUI();runWebDownloads();
  };
  wifi.onchange=pause.onchange=date.onchange=apply;
  $("#uq105-clear-date").onclick=()=>{date.value="";apply();};updateDownloadUI();
}
async function verifySaved105(report){
  await refreshOfflineTracks(true);
  const entries=[...offlineTracks.values()];let good=0,bad=0,unknown=0;
  for(const t of entries){
    if(t.nativeId){const result=nativeOffline("verify",t.u);if(result===true)good++;else if(result===false)bad++;else unknown++;}
    else if(UQAudio.valid(t)){try{if(await UQAudio.verify(t))good++;else bad++;}catch{unknown++;}}
    else {
      try{const res=await (await caches.open(AUDIO_CACHE)).match(t.u);if(!res){bad++;continue;}const len=Number(res.headers.get("Content-Length"));if(!len){unknown++;continue;}
        let count=0;const reader=res.body?.getReader();if(!reader){unknown++;continue;}try{while(true){const {done,value}=await reader.read();if(done)break;count+=value.byteLength;}}finally{reader.releaseLock();}
        if(count===len)good++;else bad++;
      }catch{unknown++;}
    }
    report(good,bad,unknown,entries.length);
    await new Promise(r=>setTimeout(r,0));
  }
  // A scan can flag incomplete indexed audio even if it is no longer shown as saved.
  const damaged=[...offlineJobs.values()].filter(j=>j.state==="failed"&&j.error?.includes("غير مكتمل")).length;
  return {good,bad,unknown,damaged,total:entries.length};
}
function health105(){
  setTop("صحة التطبيق");
  after(()=>{
    const bind=(id,k)=>{$(id).checked=!!S[k];$(id).onchange=e=>{S[k]=e.target.checked;save(true);};};
    bind("#uq105-lite","lowData");bind("#uq105-alts","autoAlternative");
    const report=$("#uq105-health-result");
    const storage=$("#uq106-storage-details");
    if(storage)navigator.storage?.estimate?.().then(x=>{if(storage.isConnected&&Number.isFinite(x.quota)&&Number.isFinite(x.usage))storage.textContent="مساحة الموقع: "+sizeText(x.usage)+" مستخدمة · "+sizeText(Math.max(0,x.quota-x.usage))+" متاحة تقريباً.";}).catch(()=>{});
    if(saveFailure106)report.textContent="تعذر حفظ بعض الإعدادات الجديدة. خذ نسخة احتياطية.";
    const update=$("#uq106-update-state");
    if(update&&navigator.serviceWorker)navigator.serviceWorker.getRegistration().then(reg=>{if(update.isConnected)update.textContent=reg?.waiting?"تحديث جاهز. أغلق كل نوافذ التطبيق وافتحه بعد انتهاء التحميلات.":"الإصدار الحالي V110 · التحديثات تُطبّق عند إغلاق النوافذ القديمة.";}).catch(()=>{});
    $("#uq105-check").onclick=async()=>{
      const btn=$("#uq105-check");btn.disabled=true;report.textContent="جاري فحص فهرس الملفات ثم محتواها…";
      try{const result=await verifySaved105((ok,bad,unknown,total)=>{report.textContent="فُحص "+n2a(ok+bad+unknown)+" / "+n2a(total);});
        if(report.isConnected)report.textContent="سليمة بالحجم/البصمة المتاحة: "+n2a(result.good)+" · ناقصة: "+n2a(result.bad+result.damaged)+" · تعذّر التحقق الكامل: "+n2a(result.unknown)+". لم يُحذف أي ملف.";
      }catch{report.textContent="تعذر إكمال الفحص. لم يُحذف أي ملف.";}finally{btn.disabled=false;}
    };
    $("#uq105-storage").onclick=async()=>{
      try{const ok=await navigator.storage?.persist?.();report.textContent=ok?"المتصفح وافق على طلب التخزين المستمر.":"المتصفح لم يمنح الحماية الإضافية؛ احتفظ بنسخة احتياطية من بياناتك.";}catch{report.textContent="هذا المتصفح لا يدعم الطلب.";}
    };
    $("#uq105-refresh").onclick=async()=>{
      try{await refreshOfflineTracks(true);await prepareOfflineWorker();const reg=await navigator.serviceWorker?.getRegistration();await reg?.update();report.textContent="تم تجديد الفهرس وطلب تحديث التطبيق. افتحه مجدداً عند انتهاء التحميلات. لم تُمسح البيانات.";}catch{report.textContent="تعذر طلب التحديث الآن. البيانات لم تتغير.";}
    };
    $("#uq105-report").onclick=()=>{
      const data="UltraQuran Web V110 • "+(NATIVE?"Android "+String(NATIVE.version?.()||""):"Web")+" • "+(navigator.onLine?"online":"offline")+" • saved="+offlineTracks.size;
      const url="https://github.com/K3bOra/UltraQuran/issues/new?title="+encodeURIComponent("مشكلة في ألترا قرآن")+"&body="+encodeURIComponent(data+"\n\nوصف المشكلة:\n");
      const a=document.createElement("a");a.href=url;a.target="_blank";a.rel="noopener";a.click();
    };
  });
  return '<section class="uq105-panel"><h2>حماية البيانات</h2><p id="uq106-storage-details" class="note">مساحة التخزين تختلف حسب الجهاز.</p><p id="uq106-update-state" class="note">إصدار الويب V126</p><p class="note">فحص غير تدميري. لا حذف للملفات ولا إعادة ضبط ولا مسح للكاش.</p><div class="btn-row"><button class="btn" id="uq105-check">فحص المحفوظات</button><button class="chip" id="uq105-refresh">تجديد الفهرس والتحديث</button><button class="chip" id="uq105-storage">طلب حماية التخزين</button><a class="chip" href="#/saved/backup">النسخ الاحتياطي</a></div><p id="uq105-health-result" role="status" aria-live="polite" class="note"></p></section><section class="uq105-panel"><h2>الأداء والتشغيل</h2><label><input type="checkbox" id="uq105-lite"> توفير البيانات (إيقاف استكشاف المدد الخلفي)</label><label><input type="checkbox" id="uq105-alts"> جرّب مصدر تلاوة بديل مطابق للقارئ والرواية والنوع تلقائياً</label><p class="note">التسجيل البديل يبدأ من أول السورة لأن التوقيت قد يختلف. لا يتم استبدال التسجيلات النادرة أو كارت المرحوم.</p><button class="chip" id="uq105-report">الإبلاغ عن مشكلة عبر GitHub</button><p class="note">لا يرسل تقريراً تلقائياً ولا يشارك محفوظاتك أو موقعك.</p></section>';
}
const PACKS105={
  quran:{title:"نص القرآن (حفص)",files:["data/quran.json"]},
  tafsir:{title:"التفسير الميسّر",files:Array.from({length:31},(_,i)=>"data/tafsir/"+i+".json")},
  adhkar:{title:"فهرس الأذكار",files:["data/lib/8.json"]},
  hadith:{title:"فهرس البحث في الأحاديث",files:["data/hadith-index.json","data/lib/34.json"]}
};
let packing105=false,packAbort105=null;
function validatePack105(path,j){
  if(path==="data/quran.json")return Array.isArray(j)&&j.length===6236&&j.every(r=>Array.isArray(r)&&Number.isInteger(r[0])&&r[0]>=1&&r[0]<=114&&typeof r[3]==="string");
  if(path.includes("/tafsir/"))return j&&typeof j==="object"&&Object.keys(j).length>0&&Object.values(j).every(x=>Array.isArray(x)&&x.length);
  if(path==="data/hadith-index.json")return Array.isArray(j)&&j.length>0;
  return j&&typeof j==="object"&&!Array.isArray(j);
}
async function packCount105(pack){
  if(!window.caches)return 0;const c=await caches.open("uq-data");let n=0;for(const f of pack.files)if(await c.match(new URL(f,location.href).href))n++;return n;
}
async function loadPack105(key,report){
  if(packing105)return;const pack=PACKS105[key];if(!pack||!window.caches)return;
  if(downloadHold()){report.textContent=downloadHold();return;}
  packing105=true;const c=await caches.open("uq-data"),ctrl=packAbort105=new AbortController();
  let n=0,fails=0;
  try{for(const path of pack.files){
    if(ctrl.signal.aborted||downloadHold())break;
    try{
      const u=new URL(path,location.href).href,hit=await c.match(u);
      let valid=false;if(hit){try{valid=validatePack105(path,await hit.json());}catch{}}
      if(!valid){
        const timeout=setTimeout(()=>ctrl.abort(),20000);
        try{const res=await fetch(u,{signal:ctrl.signal,cache:"no-cache"});if(!res.ok||!validatePack105(path,await res.clone().json()))throw Error("invalid pack");
          await c.put(u,res);
        }finally{clearTimeout(timeout);}
      }n++;
    }catch{fails++;}
    report.textContent=n2a(n)+" / "+n2a(pack.files.length)+" محفوظة، "+n2a(fails)+" تعذّر تحميلها";
  }
  }finally{packing105=false;packAbort105=null;report.textContent=n===pack.files.length?"الحزمة جاهزة ✓":n2a(n)+" / "+n2a(pack.files.length)+" · أعد المحاولة لاستكمال الباقي";}
}
function packs105(){
  setTop("مكتبة بدون نت");
  after(()=>{for(const [key,pack] of Object.entries(PACKS105)){
    const status=$("#uq105-pack-"+key);packCount105(pack).then(n=>{if(status.isConnected&&!packing105)status.textContent=n2a(n)+" / "+n2a(pack.files.length)+" محفوظة";}).catch(()=>{});
    $("#uq105-load-"+key).onclick=()=>loadPack105(key,status).catch(()=>{status.textContent="تعذر تجهيز الحزمة";});
  }$("#uq105-stop-packs").onclick=()=>packAbort105?.abort();});
  return '<section class="uq105-panel"><h2>تنزيل النصوص والفهارس</h2><p class="note">الحزم تستخدم نفس مصادر القرآن الموجودة بالمشروع. الأذكار والأحاديث هنا فهارس ونصوص متاحة، لا تتضمن جميع المجلدات الفرعية أو الصوت. المصحف المصوّر منفصل.</p>'+Object.entries(PACKS105).map(([key,p])=>'<div class="setting"><span class="grow"><b>'+p.title+'</b><small id="uq105-pack-'+key+'">جاري التحقق…</small></span><button class="chip" id="uq105-load-'+key+'">حفظ الحزمة</button></div>').join("")+'<div class="btn-row"><button class="chip" id="uq105-stop-packs">إيقاف تحميل الحزمة</button><a class="chip" href="#/mushaf">تحميل صفحات المصحف</a></div></section>';
}
const TOPICS105=[
  ["الصبر",[[2,153],[2,155],[2,156],[2,157],[39,10]]],
  ["الرحمة",[[7,156],[39,53],[21,107],[6,54]]],
  ["الرزق",[[65,2],[65,3],[51,58],[29,60]]],
  ["التوبة",[[39,53],[66,8],[25,70],[4,110]]],
  ["بر الوالدين",[[17,23],[17,24],[31,14],[46,15]]],
  ["الدعاء",[[2,186],[40,60],[3,8],[21,87]]],
  ["الطمأنينة",[[13,28],[48,4],[94,5],[94,6]]],
  ["الشكر",[[14,7],[2,152],[31,12],[27,19]]]
];
function topics105(parts){
  setTop("البحث بالموضوع");
  const active=parts.length?TOPICS105[Number(parts[0])]:null;
  return '<section class="uq105-panel"><h2>موضوعات قرآنية</h2><p class="note">اختيارات دلالية محدودة، لا تمثل حصراً لكل الآيات. النص والتفسير من قسم التدبر المعتمد داخل التطبيق.</p><div class="chips">'+TOPICS105.map(([title],i)=>'<a class="chip" href="#/topics/'+i+'" aria-pressed="'+(active===TOPICS105[i])+'">'+title+'</a>').join("")+'</div></section>'+(active?'<section class="uq105-panel"><h2>'+active[0]+'</h2>'+active[1].map(([s,a])=>'<a class="setting" href="#/tadabbur?s='+s+'&amp;a='+a+'"><span class="grow">سورة '+esc(META.chapters[s-1])+' · الآية '+n2a(a)+'</span>'+ic("chev")+'</a>').join("")+'<a class="btn ghost" href="#/search?q='+encodeURIComponent(active[0])+'">ابحث في مكتبة الأحاديث</a></section>':'');
}
let statWall105=0,statSave105=0;
function statDay105(day=calendarDay()){
  if(!S.activity105||typeof S.activity105!=="object")S.activity105={};
  const data=S.activity105;
  for(const k of Object.keys(data))if(+k<day-366||+k>day)delete data[k];
  return data[day]||=( {seconds:0,pages:[]} );
}
function listenTick105(now){
  const t=cur(),last=statWall105;statWall105=now;
  if(!last||A.paused||A.seeking||A.readyState<2||!t||t.adhan||t.live||P.source!==t||now-last>4000)return;
  const stat=statDay105();stat.seconds=Math.min(86400,(+stat.seconds||0)+(now-last)/1000);
  if(now-statSave105>15000){statSave105=now;save();}
}
function stats105(parts){
  setTop("إحصائياتي");
  const period=parts[0]==="30"?30:7,day=calendarDay(),rows=Array.from({length:period},(_,i)=>S.activity105?.[day-i]||{seconds:0,pages:[]});
  const secs=rows.reduce((a,b)=>a+(+b.seconds||0),0),pages=rows.reduce((a,b)=>a+(b.pages?.length||0),0),days=rows.filter(x=>x.pages?.length||x.seconds>=10).length;
  return '<section class="uq105-panel"><div class="chips"><a class="chip" href="#/stats" aria-pressed="'+(period===7)+'">آخر ٧ أيام</a><a class="chip" href="#/stats/30" aria-pressed="'+(period===30)+'">آخر ٣٠ يوماً</a></div><div class="uq105-metrics"><div><b>'+n2a(Math.floor(secs/60))+'</b><small>دقيقة استماع</small></div><div><b>'+n2a(pages)+'</b><small>صفحات تم عرضها</small></div><div><b>'+n2a(days)+'</b><small>أيام نشاط</small></div></div><p class="note">يبدأ القياس من هذا الإصدار. الصفحة تُحتسب بعد نحو ٣٠ ثانية من عرضها، والاستماع من وقت التشغيل الفعلي فقط؛ ليس مقياساً للعبادة أو الأجر. البيانات محلية على جهازك.</p></section>'+khatmaStreakHTML();
}
function myRadio105(){
  setTop("إذاعتي الشخصية");
  const sources=[{name:"المفضلة",tracks:S.fav||[]},...personalLists().map(l=>({name:l.name,tracks:l.tracks})),{name:"المحفوظات",tracks:[...offlineTracks.values()]}];
  const playable=sources.map(x=>({...x,tracks:x.tracks.filter(t=>audioKey(t)&&!t.live&&!t.v)})).filter(x=>x.tracks.length);
  after(()=>{$$("#uq105-radio-sources button").forEach(b=>b.onclick=()=>{let q=playable[+b.dataset.index]?.tracks.slice()||[];if($("#uq105-offline-radio").checked)q=q.filter(t=>offlineTracks.has(audioKey(t)));if(!q.length)return toast("لا توجد مقاطع جاهزة لهذا الاختيار");P.repeat=$("#uq105-radio-loop").checked?1:0;playList(q);});});
  return '<section class="uq105-panel"><h2>استماع متتابع من مكتبتك</h2><label><input type="checkbox" id="uq105-offline-radio" '+(navigator.onLine===false?"checked":"")+'> المحفوظ فقط</label><label><input type="checkbox" id="uq105-radio-loop" checked> إعادة القائمة عند انتهائها</label><div id="uq105-radio-sources">'+(playable.length?playable.map((x,i)=>'<div class="setting"><span class="grow"><b>'+esc(x.name)+'</b><small>'+n2a(x.tracks.length)+' مقطع</small></span><button class="chip" data-index="'+i+'">تشغيل</button></div>').join(""):'<p class="note">أضف تلاوات للمفضلة أو كوّن قائمة استماع أولاً.</p>')+'</div><a class="chip" href="#/saved/playlists">قوائم الاستماع</a></section>';
}
let practiceRecorder105=null,practiceStream105=null,practiceTimer105=0,practiceURL105="",practiceGeneration105=0;
function stopPractice105(clear=false){
  if(clear)practiceGeneration105++;
  clearTimeout(practiceTimer105);try{if(practiceRecorder105?.state==="recording")practiceRecorder105.stop();}catch{}
  practiceStream105?.getTracks().forEach(t=>t.stop());practiceStream105=null;
  if(!location.hash.startsWith("#/practice")||clear){practiceGeneration105++;if(practiceURL105)URL.revokeObjectURL(practiceURL105);practiceURL105="";}
}
window.addEventListener("pagehide",()=>{stopPractice105(true);save(true);});
document.addEventListener("visibilitychange",()=>{if(document.hidden&&practiceRecorder105?.state==="recording")stopPractice105();});
function practice105(){
  setTop("التسميع الذاتي");
  after(()=>{
    const start=$("#uq105-record"),stop=$("#uq105-stop-record"),status=$("#uq105-record-status"),player=$("#uq105-record-player"),remove=$("#uq105-record-delete");
    start.onclick=async()=>{
      if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder){status.textContent="التسجيل غير مدعوم في هذا المتصفح أو الإصدار. جرّب المتصفح الآمن.";return;}
      stopPractice105(true);const token=++practiceGeneration105;start.disabled=true;player.hidden=true;remove.hidden=true;player.removeAttribute("src");
      A.pause();stopDedication();
      try{const stream=await navigator.mediaDevices.getUserMedia({audio:true});if(token!==practiceGeneration105||!start.isConnected){stream.getTracks().forEach(t=>t.stop());return;}
        practiceStream105=stream;const rec=new MediaRecorder(stream);practiceRecorder105=rec;const chunks=[];
        rec.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};
        rec.onstop=()=>{stream.getTracks().forEach(t=>t.stop());if(token!==practiceGeneration105||!start.isConnected)return;
          start.disabled=false;stop.disabled=true;
          if(!chunks.length){status.textContent="لم يتم تسجيل صوت";return;}practiceURL105=URL.createObjectURL(new Blob(chunks,{type:rec.mimeType}));player.src=practiceURL105;player.hidden=false;remove.hidden=false;status.textContent="استمع إلى تسجيلك وقارنه بالتلاوة. التسجيل محلي ومؤقت.";};
        rec.start(1000);status.textContent="جاري التسجيل – الحد الأقصى دقيقتان";stop.disabled=false;practiceTimer105=setTimeout(()=>stopPractice105(),120000);
      }catch{status.textContent="تعذر التسجيل. تحقق من إذن الميكروفون.";start.disabled=false;stopPractice105(true);}
    };
    stop.onclick=()=>stopPractice105();
    remove.onclick=()=>{stopPractice105(true);player.pause();player.removeAttribute("src");player.hidden=true;remove.hidden=true;status.textContent="تم حذف التسجيل المؤقت.";};
  });
  return '<section class="uq105-panel"><h2>سجّل تلاوتك واستمع إليها</h2><p class="note">لا يتم رفع صوتك أو تقييم التجويد آلياً. التسجيل مؤقت في ذاكرة الجهاز حتى مغادرة الصفحة؛ الحد الأقصى دقيقتان.</p><div class="btn-row"><button class="btn" id="uq105-record">ابدأ التسجيل</button><button class="chip" id="uq105-stop-record" disabled>إنهاء</button><button class="chip" id="uq105-record-delete" hidden>حذف التسجيل</button></div><p id="uq105-record-status" role="status" class="note"></p><audio id="uq105-record-player" controls hidden></audio><a class="chip" href="#/hifz">الرجوع إلى برنامج الحفظ</a></section>';
}

(async function boot(){
  applySenior();
  // Saved files do not depend on any network catalogue.
  if(history.state?.sheet||history.state?.video){try{history.replaceState(null,"");}catch{}}
  if(NATIVE_OFFLINE){setTimeout(pollNativeDownloads,location.hash.startsWith("#/saved")?0:450);document.addEventListener("visibilitychange",pollNativeDownloads);}
  const offlineTask=new Promise(resolve=>setTimeout(resolve,150)).then(()=>refreshOfflineTracks(true)).then(()=>{updateDownloadUI();if($("#saved-audio"))redrawSavedAudio();prepareOfflineWorker().finally(runWebDownloads);}).catch(console.warn);
  if(/^#\/saved(?:[/?]|$)/.test(location.hash))route();
  try{
    function embedded(id) {
      try { return JSON.parse(document.getElementById(id)?.textContent || "null"); } catch { return null; }
    }
    const meta=embedded("uq-meta"), reciters=embedded("uq-reciters"), extra=embedded("uq-extra");
    if (meta?.chapters?.length===114 && Array.isArray(reciters)) {
      META=meta;RECITERS=reciters;
    } else {
      [META,RECITERS]=await Promise.all([getJSON("data/meta.json",8000),getJSON("data/reciters.json",8000)]);
    }
    RECITERS.forEach(r=>{RIDX[r[0]]=r;});
    migrateShortAdhan();
    let initialExtra=extra;
    if (!initialExtra) { try { initialExtra=JSON.parse(localStorage.getItem("uq-catalog-extra")||"null"); } catch {} }
    if(initialExtra?.schema===1)mergeWebsiteContent(initialExtra);
    else {
      const refresh=()=>getJSON("data/enigma2-v1.json",5000).then(content=>{
        if(content?.schema!==1)return;
        try{localStorage.setItem("uq-catalog-extra",JSON.stringify(content));}catch{}
        mergeWebsiteContent(content);
      }).catch(()=>{});
      const directReader=/^#\/r\/(\d+)/.exec(location.hash);
      if(directReader&&!RIDX[+directReader[1]])await refresh();
      else setTimeout(refresh,750);
    }
    await route();
    setTimeout(()=>{if(navigator.onLine!==false)visitors();},1800);
  }catch(error){
    console.error(error);
    if(/^#\/saved(?:[/?]|$)/.test(location.hash)){if(!$("#saved-audio"))route();}
    else showStartupError();
  }
  await offlineTask;
  scheduleDownloadWake();
})().catch(error=>{console.error(error);if($("#uq-startup"))showStartupError();});

if ("serviceWorker" in navigator && window.isSecureContext) {
  navigator.serviceWorker.addEventListener("message", (event) => {
    const destination = event.data?.reminderRoute;
    if (typeof destination === "string" && /^#\/prayer(?:\/|$)/.test(destination)) location.hash = destination;
  });
  // Updates take effect on the next launch, not during browsing/listening/downloading.
  navigator.serviceWorker.addEventListener("controllerchange",prepareOfflineWorker);
}
})();

/* V124 — Royal Atelier motion controller; only observes existing visual state.
   No interception of events, no network, no storage, no timers, no frame loop. */
(() => {
  "use strict";
  const nav = document.getElementById("tabs"), view = document.getElementById("view");
  if (!nav || !view || nav.dataset.uqMotion === "yes" || !window.MutationObserver || !window.requestAnimationFrame) return;
  nav.dataset.uqMotion = "yes";
  const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const mobile = window.matchMedia("(max-width: 1023px)");
  const noMotion = () => motion.matches || document.body.classList.contains("uq-senior") || document.visibilityState === "hidden";
  const supportsTranslate = !!window.CSS?.supports?.("translate", "0 1px");
  const spring = "cubic-bezier(.16,1,.3,1)";
  const indicator = document.createElement("span");
  indicator.className = "uq-motion-indicator";
  indicator.setAttribute("aria-hidden", "true");
  indicator.hidden = true;
  nav.appendChild(indicator);
  const animations = new WeakMap();
  function animate(element, frames, options) {
    if (noMotion() || !element?.animate) return;
    try {
      animations.get(element)?.cancel();
      const effect = element.animate(frames, options);
      animations.set(element, effect);
    } catch { /* Native static surface is the fallback. */ }
  }
  function visible(element) {
    if (!element?.isConnected) return false;
    const r = element.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight;
  }
  let navFrame = 0, ready = false, current = null;
  function hideIndicator() {
    indicator.hidden = true;
    delete nav.dataset.uqIndicator;
    delete indicator.dataset.ready;
    ready = false;
    current = null;
  }
  function syncIndicator() {
    navFrame = 0;
    if (!mobile.matches || !visible(nav)) return hideIndicator();
    const active = nav.querySelector('a[aria-current="page"]');
    if (!active || !visible(active)) return hideIndicator();
    const a = active.getBoundingClientRect(), n = nav.getBoundingClientRect();
    const x = a.left - n.left - nav.clientLeft + nav.scrollLeft, y = a.top - n.top - nav.clientTop + nav.scrollTop;
    if (![x,y,a.width,a.height].every(Number.isFinite) || a.width < 1 || a.height < 1) return hideIndicator();
    const next = [x,y,a.width,a.height].map(v=>Math.round(v * 100)/100);
    if (current && next.every((v,i)=>Math.abs(v-current[i])<.15)) return;
    current = next;
    indicator.style.width = next[2]+"px";
    indicator.style.height = next[3]+"px";
    indicator.style.transform = 'translate3d('+next[0]+'px,'+next[1]+'px,0)';
    indicator.hidden = false;
    nav.dataset.uqIndicator = "on";
    if (!ready) {
      ready = true;
      // The first layout is immediate; subsequent active states glide.
      requestAnimationFrame(()=>{if(ready && !indicator.hidden) indicator.dataset.ready = "yes";});
    }
  }
  function queueNav() {if (!navFrame) navFrame = requestAnimationFrame(syncIndicator);}
  const navObserver = new MutationObserver(queueNav);
  navObserver.observe(nav, {subtree:true,attributes:true,attributeFilter:["aria-current"]});
  if (window.ResizeObserver) new ResizeObserver(queueNav).observe(nav);
  window.addEventListener("resize", queueNav, {passive:true});
  window.addEventListener("orientationchange", queueNav, {passive:true});
  motion.addEventListener?.("change",queueNav);
  document.fonts?.ready?.then(queueNav,()=>{});

  // Only bounded, initial viewport cards get an entrance. Mushaf, search, video,
  // long queues and all scrolling/re-rendered list rows stay untouched.
  const routeTargets = {
    home: [".uq-dedication-card",".royal-hero",".home .ppanel",".royal-listen",".royal-quick",".uq104-home-tool"],
    quran:[".sec-h",".gallery > a",".gallery > .person"],
    r:[".royal-v117-hero",".uq-lg-bio-teaser",".royal-v114-tabs"],
    prayer:[".pnext",".ppanel",".shero"],
    saved:[".personal-tabs",".shero",".personal-section",".personal-actions"],
    radio:[".shero",".radio-grid > li"],
    dedication:[".uq-dedication-page"],
    tools:[".shero",".tile",".uq104-tile"],
    lib:[".shero",".bead",".tile",".fcard"],
    index:[".shero",".mcard"],
    khatma:[".shero",".personal-section"],
    comfort:[".shero",".tile"]
  };
  const trackedNumbers = ".bead .cnt,#hcount,#pcount,#rmdC,#uq-dua-global-count";
  const numbers = new Map();
  const observeNumbers = new MutationObserver(records=>{
    const changed = new Set();
    for (const record of records) {
      let node = record.target.nodeType === 1 ? record.target : record.target.parentElement;
      while (node && !numbers.has(node)) node = node.parentElement;
      if (node) changed.add(node);
    }
    for (const el of changed) {
      const before = numbers.get(el), after = el.textContent;
      numbers.set(el, after);
      if (before === after || !visible(el) || noMotion() || el.classList.contains("is-pop") || !/[\d٠-٩]/.test(after)) continue;
      const timer = el.id === "hcount" || el.id === "pcount" || el.id === "rmdC";
      // The actual value is never replaced or split into spans. Only its presentation
      // rolls upward; countdowns get a restrained fade to remain readable.
      if (timer) {
        animate(el,[{opacity:.78},{opacity:1}],{duration:150,easing:spring});
      } else {
        const digitOnly = /^[\d٠-٩۰-۹.,٬\s]+$/.test(after);
        const frames = supportsTranslate && digitOnly ?
          [{opacity:.18,translate:"0 50%",clipPath:"inset(0 0 60% 0)"},
           {opacity:1,translate:"0 0",clipPath:"inset(0 0 0 0)"}] :
          [{opacity:.45},{opacity:1}];
        animate(el,frames,{duration:330,easing:spring});
      }
    }
  });
  function bindNumbers() {
    observeNumbers.disconnect();
    numbers.clear();
    for (const el of Array.from(view.querySelectorAll(trackedNumbers)).slice(0,18)) {
      numbers.set(el, el.textContent);
      observeNumbers.observe(el,{childList:true,characterData:true,subtree:true});
    }
  }
  let screenHash = null, viewFrame = 0;
  function syncView() {
    viewFrame = 0;
    bindNumbers();
    if (view.querySelector("#uq-startup") || !view.firstElementChild) return;
    const hash = location.hash || "#/";
    if (screenHash === hash) return;
    screenHash = hash;
    if (noMotion()) return;
    const candidates = routeTargets[document.body.dataset.screen || "home"];
    if (!candidates) return;
    const elements = Array.from(view.querySelectorAll(candidates.join(","))).slice(0,12).filter(visible).slice(0,6);
    let rank = 0;
    for (const el of elements) {
      // Skip nested cards/controls where their parent already gets an entrance.
      if (elements.some(parent=>parent!==el && parent.contains(el))) continue;
      animate(el,supportsTranslate?[{opacity:.55,translate:"0 18px"},{opacity:1,translate:"0 0"}]:[{opacity:.65},{opacity:1}],
        {duration:440,delay:Math.min(rank++*48,144),easing:spring,fill:"backwards"});
    }
  }
  function queueView() {if(!viewFrame)viewFrame=requestAnimationFrame(syncView);}
  new MutationObserver(queueView).observe(view,{childList:true});
  // The player is rendered by the existing app. Only animate a newly opened sheet,
  // not playback refreshes, seek updates or its queue.
  const sheet = document.getElementById("sheet");
  if (sheet) {
    let wasOpen = sheet.classList.contains("open"), sheetFrame = 0;
    const syncSheet = () => {
      sheetFrame = 0;
      const open = sheet.classList.contains("open");
      if (open === wasOpen) return;
      wasOpen = open;
      if (!open || noMotion()) return;
      const sections = [".cover","h2",".who",".det",".seek",".controls",".extras"];
      let rank = 0;
      for (const selector of sections) {
        const el = sheet.querySelector(selector);
        if (!el || !visible(el)) continue;
        animate(el,supportsTranslate?[{opacity:.45,translate:"0 14px"},{opacity:1,translate:"0 0"}]:[{opacity:.6},{opacity:1}],
          {duration:460,delay:Math.min(rank++*32,128),easing:spring,fill:"backwards"});
      }
    };
    new MutationObserver(()=>{if(!sheetFrame)sheetFrame=requestAnimationFrame(syncSheet);})
      .observe(sheet,{attributes:true,attributeFilter:["class"],childList:true});
  }
  // Route rendering and the existing prayer timers perform all actual DOM updates.
  document.addEventListener("visibilitychange",()=>{if(document.visibilityState!=="hidden"){queueNav();queueView();}});
  // Small chrome-only polish when the user switches theme; no storage/theme writes.
  let theme = document.documentElement.dataset.theme;
  new MutationObserver(()=>{
    const next = document.documentElement.dataset.theme;
    if (next === theme) return;
    theme = next;
    if (noMotion()) return;
    for (const id of ["top","tabs","mini"]) {
      const el = document.getElementById(id);
      if (visible(el)) animate(el,[{opacity:.68},{opacity:1}],{duration:340,easing:spring});
    }
  }).observe(document.documentElement,{attributes:true,attributeFilter:["data-theme"]});
  view.dataset.uqMotion = "yes";
  queueNav();
  queueView();
})();
