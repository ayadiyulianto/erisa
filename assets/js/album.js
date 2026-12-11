// Album Tamu — guests take a photo (or pick one), choose a filter + frame, and share it.
// Photos go to Firebase Storage, the list lives in Firestore. See README › Album Tamu.
import {
  readConfig,
  isConfigured,
  connect,
  safeUrl,
  cleanName,
  toast,
  timeAgo,
} from "./album-common.js";
import {
  FILTERS,
  FRAMES,
  byId,
  cropFor,
  outputSize,
  render,
  loadFrame,
  loadFonts,
  toBlob,
} from "./album-image.js";
import { looksLikePhone, lookupGuest } from "./guests.js";

const MAX_NAME = 50;
const GALLERY_LIMIT = 50;
const THUMB_LONG = 480;

const cfg = readConfig();
const fb = cfg.firebase || {};
const albumCfg = cfg.album || {};
const COLLECTION = albumCfg.collection || "album";
const MAX_PER_GUEST = Number(albumCfg.max_per_guest) || 30;
const caption = {
  main: albumCfg.caption || "",
  sub: albumCfg.caption_sub || "",
};
const frameBase = cfg.frameBase || "/assets/img/frames/";

const $ = (id) => document.getElementById(id);
const el = {
  closedStep: $("closed-step"),
  closedTitle: $("closed-title"),
  closedText: $("closed-text"),
  nameStep: $("name-step"),
  nameInput: $("guest-name-input"),
  studio: $("studio"),
  who: $("who-name"),
  changeName: $("change-name"),
  view: $("view"),
  video: $("video"),
  camMsg: $("cam-msg"),
  progress: $("progress"),
  progressBar: $("progress-bar"),
  filters: $("filters"),
  frames: $("frames"),
  live: $("live-controls"),
  review: $("review-controls"),
  shutter: $("shutter"),
  flip: $("flip"),
  pickFile: $("pick-file"),
  pickCamera: $("pick-camera"),
  nativeCam: $("native-cam"),
  retake: $("retake"),
  send: $("send"),
  status: $("status"),
  grid: $("album-grid"),
  total: $("photo-total"),
  more: $("load-more"),
  lb: $("lightbox"),
  lbImg: $("lightbox-img"),
  lbCap: $("lightbox-cap"),
  lbOpen: $("lightbox-open"),
};
const viewCtx = el.view.getContext("2d", { willReadFrequently: true });

const store = {
  get(k) {
    try {
      return localStorage.getItem(k);
    } catch (e) {
      return null;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem(k, v);
    } catch (e) {}
  },
};

const state = {
  name: "",
  mode: "live", // live | review | sending
  facing: "environment", // environment | user
  stream: null,
  cameraOk: false,
  filter: FILTERS[0],
  frame: FRAMES[1],
  still: null, // canvas with the captured photo (cropped, unfiltered)
  stillCrop: null,
  stillMirror: false,
  sent: Number(store.get("album:count")) || 0,
};

function setStatus(text, isError) {
  el.status.textContent = text || "";
  el.status.classList.toggle("error", !!isError);
}

// ---------- Opening window (album.open … album.close) ----------
// A courtesy guard using the phone's clock; the Firebase rules don't check dates.
const parseTime = (v) => {
  const t = Date.parse(v || "");
  return Number.isFinite(t) ? t : null;
};
const OPEN_AT = parseTime(albumCfg.open);
const CLOSE_AT = parseTime(albumCfg.close);
const DAY_MS = 24 * 60 * 60 * 1000;
let windowTimer = 0;
let lastWindow = null;

function windowState() {
  const now = Date.now();
  if (OPEN_AT !== null && now < OPEN_AT) return "before";
  if (CLOSE_AT !== null && now >= CLOSE_AT) return "after";
  return "open";
}

