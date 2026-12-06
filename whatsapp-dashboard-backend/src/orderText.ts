// src/orderText.ts — orders typed as a message: "2 samosa, 1 mango lassi"
// ─────────────────────────────────────────────────────────────
// Most people on WhatsApp would rather type than tap. This reads a
// message against the shop's menu (menu.ts) and says what it is:
//
//   order    "2 samosa, 1 mango lassi", "a chicken biryani and 2 naan",
//            "can I get 2x lamb biryani please" — dishes, each with a
//            quantity (or several dishes named in full, one of each)
//   search   one dish or word on its own: "biryani", "do you have lassi?"
//   section  a section's name: "desserts", "drinks"
//   none     anything else: ordinary chat for the shop to answer
//
// It is careful: a message with words it can't place ("is the biryani
// spicy?", "the samosas were cold yesterday") is chat, not an order,
// and so is anything with a postcode in it. Spelling slips, plurals and
// short forms are fine ("samosas", "biriyani", "lass").
// When a name fits more than one dish ("2 biryani"), the line keeps the
// candidates and the bot asks which.
// ─────────────────────────────────────────────────────────────
import type { Menu, MenuItem, MenuSection } from './menu';

export type Line = {
  qty: number | null;    // as typed; null = not given
  phrase: string;        // the words that named it
  item: MenuItem | null; // the dish, when it's clear which
  options: MenuItem[];   // when it isn't: the candidates (up to 10)
};
export type Parsed =
  | { kind: 'none' }
  | { kind: 'order'; lines: Line[]; unknown: string[] }
  | { kind: 'search'; phrase: string; items: MenuItem[] }
  | { kind: 'section'; section: MenuSection };

const POSTCODE = /\b[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}\b/i;
export const QTY_MAX = 999;

const NUMBER_WORDS: Record<string, number> = {
  a: 1, an: 1, one: 1, single: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8,
  nine: 9, ten: 10, eleven: 11, twelve: 12, dozen: 12, twenty: 20,
};
// Words that join or pad an order but never name a dish (unless the shop
// has a dish with that word in its name).
const FILLER = new Set((
  'hi hii hello hey hiya morning afternoon evening good please pls plz pleas thanks thank thankyou thx ty ta cheers ' +
  'can could would will may i id ill im ive we us me my our get have want wanted like need order ordering ' +
  'give send add also plus just more another some for to do any got is are there you your yes ok okay ' +
  'pc pcs piece pieces portion portions plate plates glass glasses cup cups can cans bottle bottles bowl bowls ' +
  'pack packs packet packets box boxes tub tubs slice slices qty quantity nos no x of the menu mate bro boss sir madam love'
).split(/\s+/));
// Words that never count when matching, on either side.
const STOP = new Set(['and', 'n', 'with', 'w', 'of', 'the', 'a', 'an', 'in', 'on']);

