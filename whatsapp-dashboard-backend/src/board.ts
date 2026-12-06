// src/board.ts — the menu board: a shop's whole menu as one picture
// ─────────────────────────────────────────────────────────────
// "Hi" gets one picture of the shop's menu, like the board behind a
// counter: its logo and name, every section, each dish with its price,
// a short description, dietary marks (V, VG, GF, H, chilli), "Popular",
// "New" and "Only 3 left" badges, sold-out dishes crossed out, how to
// order, the delivery charges, and (for food) the allergy note. The
// buttons under the picture start the order.
//
// Drawn as SVG and turned into a PNG with resvg, like the product cards
// (cards.ts), with Inter and Fraunces (SIL OFL, in assets/fonts). Text is
// measured with each font's real letter widths (assets/fonts/widths.json)
// so nothing runs over. A long menu is fitted: smaller type, then fewer
// descriptions, then "+ 4 more in Mains" (the cards always have it all).
//
// WhatsApp fetches the picture from this server, like the cards: the
// link carries the shop and a fingerprint of the board, signed, so
// /board/... only draws boards the bot sent. A new menu means a new link.
// ─────────────────────────────────────────────────────────────
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import type { Request, Response } from 'express';
import { sign, sameSignature, publicBase, logoPng } from './cards';
import { colourFromLogo, colourFromName } from './logoColour';

export const BOARD_W = 1080;
export const BOARD_H = 1350;
const W = BOARD_W, H = BOARD_H;
const FONT_DIR = path.join(__dirname, '..', 'assets', 'fonts');
const FONT_FILES = ['Inter_700Bold.ttf', 'Inter_500Medium.ttf', 'Fraunces_600SemiBold.ttf'].map(f => path.join(FONT_DIR, f));
const WIDTHS_FILE = path.join(FONT_DIR, 'widths.json');

export type BoardMark = 'v' | 'vg' | 'gf' | 'halal' | 'spicy';
export type BoardBadge = 'popular' | 'new' | 'low' | 'out' | null;
export type BoardRow = {
  name: string;
  price: string;        // "£3.00", "from £6.50"; '' when sold out
  marks: BoardMark[];
  badge: BoardBadge;
  left?: number;        // with badge 'low'
  desc: string;
  options: string;      // "6″ round £6.50 · 8″ round £8.25"; '' for none
};
export type BoardSection = { title: string; rows: BoardRow[] };
export type BoardInput = {
  shop: string;
  logo: string | null;  // the logo's Cloudinary address
  colour: string | null; // the shop's own colour; null = from the logo
  heading: string;      // "OUR MENU", "OUR PRODUCTS"
  sections: BoardSection[];
  note: string;         // delivery charges, minimum order
  example: string;      // a typed order: "2 samosa, 1 mango lassi"
  allergy: boolean;     // print the allergy note (food and drink)
  steps: string[];      // how to order, four short steps
};

// ── fonts and measuring ──────────────────────────────────────
type Font = 'interBold' | 'interMedium' | 'fraunces';
type Widths = Record<Font, { upm: number; fallback: number; w: Record<string, number> }>;
let WID: Widths | null = null;
function widths(): Widths {
  if (!WID) WID = JSON.parse(fs.readFileSync(WIDTHS_FILE, 'utf8')) as Widths;
  return WID;
}
function measure(font: Font, size: number, text: string, spacing = 0) {
  const f = widths()[font];
  let u = 0, n = 0;
  for (const ch of text) { u += f.w[ch.codePointAt(0)!] ?? f.fallback; n++; }
  return (u * size) / f.upm + spacing * Math.max(0, n - 1);
}
function fit(font: Font, size: number, text: string, max: number, spacing = 0) {
  if (max <= 0) return '';
  if (measure(font, size, text, spacing) <= max) return text;
  let s = text;
  while (s.length > 1 && measure(font, size, s + '…', spacing) > max) s = [...s].slice(0, -1).join('');
  return s.trimEnd() + '…';
}
// Fraunces covers western European letters; for anything else (Polish,
// Turkish, Czech…) that line is set in Inter, which has them all.
function display(text: string): Font {
  const f = widths().fraunces.w;
  for (const ch of text) if (!(ch.codePointAt(0)! in f)) return 'interBold';
  return 'fraunces';
}
const FONT_ATTR: Record<Font, string> = {
  interBold: 'font-family="Inter" font-weight="700"',
  interMedium: 'font-family="Inter" font-weight="500"',
  fraunces: 'font-family="Fraunces" font-weight="600"',
};
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// Emoji and pictographs aren't in the fonts; drop them rather than print boxes.
export const tidy = (s: any) => String(s ?? '')
  .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}\u{20E3}]/gu, '')
  .replace(/\s+/g, ' ').trim();