function formatWib(t) {
  const d = new Date(t);
  const day = d.toLocaleDateString("id-ID", {
    timeZone: "Asia/Jakarta",
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  const time = d
    .toLocaleTimeString("id-ID", {
      timeZone: "Asia/Jakarta",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    })
    .replace(":", ".");
  return `${day} pukul ${time} WIB`;
}

function showClosed(when) {
  stopCamera();
  el.studio.hidden = true;
  el.nameStep.hidden = true;
  el.closedStep.hidden = false;
  if (when === "before") {
    el.closedTitle.textContent = "Kamera dibuka pada hari acara";
    el.closedText.textContent = `Mulai ${formatWib(OPEN_AT)}. Sampai jumpa di sana! `;
  } else {
    el.closedTitle.textContent = "Album sudah ditutup";
    el.closedText.textContent =
      "Terima kasih atas semua momen yang sudah dibagikan ✿";
  }
}

// Shows the right step for the current time and schedules the next switch.
// Returns true when the camera is open.
function applyWindow() {
  const now = windowState();
  clearTimeout(windowTimer);
  const next = now === "before" ? OPEN_AT : now === "open" ? CLOSE_AT : null;
  // Long timeouts overflow; anything further than a day is re-checked on return.
  if (next !== null && next - Date.now() < DAY_MS)
    windowTimer = setTimeout(applyWindow, Math.max(0, next - Date.now()) + 500);
  if (now === lastWindow) return now === "open";
  if (now !== "open" && state.mode === "sending") {
    // Let an upload that started in time finish, then close.
    windowTimer = setTimeout(applyWindow, 2000);
    return false;
  }
  const first = lastWindow === null;
  lastWindow = now;
  if (now !== "open") {
    showClosed(now);
    return false;
  }
  el.closedStep.hidden = true;
  if (!first) initName();
  return true;
}

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) applyWindow();
});

// ---------- Name step ----------
function initName() {
  const params = new URLSearchParams(location.search);
  const to = params.get("to") || params.get("kepada") || "";
  const saved = cleanName(store.get("album:name"), MAX_NAME);
  if (saved) return startStudio(saved);
  el.nameStep.hidden = false;
  if (!looksLikePhone(to)) {
    el.nameInput.value = cleanName(to, MAX_NAME);
    return;
  }
  // ?to=<phone number>: fill in the guest's name once found, unless they're already typing.
  lookupGuest(cfg, to).then((name) => {
    if (name && !el.nameInput.value) el.nameInput.value = cleanName(name, MAX_NAME);
  });
}

el.nameStep.addEventListener("submit", (e) => {
  e.preventDefault();
  const name = cleanName(el.nameInput.value, MAX_NAME);
  if (!name) {
    el.nameInput.focus();
    return;
  }
  store.set("album:name", name);
  startStudio(name);
});

el.changeName.addEventListener("click", () => {
  el.studio.hidden = true;
  el.nameStep.hidden = false;
  el.nameInput.value = state.name;
  el.nameInput.focus();
  stopCamera();
});

function startStudio(name) {
  state.name = name;
  el.who.textContent = name;
  el.nameStep.hidden = true;
  el.studio.hidden = false;
  checkLimit();
  startCamera();
}

function checkLimit() {
  const over = state.sent >= MAX_PER_GUEST;
  if (over)
    setStatus(
      `Batas ${MAX_PER_GUEST} foto per tamu sudah tercapai. Terima kasih sudah berbagi!`,
    );
  el.send.disabled = over;
  return over;
}

// ---------- Filter & frame chips ----------
function chips(container, list, current, onPick) {
  container.replaceChildren(
    ...list.map((item) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "chip";
      b.textContent = item.label;
      b.dataset.id = item.id;
      b.setAttribute("aria-pressed", item.id === current.id ? "true" : "false");
      b.addEventListener("click", () => {
        container
          .querySelectorAll(".chip")
          .forEach((c) =>
            c.setAttribute("aria-pressed", c === b ? "true" : "false"),
          );
        onPick(item);
      });
      return b;
    }),
  );
}
chips(el.filters, FILTERS, state.filter, (f) => {
  state.filter = f;
  redrawReview();
});
chips(el.frames, FRAMES, state.frame, (f) => {
  state.frame = f;
  warmFrames();
  redrawReview();
});

let frameImgs = { p: null, l: null };
function warmFrames() {
  const f = state.frame;
  frameImgs = { p: null, l: null };
  for (const o of ["p", "l"]) {
    loadFrame(frameBase, f, o)
      .then((img) => {
        if (state.frame === f) {
          frameImgs[o] = img;
          redrawReview();
        }
      })
      .catch((err) => console.warn("[Album] frame:", err.message));
  }
}

