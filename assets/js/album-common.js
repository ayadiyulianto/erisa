// Shared bits for the Album Tamu pages (/album/ and /album/tayang/).
const FIREBASE_VERSION = "10.12.2"; // keep in step with wishes.js
const SDK = `https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}`;

export function readConfig() {
  try { return JSON.parse(document.getElementById("wedding-config").textContent) || {}; } catch (e) { return {}; }
}

export function isConfigured(fb) {
  return !!(fb && fb.apiKey && fb.projectId);
}

// Loads only the SDK parts a page needs. Modules stay namespaced (sdk.fs, sdk.st, sdk.auth)
// because several of them export functions with the same names.
export async function connect(fb, { storage = false, auth = false } = {}) {
  const [appMod, fs, st, au] = await Promise.all([
    import(`${SDK}/firebase-app.js`),
    import(`${SDK}/firebase-firestore.js`),
    storage ? import(`${SDK}/firebase-storage.js`) : null,
    auth ? import(`${SDK}/firebase-auth.js`) : null
  ]);
  const app = appMod.initializeApp({
    apiKey: fb.apiKey,
    authDomain: fb.authDomain,
    projectId: fb.projectId,
    storageBucket: fb.storageBucket,
    appId: fb.appId
  });
  return {
    sdk: { fs, st, auth: au },
    db: fb.database ? fs.getFirestore(app, fb.database) : fs.getFirestore(app),
    storage: st ? st.getStorage(app) : null,
    auth: au ? au.getAuth(app) : null
  };
}

// Only accept image links that point at Firebase Storage (the rules enforce this too).
export function safeUrl(u) {
  return typeof u === "string" && u.startsWith("https://firebasestorage.googleapis.com/") ? u : "";
}

export function cleanName(s, max = 50) {
  return String(s || "").replace(/\s+/g, " ").trim().slice(0, max);
}

let toastTimer;
export function toast(msg) {
  const el = document.getElementById("toast");
  if (!el) return;
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 2400);
}

const rtf = typeof Intl !== "undefined" && Intl.RelativeTimeFormat
  ? new Intl.RelativeTimeFormat("id", { numeric: "auto" })
  : null;

export function timeAgo(date) {
  if (!date) return "baru saja";
  if (!rtf) return date.toLocaleString("id-ID");
  const sec = Math.round((date.getTime() - Date.now()) / 1000);
  const steps = [["day", 86400], ["hour", 3600], ["minute", 60]];
  for (const [unit, s] of steps) {
    if (Math.abs(sec) >= s) return rtf.format(Math.round(sec / s), unit);
  }
  return "baru saja";
}
