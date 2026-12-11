// Album Tamu image pipeline: crop → filter (per-pixel, works on every browser) → frame + caption.
// The same render() draws the small live preview and the full-size photo that is uploaded.

// ---------- Filters ----------
// contrast/sat: multipliers · bright: added to every channel · r/g/b: colour shift (strongest in
// mid-tones) · lift: fades the blacks · vignette: 0–1 darkening of the edges · grain: noise amount.
export const FILTERS = [
  { id: "asli", label: "Asli" },
  { id: "hangat", label: "Hangat", contrast: 1.06, sat: 1.1, r: 16, g: 5, b: -16, lift: 6, vignette: 0.28, grain: 5 },
  { id: "cerah", label: "Cerah", contrast: 1.12, sat: 1.38, bright: 8, vignette: 0.1 },
  { id: "mono", label: "Mono", mono: true, contrast: 1.22, bright: 2, vignette: 0.35, grain: 9 },
  { id: "vintage", label: "Vintage", contrast: 0.9, sat: 0.72, r: 14, g: 6, b: -12, lift: 32, vignette: 0.42, grain: 14 },
  { id: "biru", label: "Biru", contrast: 1.05, sat: 0.86, r: -10, g: 2, b: 18, lift: 10, vignette: 0.24, grain: 4 }
];

// ---------- Frames ----------
// SVG overlays in assets/img/frames/<id>-p.svg (portrait 1440×1920) and <id>-l.svg (landscape 1920×1440).
// ink/shadow style the caption that is drawn on top of the frame.
export const FRAMES = [
  { id: "none", label: "Tanpa bingkai" },
  { id: "bunga", label: "Bunga", ink: "#0b3d91" },
  { id: "polaroid", label: "Polaroid", ink: "#0b3d91" },
  { id: "kupu", label: "Kupu-kupu", ink: "#ffffff", shadow: true }
];

export const byId = (list, id) => list.find((x) => x.id === id) || list[0];

// ---------- Crop ----------
// Portrait sources become 3:4, landscape sources 4:3, cropped from the centre.
export function cropFor(sw, sh) {
  const portrait = sh >= sw;
  const ratio = portrait ? 3 / 4 : 4 / 3; // width / height
  let cw = sw, ch = sh;
  if (sw / sh > ratio) cw = Math.round(sh * ratio);
  else ch = Math.round(sw / ratio);
  return { sx: Math.round((sw - cw) / 2), sy: Math.round((sh - ch) / 2), sw: cw, sh: ch, orient: portrait ? "p" : "l" };
}

// Output size for a crop: long edge between 1280 and 1920 px.
export function outputSize(crop) {
  const long = Math.max(1280, Math.min(1920, Math.max(crop.sw, crop.sh)));
  const short = Math.round(long * 3 / 4);
  return crop.orient === "p" ? { w: short, h: long } : { w: long, h: short };
}

// ---------- Filter implementation ----------
const lutCache = new Map();
function luts(f) {
  if (lutCache.has(f.id)) return lutCache.get(f.id);
  const c = f.contrast ?? 1, br = f.bright ?? 0, lift = f.lift ?? 0;
  const tone = new Uint8ClampedArray(256);
  for (let i = 0; i < 256; i++) tone[i] = (i - 128) * c + 128 + br;
  const channel = (shift) => {
    const t = new Uint8ClampedArray(256);
    for (let i = 0; i < 256; i++) {
      const mid = 1 - Math.abs(i - 128) / 256; // 0.5 at the ends, 1 in the middle
      const v = i + shift * mid;
      t[i] = lift + v * (255 - lift) / 255;
    }
    return t;
  };
  const out = { tone, R: channel(f.r ?? 0), G: channel(f.g ?? 0), B: channel(f.b ?? 0) };
  lutCache.set(f.id, out);
  return out;
}

const vigCache = new Map();
function vignetteMask(w, h, amount) {
  const key = `${w}x${h}x${amount}`;
  if (vigCache.has(key)) return vigCache.get(key);
  if (vigCache.size > 4) vigCache.clear();
  const m = new Float32Array(w * h);
  const cx = w / 2, cy = h / 2;
  for (let y = 0; y < h; y++) {
    const dy = (y - cy) / cy;
    for (let x = 0; x < w; x++) {
      const dx = (x - cx) / cx;
      const d = Math.min(1, (dx * dx + dy * dy) / 2); // 0 centre → 1 corner
      const s = d < 0.2 ? 0 : (d - 0.2) / 0.8;
      m[y * w + x] = 1 - amount * s * s * (3 - 2 * s);
    }
  }
  vigCache.set(key, m);
  return m;
}

