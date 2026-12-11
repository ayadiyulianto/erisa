// Admin page (/admin/): sign in with email + password, list and delete wishes and album photos,
// and manage the guest list (Excel upload, WhatsApp invitations).
// All of it is only allowed for the admin UIDs listed in firestore.rules and storage.rules.
import {
  readConfig,
  isConfigured,
  connect,
  safeUrl,
  cleanName,
  toast,
  timeAgo,
} from "./album-common.js";
import { normalizePhone, formatPhone } from "./guests.js";
import { readGuestFile, MAX_GUEST_NAME } from "./admin-import.js";

const cfg = readConfig();
const fb = cfg.firebase || {};
const WISHES = (cfg.wishes && cfg.wishes.collection) || "wishes";
const ALBUM = (cfg.album && cfg.album.collection) || "album";
const GUESTS = (cfg.guests && cfg.guests.collection) || "guests";
const invite = cfg.invite || {};
const BATCH = 5;
const WRITE_BATCH = 400; // Firestore allows 500 writes per batch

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
  countGuests: $("count-guests"),
  countUnsent: $("count-unsent"),
  guestList: $("guest-list"),
  guestTools: $("guest-tools"),
  guestFilters: document.querySelectorAll("[data-guest-filter]"),
  guestForm: $("guest-form"),
  guestName: $("guest-add-name"),
  guestPhone: $("guest-add-phone"),
  guestBtn: $("guest-add-btn"),
  importBtn: $("import-btn"),
  importFile: $("import-file"),
  importBox: $("import-box"),
  importName: $("import-name"),
  importSum: $("import-sum"),
  importSkipped: $("import-skipped"),
  importSave: $("import-save"),
  importCancel: $("import-cancel"),
};

// What differs between the tabs. `what` is the Indonesian word used in messages.
const TABS = {
  guests: {
    coll: GUESTS,
    what: "tamu",
    empty: "Belum ada tamu. Unggah Excel atau tambah satu per satu.",
    search: "Cari nama atau nomor…",
    list: el.guestList,
    count: el.countGuests,
    row: guestRow,
  },
  wishes: {
    coll: WISHES,
    what: "ucapan",
    empty: "Belum ada ucapan.",
    search: "Cari nama atau isi ucapan…",
    list: el.wishList,
    count: el.countWishes,
    row: wishRow,
  },
  album: {
    coll: ALBUM,
    what: "foto",
    empty: "Belum ada foto.",
    search: "Cari nama…",
    list: el.photoGrid,
    count: el.countAlbum,
    row: photoCard,
  },
};

let b = null; // Firebase backend
let user = null;
let tab = "guests";
let busy = false;
let unsentOnly = false;
let guestsReady = false; // the list has loaded, so "new" and "updated" can be told apart
let pendingImport = null; // { file, guests, skipped } waiting for "Simpan"
const data = { wishes: [], album: [], guests: [] };
const selected = { wishes: new Set(), album: new Set(), guests: new Set() };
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
  if (
    code === "auth/operation-not-allowed" ||
    code === "auth/configuration-not-found"
  )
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
    for (const name in TABS) {
      data[name] = [];
      selected[name].clear();
      TABS[name].list.replaceChildren();
    }
    guestsReady = false;
    closeImport();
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
  const newest = fs.orderBy("createdAt", "desc");
  const watch = (name, map, ...order) =>
    unsubs.push(
      fs.onSnapshot(
        fs.query(fs.collection(b.db, TABS[name].coll), ...order),
        (snap) => {
          data[name] = snap.docs.map(map);
          if (name === "guests") {
            data.guests.sort((x, y) => x.name.localeCompare(y.name, "id"));
            guestsReady = true;
            renderImport();
          }
          const ids = new Set(data[name].map((x) => x.id));
          for (const id of selected[name])
            if (!ids.has(id)) selected[name].delete(id);
          render();
        },
        (err) => {
          console.error("[Admin] load " + name + ":", err && err.code, err);
          if (name === "guests" && isDenied(err)) guestsDenied();
          else toast(`Gagal memuat ${TABS[name].what}.`);
        },
      ),
    );

  watch(
    "wishes",
    (d) => {
      const v = d.data();
      return {
        id: d.id,
        name: cleanName(v.name) || "Tamu",
        message: String(v.message || ""),
        date: toDate(v.createdAt),
      };
    },
    newest,
  );
  watch(
    "album",
    (d) => {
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
    },
    newest,
  );
  watch("guests", (d) => {
    const v = d.data({ serverTimestamps: "estimate" });
    return {
      id: d.id, // the phone number
      name: cleanName(v.name, MAX_GUEST_NAME) || "Tamu",
      sentAt: toDate(v.sentAt),
    };
  });
}