const n1 = (v: number) => (Math.round(v * 10) / 10).toString();
function text(x: number, y: number, font: Font, size: number, fill: string, s: string, extra = '') {
  return `<text x="${n1(x)}" y="${n1(y)}" ${FONT_ATTR[font]} font-size="${n1(size)}" fill="${fill}"${extra ? ' ' + extra : ''}>${esc(s)}</text>`;
}

// ── marks and badges ─────────────────────────────────────────
const INK = '#1D221F', SOFT = '#6E726D', PAPER = '#FFFBF4', RULE = '#E7DDCB', DOTS = '#CFC5B3', GREY = '#A3A79F';
const MARK_STYLE: Record<Exclude<BoardMark, 'spicy'>, { label: string; fg: string }> = {
  v: { label: 'V', fg: '#2E7D32' },
  vg: { label: 'VG', fg: '#2E7D32' },
  gf: { label: 'GF', fg: '#8A5300' },
  halal: { label: 'H', fg: '#1E5A7A' },
};
export const MARK_WORDS: Record<BoardMark, string> = { v: 'Vegetarian', vg: 'Vegan', gf: 'Gluten-free', halal: 'Halal', spicy: 'Spicy' };
const MARK_ORDER: BoardMark[] = ['v', 'vg', 'gf', 'halal', 'spicy'];

// A small chilli (the fonts have no emoji)
function chilli(x: number, yMid: number, s: number) {
  const k = s / 24;
  return `<g transform="translate(${n1(x)} ${n1(yMid - 12 * k)}) scale(${Math.round(k * 1000) / 1000})">` +
    `<path d="M2.5 19.5c5.8.4 12.4-2.6 15.2-10.2.5-1.3 2.3-1.4 2.6 0 1.4 6.4-3.6 14.2-12.6 14.2-2.9 0-5-.9-5.8-1.9-.5-.7.1-2.2.6-2.1z" fill="#C62828"/>` +
    `<path d="M18.4 8.6c.1-2.6 1.2-4.4 3.3-5.3" fill="none" stroke="#2E7D32" stroke-width="2.2" stroke-linecap="round"/>` +
    `<path d="M15.6 9.6c1.1-1.5 3.3-1.9 4.9-.9" fill="none" stroke="#2E7D32" stroke-width="2.2" stroke-linecap="round"/></g>`;
}
// One mark: a small outlined pill (V, VG, GF, H), or the chilli.
function markWidth(m: BoardMark, size: number) {
  if (m === 'spicy') return size * 0.95;
  return measure('interBold', size * 0.62, MARK_STYLE[m].label, 0.6) + size * 0.62;
}
function mark(m: BoardMark, x: number, yMid: number, size: number) {
  if (m === 'spicy') return chilli(x, yMid, size * 0.95);
  const st = MARK_STYLE[m], w = markWidth(m, size), h = size * 0.82;
  return `<rect x="${n1(x)}" y="${n1(yMid - h / 2)}" width="${n1(w)}" height="${n1(h)}" rx="${n1(h / 2)}" fill="#FFFFFF" stroke="${st.fg}" stroke-width="1.8"/>` +
    text(x + w / 2, yMid + size * 0.215, 'interBold', size * 0.62, st.fg, st.label, 'text-anchor="middle" letter-spacing="0.6"');
}
function marksWidth(ms: BoardMark[], size: number) {
  return ms.reduce((s, m) => s + markWidth(m, size), 0) + Math.max(0, ms.length - 1) * size * 0.22;
}

