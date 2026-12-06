// src/cards.ts — auto-made photo cards for products without a photo
// ─────────────────────────────────────────────────────────────
// The WhatsApp menu is a row of swipeable photo cards, and every card
// needs a picture. When a merchant hasn't uploaded one, Yanvio draws a
// clean card instead: shop name, product name, price — on a colour
// picked from the product name, so the same product always looks the
// same and neighbouring products look different.
//
// Drawn as SVG and turned into a PNG with resvg (no browser needed).
// The font ships with the backend in assets/fonts (Inter, SIL OFL).
// Everything important sits in the middle band, so the card still
// reads if WhatsApp trims the top and bottom on narrow screens.
// When the shop has uploaded a logo, it sits in the corner of the card
// (otherwise a shopping bag does).
// WhatsApp downloads the pictures from this server: see cardRoute.
// ─────────────────────────────────────────────────────────────
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import axios from 'axios';
import type { Request, Response } from 'express';

const SIZE = 800;
const FONT_DIR = path.join(__dirname, '..', 'assets', 'fonts');
const FONT_FILES = ['Inter_700Bold.ttf', 'Inter_500Medium.ttf'].map(f => path.join(FONT_DIR, f));

// Deep, readable colour pairs (top-left → bottom-right). White text
// sits on all of them with comfortable contrast.
const PALETTES: [string, string][] = [
  ['#0F5E57', '#14907F'], // teal
  ['#3A2E8C', '#5B4FD1'], // indigo
  ['#8A3B12', '#C2621B'], // copper
  ['#7A1E3A', '#B83A5E'], // berry
  ['#1F5130', '#2F7D4A'], // forest
  ['#173E6B', '#2C6CB0'], // ocean
  ['#5B2470', '#8E44AD'], // plum
  ['#4A4A12', '#7A7A1F'], // olive
];

function hash(s: string) {
  let h = 2166136261;
  for (const ch of s) { h ^= ch.codePointAt(0)!; h = Math.imul(h, 16777619); }
  return h >>> 0;
}

const esc = (s: string) => s
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&apos;');

// Emoji and pictographs aren't in the font; drop them rather than
// printing empty boxes.
const clean = (s: string) => s
  .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu, '')
  .replace(/\s+/g, ' ').trim();

// Greedy word wrap by estimated width. Inter Bold averages roughly
// 0.56 em per character; good enough for line breaking.
function wrap(text: string, fontSize: number, maxWidth: number, maxLines: number): string[] {
  const perLine = Math.max(4, Math.floor(maxWidth / (fontSize * 0.56)));
  const words = text.split(' ');
  const lines: string[] = [];
  let line = '';
  for (let w of words) {
    while (w.length > perLine) {             // one very long word
      if (line) { lines.push(line); line = ''; }
      lines.push(w.slice(0, perLine - 1) + '-');
      w = w.slice(perLine - 1);
    }
    const next = line ? `${line} ${w}` : w;
    if (next.length <= perLine) line = next;
    else { lines.push(line); line = w; }
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    let last = kept[maxLines - 1];
    while (last.length > perLine - 1) last = last.slice(0, -1);
    kept[maxLines - 1] = last.replace(/[\s,.;:-]+$/, '') + '…';
    return kept;
  }
  return lines;
}

export type CardInput = { shop: string; name: string; price: string; unit?: string; logo?: string };

// How wide each price character is in Inter Bold at 38px, so the white
// price chip fits its text with even space on both sides.
const PRICE_ADVANCE: Record<string, number> = {
  '0': 25.6, '1': 16.4, '2': 23.9, '3': 24.5, '4': 25.7, '5': 23.6, '6': 24.7,
  '7': 22.8, '8': 24.7, '9': 24.7, '.': 12.7, ',': 12.7, '£': 24.3,
};