// Usually the rules on the Firebase side are older than this page.
function guestsDenied() {
  el.guestList.replaceChildren(
    emptyItem(
      "Daftar tamu belum bisa dibuka. Publikasikan firestore.rules terbaru dan pastikan UID di atas ada di dalamnya.",
    ),
  );
}

// ---------- Rendering ----------
function visible(name) {
  const q = el.search.value.trim().toLowerCase();
  let list = data[name];
  if (name === "guests" && unsentOnly) list = list.filter((x) => !x.sentAt);
  if (!q) return list;
  // "0812 34" also finds 6281234…
  const digits = /^[\d\s+().-]+$/.test(q)
    ? q.replace(/\D/g, "").replace(/^0/, "62")
    : "";
  return list.filter(
    (x) =>
      x.name.toLowerCase().includes(q) ||
      (name === "wishes" && x.message.toLowerCase().includes(q)) ||
      (name === "guests" && !!digits && x.id.includes(digits)),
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
  li.className =
    "admin-row" + (selected.wishes.has(w.id) ? " is-selected" : "");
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
    trashButton(
      () => confirmDelete("wishes", [w.id]),
      "Hapus ucapan dari " + w.name,
    ),
  );
  return li;
}

function photoCard(p) {
  const li = document.createElement("li");
  li.className =
    "admin-card" + (selected.album.has(p.id) ? " is-selected" : "");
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
  meta.textContent =
    fmtDate(p.date) + (p.filter ? ` · ${p.filter}/${p.frame}` : "");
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
    trashButton(
      () => confirmDelete("album", [p.id]),
      "Hapus foto dari " + p.name,
    ),
  );
  info.append(name, meta, actions);
  li.append(checkbox("album", p.id, "foto dari " + p.name), img, info);
  return li;
}

function guestRow(g) {
  const li = document.createElement("li");
  li.className =
    "admin-row" + (selected.guests.has(g.id) ? " is-selected" : "");
  const body = document.createElement("div");
  body.className = "admin-row__body";
  const head = document.createElement("p");
  head.className = "admin-row__head";
  const name = document.createElement("strong");
  name.textContent = g.name;
  const phone = document.createElement("span");
  phone.className = "guest-phone";
  phone.textContent = formatPhone(g.id);
  head.append(name, phone);

  const actions = document.createElement("div");
  actions.className = "guest-actions";
  const wa = document.createElement("a");
  wa.className = "btn btn--sm " + (g.sentAt ? "btn--ghost" : "btn--wa");
  wa.href = `https://wa.me/${g.id}?text=${encodeURIComponent(inviteMessage(g))}`;
  wa.target = "_blank";
  wa.rel = "noopener";
  wa.innerHTML = '<svg class="icon"><use href="#i-wa"/></svg>';
  wa.append(g.sentAt ? " Kirim lagi" : " Kirim WA");
  wa.setAttribute("aria-label", "Kirim undangan WhatsApp ke " + g.name);
  // After the click has opened WhatsApp, as saving redraws this row.
  wa.addEventListener("click", () => setTimeout(() => markSent(g.id, true)));
  const copy = document.createElement("button");
  copy.type = "button";
  copy.className = "link-btn";
  copy.textContent = "Salin link";
  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(inviteLink(g));
      toast("Link disalin");
    } catch (e) {
      toast(inviteLink(g));
    }
  });
  actions.append(wa, copy);

  body.append(head, actions);
  if (g.sentAt) {
    const sent = document.createElement("p");
    sent.className = "guest-sent";
    const undo = document.createElement("button");
    undo.type = "button";
    undo.className = "link-btn";
    undo.textContent = "batalkan tanda";
    undo.addEventListener("click", () => markSent(g.id, false));
    sent.append(`✓ WA dikirim · ${fmtDate(g.sentAt)} · `, undo);
    body.append(sent);
  }
  li.append(
    checkbox("guests", g.id, g.name),
    body,
    trashButton(() => confirmDelete("guests", [g.id]), "Hapus tamu " + g.name),
  );
  return li;
}