const star = (cx: number, cy: number, r: number, fill: string) => {
  const pts: string[] = [];
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5, rr = i % 2 ? r * 0.45 : r;
    pts.push(`${n1(cx + Math.cos(a) * rr)},${n1(cy + Math.sin(a) * rr)}`);
  }
  return `<polygon points="${pts.join(' ')}" fill="${fill}"/>`;
};
const BADGE: Record<Exclude<BoardBadge, null>, { bg: string; fg: string; label: string; star?: boolean }> = {
  popular: { bg: '#FCEBC5', fg: '#8A5300', label: 'POPULAR', star: true },
  new: { bg: '#DDF0E1', fg: '#1F6B37', label: 'NEW' },
  low: { bg: '#FDE2DA', fg: '#B93A1A', label: '' },
  out: { bg: '#ECE7DD', fg: '#7A807B', label: 'SOLD OUT' },
};
function badge(x: number, yMid: number, kind: Exclude<BoardBadge, null>, left: number | undefined, k: number) {
  const b = BADGE[kind];
  const label = kind === 'low' ? `ONLY ${left ?? ''} LEFT`.replace('  ', ' ') : b.label;
  const size = 17.5 * k, sp = 1.4 * k;
  const tw = measure('interBold', size, label, sp);
  const padL = (b.star ? 34 : 13) * k, w = padL + tw + 13 * k, h = 31 * k;
  let s = `<rect x="${n1(x)}" y="${n1(yMid - h / 2)}" width="${n1(w)}" height="${n1(h)}" rx="${n1(h / 2)}" fill="${b.bg}"/>`;
  if (b.star) s += star(x + 18 * k, yMid, 8.5 * k, b.fg);
  s += text(x + padL, yMid + 6.2 * k, 'interBold', size, b.fg, label, `letter-spacing="${n1(sp)}"`);
  return { svg: s, w };
}

// ── layout ───────────────────────────────────────────────────
// Sizes at full scale. Smaller tiers shrink the type (k) and the spacing
// between lines (sp) a little, before anything is left off.
type Metrics = { k: number; secTitle: number; secGap: number; secHead: number; name: number; desc: number; line1: number; extra: number; more: number; para: number; paraLine: number };
const metrics = (k: number, sp = 1): Metrics => ({
  k, secTitle: 40 * k, secGap: 26 * k * sp, secHead: 64 * k * sp, name: 31 * k, desc: 23 * k, line1: 54 * k * sp,
  extra: 32 * k * sp, more: 44 * k * sp, para: 23 * k, paraLine: 33 * k * sp,
});
const TIERS: [number, number][] = [[1, 1], [1, 0.92], [0.92, 0.9], [0.86, 0.88]];

type Row = BoardRow;
// A run of text in a compact section: a dish name, its price, a separator
type Run = { t: string; font: Font; fill: string };
type Sec = { title: string; rows: Row[]; more: number; lines?: Run[][] };
// What goes down a column, top to bottom.
type Unit =
  | { kind: 'title'; sec: Sec; cont?: boolean }
  | { kind: 'row'; sec: Sec; row: Row }
  | { kind: 'more'; sec: Sec }
  | { kind: 'para'; sec: Sec }
  | { kind: 'gap' };

const extraLines = (r: Row) => (r.desc || r.badge ? 1 : 0) + (r.options ? 1 : 0);
function unitH(u: Unit, M: Metrics) {
  if (u.kind === 'title') return M.secHead;
  if (u.kind === 'gap') return M.secGap;
  if (u.kind === 'more') return M.more;
  if (u.kind === 'para') return (u.sec.lines?.length || 0) * M.paraLine + 10 * M.k;
  return M.line1 + extraLines(u.row) * M.extra;
}
function units(secs: Sec[]): Unit[] {
  const out: Unit[] = [];
  secs.forEach((s, i) => {
    if (i) out.push({ kind: 'gap' });
    if (s.title) out.push({ kind: 'title', sec: s });
    if (s.lines) { out.push({ kind: 'para', sec: s }); return; }
    for (const r of s.rows) out.push({ kind: 'row', sec: s, row: r });
    if (s.more) out.push({ kind: 'more', sec: s });
  });
  return out;
}
const heightOf = (us: Unit[], M: Metrics) => us.reduce((h, u) => h + unitH(u, M), 0);

// Two columns: the split, in menu order, that makes the taller column as
// short as possible. A column never ends on a heading or a gap. Whole
// sections stay together when that fits; a section carried over to the
// second column gets its heading again.
function splitAt(us: Unit[], M: Metrics, sectionsOnly: boolean): Unit[][] | null {
  let best: { m: number; cols: Unit[][] } | null = null;
  for (let i = 1; i < us.length; i++) {
    let a = us.slice(0, i), b = us.slice(i);
    const last = a[a.length - 1];
    if (last.kind === 'title' || last.kind === 'gap') continue;
    if (sectionsOnly && b[0].kind !== 'gap') continue;
    while (b.length && b[0].kind === 'gap') b = b.slice(1);
    if (!b.length) continue;
    if (b[0].kind === 'row' || b[0].kind === 'more') {
      const sec = b[0].sec;
      if (sec.title) b = [{ kind: 'title', sec, cont: true }, ...b];
    }
    const m = Math.max(heightOf(a, M), heightOf(b, M));
    if (!best || m < best.m) best = { m, cols: [a, b] };
  }
  return best ? best.cols : null;
}

