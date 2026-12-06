// src/MenuStudio.jsx — the new WhatsApp menu, on the Products page
// ─────────────────────────────────────────────────────────────
// • MenuPreview: what a customer gets for "hi" — the menu board picture
//   (drawn by the server, exactly as WhatsApp gets it), the words under
//   it and its buttons — with the board's look beside it: its colour and
//   whether the shop sells food and drink ("Our menu", allergy note).
//   It redraws a moment after any change to the products.
// • MarkChips: the dietary marks and badges a dish can have.
// • SECTION_IDEAS: sections to suggest while typing one.
// Everything here needs the server's migrate_v16; before it the Products
// page shows its old preview (MenuPreview renders `fallback`).
// ─────────────────────────────────────────────────────────────
import { useEffect, useRef, useState, useCallback } from 'react';
import { Maximize2, RefreshCw, Loader } from 'lucide-react';

export const MARKS = [
  { key: 'v', short: 'V', label: 'Vegetarian', tone: 'green' },
  { key: 'vg', short: 'VG', label: 'Vegan', tone: 'green' },
  { key: 'gf', short: 'GF', label: 'Gluten-free', tone: 'amber' },
  { key: 'halal', short: 'H', label: 'Halal', tone: 'sky' },
  { key: 'spicy', short: '🌶', label: 'Spicy', tone: 'red' },
  { key: 'new', short: 'NEW', label: 'New', tone: 'moss' },
  { key: 'popular', short: '★', label: 'Popular', tone: 'amber' },
];
export const SECTION_IDEAS = ['Starters', 'Mains', 'Sides', 'Desserts', 'Drinks', 'Specials', 'Meal deals', 'Breakfast', 'Lunch', 'Kids'];