// `logoPng` is the shop's logo as PNG bytes (see logoPng below), or null
// for the shopping bag.
export function productCardSvg({ shop, name, price, unit }: CardInput, logoPng: Buffer | null = null): string {
  const title = clean(name) || 'Product';
  const [c1, c2] = PALETTES[hash(title) % PALETTES.length];

  // Bigger type for short names; up to three lines for long ones.
  const fontSize = title.length <= 14 ? 84 : title.length <= 26 ? 70 : title.length <= 44 ? 58 : 50;
  const lines = wrap(title, fontSize, SIZE - 160, 3);
  const lineH = Math.round(fontSize * 1.14);
  const blockH = lines.length * lineH;
  const priceY = 400 + blockH / 2 + 70;               // chip sits under the name
  const firstY = 400 - blockH / 2 + fontSize * 0.82 - 30;

  const shopLine = clean(shop).toUpperCase().slice(0, 34);
  const unitLine = clean(unit || '').slice(0, 28);
  const chipText = clean(price);
  const chipW = Math.round([...chipText].reduce((w, ch) => w + (PRICE_ADVANCE[ch] ?? 24), 0) + 64);

  const nameSvg = lines.map((l, i) =>
    `<text x="80" y="${Math.round(firstY + i * lineH)}" font-family="Inter" font-weight="700" font-size="${fontSize}" fill="#FFFFFF">${esc(l)}</text>`
  ).join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/>
    </linearGradient>
  </defs>
  <rect width="${SIZE}" height="${SIZE}" fill="url(#g)"/>
  <circle cx="690" cy="110" r="230" fill="#FFFFFF" fill-opacity="0.07"/>
  <circle cx="90" cy="760" r="260" fill="#000000" fill-opacity="0.08"/>
  <text x="80" y="142" font-family="Inter" font-weight="500" font-size="30" letter-spacing="3" fill="#FFFFFF" fill-opacity="0.78">${esc(shopLine)}</text>
  <rect x="80" y="166" width="56" height="5" rx="2.5" fill="#FFFFFF" fill-opacity="0.55"/>
  ${nameSvg}
  <rect x="80" y="${Math.round(priceY - 50)}" width="${chipW}" height="68" rx="34" fill="#FFFFFF"/>
  <text x="${80 + 32}" y="${Math.round(priceY - 4)}" font-family="Inter" font-weight="700" font-size="38" fill="${c1}">${esc(chipText)}</text>
  ${unitLine ? `<text x="${80 + chipW + 22}" y="${Math.round(priceY - 4)}" font-family="Inter" font-weight="500" font-size="32" fill="#FFFFFF" fill-opacity="0.85">${esc(unitLine)}</text>` : ''}
  ${logoPng ? `<rect x="572" y="572" width="168" height="168" rx="30" fill="#FFFFFF"/>
  <image x="586" y="586" width="140" height="140" preserveAspectRatio="xMidYMid meet" href="data:image/png;base64,${logoPng.toString('base64')}"/>`
  : `<g transform="translate(604 604)" fill="none" stroke="#FFFFFF" stroke-opacity="0.35" stroke-width="10" stroke-linecap="round" stroke-linejoin="round">
    <path d="M18 52h104l-12 72H30z"/><path d="M44 52c0-24 12-38 26-38s26 14 26 38"/>
  </g>`}
</svg>`;
}

// ── Drawing ──────────────────────────────────────────────────
// resvg is a native library, so it's loaded on first use rather than at
// start-up: a missing or broken install can only switch the drawn cards
// off (the menu then goes out as a list). It can't stop the server.
let resvg: typeof import('@resvg/resvg-js') | null = null;
let setupProblem: string | null | undefined; // undefined = not checked yet

function drawingProblem(): string | null {
  if (setupProblem !== undefined) return setupProblem;
  const missing = FONT_FILES.filter(f => !fs.existsSync(f));
  if (missing.length) {
    setupProblem = `card fonts missing: ${missing.map(m => path.basename(m)).join(', ')} (expected in assets/fonts)`;
    return setupProblem;
  }
  try {
    resvg = require('@resvg/resvg-js');
    setupProblem = null;
  } catch (e: any) {
    setupProblem = `the card drawing library didn't load (${String(e.message).split('\n')[0]}); run npm install @resvg/resvg-js@2.6.2`;
  }
  return setupProblem;
}

// PNG bytes for a product without a photo.
export function renderProductCard(input: CardInput, logoPng: Buffer | null = null): Buffer {
  const problem = drawingProblem();
  if (problem) throw new Error(problem);
  const r = new resvg!.Resvg(productCardSvg(input, logoPng), {
    fitTo: { mode: 'width', value: SIZE },
    font: { fontFiles: FONT_FILES, loadSystemFonts: false, defaultFontFamily: 'Inter' },
  });
  return r.render().asPng();
}

// ── Serving drawn cards to WhatsApp ─────────────────────────
// WhatsApp downloads each card picture from a public link at the moment
// the menu is sent. A drawn card's link points back at this server and
// carries the card's own text, signed, so /card/... draws exactly the
// cards the bot asked for and nothing else. New name or price means a
// new link, so WhatsApp never shows an out-of-date picture.
//
// The signing key is made fresh at start-up, which is fine: WhatsApp
// fetches a link within seconds of the message going out. (If this ever
// runs on more than one server, give them all the same CARD_SECRET.)
const SECRET = process.env.CARD_SECRET || crypto.randomBytes(32).toString('hex');
// (The menu board's links, in board.ts, are signed the same way.)
export const sign = (data: string) => crypto.createHmac('sha256', SECRET).update(data).digest('base64url').slice(0, 24);

export function publicBase(): string | null {
  const b = (process.env.PUBLIC_BASE_URL || process.env.RENDER_EXTERNAL_URL || '').trim().replace(/\/+$/, '');
  return /^https:\/\/[^/\s]+$/.test(b) ? b : null;
}