// A compact section: its dishes as running text, "Name £4.50 · Name £5",
// wrapped to the column, at most maxLines lines, ending "+ 6 more".
function paragraph(rows: Row[], width: number, M: Metrics, accent: string, maxLines: number): { lines: Run[][]; shown: number } {
  const size = M.para;
  const sep: Run = { t: '  ·  ', font: 'interMedium', fill: DOTS };
  const item = (r: Row): Run[] => {
    const runs: Run[] = [];
    if (r.badge === 'popular') runs.push({ t: '★ ', font: 'interBold', fill: '#B07A10' });
    runs.push({ t: r.name, font: 'interMedium', fill: INK });
    if (r.price) runs.push({ t: ' ' + r.price.replace(/^from /, 'from '), font: 'interBold', fill: accent });
    return runs;
  };
  const w = (runs: Run[]) => runs.reduce((s, r) => s + measure(r.font, size, r.t), 0);
  const lines: Run[][] = [[]];
  let shown = 0;
  for (let i = 0; i < rows.length; i++) {
    let it = item(rows[i]);
    const iw = w(it);
    if (iw > width) { // a very long name: shorten it to the line
      const nameRun = it.find(r => r.font === 'interMedium')!;
      nameRun.t = fit('interMedium', size, nameRun.t, Math.max(40, width - (iw - measure('interMedium', size, nameRun.t))));
      it = [...it];
    }
    const cur = lines[lines.length - 1];
    const need = (cur.length ? w([sep]) : 0) + w(it);
    if (w(cur) + need <= width) {
      if (cur.length) cur.push(sep);
      cur.push(...it);
    } else {
      if (lines.length >= maxLines) break;
      lines.push([...it]);
    }
    shown++;
  }
  // what didn't fit: "+ 6 more" at the end of the last line (making room)
  const left = rows.length - shown;
  if (left > 0) {
    const tail: Run = { t: `  + ${left} more`, font: 'interBold', fill: accent };
    const last = lines[lines.length - 1];
    while (last.length && w(last) + w([tail]) > width) {
      // drop the last dish on the line (and its separator)
      let j = last.length - 1;
      while (j > 0 && last[j - 1] !== sep) j--;
      last.splice(Math.max(0, j - 1));
      shown--;
    }
    tail.t = `${last.length ? '  ' : ''}+ ${rows.length - shown} more`;
    last.push(tail);
  }
  return { lines: lines.filter(l => l.length), shown };
}

