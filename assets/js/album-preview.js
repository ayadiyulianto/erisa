// "Album Tamu" on the invitation: swaps the sample photos for the newest guest uploads.
// One Firestore REST query (album reads are public in firestore.rules), so the invitation
// doesn't load the Firebase SDK. Any failure, or an empty album, keeps the samples.
import { readConfig, safeUrl, cleanName } from "./album-common.js";

const LIMIT = 6;
const TIMEOUT = 5000;

const list = document.getElementById("album-preview");
const caption = document.getElementById("album-preview-caption");

async function fetchLatest(cfg) {
  const fb = cfg.firebase || {};
  if (!fb.apiKey || !fb.projectId) return [];
  const coll = (cfg.album && cfg.album.collection) || "album";
  const url =
    `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(fb.projectId)}` +
    `/databases/${encodeURIComponent(fb.database || "(default)")}/documents:runQuery` +
    `?key=${encodeURIComponent(fb.apiKey)}`;
  const body = {
    structuredQuery: {
      from: [{ collectionId: coll }],
      select: { fields: [{ fieldPath: "name" }, { fieldPath: "thumb" }, { fieldPath: "url" }] },
      orderBy: [{ field: { fieldPath: "createdAt" }, direction: "DESCENDING" }],
      limit: LIMIT
    }
  };

  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: ctl.signal
    });
    if (!res.ok) {
      console.warn("[Album] preview:", res.status);
      return [];
    }
    const rows = await res.json();
    return (Array.isArray(rows) ? rows : [])
      .map((r) => (r.document && r.document.fields) || null)
      .filter(Boolean)
      .map((f) => {
        const str = (k) => (f[k] && f[k].stringValue) || "";
        return { name: cleanName(str("name")), src: safeUrl(str("thumb")) || safeUrl(str("url")) };
      })
      .filter((p) => p.src);
  } catch (err) {
    console.warn("[Album] preview:", err && err.name);
    return [];
  } finally {
    clearTimeout(timer);
  }
}

function render(photos) {
  const href = list.dataset.href || "/album/";
  const items = photos.map((p, i) => {
    const li = document.createElement("li");
    const a = document.createElement("a");
    a.className = "album-grid__item";
    a.href = href;
    a.setAttribute("aria-label", p.name ? `Foto dari ${p.name}` : `Foto album ${i + 1}`);
    const img = document.createElement("img");
    img.src = p.src;
    img.alt = "";
    img.loading = "lazy";
    img.decoding = "async";
    a.appendChild(img);
    if (p.name) {
      const span = document.createElement("span");
      span.textContent = p.name; // textContent => never parsed as HTML
      a.appendChild(span);
    }
    li.appendChild(a);
    return li;
  });
  list.replaceChildren(...items);
  list.classList.add("is-live");
  if (caption) caption.textContent = "Foto terbaru dari para tamu";
}

async function load() {
  const photos = await fetchLatest(readConfig());
  if (photos.length) render(photos);
}

if (list) {
  // Only ask Firebase when the section is close, so guests who never scroll there cost nothing.
  if ("IntersectionObserver" in window) {
    const obs = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        obs.disconnect();
        load();
      }
    }, { rootMargin: "600px 0px" });
    obs.observe(list);
  } else {
    load();
  }
}
