// Admin page (/admin/): sign in with email + password, list every wish and album photo, delete.
// Deleting is only allowed for the admin UIDs listed in firestore.rules and storage.rules.
import {
  readConfig,
  isConfigured,
  connect,
  safeUrl,
  cleanName,
  toast,
  timeAgo,
} from "./album-common.js";

const cfg = readConfig();
const fb = cfg.firebase || {};
const WISHES = fb.collection || "wishes";
const ALBUM = (cfg.album && cfg.album.collection) || "album";
const BATCH = 5;

const $ = (id) => document.getElementById(id);
const el = {
  boot: $("boot-msg"),
  login: $("login"),
  email: $("login-email"),
  pass: $("login-pass"),
  loginErr: $("login-error"),
  loginBtn: $("login-btn"),
  panel: $("panel"),
  whoEmail: $("who-email"),
  whoUid: $("who-uid"),
  copyUid: $("copy-uid"),
  logout: $("logout"),
  tabs: document.querySelectorAll(".admin-tabs [data-tab]"),
  countWishes: $("count-wishes"),
  countAlbum: $("count-album"),
  search: $("search"),
  selectAll: $("select-all"),
  selCount: $("selected-count"),
  delSel: $("delete-selected"),
  wishList: $("wish-list"),
  photoGrid: $("photo-grid"),
};

let b = null; // Firebase backend
let user = null;
let tab = "wishes";
let busy = false;
const data = { wishes: [], album: [] };
const selected = { wishes: new Set(), album: new Set() };
const unsubs = [];

const toDate = (v) => (v && v.toDate ? v.toDate() : null);
const fmtDate = (d) =>
  d
    ? d.toLocaleString("id-ID", {
        timeZone: "Asia/Jakarta",
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      }) + " WIB"
    : "baru saja";

function show(which) {
  el.boot.hidden = which !== "boot";
  el.login.hidden = which !== "login";
  el.panel.hidden = which !== "panel";
}

// ---------- Auth ----------
function authMessage(err) {
  const code = (err && err.code) || "";
  if (
    code === "auth/invalid-credential" ||
    code === "auth/invalid-login-credentials" ||
    code === "auth/wrong-password" ||
    code === "auth/user-not-found" ||
    code === "auth/invalid-email"
  )
    return "Email atau kata sandi salah.";
  if (code === "auth/too-many-requests")
    return "Terlalu banyak percobaan. Coba lagi beberapa saat lagi.";
  if (code === "auth/operation-not-allowed" || code === "auth/configuration-not-found")
    return "Login email belum diaktifkan di Firebase Authentication.";
  if (code === "auth/network-request-failed")
    return "Koneksi terputus. Periksa internet Anda.";
  return "Gagal masuk. Coba lagi.";
}

el.login.addEventListener("submit", async (e) => {
  e.preventDefault();
  el.loginErr.textContent = "";
  el.loginBtn.disabled = true;
  el.loginBtn.textContent = "Memeriksa…";
  try {
    await b.sdk.auth.signInWithEmailAndPassword(
      b.auth,
      el.email.value.trim(),
      el.pass.value,
    );
    el.pass.value = "";
  } catch (err) {
    console.warn("[Admin] login:", err && err.code);
    el.loginErr.textContent = authMessage(err);
  } finally {
    el.loginBtn.disabled = false;
    el.loginBtn.textContent = "Masuk";
  }
});

el.logout.addEventListener("click", () => b.sdk.auth.signOut(b.auth));

el.copyUid.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(user.uid);
    toast("UID disalin");
  } catch (e) {
    toast(user.uid);
  }
});

function onUser(u) {
  stopListening();
  // An anonymous session left over from /album/ is not an admin login.
  if (!u || u.isAnonymous) {
    user = null;
    data.wishes = [];
    data.album = [];
    selected.wishes.clear();
    selected.album.clear();
    show("login");
    return;
  }
  user = u;
  el.whoEmail.textContent = u.email || "(tanpa email)";
  el.whoUid.textContent = u.uid;
  show("panel");
  listen();
}

// ---------- Data ----------
function stopListening() {
  while (unsubs.length) unsubs.pop()();
}