// ── drawing ──────────────────────────────────────────────────
export function boardSvg(input: BoardInput, logo: Buffer | null, accent: string): string {
  const HEAD = 262, PAD = 58, GUT = 46;
  const foodNote = input.allergy;
  const FOOT = foodNote ? 164 : 128;
  // The marks used anywhere on the board, explained once at the bottom
  const used = MARK_ORDER.filter(m => input.sections.some(s => s.rows.some(r => (r.marks || []).includes(m))));
  const LEGEND = used.length ? 48 : 0;
  const bodyTop = HEAD + 34, bodyBottom = H - FOOT - LEGEND - 22;
  let cap = bodyBottom - bodyTop;

  const secs: Sec[] = input.sections
    .map(s => ({
      title: tidy(s.title),
      rows: s.rows.map(r => ({ ...r, name: tidy(r.name) || '…', desc: tidy(r.desc), options: tidy(r.options), marks: (r.marks || []).filter(m => MARK_ORDER.includes(m)) })),
      more: 0,
    }))
    .filter(s => s.rows.length);
  // one typeface for every section heading, so they match
  const titleFont: Font = secs.every(s => display(s.title) === 'fraunces') ? 'fraunces' : 'interBold';
  const total = secs.reduce((n, s) => n + s.rows.length, 0);
  const two = total > 8 || secs.length > 2;
  const colW = two ? (W - 2 * PAD - GUT) / 2 : W - 2 * PAD;

  // Fit it all in, trying in turn: whole sections side by side at each
  // size, then sections carried over; then without descriptions (the
  // popular dishes' last), without option lists, a few dishes fewer, or
  // else every section as running text; then fewer sections. It always
  // ends fitting.
  let M = metrics(1);
  let cols: Unit[][] = [];
  const height = (cs: Unit[][]) => Math.max(...cs.map(c => heightOf(c, M)));
  const place = (sectionsOnly: boolean | null = null): number => {
    const us = units(secs);
    if (!two) { cols = [us]; return height(cols); }
    const whole = splitAt(us, M, true);
    if (sectionsOnly !== false && whole && (sectionsOnly || height(whole) <= cap)) { cols = whole; return height(whole); }
    cols = splitAt(us, M, false) || [us];
    return height(cols);
  };
  const tryTiers = (): boolean => {
    for (const sectionsOnly of [true, false]) {
      for (const [k, sp] of TIERS) {
        M = metrics(k, sp);
        if (place(sectionsOnly) <= cap) return true;
      }
    }
    return false;
  };
  let fits = tryTiers();
  // descriptions, the popular dishes' last
  for (const keepPopular of [true, false]) {
    for (const s of [...secs].sort((a, b) => b.rows.length - a.rows.length)) {
      if (fits) break;
      for (const r of s.rows) if (r.desc && !(keepPopular && r.badge === 'popular')) r.desc = '';
      fits = tryTiers();
    }
  }
  for (const s of [...secs].sort((a, b) => b.rows.length - a.rows.length)) {
    if (fits) break;
    for (const r of s.rows) r.options = '';
    fits = tryTiers();
  }
  if (!fits) {
    // A few dishes fewer ("+ 2 more in Mains"), if that's all it takes…
    const saved = secs.map(s => ({ rows: [...s.rows], more: s.more }));
    let dropped = 0;
    M = metrics(...TIERS[TIERS.length - 1]);
    let need = place();
    while (need > cap) {
      const s = [...secs].sort((a, b) => b.rows.length - a.rows.length)[0];
      if (!s || s.rows.length <= 1) break;
      let i = s.rows.length - 1;
      while (i > 0 && s.rows[i].badge === 'popular') i--;
      s.rows.splice(i, 1);
      s.more++;
      dropped++;
      need = place();
    }
    fits = need <= cap && dropped <= Math.max(2, Math.round(total * 0.2));
    if (!fits) {
      // …otherwise every section as running text, as many lines as fit
      secs.forEach((s, i) => { s.rows = saved[i].rows; s.more = saved[i].more; });
      for (let lines = 6; lines >= 1 && !fits; lines--) {
        for (const s of secs) s.lines = paragraph(s.rows, colW, M, accent, lines).lines;
        fits = place() <= cap;
      }
    }
  }
  // and last of all, whole sections from the end (a line says so)
  let moreSections = 0;
  if (!fits) cap -= 48;
  while (!fits && secs.length > 1) {
    secs.pop();
    moreSections++;
    fits = place() <= cap;
  }

  let out = '';
  // ── header: the shop's colour, its logo (or initial) and name ──
  out += `<rect width="${W}" height="${HEAD}" fill="${accent}"/>`;
  out += `<g opacity="0.10">${Array.from({ length: 13 }, (_, i) => `<circle cx="${980 - (i % 4) * 34}" cy="${40 + Math.floor(i / 4) * 34}" r="4" fill="#FFFFFF"/>`).join('')}</g>`;
  const lx = PAD, ly = 62, ls = 138, cx = lx + ls / 2, cy = ly + ls / 2;
  out += `<circle cx="${cx}" cy="${cy}" r="${ls / 2 + 7}" fill="#FFFFFF"/>`;
  const shop = tidy(input.shop) || 'Our shop';
  if (logo) {
    // the whole logo, inside the circle (it comes as a square on white)
    const s = ls * 0.74;
    out += `<image x="${n1(cx - s / 2)}" y="${n1(cy - s / 2)}" width="${n1(s)}" height="${n1(s)}" preserveAspectRatio="xMidYMid meet" href="data:image/png;base64,${logo.toString('base64')}"/>`;
  } else {
    const initial = [...shop.replace(/^the\s+/i, '')][0]?.toUpperCase() || 'Y';
    out += `<circle cx="${cx}" cy="${cy}" r="${ls / 2}" fill="${accent}" fill-opacity="0.12"/>`;
    out += text(cx, cy + 28, display(initial), 82, accent, initial, 'text-anchor="middle"');
  }
  const tx = lx + ls + 40, tmax = W - PAD - tx;
  const nameFont = display(shop);
  const heading = tidy(input.heading).toUpperCase();
  let nameSize = 70;
  while (measure(nameFont, nameSize, shop) > tmax && nameSize > 52) nameSize -= 2;
  if (measure(nameFont, nameSize, shop) <= tmax) {
    out += text(tx, 146, 'interBold', 21, '#FFFFFF', heading, 'letter-spacing="5" fill-opacity="0.72"');
    out += text(tx, 146 + nameSize * 0.95, nameFont, nameSize, '#FFFFFF', shop);
  } else {
    // a long name: two lines, split where they come out most even
    const words = shop.split(' ');
    let bestCut = 1, bestW = Infinity;
    for (let i = 1; i < words.length; i++) {
      const wmax = Math.max(measure(nameFont, 50, words.slice(0, i).join(' ')), measure(nameFont, 50, words.slice(i).join(' ')));
      if (wmax < bestW) { bestW = wmax; bestCut = i; }
    }
    const l1 = words.length > 1 ? words.slice(0, bestCut).join(' ') : shop;
    const l2 = words.length > 1 ? words.slice(bestCut).join(' ') : '';
    let size = 56;
    while (size > 40 && Math.max(measure(nameFont, size, l1), measure(nameFont, size, l2)) > tmax) size -= 2;
    out += text(tx, 104, 'interBold', 21, '#FFFFFF', heading, 'letter-spacing="5" fill-opacity="0.72"');
    out += text(tx, 104 + size * 0.98, nameFont, size, '#FFFFFF', fit(nameFont, size, l1, tmax));
    if (l2) out += text(tx, 104 + size * 0.98 + size * 1.04, nameFont, size, '#FFFFFF', fit(nameFont, size, l2, tmax));
  }
  out += `<rect y="${HEAD}" width="${W}" height="${H - HEAD}" fill="${PAPER}"/>`;

  // ── the sections ──
  const k = M.k;
  cols.forEach((col, ci) => {
    const x0 = PAD + ci * (colW + GUT);
    let y = bodyTop;
    for (const u of col) {
      const h = unitH(u, M);
      if (u.kind === 'title') {
        const title = u.sec.title;
        const t = fit(titleFont, M.secTitle, title, colW - 30 * k);
        const tw = measure(titleFont, M.secTitle, t);
        out += text(x0, y + M.secTitle * 0.82, titleFont, M.secTitle, accent, t);
        out += `<rect x="${n1(x0 + tw + 16 * k)}" y="${n1(y + M.secTitle * 0.5)}" width="${n1(Math.max(0, colW - tw - 16 * k))}" height="2" fill="${accent}" fill-opacity="0.22"/>`;
      } else if (u.kind === 'more') {
        out += text(x0, y + 26 * k, 'interMedium', M.desc, accent, fit('interMedium', M.desc, `+ ${u.sec.more} more${u.sec.title ? ` in ${u.sec.title}` : ''}`, colW), 'font-style="italic"');
      } else if (u.kind === 'para') {
        (u.sec.lines || []).forEach((line, li) => {
          let x = x0;
          const yy = y + M.para * 0.95 + li * M.paraLine;
          for (const r of line) {
            out += text(x, yy, r.font, M.para, r.fill, r.t, 'xml:space="preserve"');
            x += measure(r.font, M.para, r.t);
          }
        });
      } else if (u.kind === 'row') {
        const r = u.row;
        const gone = r.badge === 'out';
        const price = gone ? '' : r.price;
        const pw = price ? measure('interBold', M.name, price) : 0;
        const markSize = 28 * k;
        const mw = r.marks.length ? marksWidth(r.marks, markSize) + 10 * k : 0;
        const nameMax = colW - (price ? pw + 30 * k : 0) - mw;
        const nm = fit('interBold', M.name, r.name, Math.max(60, nameMax));
        const nw = measure('interBold', M.name, nm);
        const base = y + M.name * 0.80;
        out += text(x0, base, 'interBold', M.name, gone ? GREY : INK, nm);
        if (gone) out += `<rect x="${x0}" y="${n1(base - M.name * 0.32)}" width="${n1(nw)}" height="2.4" fill="${GREY}"/>`;
        // dietary marks right after the name
        let mx = x0 + nw + 10 * k;
        for (const m of r.marks) { out += mark(m, mx, base - M.name * 0.33, markSize); mx += markWidth(m, markSize) + markSize * 0.22; }
        if (price) {
          out += text(x0 + colW, base, 'interBold', M.name, accent, price, 'text-anchor="end"');
          const d0 = (r.marks.length ? mx - markSize * 0.22 + 4 * k : x0 + nw) + 14 * k, d1 = x0 + colW - pw - 14 * k;
          if (d1 - d0 >= 30 * k) for (let d = d0; d < d1; d += 10 * k) out += `<circle cx="${n1(d)}" cy="${n1(base - 3 * k)}" r="${n1(1.7 * k)}" fill="${DOTS}"/>`;
        }
        let ly2 = y + M.name + 22 * k;
        if (r.desc || r.badge) {
          let dx = x0;
          if (r.badge) { const b = badge(dx, ly2, r.badge, r.left, k); out += b.svg; dx += b.w + 12 * k; }
          if (r.desc) out += text(dx, ly2 + M.desc * 0.34, 'interMedium', M.desc, SOFT, fit('interMedium', M.desc, r.desc, x0 + colW - dx));
          ly2 += M.extra;
        }
        if (r.options) out += text(x0, ly2 + M.desc * 0.34, 'interMedium', M.desc, gone ? GREY : INK, fit('interMedium', M.desc, r.options, colW));
      }
      y += h;
    }
    if (ci === cols.length - 1 && moreSections) {
      out += text(x0, y + 34 * k, 'interMedium', M.desc, accent, fit('interMedium', M.desc, `+ ${moreSections} more section${moreSections > 1 ? 's' : ''}: tap Start order`, colW), 'font-style="italic"');
    }
  });
  if (cols.length === 2) out += `<rect x="${n1(PAD + colW + GUT / 2 - 1)}" y="${bodyTop + 6}" width="2" height="${n1(bodyBottom - bodyTop - 12)}" fill="${RULE}"/>`;

  // ── how to order, where a column has room ──
  const heights = cols.map(c => heightOf(c, M) + (moreSections ? 48 : 0));
  const ci = cols.length === 2 ? (heights[1] <= heights[0] ? 1 : 0) : 0;
  const steps = input.steps.slice(0, 4).map(tidy).filter(Boolean);
  const bh = 92 + steps.length * 38 + 30;
  if (steps.length && bodyBottom - bodyTop - heights[ci] >= bh + 24) {
    const bw = cols.length === 2 ? colW : Math.min(colW, 520);
    const bx = PAD + ci * (colW + GUT), by = bodyBottom - bh;
    out += `<rect x="${n1(bx)}" y="${n1(by)}" width="${n1(bw)}" height="${bh}" rx="22" fill="${accent}" fill-opacity="0.06" stroke="${accent}" stroke-opacity="0.16" stroke-width="2"/>`;
    out += text(bx + 28, by + 50, 'interBold', 19, accent, 'HOW TO ORDER', 'letter-spacing="4"');
    steps.forEach((t, i) => {
      const yy = by + 92 + i * 38;
      out += `<circle cx="${n1(bx + 44)}" cy="${yy - 8}" r="14" fill="${accent}"/>`;
      out += text(bx + 44, yy - 1.5, 'interBold', 17, '#FFFFFF', String(i + 1), 'text-anchor="middle"');
      out += text(bx + 72, yy, 'interMedium', 24, INK, fit('interMedium', 24, t, bw - 72 - 20));
    });
  }

  // ── the key to the marks ──
  if (used.length) {
    const ky = H - FOOT - LEGEND / 2 - 8;
    let kx = PAD;
    const ks = 26;
    for (const m of used) {
      out += mark(m, kx, ky, ks);
      kx += markWidth(m, ks) + 8;
      const word = MARK_WORDS[m];
      out += text(kx, ky + 7, 'interMedium', 20, SOFT, word);
      kx += measure('interMedium', 20, word) + 26;
    }
  }

  // ── footer: how to order by typing, the charges, the allergy note ──
  const fy = H - FOOT;
  out += `<rect y="${fy}" width="${W}" height="${FOOT}" fill="${accent}" fill-opacity="0.07"/>`;
  out += `<rect y="${fy}" width="${W}" height="2" fill="${accent}" fill-opacity="0.18"/>`;
  out += `<g transform="translate(${PAD} ${fy + 30})" fill="none" stroke="${accent}" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 14h30l-3 30H9z"/><path d="M14 14v-3a7 7 0 0 1 14 0v3"/></g>`;
  const fx = PAD + 60, fmax = W - PAD - fx;
  out += text(fx, fy + 56, 'interBold', 27, INK, fit('interBold', 27, 'Tap Start order below, or just type your order', fmax));
  // the charges always in full; the example as long as there's room
  const note = tidy(input.note);
  const examples = tidy(input.example).split(/,\s*/).filter(Boolean);
  let second = note;
  for (let n = examples.length; n >= 1; n--) {
    const s = [`e.g. “${examples.slice(0, n).join(', ')}”`, note].filter(Boolean).join('  ·  ');
    if (measure('interMedium', 24, s) <= fmax) { second = s; break; }
  }
  if (second) out += text(fx, fy + 92, 'interMedium', 24, SOFT, fit('interMedium', 24, second, fmax));
  if (foodNote) out += text(fx, fy + 128, 'interBold', 21, accent, fit('interBold', 21, 'Food allergy or intolerance? Please message us before you order.', fmax));

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${out}</svg>`;
}

// ── turning it into a PNG ────────────────────────────────────
let resvg: typeof import('@resvg/resvg-js') | null = null;
let setupProblem: string | null | undefined;
// Why boards can't be drawn on this server, or null when they can.
export function drawingProblem(): string | null {
  if (setupProblem !== undefined) return setupProblem;
  const missing = [...FONT_FILES, WIDTHS_FILE].filter(f => !fs.existsSync(f));
  if (missing.length) {
    setupProblem = `menu board files missing: ${missing.map(m => path.basename(m)).join(', ')} (expected in assets/fonts)`;
    return setupProblem;
  }
  try {
    resvg = require('@resvg/resvg-js');
    widths();
    setupProblem = null;
  } catch (e: any) {
    setupProblem = `the menu board couldn't be set up (${String(e.message).split('\n')[0]})`;
  }
  return setupProblem;
}
// …and why WhatsApp can't be sent one (it needs this server's address too).
export function boardProblem(): string | null {
  if (!publicBase()) return 'this server has no public https address (Render sets RENDER_EXTERNAL_URL; anywhere else, set PUBLIC_BASE_URL)';
  return drawingProblem();
}

