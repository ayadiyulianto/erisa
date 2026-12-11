// Album Tamu slideshow for a TV / projector at the venue (/album/tayang/).
// Cycles through the shared photos; new uploads jump to the front of the queue.
import {
  readConfig,
  isConfigured,
  connect,
  safeUrl,
  cleanName,
} from "./album-common.js";

const SLIDE_MS = 7000;
const LIMIT = 200;

const cfg = readConfig();
const fb = cfg.firebase || {};
const COLLECTION = (cfg.album && cfg.album.collection) || "album";

const slides = Array.from(document.querySelectorAll(".tayang__slide"));
const empty = document.getElementById("tayang-empty");
const msg = document.getElementById("tayang-msg");
const cap = document.getElementById("tayang-cap");
const fsBtn = document.getElementById("tayang-fs");

let items = []; // newest first
let queue = []; // ids of fresh uploads, shown next
let pos = -1; // index into items of the photo on screen
let shownId = null;
let active = 0;
let timer = 0;
let busy = false;

function toItem(d) {
  const v = d.data();
  return { id: d.id, url: safeUrl(v.url), name: cleanName(v.name) || "Tamu" };
}

function preload(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(url);
    img.onerror = reject;
    img.src = url;
  });
}

async function next() {
  clearTimeout(timer);
  if (busy || !items.length) return;
  busy = true;
  let item = null;
  while (queue.length && !item) {
    const id = queue.shift();
    item = items.find((x) => x.id === id) || null;
  }
  if (item) pos = items.indexOf(item);
  else {
    pos = (pos + 1) % items.length;
    item = items[pos];
  }

  try {
    if (item.id !== shownId || items.length === 1) {
      await preload(item.url);
      const slide = slides[1 - active];
      slide.querySelector("img").src = item.url;
      slide.querySelector(".tayang__bg").style.backgroundImage =
        `url("${item.url}")`;
      slide.classList.add("is-on");
      slides[active].classList.remove("is-on");
      active = 1 - active;
      shownId = item.id;
      cap.textContent = "Foto dari " + item.name;
      cap.classList.remove("pop");
      void cap.offsetWidth;
      cap.classList.add("pop");
      empty.hidden = true;
    }
  } catch (e) {
    console.warn("[Tayang] image failed:", item.url);
  } finally {
    busy = false;
    timer = setTimeout(next, SLIDE_MS);
  }
}

async function init() {
  if (!isConfigured(fb)) {
    msg.textContent = "Album belum dikonfigurasi (Firebase).";
    return;
  }
  try {
    const b = await connect(fb);
    const { fs } = b.sdk;
    let first = true;
    fs.onSnapshot(
      fs.query(
        fs.collection(b.db, COLLECTION),
        fs.orderBy("createdAt", "desc"),
        fs.limit(LIMIT),
      ),
      (snap) => {
        items = snap.docs.map(toItem).filter((x) => x.url);
        if (!first) {
          snap.docChanges().forEach((c) => {
            if (c.type === "added") queue.unshift(c.doc.id);
          });
          if (queue.length && shownId && !busy) next(); // show a fresh upload right away
        }
        if (shownId && !items.some((x) => x.id === shownId)) next(); // removed by the host
        if (first) {
          first = false;
          next();
        }
        if (!items.length) {
          empty.hidden = false;
          msg.textContent = "Menunggu foto pertama…";
          cap.textContent = "";
          slides.forEach((s) => s.classList.remove("is-on"));
          shownId = null;
        }
      },
      (err) => {
        console.error("[Tayang] load failed:", err && err.code, err);
        msg.textContent = "Gagal memuat album.";
      },
    );
  } catch (err) {
    console.error("[Tayang] SDK failed:", err);
    msg.textContent = "Gagal memuat album. Periksa koneksi internet.";
  }
}

// ---------- Screen helpers ----------
fsBtn.addEventListener("click", () => {
  const root = document.documentElement;
  if (root.requestFullscreen) root.requestFullscreen().catch(() => {});
  else if (root.webkitRequestFullscreen) root.webkitRequestFullscreen();
});
document.addEventListener("fullscreenchange", () => {
  fsBtn.hidden = !!document.fullscreenElement;
});

let idle = 0;
function wake() {
  document.body.classList.remove("idle");
  clearTimeout(idle);
  idle = setTimeout(() => document.body.classList.add("idle"), 3000);
}
document.addEventListener("mousemove", wake);
wake();

// Keep a laptop/TV stick from sleeping during the event.
let lock = null;
async function keepAwake() {
  try {
    if (!("wakeLock" in navigator) || document.hidden) return;
    lock = await navigator.wakeLock.request("screen");
    lock.addEventListener("release", () => {
      lock = null;
    });
  } catch (e) {}
}
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && !lock) keepAwake();
});
keepAwake();

init();