function listen() {
  const { fs } = b.sdk;
  const watch = (name, coll, map) =>
    unsubs.push(
      fs.onSnapshot(
        fs.query(fs.collection(b.db, coll), fs.orderBy("createdAt", "desc")),
        (snap) => {
          data[name] = snap.docs.map(map);
          const ids = new Set(data[name].map((x) => x.id));
          for (const id of selected[name]) if (!ids.has(id)) selected[name].delete(id);
          render();
        },
        (err) => {
          console.error("[Admin] load " + name + ":", err && err.code, err);
          toast("Gagal memuat " + (name === "wishes" ? "ucapan" : "album") + ".");
        },
      ),
    );

  watch("wishes", WISHES, (d) => {
    const v = d.data();
    return {
      id: d.id,
      name: cleanName(v.name) || "Tamu",
      message: String(v.message || ""),
      date: toDate(v.createdAt),
    };
  });
  watch("album", ALBUM, (d) => {
    const v = d.data();
    return {
      id: d.id,
      name: cleanName(v.name) || "Tamu",
      path: typeof v.path === "string" ? v.path : "",
      url: safeUrl(v.url),
      thumb: safeUrl(v.thumb) || safeUrl(v.url),
      filter: String(v.filter || ""),
      frame: String(v.frame || ""),
      date: toDate(v.createdAt),
    };
  });
}

// ---------- Rendering ----------
function visible(name) {
  const q = el.search.value.trim().toLowerCase();
  if (!q) return data[name];
  return data[name].filter(
    (x) =>
      x.name.toLowerCase().includes(q) ||
      (name === "wishes" && x.message.toLowerCase().includes(q)),
  );
}

function checkbox(name, id, label) {
  const box = document.createElement("input");
  box.type = "checkbox";
  box.className = "admin-check";
  box.checked = selected[name].has(id);
  box.setAttribute("aria-label", "Pilih " + label);
  box.addEventListener("change", () => {
    if (box.checked) selected[name].add(id);
    else selected[name].delete(id);
    box.closest("li").classList.toggle("is-selected", box.checked);
    updateBar();
  });
  return box;
}

function trashButton(onClick, label) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "admin-trash";
  btn.setAttribute("aria-label", label);
  btn.title = label;
  btn.innerHTML = '<svg class="icon"><use href="#i-trash"/></svg>';
  btn.addEventListener("click", onClick);
  return btn;
}

function emptyItem(text) {
  const li = document.createElement("li");
  li.className = "empty";
  li.textContent = text;
  return li;
}

function wishRow(w) {
  const li = document.createElement("li");
  li.className = "admin-row" + (selected.wishes.has(w.id) ? " is-selected" : "");
  const body = document.createElement("div");
  body.className = "admin-row__body";
  const head = document.createElement("p");
  head.className = "admin-row__head";
  const name = document.createElement("strong");
  name.textContent = w.name;
  const time = document.createElement("time");
  time.textContent = fmtDate(w.date);
  time.title = timeAgo(w.date);
  head.append(name, time);
  const msg = document.createElement("p");
  msg.className = "admin-row__msg";
  msg.textContent = w.message;
  body.append(head, msg);
  li.append(
    checkbox("wishes", w.id, "ucapan dari " + w.name),
    body,
    trashButton(() => confirmDelete("wishes", [w.id]), "Hapus ucapan dari " + w.name),
  );
  return li;
}

function photoCard(p) {
  const li = document.createElement("li");
  li.className = "admin-card" + (selected.album.has(p.id) ? " is-selected" : "");
  const img = document.createElement("img");
  img.src = p.thumb;
  img.alt = "Foto dari " + p.name;
  img.loading = "lazy";
  img.decoding = "async";
  const info = document.createElement("div");
  info.className = "admin-card__info";
  const name = document.createElement("strong");
  name.textContent = p.name;
  const meta = document.createElement("small");
  meta.textContent = fmtDate(p.date) + (p.filter ? ` · ${p.filter}/${p.frame}` : "");
  const actions = document.createElement("div");
  actions.className = "admin-card__actions";
  if (p.url) {
    const open = document.createElement("a");
    open.href = p.url;
    open.target = "_blank";
    open.rel = "noopener";
    open.className = "admin-card__open";
    open.innerHTML = '<svg class="icon"><use href="#i-download"/></svg>';
    open.append(" Ukuran penuh");
    actions.append(open);
  }
  actions.append(
    trashButton(() => confirmDelete("album", [p.id]), "Hapus foto dari " + p.name),
  );
  info.append(name, meta, actions);
  li.append(checkbox("album", p.id, "foto dari " + p.name), img, info);
  return li;
}

function render() {
  el.countWishes.textContent = data.wishes.length;
  el.countAlbum.textContent = data.album.length;
  el.wishList.hidden = tab !== "wishes";
  el.photoGrid.hidden = tab !== "album";
  el.search.placeholder = tab === "wishes" ? "Cari nama atau isi ucapan…" : "Cari nama…";

  const list = visible(tab);
  const target = tab === "wishes" ? el.wishList : el.photoGrid;
  if (!list.length) {
    const none = data[tab].length
      ? "Tidak ada yang cocok."
      : tab === "wishes"
        ? "Belum ada ucapan."
        : "Belum ada foto.";
    target.replaceChildren(emptyItem(none));
  } else {
    target.replaceChildren(...list.map(tab === "wishes" ? wishRow : photoCard));
  }
  updateBar();
}