// ---------- Canvas sizing ----------
function sizeView(orient, scale) {
  const w = orient === "p" ? 3 * scale : 4 * scale;
  const h = orient === "p" ? 4 * scale : 3 * scale;
  if (el.view.width !== w || el.view.height !== h) {
    el.view.width = w;
    el.view.height = h;
  }
  el.view.classList.toggle("is-landscape", orient === "l");
}

// ---------- Live camera ----------
let rafId = 0;
function liveLoop() {
  rafId = 0;
  if (state.mode !== "live" || !state.cameraOk) return;
  const v = el.video;
  if (v.readyState >= 2 && v.videoWidth) {
    const crop = cropFor(v.videoWidth, v.videoHeight);
    sizeView(crop.orient, 120); // 360×480 preview is cheap enough for per-pixel filters
    render(viewCtx, v, crop, el.view.width, el.view.height, {
      filter: state.filter,
      frame: state.frame,
      frameImg: frameImgs[crop.orient],
      mirror: state.facing === "user",
      caption,
    });
  }
  rafId = requestAnimationFrame(liveLoop);
}
function kickLoop() {
  if (!rafId) rafId = requestAnimationFrame(liveLoop);
}

async function startCamera() {
  stopCamera();
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia)
    return cameraUnavailable("unsupported");
  el.camMsg.textContent = "Menyalakan kamera…";
  el.camMsg.hidden = false;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: { ideal: state.facing },
        width: { ideal: 1920 },
        height: { ideal: 1440 },
      },
    });
    state.stream = stream;
    el.video.srcObject = stream;
    await el.video.play().catch(() => {});
    state.cameraOk = true;
    el.camMsg.hidden = true;
    el.shutter.disabled = false;
    el.nativeCam.hidden = true;
    kickLoop();
    hideFlipIfSingleCamera();
  } catch (err) {
    console.warn("[Album] camera:", err && err.name, err);
    cameraUnavailable(err && err.name);
  }
}

function stopCamera() {
  if (state.stream) state.stream.getTracks().forEach((t) => t.stop());
  state.stream = null;
  state.cameraOk = false;
}

function cameraUnavailable(reason) {
  state.cameraOk = false;
  el.shutter.disabled = true;
  el.flip.hidden = true;
  el.nativeCam.hidden = false;
  el.camMsg.hidden = false;
  el.camMsg.textContent =
    reason === "NotAllowedError"
      ? "Akses kamera ditolak. Izinkan kamera di pengaturan browser, atau pakai tombol di bawah."
      : "Kamera tidak bisa dibuka di sini. Pakai “Buka Kamera HP” atau “Galeri”.";
}

async function hideFlipIfSingleCamera() {
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    el.flip.hidden = devices.filter((d) => d.kind === "videoinput").length < 2;
  } catch (e) {
    /* keep the button */
  }
}

el.flip.addEventListener("click", () => {
  state.facing = state.facing === "user" ? "environment" : "user";
  startCamera();
});

document.addEventListener("visibilitychange", () => {
  if (document.hidden) stopCamera();
  else if (!el.studio.hidden && state.mode === "live") startCamera();
});

// ---------- Capture ----------
function makeStill(src, sw, sh, mirror) {
  const crop = cropFor(sw, sh);
  const { w, h } = outputSize(crop);
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  if (mirror) {
    ctx.translate(w, 0);
    ctx.scale(-1, 1);
  }
  ctx.drawImage(src, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, w, h);
  state.still = c;
  state.stillCrop = { sx: 0, sy: 0, sw: w, sh: h, orient: crop.orient };
  enterReview();
}

el.shutter.addEventListener("click", () => {
  const v = el.video;
  if (!state.cameraOk || !v.videoWidth) return;
  el.view.classList.remove("flash");
  void el.view.offsetWidth;
  el.view.classList.add("flash");
  makeStill(v, v.videoWidth, v.videoHeight, state.facing === "user");
});