function render() {
  for (const name in TABS) {
    TABS[name].count.textContent = data[name].length;
    TABS[name].list.hidden = name !== tab;
  }
  el.countUnsent.textContent = data.guests.filter((g) => !g.sentAt).length;
  el.guestTools.hidden = tab !== "guests";
  el.search.placeholder = TABS[tab].search;

  const list = visible(tab);
  const target = TABS[tab].list;
  if (list.length) target.replaceChildren(...list.map(TABS[tab].row));
  else if (tab !== "guests" || guestsReady)
    target.replaceChildren(
      emptyItem(data[tab].length ? "Tidak ada yang cocok." : TABS[tab].empty),
    );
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

el.delSel.addEventListener("click", () =>
  confirmDelete(tab, [...selected[tab]]),
);

// ---------- Guests ----------
const inviteLink = (g) => (invite.url || location.origin + "/") + "?to=" + g.id;

// One pass, so a name that happens to contain "{link}" is left alone.
function inviteMessage(g) {
  const values = { nama: g.name, link: inviteLink(g) };
  return String(invite.message || "{link}").replace(
    /\{(nama|link)\}/g,
    (m, key) => values[key],
  );
}

function saveFailed(err) {
  console.error("[Admin] save guests:", err && err.code, err);
  toast(
    isDenied(err)
      ? `Ditolak oleh rules. Pastikan firestore.rules terbaru sudah dipublikasikan dan berisi UID ${user.uid}.`
      : "Gagal menyimpan. Coba lagi.",
  );
}

// wa.me can't tell whether the message was really sent, only that WhatsApp was opened.
async function markSent(id, on) {
  const { fs } = b.sdk;
  try {
    await fs.updateDoc(fs.doc(b.db, GUESTS, id), {
      sentAt: on ? fs.serverTimestamp() : fs.deleteField(),
    });
  } catch (err) {
    saveFailed(err);
  }
}

// Splits guests into new, renamed and unchanged, compared with the list on screen.
function compareGuests(guests) {
  const known = new Map(data.guests.map((g) => [g.id, g.name]));
  const out = { added: [], renamed: [], same: [] };
  for (const g of guests) {
    if (!known.has(g.phone)) out.added.push(g);
    else if (known.get(g.phone) !== g.name) out.renamed.push(g);
    else out.same.push(g);
  }
  return out;
}

// Existing guests keep createdAt and sentAt: only their name is changed.
async function saveGuests({ added, renamed }, onProgress = () => {}) {
  const { fs } = b.sdk;
  const writes = [
    ...added.map((g) => [g, true]),
    ...renamed.map((g) => [g, false]),
  ];
  for (let i = 0; i < writes.length; i += WRITE_BATCH) {
    const batch = fs.writeBatch(b.db);
    for (const [g, isNew] of writes.slice(i, i + WRITE_BATCH)) {
      const ref = fs.doc(b.db, GUESTS, g.phone);
      if (isNew)
        batch.set(ref, { name: g.name, createdAt: fs.serverTimestamp() });
      else batch.update(ref, { name: g.name });
    }
    await batch.commit();
    onProgress(Math.min(i + WRITE_BATCH, writes.length), writes.length);
  }
}

el.guestFilters.forEach((btn) =>
  btn.addEventListener("click", () => {
    unsentOnly = btn.dataset.guestFilter === "unsent";
    el.guestFilters.forEach((x) =>
      x.setAttribute("aria-pressed", String(x === btn)),
    );
    render();
  }),
);

el.guestForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!guestsReady) return toast("Daftar tamu belum dimuat.");
  const name = cleanName(el.guestName.value, MAX_GUEST_NAME);
  const phone = normalizePhone(el.guestPhone.value);
  if (!name) return toast("Nama masih kosong.");
  if (!phone) return toast("Nomor WhatsApp tidak valid.");
  const diff = compareGuests([{ name, phone }]);
  if (diff.same.length) return toast(`${name} sudah ada di daftar.`);
  if (diff.renamed.length) {
    const old = data.guests.find((g) => g.id === phone);
    if (
      !window.confirm(
        `Nomor ini sudah dipakai "${old.name}". Ganti namanya menjadi "${name}"?`,
      )
    )
      return;
  }
  // Cleared before saving, so the next guest can be typed while this one is on its way.
  const typedPhone = el.guestPhone.value;
  el.guestForm.reset();
  el.guestName.focus();
  el.guestBtn.disabled = true;
  try {
    await saveGuests(diff);
    toast(diff.added.length ? "Tamu ditambahkan." : "Nama tamu diperbarui.");
  } catch (err) {
    saveFailed(err);
    if (!el.guestName.value && !el.guestPhone.value) {
      el.guestName.value = name;
      el.guestPhone.value = typedPhone;
    }
  } finally {
    el.guestBtn.disabled = false;
  }
});