// The board's colour: the shop's choice, else from its logo, else its name.
export function boardAccent(input: BoardInput, logo: Buffer | null): string {
  return input.colour || colourFromLogo(logo) || colourFromName(input.shop);
}

// PNG bytes, and whether the logo it asked for was there (when it
// wasn't, the board has the initial instead, and isn't kept).
export async function drawBoard(input: BoardInput): Promise<{ png: Buffer; complete: boolean }> {
  const problem = drawingProblem();
  if (problem) throw new Error(problem);
  const logo = input.logo ? await logoPng(input.logo) : null;
  const svg = boardSvg(input, logo, boardAccent(input, logo));
  const r = new resvg!.Resvg(svg, {
    fitTo: { mode: 'width', value: W },
    font: { fontFiles: FONT_FILES, loadSystemFonts: false, defaultFontFamily: 'Inter' },
  });
  return { png: r.render().asPng(), complete: !input.logo || Boolean(logo) };
}

// ── serving boards to WhatsApp ──────────────────────────────
type Kept = { input: BoardInput; png?: Promise<{ png: Buffer; complete: boolean }> };
const kept = new Map<string, Kept>();
const KEEP = 40;
let source: ((merchantId: number) => Promise<BoardInput | null>) | null = null;
// bot.ts says how to make a shop's board, for a link this server no
// longer remembers (after a restart, with a fixed CARD_SECRET).
export function boardSource(fn: (merchantId: number) => Promise<BoardInput | null>) { source = fn; }