export const MENU_CSS = `
.wapv.menu{max-height:calc(100vh - 104px);overflow-y:auto}
@media (max-width:1180px){ .wapv.menu{max-height:none} }
.mk-chips{display:flex;flex-wrap:wrap;gap:6px}
.mk{display:inline-flex;align-items:center;gap:5px;padding:5px 10px;border-radius:20px;border:1px solid var(--line);
  background:var(--card);color:var(--muted);font:inherit;font-size:12.5px;font-weight:600;cursor:pointer;line-height:1.2}
.mk b{font-size:10.5px;font-weight:800;letter-spacing:.04em;min-width:16px;text-align:center}
.mk:hover{border-color:var(--faint)}
.mk[aria-pressed="true"]{border-color:currentColor}
.mk.green[aria-pressed="true"]{color:var(--moss);background:var(--moss-soft)}
.mk.amber[aria-pressed="true"]{color:var(--amber);background:var(--amber-soft)}
.mk.sky[aria-pressed="true"]{color:var(--sky);background:var(--sky-soft)}
.mk.red[aria-pressed="true"]{color:var(--ember);background:var(--ember-soft)}
.mk.moss[aria-pressed="true"]{color:var(--moss);background:var(--moss-soft)}
.mk:disabled{opacity:.5;cursor:default}
.pmarks{display:flex;flex-wrap:wrap;gap:4px;margin-top:4px}
.pmark{font-size:10px;font-weight:800;letter-spacing:.05em;padding:2px 7px;border-radius:20px;background:var(--line-soft);color:var(--muted)}
.pmark.green{background:var(--moss-soft);color:var(--moss)}
.pmark.amber{background:var(--amber-soft);color:var(--amber)}
.pmark.sky{background:var(--sky-soft);color:var(--sky)}
.pmark.red{background:var(--ember-soft);color:var(--ember)}
.pmark.moss{background:var(--moss-soft);color:var(--moss)}
.pdesc{font-size:12.5px;color:var(--muted);margin-top:3px;line-height:1.4;overflow-wrap:anywhere}
.psec{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:6px 2px -2px}
.psec h3{font-size:12px;font-weight:800;letter-spacing:.09em;text-transform:uppercase;color:var(--muted);margin:0;
  overflow-wrap:anywhere;min-width:0}
.psec .n{font-size:12px;color:var(--faint)}
.psec .acts{display:flex;gap:4px;margin-left:auto}
.psec .iconbtn{width:28px;height:28px}
.psec-edit{display:flex;gap:6px;flex-wrap:wrap;align-items:center;flex:1 1 220px}
.psec-edit .inp{padding:6px 10px;font-size:13px;flex:1 1 140px;width:auto}
.wa2{background:#ECE5DD;padding:12px 10px 14px}
.theme-dark .wa2{background:#0C1317}
.wa2-msg{background:#fff;border-radius:10px;padding:4px;box-shadow:0 1px 1px rgba(11,20,26,.14);color:#111B21}
.theme-dark .wa2-msg{background:#1F2C34;color:#E9EDEF}
.wa2-pic{position:relative;display:block;width:100%;aspect-ratio:4/5;border-radius:8px;overflow:hidden;background:#F3EEE6;
  border:none;padding:0;cursor:zoom-in}
.theme-dark .wa2-pic{background:#26323A}
.wa2-pic img{width:100%;height:100%;object-fit:cover;display:block}
.wa2-pic .zoom{position:absolute;right:8px;bottom:8px;background:rgba(0,0,0,.55);color:#fff;border-radius:8px;padding:5px;display:grid;place-items:center}
.wa2-pic .wait{position:absolute;inset:0;display:grid;place-items:center;color:#8696A0;font-size:12.5px;text-align:center;padding:16px}
.wa2-text{font-size:12.5px;line-height:1.5;padding:7px 7px 3px;white-space:pre-wrap;overflow-wrap:anywhere}
.wa2-foot{font-size:11.5px;color:#667781;padding:0 7px 6px}
.theme-dark .wa2-foot{color:#8696A0}
.wa2-btn{margin-top:4px;background:#fff;border-radius:10px;box-shadow:0 1px 1px rgba(11,20,26,.14);text-align:center;
  color:#00A5F4;font-weight:600;font-size:13px;padding:9px 8px}
.theme-dark .wa2-btn{background:#1F2C34;color:#53BDEB}
.wa2-next{margin-top:12px;font-size:11.5px;color:#54656F;line-height:1.5;background:rgba(255,255,255,.6);border-radius:8px;padding:8px 10px}
.theme-dark .wa2-next{color:#AEBAC1;background:rgba(255,255,255,.05)}
.mlook{padding:12px 14px;border-top:1px solid var(--line);display:grid;gap:10px}
.mlook-h{font-size:11.5px;font-weight:700;color:var(--muted);display:flex;align-items:center;gap:6px}
.swatches{display:flex;flex-wrap:wrap;gap:7px}
.sw{width:28px;height:28px;border-radius:50%;border:2px solid var(--card);box-shadow:0 0 0 1px var(--line);cursor:pointer;padding:0;
  position:relative;display:grid;place-items:center;color:#fff;font-size:10px;font-weight:800}
.sw[aria-pressed="true"]{box-shadow:0 0 0 2px var(--ink)}
.sw:disabled{cursor:default;opacity:.6}
.seg{display:flex;flex-wrap:wrap;gap:6px}
.mlook-note{font-size:11.5px;color:var(--faint);line-height:1.45}
.mlook-err{font-size:12px;color:var(--ember);font-weight:600}
`;