export function normalise(s: string): string {
  return String(s ?? '')
    .toLowerCase()
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[×✕✖]/g, ' x ')
    .replace(/['’`´]/g, '')
    .replace(/[″"”“]/g, ' ')
    .replace(/&/g, ' and ')
    .replace(/\+/g, ' and ')
    .replace(/[^a-z0-9\s,;\n.]/g, ' ');
}

// "samosas" → "samosa", "curries" → "curry", "boxes" → "box"
function singular(t: string) {
  if (t.length > 4 && t.endsWith('ies')) return t.slice(0, -3) + 'y';
  if (t.length > 4 && /(ches|shes|xes|sses)$/.test(t)) return t.slice(0, -2);
  if (t.length > 3 && t.endsWith('s') && !t.endsWith('ss')) return t.slice(0, -1);
  return t;
}

// Edit distance, counting a swapped pair of letters as one slip.
function distance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 3;
  const d: number[][] = [];
  for (let i = 0; i <= a.length; i++) d[i] = [i];
  for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

// Does a typed word mean this word of a dish's name?
function same(typed: string, word: string): boolean {
  if (typed === word) return true;
  const a = singular(typed), b = singular(word);
  if (a === b) return true;
  if (/^\d/.test(a) || /^\d/.test(b)) return false; // numbers only ever exactly
  if (a.length >= 4 && b.startsWith(a)) return true; // "lass" for lassi
  if (a.length >= 5 && distance(a, b) <= (a.length >= 8 ? 2 : 1)) return true;
  if (a.length === 4 && b.length >= 5 && a[0] === b[0] && distance(a, b) <= 1) return true; // "lasi"
  return false;
}

// A few everyday names for things shops list in full
const SAYS: Record<string, string> = { coke: 'cola', cocacola: 'cola', pepsi: 'pepsi', fanta: 'fanta', chippy: 'chips', fries: 'chips' };
const words = (s: string) => normalise(s).split(/[\s,;.\n]+/).filter(t => t && !STOP.has(t));
// A dish's own words, without what's in brackets ("Samosa (2 pcs)")
const nameWords = (s: string) => words(String(s ?? '').replace(/\([^)]*\)|\[[^\]]*\]/g, ' '));

type Entry = { item: MenuItem; words: string[]; order: number };
type Match = { items: MenuItem[]; exact: boolean; coverage: number };

// Every typed word must be one of the dish's words. Best = the dishes
// whose names are most fully covered; one dish named in full wins.
function matchItems(phrase: string[], entries: Entry[]): Match | null {
  if (!phrase.length || phrase.every(p => /^\d+$/.test(p))) return null;
  const hits: { e: Entry; coverage: number }[] = [];
  for (const e of entries) {
    const free = [...e.words];
    let ok = true;
    for (const p of phrase) {
      let k = free.findIndex(w => w === p || singular(w) === singular(p));
      if (k < 0) k = free.findIndex(w => same(p, w));
      if (k < 0) { ok = false; break; }
      free.splice(k, 1);
    }
    if (ok) hits.push({ e, coverage: phrase.length / e.words.length });
  }
  if (!hits.length) return null;
  const top = Math.max(...hits.map(h => h.coverage));
  const best = hits.filter(h => h.coverage === top).sort((a, b) => a.e.order - b.e.order);
  const exact = top === 1 && best.length === 1;
  const items = (exact ? best : hits.sort((a, b) => b.coverage - a.coverage || a.e.order - b.e.order)).map(h => h.e.item);
  return { items: top === 1 && best.length === 1 ? [best[0].e.item] : items.slice(0, 10), exact: top === 1, coverage: top };
}

type Tok = { t: string; qty: number | null; tail: boolean };

function tokens(segment: string): Tok[] {
  const raw = segment.split(/\s+/).filter(Boolean);
  const out: Tok[] = [];
  for (let i = 0; i < raw.length; i++) {
    const t = raw[i];
    let m: RegExpMatchArray | null;
    // "2 x" and "x 2" become one quantity
    if (/^\d{1,4}$/.test(t) && raw[i + 1] === 'x') { out.push({ t: t + 'x', qty: Number(t), tail: true }); i++; continue; }
    if (t === 'x' && /^\d{1,4}$/.test(raw[i + 1] || '')) { out.push({ t: 'x' + raw[i + 1], qty: Number(raw[i + 1]), tail: true }); i++; continue; }
    if ((m = t.match(/^(\d{1,4})x$/)) || (m = t.match(/^x(\d{1,4})$/))) { out.push({ t, qty: Number(m[1]), tail: true }); continue; }
    if ((m = t.match(/^(\d{1,4})(pcs?|nos?|pieces?)$/))) { out.push({ t, qty: Number(m[1]), tail: true }); continue; }
    if (/^\d{1,4}$/.test(t)) { out.push({ t, qty: Number(t), tail: false }); continue; }
    if (t in NUMBER_WORDS) { out.push({ t, qty: NUMBER_WORDS[t], tail: false }); continue; }
    out.push({ t, qty: null, tail: false });
  }
  return out;
}

// The section these words name ("desserts" for "Desserts & Drinks")
function sectionFor(phrase: string[], menu: Menu): MenuSection | null {
  if (!phrase.length || phrase.every(p => /^\d+$/.test(p))) return null;
  for (const s of menu.sections) {
    if (!s.name) continue;
    const sw = words(s.name);
    if (phrase.every(p => sw.some(w => same(p, w)))) return s;
  }
  return null;
}

type Chunk = { qty: number | null; phrase: string[]; text: string; match: Match | null; filler: boolean; value: number };

export function parseOrder(text: string, menu: Menu): Parsed {
  const body = String(text ?? '').trim();
  if (!body || body.length > 600 || POSTCODE.test(body)) return { kind: 'none' };

  const entries: Entry[] = menu.items.map((item, order) => ({ item, order, words: nameWords(item.name) }));
  const vocab = new Set(entries.flatMap(e => e.words.map(singular)));
  const filler = (t: string) => FILLER.has(t) && !vocab.has(singular(t));

  // One stretch of words, read every way it could be: "2 chicken 65" is
  // 2 of Chicken 65; "lamb biryani x2" is 2 of Lamb Biryani.
  const read = (ts: Tok[]): Chunk => {
    const tries: { qty: number | null; rest: Tok[] }[] = [{ qty: null, rest: ts }];
    if (ts.length >= 2 && ts[0].qty !== null) tries.push({ qty: ts[0].qty, rest: ts.slice(1) });
    const last = ts[ts.length - 1];
    if (ts.length >= 2 && last.qty !== null && (last.tail || /^\d+$/.test(last.t))) tries.push({ qty: last.qty, rest: ts.slice(0, -1) });
    let best: Chunk | null = null;
    for (const tr of tries) {
      if (tr.qty !== null && (tr.qty < 1 || tr.qty > QTY_MAX)) continue;
      const phrase = tr.rest.map(x => x.t).filter(t => !STOP.has(t) && !filler(t) && !(t in NUMBER_WORDS && !vocab.has(t)))
        .map(t => (vocab.has(singular(t)) ? t : SAYS[singular(t)] || SAYS[t] || t));
      const leftover = tr.rest.filter(x => x.tail || (x.t in NUMBER_WORDS && !vocab.has(x.t) && tr.rest.length > 1));
      let c: Chunk;
      if (!phrase.length) {
        const allFiller = tr.qty === null && tr.rest.every(x => STOP.has(x.t) || filler(x.t));
        c = { qty: tr.qty, phrase, text: '', match: null, filler: allFiller, value: allFiller ? 0 : -1 };
      } else {
        let m = matchItems(phrase, entries);
        // "2 pizzas": a section's name with a number means one of its dishes
        if (!m && tr.qty !== null) {
          const sec = sectionFor(phrase, menu);
          if (sec) { const its = sec.items.filter(i => !i.soldOut).slice(0, 10); if (its.length) m = { items: its, exact: false, coverage: 0.5 }; }
        }
        const v = m ? 2 * phrase.length + (m.exact ? 2 : 0) + (tr.qty !== null ? 1 : 0) - 0.5 : -3 * phrase.length - 0.5;
        c = { qty: tr.qty, phrase, text: phrase.join(' '), match: m, filler: false, value: v - leftover.length * 3 };
      }
      if (!best || c.value > best.value || (c.value === best.value && best.qty === null && c.qty !== null)) best = c;
    }
    return best!;
  };

  // Each part of the message (split at commas and new lines) is cut into
  // the dishes that make the most sense of it.
  const chunks: Chunk[] = [];
  for (const segment of normalise(body).split(/[,;\n]+|\.(?!\d)/)) {
    const ts = tokens(segment);
    if (!ts.length) continue;
    const n = ts.length;
    const best: { v: number; cuts: Chunk[] }[] = Array(n + 1);
    best[n] = { v: 0, cuts: [] };
    for (let i = n - 1; i >= 0; i--) {
      let top: { v: number; cuts: Chunk[] } | null = null;
      for (let j = i + 1; j <= Math.min(n, i + 10); j++) {
        const c = read(ts.slice(i, j));
        const v = c.value + best[j].v;
        if (!top || v > top.v || (v === top.v && 1 + best[j].cuts.length < top.cuts.length)) top = { v, cuts: [c, ...best[j].cuts] };
      }
      best[i] = top!;
    }
    chunks.push(...best[0].cuts.filter(c => !c.filler));
  }
  if (!chunks.length) return { kind: 'none' };

  // One thing named, no number: a section ("desserts"), or a search.
  if (chunks.length === 1 && chunks[0].qty === null && chunks[0].phrase.length) {
    const c = chunks[0];
    const sec = sectionFor(c.phrase, menu);
    if (sec) return { kind: 'section', section: sec };
    if (c.match) return { kind: 'search', phrase: c.text, items: c.match.items };
    return { kind: 'none' };
  }
  const matched = chunks.filter(c => c.match);
  const unknown = chunks.filter(c => !c.match);
  // Words it can't place, other than a dish it doesn't know ("3 pakora"):
  // this is a conversation, not an order.
  if (unknown.some(c => c.qty === null || !c.phrase.length)) return { kind: 'none' };
  if (!matched.length) return { kind: 'none' };
  // Several things: each must have a number, or be named in full.
  if (matched.some(c => c.qty === null && !(c.match!.exact && c.match!.items.length === 1))) return { kind: 'none' };
  const lines: Line[] = matched.map(c => ({
    qty: c.qty,
    phrase: c.text,
    item: c.match!.items.length === 1 ? c.match!.items[0] : null,
    options: c.match!.items.length === 1 ? [] : c.match!.items,
  }));
  return { kind: 'order', lines, unknown: unknown.map(c => c.text) };
}

// A quantity on its own: "2", "two", "x2" (for "How many?"). null if not.
export function quantityOnly(text: string): number | null {
  const ts = tokens(normalise(text).replace(/[,;.\n]/g, ' ')).filter(t => !(FILLER.has(t.t) && t.qty === null) && !STOP.has(t.t));
  if (ts.length !== 1 || ts[0].qty === null) return null;
  return ts[0].qty >= 1 && ts[0].qty <= 9999 ? ts[0].qty : null;
}
