// Reads a guest list from Excel/CSV for the admin page. Nothing is saved here.
import { normalizePhone } from "./guests.js";

export const MAX_GUEST_NAME = 80; // same limit as firestore.rules

// SheetJS is 0.9 MB, so it is fetched only when a file is actually chosen.
let lib = null;
function loadXlsx() {
  if (!lib)
    lib = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = new URL("./lib/xlsx.full.min.js", import.meta.url).href;
      s.onload = () => resolve(window.XLSX);
      s.onerror = () => {
        lib = null;
        s.remove();
        reject(new Error("xlsx library failed to load"));
      };
      document.head.append(s);
    });
  return lib;
}

const cellText = (v) =>
  (typeof v === "number" && Number.isFinite(v) ? v.toFixed(0) : String(v == null ? "" : v))
    .replace(/\s+/g, " ")
    .trim();

const NAME_HEAD = /\b(nama|name|tamu|guest)/;
const PHONE_HEAD = /\b(no|nomor|nomer)?\s?(hp|wa|whatsapp|telp|tlp|telepon|telpon|phone|ponsel|handphone|mobile)\b/;
const PHONE_HEAD_LOOSE = /\b(nomor|nomer|kontak|contact)\b/;

function findColumns(rows) {
  for (let r = 0; r < Math.min(rows.length, 10); r++) {
    const heads = rows[r].map((v) => cellText(v).toLowerCase().replace(/[._\-/]+/g, " "));
    let phone = heads.findIndex((h) => PHONE_HEAD.test(h));
    if (phone < 0) phone = heads.findIndex((h) => PHONE_HEAD_LOOSE.test(h));
    const name = heads.findIndex((h, i) => i !== phone && NAME_HEAD.test(h));
    if (name >= 0 && phone >= 0) return { name, phone, start: r + 1 };
  }
  return { name: 0, phone: 1, start: 0 };
}

// -> { guests: [{ name, phone }], skipped: [{ row, name, phone, reason }] }, row = row number in Excel.
export function parseGuests(XLSX, bytes) {
  // raw + UTF-8: keep CSV text such as "0812…" and "+62…" exactly as written.
  const book = XLSX.read(bytes, { type: "array", raw: true, codepage: 65001 });
  const names = book.SheetNames.filter((n) => n.trim().toLowerCase() !== "contoh");
  const sheetName = names.find((n) => n.trim().toLowerCase() === "tamu") || names[0];
  const sheet = sheetName && book.Sheets[sheetName];
  const guests = [];
  const skipped = [];
  if (!sheet || !sheet["!ref"]) return { guests, skipped };

  const firstRow = XLSX.utils.decode_range(sheet["!ref"]).s.r + 1;
  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: "", blankrows: true });
  const col = findColumns(rows);
  const seen = new Map();
  for (let r = col.start; r < rows.length; r++) {
    const name = cellText(rows[r][col.name]);
    const rawPhone = cellText(rows[r][col.phone]);
    if (!name && !rawPhone) continue;
    const row = firstRow + r;
    const phone = normalizePhone(rawPhone);
    const skip = (reason) => skipped.push({ row, name, phone: rawPhone, reason });
    if (!name) skip("nama kosong");
    else if (name.length > MAX_GUEST_NAME) skip(`nama lebih dari ${MAX_GUEST_NAME} karakter`);
    else if (!rawPhone) skip("nomor kosong");
    else if (!phone) skip("nomor tidak valid");
    else if (seen.has(phone)) skip(`nomor sama dengan baris ${seen.get(phone)}`);
    else {
      seen.set(phone, row);
      guests.push({ name, phone });
    }
  }
  return { guests, skipped };
}

export async function readGuestFile(file) {
  const [XLSX, buf] = await Promise.all([loadXlsx(), file.arrayBuffer()]);
  return parseGuests(XLSX, new Uint8Array(buf));
}