async function fromFile(file) {
  if (!file) return;
  if (
    !/^image\//.test(file.type) &&
    !/\.(jpe?g|png|heic|heif|webp)$/i.test(file.name)
  ) {
    return setStatus("File ini bukan foto.", true);
  }
  setStatus("Membuka foto…");
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode(); // browsers apply EXIF rotation when drawing <img>
    makeStill(img, img.naturalWidth, img.naturalHeight, false);
    setStatus("");
  } catch (err) {
    console.warn("[Album] decode:", err);
    setStatus("Foto ini tidak bisa dibuka. Coba foto lain (JPG/PNG).", true);
  } finally {
    URL.revokeObjectURL(url);
  }
}
el.pickFile.addEventListener("change", () => {
  fromFile(el.pickFile.files[0]);
  el.pickFile.value = "";
});
el.pickCamera.addEventListener("change", () => {
  fromFile(el.pickCamera.files[0]);
  el.pickCamera.value = "";
});

// ---------- Review ----------
function enterReview() {
  state.mode = "review";
  el.live.hidden = true;
  el.nativeCam.hidden = true;
  el.review.hidden = false;
  el.camMsg.hidden = true;
  checkLimit();
  redrawReview();
}

function redrawReview() {
  if (state.mode !== "review" || !state.still) return;
  const crop = state.stillCrop;
  sizeView(crop.orient, 240); // 720×960: sharp on phone screens
  render(viewCtx, state.still, crop, el.view.width, el.view.height, {
    filter: state.filter,
    frame: state.frame,
    frameImg: frameImgs[crop.orient],
    mirror: false,
    caption,
  });
}

function backToLive() {
  state.mode = "live";
  state.still = null;
  el.review.hidden = true;
  el.live.hidden = false;
  el.progress.hidden = true;
  if (state.cameraOk) kickLoop();
  else startCamera(); // shows the "Buka Kamera HP" fallback again if the camera still fails
}
el.retake.addEventListener("click", () => {
  setStatus("");
  backToLive();
});

// ---------- Firebase ----------
let backend = null;
async function getBackend() {
  if (!backend) backend = connect(fb, { storage: true, auth: true });
  try {
    return await backend;
  } catch (e) {
    backend = null;
    throw e;
  }
}

async function ensureUser(b) {
  if (b.auth.currentUser) return b.auth.currentUser;
  const cred = await b.sdk.auth.signInAnonymously(b.auth);
  return cred.user;
}

function explain(err) {
  const code = (err && err.code) || "";
  if (
    code === "auth/operation-not-allowed" ||
    code === "auth/admin-restricted-operation" ||
    code === "auth/configuration-not-found"
  )
    return "Login anonim belum diaktifkan di Firebase Authentication.";
  if (code === "storage/unauthorized")
    return "Upload ditolak oleh aturan Storage.";
  if (code === "storage/quota-exceeded")
    return "Penyimpanan album penuh. Hubungi mempelai.";
  if (code === "permission-denied")
    return "Data foto ditolak oleh aturan Firestore.";
  if (
    code === "storage/retry-limit-exceeded" ||
    code === "unavailable" ||
    code === "auth/network-request-failed"
  )
    return "Koneksi terputus. Coba kirim lagi.";
  return "Gagal mengirim foto. Coba lagi.";
}

function upload(b, path, blob, onBytes) {
  const { st } = b.sdk;
  const r = st.ref(b.storage, path);
  const task = st.uploadBytesResumable(r, blob, {
    contentType: "image/jpeg",
    cacheControl: "public, max-age=31536000",
  });
  return new Promise((resolve, reject) => {
    task.on(
      "state_changed",
      (s) => onBytes(s.bytesTransferred),
      reject,
      async () => {
        try {
          resolve(await st.getDownloadURL(r));
        } catch (e) {
          reject(e);
        }
      },
    );
  });
}

