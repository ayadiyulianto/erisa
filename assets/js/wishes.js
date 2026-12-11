// Kartu Ucapan — stores and lists wishes in Firebase Firestore.
const FIREBASE_VERSION = "10.12.2";
const MAX_NAME = 50;
const MAX_MESSAGE = 500;

const form = document.getElementById("wish-form");
const list = document.getElementById("wish-list");
const statusEl = document.getElementById("wish-status");
const totalEl = document.getElementById("wish-total");
const submitBtn = document.getElementById("wish-submit");
const nameInput = document.getElementById("wish-name");
const messageInput = document.getElementById("wish-message");

let config = {};
try { config = JSON.parse(document.getElementById("wedding-config").textContent); } catch (e) {}
const fb = config.firebase || {};
const toast = (m) => (window.weddingToast ? window.weddingToast(m) : null);

function setStatus(text, isError) {
  statusEl.textContent = text;
  statusEl.classList.toggle("error", !!isError);
}

function emptyItem(text) {
  const li = document.createElement("li");
  li.className = "empty";
  li.textContent = text;
  return li;
}

const rtf = typeof Intl !== "undefined" && Intl.RelativeTimeFormat
  ? new Intl.RelativeTimeFormat("id", { numeric: "auto" })
  : null;

function timeAgo(date) {
  if (!date) return "baru saja";
  const sec = Math.round((date.getTime() - Date.now()) / 1000);
  const steps = [["year", 31536000], ["month", 2592000], ["week", 604800], ["day", 86400], ["hour", 3600], ["minute", 60]];
  if (!rtf) return date.toLocaleString("id-ID");
  for (const [unit, s] of steps) {
    if (Math.abs(sec) >= s) return rtf.format(Math.round(sec / s), unit);
  }
  return "baru saja";
}

function render(docs) {
  list.replaceChildren();
  if (!docs.length) {
    list.appendChild(emptyItem("Belum ada ucapan. Jadilah yang pertama ✿"));
    totalEl.textContent = "";
    return;
  }
  totalEl.textContent = docs.length + " ucapan";
  for (const d of docs) {
    const data = d.data();
    const li = document.createElement("li");
    const name = document.createElement("strong");
    const msg = document.createElement("p");
    const time = document.createElement("time");
    name.textContent = String(data.name || "").slice(0, MAX_NAME);
    msg.textContent = String(data.message || "").slice(0, MAX_MESSAGE);
    const date = data.createdAt && data.createdAt.toDate ? data.createdAt.toDate() : null;
    time.textContent = timeAgo(date);
    if (date) time.dateTime = date.toISOString();
    li.append(name, msg, time);
    list.appendChild(li);
  }
}

async function init() {
  if (!form) return;

  if (!fb.apiKey || !fb.projectId) {
    list.appendChild(emptyItem("Kartu ucapan belum dikonfigurasi (Firebase)."));
    submitBtn.disabled = true;
    setStatus("Fitur ucapan belum dikonfigurasi.", true);
    return;
  }

  let sdk;
  try {
    const base = `https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}`;
    const [appMod, storeMod] = await Promise.all([
      import(`${base}/firebase-app.js`),
      import(`${base}/firebase-firestore.js`)
    ]);
    sdk = { ...appMod, ...storeMod };
  } catch (e) {
    list.appendChild(emptyItem("Gagal memuat ucapan. Periksa koneksi internet Anda."));
    submitBtn.disabled = true;
    return;
  }

  const app = sdk.initializeApp({
    apiKey: fb.apiKey,
    authDomain: fb.authDomain,
    projectId: fb.projectId,
    appId: fb.appId
  });
  const db = fb.database ? sdk.getFirestore(app, fb.database) : sdk.getFirestore(app);
  const col = sdk.collection(db, (config.wishes && config.wishes.collection) || "wishes");

  list.appendChild(emptyItem("Memuat ucapan…"));
  sdk.onSnapshot(
    sdk.query(col, sdk.orderBy("createdAt", "desc"), sdk.limit(100)),
    (snap) => render(snap.docs),
    (err) => {
      console.error("[Kartu Ucapan] load failed:", err && err.code, err);
      list.replaceChildren(emptyItem("Gagal memuat ucapan."));
    }
  );

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = nameInput.value.replace(/\s+/g, " ").trim();
    const message = messageInput.value.trim();
    if (!name || name.length > MAX_NAME) return setStatus("Mohon isi nama (maks. 50 karakter).", true);
    if (!message || message.length > MAX_MESSAGE) return setStatus("Mohon isi ucapan (maks. 500 karakter).", true);

    submitBtn.disabled = true;
    setStatus("Mengirim…");
    try {
      await sdk.addDoc(col, { name, message, createdAt: sdk.serverTimestamp() });
      messageInput.value = "";
      messageInput.dispatchEvent(new Event("input"));
      setStatus("Terima kasih atas ucapan & doanya!");
      toast("Ucapan terkirim ✓");
    } catch (err) {
      console.error("[Kartu Ucapan] send failed:", err && err.code, err);
      setStatus("Gagal mengirim ucapan. Coba lagi.", true);
    } finally {
      setTimeout(() => { submitBtn.disabled = false; }, 3000);
    }
  });
}

init();
