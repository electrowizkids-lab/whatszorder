// src/logoColour.ts — the menu board's colour, picked from the shop's logo
// ─────────────────────────────────────────────────────────────
// The logo arrives as a small PNG (cards.ts asks Cloudinary for 240 px on
// white). We read its pixels, find its strongest colour, and choose the
// nearest of a few deep colours that look good behind white type and as
// ink on cream paper. A black, grey or very pale logo gets charcoal.
// Anything unexpected (an unusual PNG) simply returns null, and the board
// takes a colour from the shop's name instead.
// ─────────────────────────────────────────────────────────────
import zlib from 'zlib';

// Deep menu colours. White text on each, and each as text on the board's
// cream paper, is comfortably readable (checked in the tests).
export const MENU_COLOURS: { name: string; hex: string; hue: number | null }[] = [
  { name: 'Burgundy', hex: '#6B1D2A', hue: 350 },
  { name: 'Berry', hex: '#7A1E4C', hue: 330 },
  { name: 'Plum', hex: '#5B2470', hue: 284 },
  { name: 'Indigo', hex: '#3A2E8C', hue: 248 },
  { name: 'Navy', hex: '#173E6B', hue: 212 },
  { name: 'Petrol', hex: '#0F4C5C', hue: 192 },
  { name: 'Teal', hex: '#0F5E57', hue: 174 },
  { name: 'Forest', hex: '#1F5130', hue: 140 },
  { name: 'Olive', hex: '#4F5A1E', hue: 72 },
  { name: 'Ochre', hex: '#7A4A05', hue: 38 },
  { name: 'Terracotta', hex: '#8A3B1E', hue: 16 },
  { name: 'Charcoal', hex: '#2B2F2C', hue: null },
];
const CHARCOAL = '#2B2F2C';

type Pixels = { w: number; h: number; rgba: Uint8Array };

// A plain PNG decoder: grey, RGB, palette, grey+alpha and RGBA, at any
// bit depth, not interlaced. That covers what Cloudinary sends; null for
// anything else.
export function decodePng(buf: Buffer): Pixels | null {
  try {
    if (buf.length < 33 || buf.readUInt32BE(0) !== 0x89504e47 || buf.readUInt32BE(4) !== 0x0d0a1a0a) return null;
    let p = 8, w = 0, h = 0, depth = 0, type = 0, interlace = 0;
    let palette: Buffer | null = null, trns: Buffer | null = null;
    const idat: Buffer[] = [];
    while (p + 8 <= buf.length) {
      const len = buf.readUInt32BE(p);
      const kind = buf.toString('latin1', p + 4, p + 8);
      const data = buf.subarray(p + 8, p + 8 + len);
      if (kind === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); depth = data[8]; type = data[9]; interlace = data[12]; }
      else if (kind === 'PLTE') palette = data;
      else if (kind === 'tRNS') trns = data;
      else if (kind === 'IDAT') idat.push(data);
      else if (kind === 'IEND') break;
      p += 12 + len;
    }
    const channels = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as Record<number, number>)[type];
    const depthOk = [1, 2, 4, 8, 16].includes(depth) && (depth >= 8 || type === 0 || type === 3) && !(type === 3 && depth === 16);
    if (!channels || !depthOk || interlace !== 0 || !w || !h || w * h > 1_000_000) return null;
    if (type === 3 && !palette) return null;
    const raw = zlib.inflateSync(Buffer.concat(idat));
    const bpp = Math.max(1, (channels * depth) >> 3);      // bytes per pixel, for the filters
    const stride = Math.ceil((w * channels * depth) / 8);  // bytes per row
    if (raw.length < h * (stride + 1)) return null;
    const out = new Uint8Array(w * h * 4);
    const prev = new Uint8Array(stride), cur = new Uint8Array(stride);
    const max = (1 << Math.min(depth, 8)) - 1;
    // sample i of the row, as 0–255 (or the palette index)
    const sample = (i: number) => {
      if (depth === 8) return cur[i];
      if (depth === 16) return cur[i * 2];
      const bit = i * depth;
      return (cur[bit >> 3] >> (8 - depth - (bit & 7))) & max;
    };
    const level = (v: number) => (depth < 8 ? Math.round((v * 255) / max) : v);
    for (let y = 0; y < h; y++) {
      const f = raw[y * (stride + 1)];
      const row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
      for (let i = 0; i < stride; i++) {
        const a = i >= bpp ? cur[i - bpp] : 0, b = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
        let v = row[i];
        if (f === 1) v += a;
        else if (f === 2) v += b;
        else if (f === 3) v += (a + b) >> 1;
        else if (f === 4) { const pp = a + b - c, pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
        else if (f !== 0) return null;
        cur[i] = v & 255;
      }
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4, s = x * channels;
        if (type === 0) { out[o] = out[o + 1] = out[o + 2] = level(sample(s)); out[o + 3] = 255; }
        else if (type === 2) { out[o] = sample(s); out[o + 1] = sample(s + 1); out[o + 2] = sample(s + 2); out[o + 3] = 255; }
        else if (type === 3) { const k = sample(s); out[o] = palette![k * 3] ?? 0; out[o + 1] = palette![k * 3 + 1] ?? 0; out[o + 2] = palette![k * 3 + 2] ?? 0; out[o + 3] = trns && k < trns.length ? trns[k] : 255; }
        else if (type === 4) { out[o] = out[o + 1] = out[o + 2] = sample(s); out[o + 3] = sample(s + 1); }
        else { out[o] = sample(s); out[o + 1] = sample(s + 1); out[o + 2] = sample(s + 2); out[o + 3] = sample(s + 3); }
      }
      prev.set(cur);
    }
    return { w, h, rgba: out };
  } catch {
    return null;
  }
}

