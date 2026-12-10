// src/WelcomeSettings.jsx — Settings → WhatsApp welcome
// ─────────────────────────────────────────────────────────────
// What customers get when they say "hi": the shop's logo, its own words,
// and three buttons (Book new order, Track order, Other queries). The
// shop writes the words; {shop} and {name} are filled in for each
// customer. Other queries → Call us gives the number set here, or the
// shop's WhatsApp number.
//
// Part of ShopSetup's one Save: it tells ShopSetup (onState) whether it
// has changes and how to save them. Loaded only on the Settings page.
// ─────────────────────────────────────────────────────────────
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

const SAMPLE_NAME = 'Priya';
const BUTTONS = ['🛍️ Book new order', '📦 Track order', '💬 Other queries'];

// Same rules as welcome.ts on the server.
function tidy(s) {
  return String(s ?? '').replace(/\r\n?/g, '\n').split('\n').map(l => l.replace(/[ \t]+$/, '')).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
function messageProblem(s, max) {
  if (s.length > max) return `The welcome can be up to ${max} characters.`;
  const odd = (s.match(/\{[^}]*\}/g) || []).find(x => !/^\{(shop|name)\}$/i.test(x));
  return odd ? `${odd} isn’t something the welcome can fill in. Use {shop} for your shop’s name and {name} for the customer’s first name.` : '';
}
function callProblem(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  const digits = s.replace(/\D/g, '');
  return /^\+?[\d\s()-]+$/.test(s) && digits.length >= 7 && digits.length <= 15 && s.length <= 30
    ? '' : 'That isn’t a phone number. Use digits, like 020 7946 0018, or leave it blank.';
}
// Cloudinary logos as the wide banner WhatsApp shows (bannerPhoto in bot.ts).
function banner(url) {
  const m = String(url || '').match(/^(https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\/)(.+)$/);
  if (!m) return null;
  return `${m[1]}c_fit,w_1000,h_380/c_pad,b_white,w_1200,h_480,f_jpg,q_auto/${m[2].replace(/\.(jpe?g|png|webp|heic|heif|avif|gif|bmp|tiff?|svg)$/i, '.jpg')}`;
}

const CSS = `
.wl-grid{display:grid;grid-template-columns:minmax(0,1fr) 300px;gap:18px;align-items:start}
.wl-tools{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:8px}
.wl-phone{background:#E9E2D7;border-radius:14px;padding:14px 12px;display:grid;gap:6px}
.theme-dark .wl-phone{background:#1d2328}
.wl-bub{background:#fff;color:#111b21;border-radius:4px 12px 12px 12px;overflow:hidden;box-shadow:0 1px .5px rgba(0,0,0,.13);max-width:100%}
.theme-dark .wl-bub{background:#202c33;color:#e9edef}
.wl-bub img{display:block;width:100%;aspect-ratio:5/2;object-fit:cover;background:#fff}
.wl-txt{padding:8px 10px 9px;font-size:13.5px;line-height:1.45;white-space:pre-wrap;overflow-wrap:anywhere}
.wl-btn{background:#fff;color:#027eb5;border-radius:10px;text-align:center;font-size:13.5px;font-weight:600;padding:9px 8px;box-shadow:0 1px .5px rgba(0,0,0,.13)}
.theme-dark .wl-btn{background:#202c33;color:#53bdeb}
.wl-switch{display:flex;gap:10px;align-items:flex-start;cursor:pointer}
.wl-switch input{margin-top:3px;width:16px;height:16px;accent-color:var(--ink)}
@media (max-width:760px){ .wl-grid{grid-template-columns:1fr} }
`;