el.send.addEventListener("click", async () => {
  if (state.mode !== "review" || !state.still) return;
  if (!applyWindow()) return setStatus("Album sudah ditutup.", true);
  if (checkLimit()) return;
  if (!isConfigured(fb) || !fb.storageBucket)
    return setStatus("Album belum dikonfigurasi (Firebase).", true);

  state.mode = "sending";
  el.send.disabled = el.retake.disabled = true;
  setStatus("Menyiapkan foto…");
  try {
    await loadFonts();
    const crop = state.stillCrop;
    const frameImg =
      state.frame.id === "none"
        ? null
        : await loadFrame(frameBase, state.frame, crop.orient);

    const full = document.createElement("canvas");
    full.width = crop.sw;
    full.height = crop.sh;
    render(
      full.getContext("2d", { willReadFrequently: true }),
      state.still,
      crop,
      full.width,
      full.height,
      {
        filter: state.filter,
        frame: state.frame,
        frameImg,
        mirror: false,
        caption,
      },
    );
    const k = THUMB_LONG / Math.max(full.width, full.height);
    const thumb = document.createElement("canvas");
    thumb.width = Math.round(full.width * k);
    thumb.height = Math.round(full.height * k);
    const tctx = thumb.getContext("2d");
    tctx.imageSmoothingQuality = "high";
    tctx.drawImage(full, 0, 0, thumb.width, thumb.height);
    let [blob, tblob] = await Promise.all([
      toBlob(full, 0.86),
      toBlob(thumb, 0.8),
    ]);
    // Grain makes JPEGs bigger; stay well under the 3 MB limit in storage.rules.
    for (const q of [0.76, 0.64])
      if (blob.size > 2.6 * 1024 * 1024) blob = await toBlob(full, q);

    setStatus("Mengirim…");
    el.progress.hidden = false;
    el.progressBar.style.width = "0%";
    const b = await getBackend();
    const user = await ensureUser(b);
    const id =
      Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
    const path = `album/${user.uid}/${id}.jpg`;
    const total = blob.size + tblob.size;
    let doneT = 0,
      doneF = 0;
    const progress = () => {
      el.progressBar.style.width =
        Math.round(((doneT + doneF) / total) * 100) + "%";
    };
    const [thumbUrl, url] = await Promise.all([
      upload(b, `album/${user.uid}/${id}_t.jpg`, tblob, (n) => {
        doneT = n;
        progress();
      }),
      upload(b, path, blob, (n) => {
        doneF = n;
        progress();
      }),
    ]);
    const { fs } = b.sdk;
    await fs.addDoc(fs.collection(b.db, COLLECTION), {
      name: state.name,
      uid: user.uid,
      path,
      url,
      thumb: thumbUrl,
      w: full.width,
      h: full.height,
      filter: state.filter.id,
      frame: state.frame.id,
      createdAt: fs.serverTimestamp(),
    });

    state.sent += 1;
    store.set("album:count", String(state.sent));
    toast("Foto terkirim ✓");
    setStatus(`Terkirim! (${state.sent}/${MAX_PER_GUEST}) Ambil foto lagi?`);
    backToLive();
    checkLimit();
  } catch (err) {
    console.error("[Album] send failed:", err && err.code, err);
    setStatus(explain(err), true);
    state.mode = "review";
    el.progress.hidden = true;
  } finally {
    el.retake.disabled = false;
    if (state.mode === "review") el.send.disabled = false;
  }
});

// ---------- Shared gallery ----------
// One live listener whose limit grows with "Muat lebih banyak", so new uploads
// never leave a gap between the newest photos and the older ones.
let photos = [];
const nodes = new Map();
let shown = GALLERY_LIMIT;
let unsub = null;

function photoNode(p) {
  const li = document.createElement("li");
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "album-grid__item";
  btn.setAttribute("aria-label", "Foto dari " + p.name);
  const img = document.createElement("img");
  img.src = p.thumb || p.url;
  img.alt = "Foto dari " + p.name;
  img.loading = "lazy";
  img.decoding = "async";
  const name = document.createElement("span");
  name.textContent = p.name;
  btn.append(img, name);
  btn.addEventListener("click", () =>
    openLb(photos.findIndex((x) => x.id === p.id)),
  );
  li.appendChild(btn);
  return li;
}

function emptyItem(text) {
  const li = document.createElement("li");
  li.className = "empty";
  li.textContent = text;
  return li;
}

function setMore(visible) {
  el.more.hidden = !visible;
  el.more.disabled = false;
  el.more.textContent = "Muat lebih banyak";
}