function updateBar() {
  const list = visible(tab);
  const sel = selected[tab];
  const shownSelected = list.filter((x) => sel.has(x.id)).length;
  el.selectAll.checked = list.length > 0 && shownSelected === list.length;
  el.selectAll.indeterminate = shownSelected > 0 && shownSelected < list.length;
  el.selectAll.disabled = busy || !list.length;
  el.selCount.textContent = sel.size ? `${sel.size} dipilih` : "";
  if (!busy) {
    el.delSel.disabled = !sel.size;
    el.delSel.querySelector("span").textContent = "Hapus terpilih";
  }
}

el.tabs.forEach((btn) =>
  btn.addEventListener("click", () => {
    tab = btn.dataset.tab;
    el.tabs.forEach((t) => t.setAttribute("aria-pressed", String(t === btn)));
    render();
  }),
);

let searchTimer = 0;
el.search.addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(render, 150);
});

el.selectAll.addEventListener("change", () => {
  const list = visible(tab);
  if (el.selectAll.checked) list.forEach((x) => selected[tab].add(x.id));
  else list.forEach((x) => selected[tab].delete(x.id));
  render();
});

el.delSel.addEventListener("click", () => confirmDelete(tab, [...selected[tab]]));

// ---------- Delete ----------
async function deleteFile(path) {
  try {
    await b.sdk.st.deleteObject(b.sdk.st.ref(b.storage, path));
  } catch (err) {
    if (!err || err.code !== "storage/object-not-found") throw err;
  }
}

async function deleteOne(name, id) {
  const { fs } = b.sdk;
  if (name === "album") {
    const p = data.album.find((x) => x.id === id);
    // Files first: if the doc went first and a file failed, the file could no longer be found here.
    if (p && /^album\/[^/]+\/[^/]+\.jpg$/.test(p.path)) {
      await deleteFile(p.path);
      await deleteFile(p.path.replace(/\.jpg$/, "_t.jpg"));
    }
  }
  await fs.deleteDoc(fs.doc(b.db, name === "wishes" ? WISHES : ALBUM, id));
}

const isDenied = (err) =>
  !!err && /permission-denied|unauthorized|unauthenticated/.test(err.code || "");

async function confirmDelete(name, ids) {
  if (busy || !ids.length) return;
  const what = name === "wishes" ? "ucapan" : "foto";
  const ask =
    ids.length === 1
      ? `Hapus ${what} ini? Tindakan ini tidak bisa dibatalkan.`
      : `Hapus ${ids.length} ${what}? Tindakan ini tidak bisa dibatalkan.`;
  if (!window.confirm(ask)) return;

  busy = true;
  el.delSel.disabled = true;
  el.selectAll.disabled = true;
  const label = el.delSel.querySelector("span");
  let done = 0;
  let failed = 0;
  let denied = false;
  for (let i = 0; i < ids.length; i += BATCH) {
    const chunk = ids.slice(i, i + BATCH);
    const results = await Promise.allSettled(chunk.map((id) => deleteOne(name, id)));
    results.forEach((r, k) => {
      if (r.status === "fulfilled") {
        done++;
        selected[name].delete(chunk[k]);
      } else {
        failed++;
        if (isDenied(r.reason)) denied = true;
        console.error("[Admin] delete failed:", chunk[k], r.reason && r.reason.code, r.reason);
      }
    });
    label.textContent = `Menghapus ${done + failed}/${ids.length}…`;
  }
  busy = false;

  if (denied && !done)
    toast(`Akun ini belum terdaftar sebagai admin di rules (UID: ${user.uid}).`);
  else if (failed)
    toast(`${done} dihapus, ${failed} gagal.` + (denied ? " Akun ini belum terdaftar sebagai admin." : ""));
  else toast(done === 1 ? `1 ${what} dihapus.` : `${done} ${what} dihapus.`);
  render();
}

// ---------- Start ----------
async function init() {
  show("boot");
  if (!isConfigured(fb)) {
    el.boot.textContent = "Firebase belum dikonfigurasi.";
    return;
  }
  try {
    b = await connect(fb, { storage: true, auth: true });
    b.sdk.auth.onAuthStateChanged(b.auth, onUser);
  } catch (err) {
    console.error("[Admin] SDK failed:", err);
    el.boot.textContent = "Gagal memuat. Periksa koneksi internet Anda.";
  }
}

init();
