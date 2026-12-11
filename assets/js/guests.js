// Invited guests: phone numbers and the public "number -> name" lookup.
// Guests live in Firestore as guests/<phone>, e.g. guests/6281234567890 { name, createdAt, sentAt? }.

const VALID = /^[1-9]\d{7,14}$/; // same pattern as firestore.rules

// Everything a person may type in or around a phone number, but no letters.
const strip = (raw) =>
  String(raw == null ? "" : raw)
    .replace(/\p{Cf}/gu, "") // invisible marks that come along when copying from WhatsApp
    .replace(/^['’]/, "")
    .trim();
const PHONE_CHARS = /^\+?[\d\s().\/\p{Pd}]+$/u;

// "0812-3456-7890", "+62 812…", "62812…" and "812…" (Excel drops the leading 0) all become
// "62812…". Other countries need a "+" or their country code. Returns "" when it can't be a number.
export function normalizePhone(raw) {
  const s = strip(raw);
  if (!PHONE_CHARS.test(s)) return "";
  let d = s.replace(/\D/g, "");
  if (!s.startsWith("+")) {
    if (d.startsWith("00")) d = d.slice(2);
    else if (d.startsWith("0")) d = "62" + d.slice(1);
    else if (d.startsWith("8") && d.length >= 9 && d.length <= 12) d = "62" + d;
  }
  if (d.startsWith("620")) d = "62" + d.slice(3); // +62 (0)812…
  if (d.startsWith("62") && d.length < 10) return "";
  return VALID.test(d) ? d : "";
}

// Is ?to= a phone number (rather than a name)?
export function looksLikePhone(raw) {
  const s = strip(raw);
  return PHONE_CHARS.test(s) && s.replace(/\D/g, "").length >= 8;
}

// 6281234567890 -> +62 812-3456-7890
export function formatPhone(phone) {
  const m = /^62(8\d{2})(\d{3,4})(\d+)$/.exec(phone);
  return m ? `+62 ${m[1]}-${m[2]}-${m[3]}` : "+" + phone;
}

// Looks up one guest with a single REST call, so the cover doesn't wait for the Firebase SDK.
// Returns "" when the number isn't on the list or can't be reached.
export async function lookupGuest(cfg, raw, timeout = 5000) {
  const fb = (cfg && cfg.firebase) || {};
  if (!fb.apiKey || !fb.projectId) return "";
  const coll = (cfg.guests && cfg.guests.collection) || "guests";
  const base =
    `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(fb.projectId)}` +
    `/databases/${encodeURIComponent(fb.database || "(default)")}/documents/${encodeURIComponent(coll)}/`;
  const query = `?key=${encodeURIComponent(fb.apiKey)}&mask.fieldPaths=name`;

  // The exact digits first: links made by /admin/ already hold the full number.
  const digits = strip(raw).replace(/\D/g, "");
  const tries = [...new Set([digits, normalizePhone(raw)])].filter((p) => VALID.test(p));

  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  try {
    for (const phone of tries) {
      const res = await fetch(base + phone + query, { signal: ctl.signal });
      if (res.ok) {
        const doc = await res.json();
        const name = doc.fields && doc.fields.name && doc.fields.name.stringValue;
        return String(name || "").replace(/\s+/g, " ").trim();
      }
      if (res.status !== 404) {
        console.warn("[Tamu] lookup:", res.status);
        return "";
      }
    }
  } catch (err) {
    console.warn("[Tamu] lookup:", err && err.name);
  } finally {
    clearTimeout(timer);
  }
  return "";
}