function renderGallery(docs, fromCache) {
  const hasMore = docs.length >= shown;
  // A bigger limit first answers from the local cache (fewer docs); keep
  // "Memuat…" until the server reply decides whether more exist.
  if (!(fromCache && !hasMore && el.more.disabled)) setMore(hasMore);
  photos = docs
    .map((d) => {
      const v = d.data();
      return {
        id: d.id,
        name: cleanName(v.name, MAX_NAME) || "Tamu",
        url: safeUrl(v.url),
        thumb: safeUrl(v.thumb),
        date: v.createdAt && v.createdAt.toDate ? v.createdAt.toDate() : null,
      };
    })
    .filter((p) => p.url);

  if (!photos.length) {
    el.grid.replaceChildren(
      emptyItem("Belum ada foto. Jadilah yang pertama ✿"),
    );
    el.total.textContent = "";
    return;
  }
  const keep = new Set(photos.map((p) => p.id));
  for (const id of nodes.keys()) if (!keep.has(id)) nodes.delete(id);
  el.grid.replaceChildren(
    ...photos.map((p) => {
      if (!nodes.has(p.id)) nodes.set(p.id, photoNode(p));
      return nodes.get(p.id);
    }),
  );
  el.total.textContent = hasMore
    ? `${photos.length} foto terbaru`
    : `${photos.length} foto`;
}

async function subscribe() {
  const b = await getBackend();
  const { fs } = b.sdk;
  if (unsub) unsub();
  unsub = fs.onSnapshot(
    fs.query(
      fs.collection(b.db, COLLECTION),
      fs.orderBy("createdAt", "desc"),
      fs.limit(shown),
    ),
    { includeMetadataChanges: true },
    (snap) => renderGallery(snap.docs, snap.metadata.fromCache),
    (err) => {
      console.error("[Album] load failed:", err && err.code, err);
      setMore(false);
      el.grid.replaceChildren(emptyItem("Gagal memuat album."));
    },
  );
}

el.more.addEventListener("click", () => {
  shown += GALLERY_LIMIT;
  el.more.disabled = true;
  el.more.textContent = "Memuat…";
  subscribe().catch((err) => {
    console.error("[Album] load more failed:", err);
    shown -= GALLERY_LIMIT;
    setMore(true);
    toast("Gagal memuat foto. Coba lagi.");
  });
});

async function initGallery() {
  if (!isConfigured(fb)) {
    el.grid.replaceChildren(emptyItem("Album belum dikonfigurasi (Firebase)."));
    return;
  }
  el.grid.replaceChildren(emptyItem("Memuat album…"));
  try {
    await subscribe();
  } catch (err) {
    console.error("[Album] SDK failed:", err);
    el.grid.replaceChildren(
      emptyItem("Gagal memuat album. Periksa koneksi internet Anda."),
    );
  }
}

// ---------- Lightbox ----------
let current = 0;
function showLb(i) {
  if (!photos.length) return;
  current = (i + photos.length) % photos.length;
  const p = photos[current];
  el.lbImg.src = p.url;
  el.lbImg.alt = "Foto dari " + p.name;
  el.lbCap.textContent = `${p.name} · ${timeAgo(p.date)}`;
  el.lbOpen.href = p.url;
}
function openLb(i) {
  showLb(i);
  el.lb.hidden = false;
  document.body.style.overflow = "hidden";
}
function closeLb() {
  el.lb.hidden = true;
  document.body.style.overflow = "";
}
el.lb.addEventListener("click", (e) => {
  const act = e.target.getAttribute("data-lb");
  if (act === "close" || e.target === el.lb) closeLb();
  else if (act === "prev") showLb(current - 1);
  else if (act === "next") showLb(current + 1);
});
document.addEventListener("keydown", (e) => {
  if (el.lb.hidden) return;
  if (e.key === "Escape") closeLb();
  else if (e.key === "ArrowLeft") showLb(current - 1);
  else if (e.key === "ArrowRight") showLb(current + 1);
});
let touchX = null;
el.lb.addEventListener(
  "touchstart",
  (e) => {
    touchX = e.touches[0].clientX;
  },
  { passive: true },
);
el.lb.addEventListener("touchend", (e) => {
  if (touchX === null) return;
  const dx = e.changedTouches[0].clientX - touchX;
  if (Math.abs(dx) > 50) showLb(current + (dx < 0 ? 1 : -1));
  touchX = null;
});

// ---------- Start ----------
loadFonts().then(redrawReview);
warmFrames();
if (applyWindow()) initName();
initGallery();