let seed = 1234567;
function rand() { // xorshift: fast, good enough for film grain
  seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
  return (seed >>> 0) / 4294967296;
}

export function applyFilter(ctx, w, h, f) {
  if (!f || f.id === "asli") return;
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  const { tone, R, G, B } = luts(f);
  const sat = f.sat ?? 1, mono = !!f.mono;
  const vig = f.vignette ? vignetteMask(w, h, f.vignette) : null;
  const grain = f.grain ? f.grain * (w / 1440) ** 0.5 : 0; // keep grain similar on small previews
  for (let p = 0, i = 0; p < d.length; p += 4, i++) {
    let r = tone[d[p]], g = tone[d[p + 1]], b = tone[d[p + 2]];
    if (mono) {
      r = g = b = 0.299 * r + 0.587 * g + 0.114 * b;
    } else if (sat !== 1) {
      const l = 0.299 * r + 0.587 * g + 0.114 * b;
      r = l + (r - l) * sat; g = l + (g - l) * sat; b = l + (b - l) * sat;
    }
    r = R[r < 0 ? 0 : r > 255 ? 255 : r | 0];
    g = G[g < 0 ? 0 : g > 255 ? 255 : g | 0];
    b = B[b < 0 ? 0 : b > 255 ? 255 : b | 0];
    if (vig) { const m = vig[i]; r *= m; g *= m; b *= m; }
    if (grain) { const n = (rand() - 0.5) * 2 * grain; r += n; g += n; b += n; }
    d[p] = r; d[p + 1] = g; d[p + 2] = b; // Uint8ClampedArray clamps for us
  }
  ctx.putImageData(img, 0, 0);
}

// ---------- Frame images ----------
const frameCache = new Map();
export function loadFrame(base, frame, orient) {
  if (!frame || frame.id === "none") return Promise.resolve(null);
  const key = `${frame.id}-${orient}`;
  if (!frameCache.has(key)) {
    const p = new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("frame failed: " + key));
      img.src = `${base}${key}.svg`;
    });
    p.catch(() => frameCache.delete(key)); // allow a retry later
    frameCache.set(key, p);
  }
  return frameCache.get(key);
}

let fontsReady = null;
export function loadFonts() {
  if (!fontsReady) {
    fontsReady = document.fonts && document.fonts.load
      ? Promise.all([
          document.fonts.load('120px "Great Vibes"'),
          document.fonts.load('500 34px "Montserrat"')
        ]).catch(() => null)
      : Promise.resolve();
  }
  return fontsReady;
}

function drawCaption(ctx, w, h, frame, caption) {
  if (!caption || (!caption.main && !caption.sub)) return;
  const u = Math.min(w, h) / 1440;
  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = frame.ink || "#0b3d91";
  if (frame.shadow) { ctx.shadowColor = "rgba(5, 20, 50, .55)"; ctx.shadowBlur = 18 * u; ctx.shadowOffsetY = 3 * u; }
  if (caption.main) {
    ctx.font = `${Math.round(118 * u)}px "Great Vibes", cursive`;
    ctx.fillText(caption.main, w / 2, h - 150 * u, w * 0.8);
  }
  if (caption.sub) {
    ctx.font = `500 ${Math.round(34 * u)}px Montserrat, system-ui, sans-serif`;
    ctx.fillText(caption.sub, w / 2, h - 82 * u, w * 0.8);
  }
  ctx.restore();
}

// Draws src (video, image or canvas) cropped to `crop` into a w×h context, then filter + frame.
export function render(ctx, src, crop, w, h, { filter, frame, frameImg, mirror, caption }) {
  ctx.save();
  if (mirror) { ctx.translate(w, 0); ctx.scale(-1, 1); }
  ctx.drawImage(src, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, w, h);
  ctx.restore();
  applyFilter(ctx, w, h, filter);
  if (frame && frame.id !== "none" && frameImg) {
    ctx.drawImage(frameImg, 0, 0, w, h);
    drawCaption(ctx, w, h, frame, caption);
  }
}

export function toBlob(canvas, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("toBlob failed"))), "image/jpeg", quality);
  });
}