function hsl(r: number, g: number, b: number) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  if (d === 0) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  let h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h *= 60; if (h < 0) h += 360;
  return { h, s, l };
}

// The logo's strongest hue, or 'grey' for a logo without colour, or null
// when the picture can't be read (or is blank).
export function logoHue(png: Buffer): number | 'grey' | null {
  const px = decodePng(png);
  if (!px) return null;
  const bins = new Float64Array(24), sums = new Float64Array(24);
  let inked = 0, coloured = 0;
  for (let i = 0; i < px.w * px.h; i++) {
    const o = i * 4;
    if (px.rgba[o + 3] < 128) continue;
    const { h, s, l } = hsl(px.rgba[o], px.rgba[o + 1], px.rgba[o + 2]);
    if (l > 0.93) continue; // the white around the logo
    inked++;
    if (s < 0.28 || l < 0.1 || l > 0.9) continue;
    const k = Math.floor(h / 15) % 24, wgt = s;
    bins[k] += wgt; sums[k] += h * wgt; coloured += wgt;
  }
  if (!inked) return null;
  if (coloured < inked * 0.06) return 'grey';
  let best = 0;
  for (let k = 1; k < 24; k++) if (bins[k] > bins[best]) best = k;
  return sums[best] / bins[best];
}

const hueGap = (a: number, b: number) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };

// The menu colour for a logo, or null when the logo can't be read.
export function colourFromLogo(png: Buffer | null): string | null {
  if (!png) return null;
  const h = logoHue(png);
  if (h === null) return null;
  if (h === 'grey') return CHARCOAL;
  let best = MENU_COLOURS[0];
  for (const c of MENU_COLOURS) if (c.hue !== null && hueGap(c.hue, h) < hueGap(best.hue!, h)) best = c;
  return best.hex;
}

// Without a logo: a colour of its own for each shop, from its name.
export function colourFromName(name: string): string {
  let x = 2166136261;
  for (const ch of String(name)) { x ^= ch.codePointAt(0)!; x = Math.imul(x, 16777619); }
  const chromatic = MENU_COLOURS.filter(c => c.hue !== null);
  return chromatic[(x >>> 0) % chromatic.length].hex;
}