// Why drawn cards can't be used here, or null when they can.
export function drawnCardsProblem(): string | null {
  if (!publicBase()) {
    return 'this server has no public https address (Render sets RENDER_EXTERNAL_URL; anywhere else, set PUBLIC_BASE_URL)';
  }
  return drawingProblem();
}

// Where WhatsApp can fetch this card. Throws when drawn cards can't work
// here, so the menu can fall back to the list straight away.
export function productCardUrl(input: CardInput): string {
  const problem = drawnCardsProblem();
  if (problem) throw new Error(problem);
  const card = JSON.stringify({ s: input.shop, n: input.name, p: input.price, u: input.unit || '', ...(input.logo ? { l: input.logo } : {}) });
  const data = Buffer.from(card, 'utf8').toString('base64url');
  return `${publicBase()}/card/${sign(data)}/${data}.png`;
}

const drawn = new Map<string, Buffer>(); // the most recent cards, oldest first
const DRAWN_KEEP = 60;

export function sameSignature(a: string, b: string) {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

// ── The shop's logo, for the corner of the card ──
// Logos are uploaded to Cloudinary from the dashboard. Cloudinary hands
// us a small PNG on a white square, whatever was uploaded; any other
// address is ignored (this server only fetches from Cloudinary). Kept
// in memory by address (a new upload means a new address), and fetched
// once for all the cards of a menu. A logo that couldn't be fetched is
// tried again a couple of minutes later.
type KeptLogo = { png: Promise<Buffer | null>; failedAt?: number };
const logos = new Map<string, KeptLogo>();
const LOGOS_KEEP = 40;
const LOGO_RETRY_MS = 2 * 60 * 1000;
export function cloudinaryLogo(url: string, size = 240): string | null {
  const m = String(url || '').match(/^(https:\/\/res\.cloudinary\.com\/[A-Za-z0-9_-]+\/image\/upload\/)([^?#\s]+)$/);
  if (!m) return null;
  const rest = m[2].replace(/\.(jpe?g|png|webp|heic|heif|avif|gif|bmp|tiff?|svg)$/i, '.png');
  return `${m[1]}c_pad,b_white,w_${size},h_${size},f_png/${rest}`;
}
async function fetchLogo(url: string): Promise<Buffer | null> {
  const src = cloudinaryLogo(url);
  if (!src) return null;
  try {
    const r = await axios.get(src, { responseType: 'arraybuffer', timeout: 8000, maxContentLength: 3 * 1024 * 1024 });
    const b = Buffer.from(r.data);
    if (b.length > 8 && b.readUInt32BE(0) === 0x89504e47) return b; // a PNG, as asked for
    console.error('⚠️ Shop logo for a card was not a PNG; drawing the bag instead');
  } catch (e: any) {
    console.error('⚠️ Shop logo for a card could not be fetched; drawing the bag instead:', e.message);
  }
  return null;
}
// The logo as PNG bytes, or null when it can't be had.
export function logoPng(url: string): Promise<Buffer | null> {
  const kept = logos.get(url);
  if (kept && !(kept.failedAt && Date.now() - kept.failedAt > LOGO_RETRY_MS)) return kept.png;
  const entry: KeptLogo = { png: fetchLogo(url) };
  entry.png.then((b) => { if (!b) entry.failedAt = Date.now(); });
  logos.delete(url);
  logos.set(url, entry);
  if (logos.size > LOGOS_KEEP) logos.delete(logos.keys().next().value as string);
  return entry.png;
}

// GET /card/<signature>/<card text>.png, mounted in server.ts.
export async function cardRoute(req: Request, res: Response) {
  const sig = String(req.params.sig || '');
  const file = String(req.params.file || '');
  const data = file.endsWith('.png') ? file.slice(0, -4) : '';
  if (!data || data.length > 2000 || !sameSignature(sign(data), sig)) {
    res.status(404).end();
    return;
  }
  let png = drawn.get(data);
  let keep = true;
  if (!png) {
    try {
      const j = JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
      const logo = j.l ? await logoPng(String(j.l)) : null;
      // Without the logo it asks for, the card gets the bag this time,
      // but isn't kept (here or by WhatsApp), so the logo is tried again.
      if (j.l && !logo) keep = false;
      png = renderProductCard({ shop: String(j.s || ''), name: String(j.n || ''), price: String(j.p || ''), unit: j.u ? String(j.u) : undefined }, logo);
    } catch (e: any) {
      console.error('❌ Drawing a product card failed:', e.message);
      res.status(500).end();
      return;
    }
    if (keep) {
      drawn.set(data, png);
      if (drawn.size > DRAWN_KEEP) drawn.delete(drawn.keys().next().value as string);
    }
  }
  res.set({ 'Content-Type': 'image/png', 'Cache-Control': keep ? 'public, max-age=31536000, immutable' : 'no-store' });
  res.send(png);
}