export default function WelcomeSettings({ api, authFetch, disabled, onState, logo }) {
  const [data, setData] = useState(null);       // what the server last said
  const [form, setForm] = useState({ on: true, message: '', call: '' });
  const [loadErr, setLoadErr] = useState('');
  const box = useRef(null);
  const caret = useRef(null);   // where the cursor goes after + Shop name / + Customer's first name

  const fromServer = (d) => ({ on: d.on !== false, message: d.message || d.default_message, call: d.call_number || '' });
  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const r = await authFetch(`${api}/api/welcome`);
        const d = await r.json().catch(() => ({}));
        if (!live) return;
        if (!r.ok) { setLoadErr(d.error || 'Couldn’t load the welcome.'); return; }
        setData(d); setForm(fromServer(d));
      } catch (e) { if (live && e.message !== 'unauthorized') setLoadErr('Couldn’t load the welcome.'); }
    })();
    return () => { live = false; };
  }, [api, authFetch]);

  const max = data?.max || 600;
  const msg = tidy(form.message);
  const saved = data ? fromServer(data) : null;
  const dirty = !!data && data.available && (form.on !== saved.on || msg !== tidy(saved.message) || form.call.trim() !== saved.call.trim());
  const problem = messageProblem(msg, max) || callProblem(form.call);

  // Tell ShopSetup whether there's something to save, and how.
  useEffect(() => {
    onState?.({
      ready: !!data, available: !!data?.available, on: form.on, dirty, problem,
      save: async () => {
        const r = await authFetch(`${api}/api/welcome`, {
          method: 'PUT', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ on: form.on, message: msg === tidy(data.default_message) ? '' : msg, call_number: form.call.trim() || null }),
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) return { ok: false, error: d.error || 'The welcome wasn’t saved.' };
        setData(d); setForm(fromServer(d));
        return { ok: true };
      },
    });
  }, [form, data, dirty, problem]); // eslint-disable-line react-hooks/exhaustive-deps

  const insert = (word) => {
    const el = box.current;
    const at = el ? el.selectionStart : form.message.length;
    const end = el ? el.selectionEnd : at;
    caret.current = at + word.length;
    setForm(f => ({ ...f, message: f.message.slice(0, at) + word + f.message.slice(end) }));
  };
  // Straight after that change is on screen, before anything else is typed.
  useLayoutEffect(() => {
    const el = box.current;
    if (caret.current === null || !el) return;
    el.focus();
    el.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  }, [form.message]);

  if (loadErr) return <div className="ss-alert" role="alert">{loadErr}</div>;
  if (!data) return <div className="ss-hint">Loading…</div>;
  const off = disabled || !data.available;
  const preview = msg.replace(/\{shop\}/gi, data.shop).replace(/\{name\}/gi, SAMPLE_NAME);
  const pic = banner(logo !== undefined ? logo : data.logo); // the logo just uploaded above, too

  return (
    <>
      <style>{CSS}</style>
      {!data.available && <div className="ss-note">The welcome needs the latest database update (migrate_v18). Until then, “hi” opens your menu, as before.</div>}
      {data.available && !data.feature && <div className="ss-note">Yanvio has switched the welcome off for your shop for now, so “hi” opens your menu. Your settings are kept.</div>}
      <label className="wl-switch">
        <input type="checkbox" checked={form.on} disabled={off} onChange={e => setForm(f => ({ ...f, on: e.target.checked }))} />
        <span>
          <span style={{ display: 'block', fontSize: 14, fontWeight: 600, color: 'var(--ink)' }}>Welcome customers who say hi</span>
          <span className="ss-hint" style={{ display: 'block', marginTop: 2 }}>
            “Hi”, “hello” or “good morning” get your welcome and three buttons. Off: they get your menu straight away, as before. “Menu” always opens the menu.
          </span>
        </span>
      </label>
      <div className="wl-grid" style={{ opacity: form.on ? 1 : 0.55 }}>
        <div style={{ minWidth: 0 }}>
          <label htmlFor="wl-msg" className="ss-lbl">Your welcome</label>
          <textarea id="wl-msg" ref={box} className="inp" rows={5} maxLength={max + 50} value={form.message} disabled={off}
            onChange={e => setForm(f => ({ ...f, message: e.target.value }))}
            style={{ marginTop: 6, resize: 'vertical', minHeight: 96, lineHeight: 1.45, fontFamily: 'inherit' }} />
          <div className="wl-tools">
            <button type="button" className="chip" disabled={off} onClick={() => insert('{shop}')}>+ Shop name</button>
            <button type="button" className="chip" disabled={off} onClick={() => insert('{name}')}>+ Customer’s first name</button>
            {msg !== tidy(data.default_message) && (
              <button type="button" className="chip" disabled={off} onClick={() => setForm(f => ({ ...f, message: data.default_message }))}>Back to the default</button>
            )}
            <span className="mono" style={{ marginLeft: 'auto', fontSize: 11.5, color: msg.length > max ? 'var(--ember)' : 'var(--faint)' }}>{msg.length}/{max}</span>
          </div>
          <div className="ss-hint">{'{shop}'} becomes “{data.shop}”. {'{name}'} becomes the customer’s first name, or “there” when WhatsApp doesn’t give one.</div>

          <label htmlFor="wl-call" className="ss-lbl" style={{ display: 'block', marginTop: 16 }}>Number customers can call</label>
          <input id="wl-call" className="inp mono" type="tel" autoComplete="off" value={form.call} disabled={off}
            onChange={e => setForm(f => ({ ...f, call: e.target.value }))}
            placeholder={data.whatsapp_number || '020 7946 0018'} style={{ marginTop: 6 }} />
          <div className="ss-hint">
            For Other queries → Call us. {data.whatsapp_number ? <>Leave it blank to use your WhatsApp number, <span className="mono">{data.whatsapp_number}</span>.</> : 'Leave it blank if you’d rather not take calls.'}
          </div>
        </div>
        <div aria-label="What customers see">
          <div className="ss-lbl" style={{ marginBottom: 6 }}>What customers see</div>
          <div className="wl-phone">
            <div className="wl-bub">
              {pic && <img src={pic} alt="" />}
              <div className="wl-txt">{preview || ' '}</div>
            </div>
            {BUTTONS.map(b => <div className="wl-btn" key={b}>{b}</div>)}
          </div>
          <div className="ss-hint">Shown for a customer called {SAMPLE_NAME}.{pic ? '' : ' Add a logo above and it shows at the top.'}</div>
        </div>
      </div>
      {problem && <div role="alert" className="ss-alert">{problem}</div>}
    </>
  );
}