el.importBtn.addEventListener("click", () => el.importFile.click());
el.importFile.addEventListener("change", async () => {
  const file = el.importFile.files[0];
  el.importFile.value = ""; // so the same file can be chosen again after fixing it
  if (!file) return;
  const label = el.importBtn.querySelector("span");
  closeImport();
  el.importBtn.disabled = true;
  label.textContent = "Membaca…";
  try {
    const { guests, skipped } = await readGuestFile(file);
    if (!guests.length && !skipped.length) {
      toast("Tidak ada tamu di file ini. Isi sheet Tamu, bukan sheet Contoh.");
      return;
    }
    pendingImport = { file: file.name, guests, skipped };
    renderImport();
  } catch (err) {
    console.error("[Admin] read file:", err);
    toast("File tidak bisa dibaca. Gunakan .xlsx, .xls, atau .csv.");
  } finally {
    el.importBtn.disabled = false;
    label.textContent = "Unggah Excel";
  }
});

function closeImport() {
  pendingImport = null;
  el.importBox.hidden = true;
}

// Preview of the chosen file. Redrawn when the list changes, so the counts stay right.
function renderImport() {
  if (!pendingImport || busy) return;
  const { file, guests, skipped } = pendingImport;
  const { added, renamed, same } = compareGuests(guests);
  const total = added.length + renamed.length;
  el.importName.textContent = file;
  el.importSum.textContent = guestsReady
    ? [
        `${added.length} baru`,
        `${renamed.length} diperbarui`,
        same.length ? `${same.length} tidak berubah` : "",
        `${skipped.length} dilewati`,
      ]
        .filter(Boolean)
        .join(", ")
    : "Menunggu daftar tamu dimuat…";
  el.importSkipped.hidden = !skipped.length;
  el.importSkipped.querySelector("summary").textContent =
    `Lihat ${skipped.length} baris yang dilewati`;
  el.importSkipped.querySelector("ul").replaceChildren(
    ...skipped.map((s) => {
      const li = document.createElement("li");
      const who = [s.name.slice(0, 60), s.phone.slice(0, 40)]
        .filter(Boolean)
        .join(" · ");
      li.textContent = `Baris ${s.row}: ${s.reason} (${who})`;
      return li;
    }),
  );
  el.importSave.textContent = `Simpan ${total} tamu`;
  el.importSave.disabled = !guestsReady || !total;
  el.importCancel.disabled = false;
  el.importBox.hidden = false;
}

el.importCancel.addEventListener("click", closeImport);
el.importSave.addEventListener("click", async () => {
  if (!pendingImport || busy) return;
  const diff = compareGuests(pendingImport.guests);
  busy = true;
  el.importSave.disabled =
    el.importCancel.disabled =
    el.importBtn.disabled =
      true;
  el.importSave.textContent = "Menyimpan…";
  try {
    await saveGuests(diff, (done, all) => {
      el.importSave.textContent = `Menyimpan ${done}/${all}…`;
    });
    closeImport();
    toast(
      `${diff.added.length} tamu ditambahkan, ${diff.renamed.length} diperbarui.`,
    );
  } catch (err) {
    saveFailed(err);
  } finally {
    busy = false;
    el.importBtn.disabled = false;
    renderImport(); // after a failure: what is still left to save
    render();
  }
});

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
  await fs.deleteDoc(fs.doc(b.db, TABS[name].coll, id));
}

const isDenied = (err) =>
  !!err &&
  /permission-denied|unauthorized|unauthenticated/.test(err.code || "");

async function confirmDelete(name, ids) {
  if (busy || !ids.length) return;
  const what = TABS[name].what;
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
    const results = await Promise.allSettled(
      chunk.map((id) => deleteOne(name, id)),
    );
    results.forEach((r, k) => {
      if (r.status === "fulfilled") {
        done++;
        selected[name].delete(chunk[k]);
      } else {
        failed++;
        if (isDenied(r.reason)) denied = true;
        console.error(
          "[Admin] delete failed:",
          chunk[k],
          r.reason && r.reason.code,
          r.reason,
        );
      }
    });
    label.textContent = `Menghapus ${done + failed}/${ids.length}…`;
  }
  busy = false;

  if (denied && !done)
    toast(
      `Akun ini belum terdaftar sebagai admin di rules (UID: ${user.uid}).`,
    );
  else if (failed)
    toast(
      `${done} dihapus, ${failed} gagal.` +
        (denied ? " Akun ini belum terdaftar sebagai admin." : ""),
    );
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