export function boardKey(merchantId: number, input: BoardInput) {
  return `${merchantId}-${crypto.createHash('sha256').update(JSON.stringify(input)).digest('base64url').slice(0, 16)}`;
}

// Where WhatsApp can fetch this board. Throws when it can't be drawn
// here, so the bot sends the menu without a picture straight away.
export function boardLink(merchantId: number, input: BoardInput): string {
  const problem = boardProblem();
  if (problem) throw new Error(problem);
  const key = boardKey(merchantId, input);
  if (!kept.has(key)) {
    kept.set(key, { input });
    if (kept.size > KEEP) kept.delete(kept.keys().next().value as string);
  }
  return `${publicBase()}/board/${sign('board:' + key)}/${key}.png`;
}

// GET /board/<signature>/<shop>-<fingerprint>.png, mounted in server.ts.
export async function boardRoute(req: Request, res: Response) {
  const sig = String(req.params.sig || '');
  const file = String(req.params.file || '');
  const key = file.endsWith('.png') ? file.slice(0, -4) : '';
  if (!/^\d{1,10}-[A-Za-z0-9_-]{16}$/.test(key) || !sameSignature(sign('board:' + key), sig)) {
    res.status(404).end();
    return;
  }
  let entry = kept.get(key);
  if (!entry) {
    const input = source ? await source(Number(key.split('-')[0])).catch(() => null) : null;
    if (!input) { res.status(404).end(); return; }
    entry = { input };
  }
  try {
    if (!entry.png) entry.png = drawBoard(entry.input);
    const { png, complete } = await entry.png;
    // Drawn without the logo it asked for: not kept, so the logo is tried again.
    if (!complete) entry.png = undefined;
    res.set({ 'Content-Type': 'image/png', 'Cache-Control': complete ? 'public, max-age=31536000, immutable' : 'no-store' });
    res.send(png);
  } catch (e: any) {
    entry.png = undefined;
    console.error('❌ Drawing a menu board failed:', e.message);
    res.status(500).end();
  }
}