// WhatsApp's *bold* and _italic_, as React nodes (never as HTML).
function waText(s) {
  const out = [];
  const re = /\*([^*\n]+)\*|_([^_\n]+)_/g;
  let last = 0, m, k = 0;
  while ((m = re.exec(s))) {
    if (m.index > last) out.push(s.slice(last, m.index));
    out.push(m[1] !== undefined ? <b key={k++}>{m[1]}</b> : <i key={k++}>{m[2]}</i>);
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push(s.slice(last));
  return out;
}

export function MarkChips({ value = [], onChange, disabled }) {
  const has = (k) => value.includes(k);
  const toggle = (k) => {
    let next = has(k) ? value.filter(x => x !== k) : [...value, k];
    // vegan is vegetarian too: one mark is enough
    if (k === 'vg' && !has(k)) next = next.filter(x => x !== 'v');
    if (k === 'v' && !has(k)) next = next.filter(x => x !== 'vg');
    onChange(MARKS.map(m => m.key).filter(x => next.includes(x)));
  };
  return (
    <div className="mk-chips" role="group" aria-label="Marks">
      {MARKS.map(m => (
        <button type="button" key={m.key} className={`mk ${m.tone}`} aria-pressed={has(m.key)} disabled={disabled}
          onClick={() => toggle(m.key)} title={m.key === 'popular' ? 'Shown as Popular (best sellers get this by themselves)' : m.label}>
          <b>{m.short}</b>{m.label}
        </button>
      ))}
    </div>
  );
}

// The marks on a product in the list
export function MarkBadges({ tags }) {
  if (!tags || !tags.length) return null;
  return (
    <div className="pmarks">
      {MARKS.filter(m => tags.includes(m.key)).map(m => (
        <span key={m.key} className={`pmark ${m.tone}`} title={m.label}>{m.key === 'spicy' ? '🌶 SPICY' : m.key === 'popular' ? '★ POPULAR' : m.short === m.label ? m.short : `${m.short}`}</span>
      ))}
    </div>
  );
}

// The customer's view of "hi", and the board's look.
export function MenuPreview({ api, authFetch, biz, version, fallback }) {
  const [state, setState] = useState({ loading: true });   // the message
  const [look, setLook] = useState(null);                  // colour, food
  const [pic, setPic] = useState({ url: null, busy: true, error: '' });
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const urlRef = useRef(null);
  const timer = useRef(null);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; if (urlRef.current) URL.revokeObjectURL(urlRef.current); }, []);

  const load = useCallback(async () => {
    try {
      const r = await authFetch(`${api}/api/menu-preview`);
      if (!r.ok) { if (alive.current) setState({ loading: false, unavailable: true }); return; }
      const d = await r.json();
      if (!alive.current) return;
      setState({ loading: false, ...d, unavailable: !d.available });
      if (!d.available) return;
      setPic(p => ({ ...p, busy: true, error: '' }));
      const ri = await authFetch(`${api}/api/menu-board.png`);
      if (!alive.current) return;
      if (!ri.ok) {
        const e = await ri.json().catch(() => ({}));
        setPic({ url: urlRef.current, busy: false, error: e.error || 'The picture couldn’t be drawn just now.' });
        return;
      }
      const blob = await ri.blob();
      const url = URL.createObjectURL(blob);
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
      urlRef.current = url;
      setPic({ url, busy: false, error: '' });
    } catch (e) {
      if (e.message !== 'unauthorized' && alive.current) setPic(p => ({ ...p, busy: false, error: 'Couldn’t reach Yanvio.' }));
    }
  }, [api, authFetch]);
  const loadLook = useCallback(async () => {
    try {
      const r = await authFetch(`${api}/api/menu-settings`);
      if (r.ok && alive.current) setLook(await r.json());
    } catch {}
  }, [api, authFetch]);

  // a moment after the products change, so a burst of edits draws once
  useEffect(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(load, state.loading ? 0 : 700);
    return () => clearTimeout(timer.current);
  }, [version, load]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { loadLook(); }, [loadLook, version]);

  const save = async (patch) => {
    setErr(''); setSaving(true);
    try {
      const r = await authFetch(`${api}/api/menu-settings`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { setErr(d.error || 'That wasn’t saved. Please try again.'); return; }
      setLook(l => ({ ...l, ...patch }));
      load();
    } catch (e) {
      if (e.message !== 'unauthorized') setErr('Couldn’t reach Yanvio. Please try again.');
    } finally { setSaving(false); }
  };

  if (state.loading) return <div className="wapv lift menu"><div className="pvnote" style={{ borderTop: 'none' }}><Loader size={13} className="spin" /> Loading your menu…</div></div>;
  if (state.unavailable) return fallback;

  const open = () => { if (pic.url) window.open(pic.url, '_blank', 'noopener'); };
  const food = look ? (look.sells_food === null || look.sells_food === undefined ? look.food_guess : look.sells_food) : state.food;
  const chosen = look?.menu_colour || null;
  const several = (state.sections || []).filter(s => s.items > 0).length > 1;

  return (
    <div className="wapv lift menu">
      <div className="bar">
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{biz}</div>
          <div style={{ fontSize: 11, opacity: .75 }}>What customers get when they say “hi”</div>
        </div>
        <button className="iconbtn" style={{ width: 28, height: 28, background: 'transparent', color: '#fff', borderColor: 'rgba(255,255,255,.3)' }}
          onClick={load} title="Redraw" aria-label="Redraw the preview"><RefreshCw size={13} className={pic.busy ? 'spin' : ''} /></button>
      </div>
      <div className="wa2">
        <div className="wa2-msg">
          <button type="button" className="wa2-pic" onClick={open} aria-label="Open the menu board full size" disabled={!pic.url}>
            {pic.url && <img src={pic.url} alt={`The menu board for ${biz}`} />}
            {pic.url && <span className="zoom"><Maximize2 size={13} /></span>}
            {!pic.url && <span className="wait">{pic.error || <><Loader size={16} className="spin" />&nbsp;Drawing your menu board…</>}</span>}
          </button>
          {pic.url && pic.error && <div className="mlook-err" style={{ padding: '6px 7px 0' }}>{pic.error}</div>}
          <div className="wa2-text">{waText(state.body || '')}</div>
          {state.footer && <div className="wa2-foot">{state.footer}</div>}
        </div>
        {(state.buttons || []).map(b => <div className="wa2-btn" key={b}>{b}</div>)}
        <div className="wa2-next">
          <b>Start order</b> {several ? 'opens your sections, then each section’s cards' : 'opens your item cards'} (photo or drawn card, price, marks and description, 🛒 Add).
          Customers can also just type, e.g. “2 samosa, 1 mango lassi”.
          {!state.board && <><br /><b>Note:</b> this server can’t send the picture yet, so customers get the same message in words.</>}
        </div>
      </div>
      {look && look.available && (
        <div className="mlook">
          <div>
            <div className="mlook-h">Board colour</div>
            <div className="swatches" role="group" aria-label="Board colour" style={{ marginTop: 7 }}>
              <button type="button" className="sw" aria-pressed={!chosen} disabled={saving} onClick={() => save({ menu_colour: null })}
                style={{ background: look.auto_colour }} title={`Automatic (${look.auto_from === 'logo' ? 'from your logo' : 'from your shop name'})`}>A</button>
              {look.colours.map(c => (
                <button type="button" key={c.hex} className="sw" aria-pressed={chosen === c.hex} disabled={saving}
                  onClick={() => save({ menu_colour: c.hex })} style={{ background: c.hex }} title={c.name} aria-label={c.name} />
              ))}
            </div>
            <div className="mlook-note" style={{ marginTop: 6 }}>
              {chosen ? (look.colours.find(c => c.hex === chosen)?.name || 'Your colour') : `Automatic: ${look.auto_from === 'logo' ? 'matched to your logo' : 'picked for your shop name (upload a logo in Settings to match it)'}`}
            </div>
          </div>
          <div>
            <div className="mlook-h">You sell</div>
            <div className="seg" style={{ marginTop: 7 }}>
              <button type="button" className={`chip${food ? ' on' : ''}`} disabled={saving} onClick={() => save({ sells_food: true })}>Food & drink</button>
              <button type="button" className={`chip${!food ? ' on' : ''}`} disabled={saving} onClick={() => save({ sells_food: false })}>Other products</button>
            </div>
            <div className="mlook-note" style={{ marginTop: 6 }}>
              {food ? 'The board says “Our menu” and carries the allergy note: “Food allergy or intolerance? Please message us before you order.”' : 'The board says “Our products”, with no allergy note.'}
              {(look.sells_food === null || look.sells_food === undefined) && ' (Worked out from your items.)'}
            </div>
          </div>
          {err && <div className="mlook-err" role="alert">{err}</div>}
        </div>
      )}
      <div className="pvnote">
        Sections, descriptions and marks are set with ✏️ on each item. Best sellers get ★ Popular by themselves. Hidden items never appear; sold-out ones are crossed out on the board and can’t be ordered.
      </div>
    </div>
  );
}
