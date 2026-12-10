// src/ShopSetup.jsx — "Set up your shop" (the Settings page)
// ─────────────────────────────────────────────────────────────
// Everything a shop sets once, on one page, in four sections:
//   Your business     logo, business address, VAT number
//   Getting paid      the shop's own Stripe account
//   Delivery & VAT    minimum order, delivery charge, free delivery,
//                     VAT rate and whether prices include it
//   WhatsApp welcome  what "hi" gets, and the number to call
//                     (WelcomeSettings.jsx, loaded with this page)
// Each section says whether it's done; one Save saves them all.
//
// A new shop lands here straight after logging in (until it presses
// "Save and finish"); after that this is simply Settings.
//
// The preview line is worded exactly like the one the bot puts under
// the WhatsApp menu, so what the merchant sees is what customers see.
// ─────────────────────────────────────────────────────────────
import { useEffect, useState, lazy, Suspense } from 'react';
import { Store, CreditCard, Truck, Check, ImagePlus, Trash2, MessageCircle } from 'lucide-react';

const WelcomeSettings = lazy(() => import('./WelcomeSettings'));

const MAX = 10000; // £ — the server refuses anything bigger, it's a typo
const money = (n) => '£' + Number(n || 0).toFixed(2);
const VAT_CHOICES = [
  { key: 'none', label: 'Not VAT registered' },
  { key: '0', label: '0%' },
  { key: '5', label: '5%' },
  { key: '20', label: '20%' },
];
const CLOUD = import.meta.env.VITE_CLOUDINARY_CLOUD;
const PRESET = import.meta.env.VITE_CLOUDINARY_PRESET;

// '' → null (rule off); a sensible amount → pounds to the penny; else NaN.
function parse(v) {
  const s = String(v ?? '').replace(/[£,\s]/g, '');
  if (s === '') return null;
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0 || n > MAX) return NaN;
  return Math.round(n * 100) / 100;
}
const same = (a, b) => (parse(a) || 0) === (parse(b) || 0);

// A UK VAT number as the server stores it ("GB123456789"), null when
// blank, 'bad' when it isn't one. Same rules as receipt.ts.
function vatNoFrom(raw) {
  let s = String(raw ?? '').toUpperCase().replace(/[\s.-]/g, '');
  if (!s) return null;
  let prefix = 'GB';
  if (s.startsWith('GB') || s.startsWith('XI')) { prefix = s.slice(0, 2); s = s.slice(2); }
  if (/^\d{9}$/.test(s) || /^\d{12}$/.test(s) || /^(GD|HA)\d{3}$/.test(s)) return prefix + s;
  return 'bad';
}
// HMRC's check digits, for 9- and 12-digit numbers. A number that fails
// is most likely mistyped, so we say so, but it can still be saved.
function vatNoChecks(compact) {
  const n = compact.slice(2);
  if (!/^\d{9}(\d{3})?$/.test(n)) return true;
  const w = [8, 7, 6, 5, 4, 3, 2, 10, 1];
  const sum = w.reduce((s, x, i) => s + x * Number(n[i]), 0) % 97;
  return Number(n.slice(0, 3)) >= 100 ? [0, 42, 55].includes(sum) : sum === 0;
}
const tidyAddr = (s) => String(s ?? '').split(/\r?\n/).map(l => l.trim().replace(/\s+/g, ' ')).filter(Boolean).join('\n');

const fromServer = (d) => ({
  min: Number(d.min_order_value) > 0 ? Number(d.min_order_value).toFixed(2) : '',
  fee: Number(d.delivery_fee) > 0 ? Number(d.delivery_fee).toFixed(2) : '',
  free: Number(d.free_delivery_over) > 0 ? Number(d.free_delivery_over).toFixed(2) : '',
  vat: d.vat_rate === null || d.vat_rate === undefined ? 'none' : String(Number(d.vat_rate)),
  incl: d.prices_include_vat !== false,
  vatno: d.vat_number_display || '',
  addr: d.business_address || '',
});

// Same wording as rulesNote() in bot.ts (for a shop whose products all
// take its own rate).
function noteFor(min, fee, free, rate, incl) {
  const bits = [];
  if (min > 0) bits.push(`Minimum order ${money(min)}`);
  if (fee > 0) bits.push(`Delivery ${money(fee)}` + (free > 0 ? ` (free over ${money(free)})` : ''));
  const base = bits.length ? (fee > 0 ? '🚚 ' : '🧺 ') + bits.join(' · ') : '';
  const vat = rate > 0 && !incl ? `Prices exclude VAT (${rate}% added at checkout)` : '';
  if (!vat) return base;
  return base ? `${base} · ${vat}` : `🧾 ${vat}`;
}

// The rules in plain sentences, so nobody has to guess what they do.
function explain(min, fee, free) {
  const parts = [];
  if (min > 0) parts.push(`Baskets under ${money(min)} can't be placed — the customer is told how much more to add.`);
  if (fee > 0) {
    parts.push(
      `${money(fee)} delivery is added to ${min > 0 ? 'every order that meets the minimum' : 'every order'}` +
      (free > 0 ? `, and it's free once the basket reaches ${money(free)}.` : '.')
    );
  }
  return parts.length ? parts.join(' ') : 'No minimum and no delivery charge — customers pay just for their items.';
}

// VAT on a £50.00 example basket, in whole pence like the bot.
function vatExample(rate, incl) {
  if (rate === null) return 'Not VAT registered: no VAT is shown or charged.';
  if (rate === 0) return 'Zero-rated: orders show no VAT, and none is charged.';
  const p = 5000;
  if (incl) {
    const vat = Math.round(p * rate / (100 + rate));
    return `A ${money(p / 100)} basket costs ${money(p / 100)}, of which ${money(vat / 100)} is VAT.`;
  }
  const vat = Math.round(p * rate / 100);
  return `A ${money(p / 100)} basket comes to ${money((p + vat) / 100)}: ${money(p / 100)} + ${money(vat / 100)} VAT. Delivery carries VAT too.`;
}

const CSS = `
.ss-sec{padding:0;overflow:hidden}
.ss-head{display:flex;align-items:center;gap:10px;padding:16px 20px;border-bottom:1px solid var(--line)}
.ss-head .dsp{font-size:16px}
.ss-sub{font-size:13px;color:var(--muted);margin-top:2px;line-height:1.45}
.ss-body{padding:18px 20px 20px;display:grid;gap:16px}
.ss-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:14px}
.ss-lbl{font-size:11.5px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--faint)}
.ss-hint{font-size:12px;color:var(--faint);margin-top:6px;line-height:1.45}
.ss-badge{margin-left:auto;display:inline-flex;align-items:center;gap:5px;font-size:12px;font-weight:700;
  padding:3px 10px;border-radius:999px;white-space:nowrap}
.ss-badge.done{background:var(--moss-soft);color:var(--moss)}
.ss-badge.todo{background:var(--line-soft);color:var(--muted)}
.ss-badge.warn{background:var(--amber-soft);color:var(--amber)}
.ss-alert{background:var(--ember-soft);color:var(--ember);font-size:13px;padding:9px 12px;border-radius:9px;line-height:1.45}
.ss-note{background:var(--amber-soft);color:var(--amber);border-radius:10px;padding:10px 13px;font-size:13px;line-height:1.5}
.ss-logo{width:72px;height:72px;border-radius:14px;border:1px solid var(--line);background:#fff;display:grid;place-items:center;
  overflow:hidden;flex-shrink:0;color:var(--faint)}
.ss-logo img{width:100%;height:100%;object-fit:contain}
.ss-bar{position:sticky;bottom:14px;z-index:6;display:flex;align-items:center;gap:12px;flex-wrap:wrap;
  background:var(--card);border:1px solid var(--line);border-radius:14px;padding:12px 14px;
  box-shadow:0 8px 28px rgba(0,0,0,.12)}
.ss-prog{height:6px;border-radius:99px;background:var(--line-soft);overflow:hidden;margin-top:12px}
.ss-prog i{display:block;height:100%;border-radius:99px;background:var(--moss);transition:width .3s}
@media (max-width:760px){ .ss-bar{bottom:84px} .ss-head{padding:14px 16px} .ss-body{padding:16px} }
@media (max-width:560px){ .ss-bar{flex-wrap:nowrap;padding:10px 12px;gap:10px} .ss-bar-more{display:none} }
`;

function Badge({ state }) {
  const text = state === 'done' ? 'Done' : state === 'warn' ? 'Needs attention' : 'To do';
  return <span className={`ss-badge ${state}`}>{state === 'done' && <Check size={13} />}{text}</span>;
}

function Section({ icon: Icon, title, sub, state, children, id, badge }) {
  return (
    <section className="card lift ss-sec" aria-labelledby={`${id}-title`}>
      <div className="ss-head">
        <Icon size={18} style={{ flexShrink: 0 }} />
        <div style={{ minWidth: 0 }}>
          <div className="dsp" id={`${id}-title`}>{title}</div>
          {sub && <div className="ss-sub">{sub}</div>}
        </div>
        {badge !== undefined ? badge : <Badge state={state} />}
      </div>
      <div className="ss-body">{children}</div>
    </section>
  );
}

function MoneyField({ id, label, hint, value, onChange, placeholder, disabled, invalid }) {
  return (
    <div style={{ minWidth: 0 }}>
      <label htmlFor={id} className="ss-lbl">{label}</label>
      <div style={{ position: 'relative', marginTop: 6 }}>
        <span className="mono" aria-hidden="true"
          style={{ position: 'absolute', left: 13, top: '50%', transform: 'translateY(-50%)', color: 'var(--faint)', pointerEvents: 'none' }}>£</span>
        <input id={id} className="inp mono" inputMode="decimal" autoComplete="off" value={value} disabled={disabled}
          aria-invalid={invalid || undefined}
          onChange={e => onChange(e.target.value)} placeholder={placeholder}
          style={{ paddingLeft: 28, ...(invalid ? { borderColor: 'var(--ember)' } : null) }} />
      </div>
      <div className="ss-hint">{hint}</div>
    </div>
  );
}

function PriceBasis({ incl, onChange, disabled }) {
  const opt = (value, title, hint) => (
    <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start', padding: '10px 12px', borderRadius: 10, cursor: disabled ? 'default' : 'pointer',
      border: `1px solid ${incl === value ? 'var(--ink)' : 'var(--line)'}`, background: 'var(--card)', minWidth: 0 }}>
      <input type="radio" name="vat-basis" checked={incl === value} disabled={disabled} onChange={() => onChange(value)}
        style={{ marginTop: 3, accentColor: 'var(--ink)' }} />
      <span style={{ minWidth: 0 }}>
        <span style={{ display: 'block', fontSize: 13.5, fontWeight: 600, color: 'var(--ink)' }}>{title}</span>
        <span style={{ display: 'block', fontSize: 12, color: 'var(--faint)', marginTop: 2, lineHeight: 1.45 }}>{hint}</span>
      </span>
    </label>
  );
  return (
    <div role="radiogroup" aria-label="Do your prices include VAT?" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10, marginTop: 10 }}>
      {opt(true, 'My prices include VAT', 'For shops selling to the public: customers pay the prices they see.')}
      {opt(false, 'My prices exclude VAT', 'For trade customers: VAT is added at checkout, and the menu says so.')}
    </div>
  );
}

export default function ShopSetup({ api, authFetch, me, isNew, onMe, onPay, go }) {
  const [form, setForm] = useState({ min: '', fee: '', free: '', vat: 'none', incl: true, vatno: '', addr: '' });
  const [saved, setSaved] = useState(null);       // what the server last confirmed
  const [vatOn, setVatOn] = useState(true);       // false until the database has VAT (migrate_v10)
  const [rcptOn, setRcptOn] = useState(true);     // false until it has receipt details (migrate_v11)
  const [pay, setPay] = useState(null);           // the shop's Stripe account
  const [keys, setKeys] = useState({ secret_key: '', webhook_secret: '' });
  const [editKeys, setEditKeys] = useState(false);
  const [logo, setLogo] = useState(me?.logo_url || null);
  const [logoBusy, setLogoBusy] = useState(false);
  const [phase, setPhase] = useState('loading');  // loading | ready | error
  const [busy, setBusy] = useState(false);
  const [errs, setErrs] = useState({ business: '', pay: '', rules: '', logo: '', welcome: '' });
  const [welcome, setWelcome] = useState(null);   // WelcomeSettings: { dirty, problem, on, save, … }
  const [savedOnce, setSavedOnce] = useState(false);
  const [flash, setFlash] = useState('');         // "Saved" message
  const [finished, setFinished] = useState(false);
  const [tick, setTick] = useState(0);

  useEffect(() => { setLogo(me?.logo_url || null); }, [me?.logo_url]);

  useEffect(() => {
    let live = true;
    setPhase('loading');
    (async () => {
      try {
        const [r, p] = await Promise.all([authFetch(`${api}/api/order-rules`), authFetch(`${api}/api/payment-account`)]);
        if (!r.ok) throw new Error('load');
        const d = await r.json();
        const pd = p.ok ? await p.json() : { connected: false };
        if (!live) return;
        const f = fromServer(d);
        setForm(f); setSaved(f);
        setVatOn(d.vat_available === true); setRcptOn(d.receipts_available === true);
        setPay(pd);
        setPhase('ready');
      } catch { if (live) setPhase('error'); }
    })();
    return () => { live = false; };
  }, [api, authFetch, tick]);

  const v = { min: parse(form.min), fee: parse(form.fee), free: parse(form.free) };
  const rate = form.vat === 'none' ? null : Number(form.vat);
  const vatNo = rcptOn ? vatNoFrom(form.vatno) : null;
  const bad = { min: Number.isNaN(v.min), fee: Number.isNaN(v.fee), free: Number.isNaN(v.free), vatno: vatNo === 'bad' };
  const moneyBad = bad.min || bad.fee || bad.free;
  const keysGiven = keys.secret_key.trim() !== '' || keys.webhook_secret.trim() !== '';
  const rulesDirty = !!saved && !(same(form.min, saved.min) && same(form.fee, saved.fee) && same(form.free, saved.free) &&
    form.vat === saved.vat && (rate === null || rate === 0 || form.incl === saved.incl));
  const businessDirty = !!saved && rcptOn && (tidyAddr(form.addr) !== tidyAddr(saved.addr) || vatNoFrom(form.vatno) !== vatNoFrom(saved.vatno));
  const welcomeDirty = Boolean(welcome?.dirty);
  const dirty = rulesDirty || businessDirty || keysGiven || welcomeDirty;
  const min = bad.min ? 0 : v.min || 0;
  const fee = bad.fee ? 0 : v.fee || 0;
  const free = bad.free ? 0 : v.free || 0;
  const note = noteFor(min, fee, free, rate || 0, form.incl);
  const vatNoDoubtful = typeof vatNo === 'string' && vatNo !== 'bad' && !vatNoChecks(vatNo);

  let warn = '';
  if (free > 0 && fee === 0) warn = 'Free delivery over an amount only matters once there is a delivery charge.';
  else if (free > 0 && min > 0 && free <= min) warn = `Every order that meets the ${money(min)} minimum will get free delivery, so the delivery charge will never apply.`;

  // How far along each section is (from what's saved, not what's typed).
  const anyRule = saved && (parse(saved.min) || parse(saved.fee) || saved.vat !== 'none');
  const states = {
    business: saved && (!rcptOn || tidyAddr(saved.addr)) ? 'done' : 'todo',
    pay: pay?.connected ? (pay.has_webhook ? 'done' : 'warn') : 'todo',
    rules: !isNew || savedOnce || anyRule ? 'done' : 'todo',
  };
  const doneCount = Object.values(states).filter(s => s === 'done').length;

  const set = (k) => (val) => { setFlash(''); setErrs(e => ({ ...e, business: '', rules: '' })); setForm(f => ({ ...f, [k]: val })); };

  // ── logo: uploaded to Cloudinary, saved at once ──
  const photosOn = Boolean(CLOUD && PRESET) && me?.profile_available !== false;
  const saveLogo = async (url) => {
    const r = await authFetch(`${api}/api/shop-profile`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ logo_url: url }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'The logo was not saved.');
    setLogo(url); onMe?.();
  };
  const pickLogo = async (e) => {
    const f = e.target.files?.[0]; e.target.value = '';
    if (!f) return;
    setErrs(x => ({ ...x, logo: '' }));
    if (!/^image\//.test(f.type)) { setErrs(x => ({ ...x, logo: 'Choose a picture file (PNG or JPG).' })); return; }
    if (f.size > 5 * 1024 * 1024) { setErrs(x => ({ ...x, logo: 'That picture is over 5 MB. Choose a smaller one.' })); return; }
    setLogoBusy(true);
    try {
      const fd = new FormData(); fd.append('file', f); fd.append('upload_preset', PRESET);
      const r = await fetch(`https://api.cloudinary.com/v1_1/${CLOUD}/image/upload`, { method: 'POST', body: fd });
      const d = await r.json();
      if (!d.secure_url) throw new Error('The upload didn’t finish. Try again.');
      await saveLogo(d.secure_url);
    } catch (err) { setErrs(x => ({ ...x, logo: err.message || 'The upload didn’t finish. Try again.' })); }
    finally { setLogoBusy(false); }
  };
  const removeLogo = async () => {
    setLogoBusy(true);
    try { await saveLogo(null); } catch (err) { setErrs(x => ({ ...x, logo: err.message })); }
    finally { setLogoBusy(false); }
  };

  const disconnect = async () => {
    if (!window.confirm('Disconnect Stripe? Customers won’t get a Pay button until you connect it again.')) return;
    try { await authFetch(`${api}/api/payment-account`, { method: 'DELETE' }); } catch {}
    const p = await authFetch(`${api}/api/payment-account`).catch(() => null);
    if (p?.ok) setPay(await p.json());
    onPay?.();
  };

  // ── one Save for all three sections ──
  const save = async () => {
    if (moneyBad || bad.vatno || (welcomeDirty && welcome.problem)) return;
    setBusy(true); setFlash(''); setErrs({ business: '', pay: '', rules: '', logo: '', welcome: '' });
    try {
      if (rulesDirty || businessDirty || (isNew && !savedOnce)) {
        const body = { min_order_value: v.min, delivery_fee: v.fee, free_delivery_over: v.free };
        if (vatOn) Object.assign(body, { vat_rate: rate, prices_include_vat: rate ? form.incl : true });
        if (rcptOn) Object.assign(body, { business_address: tidyAddr(form.addr) || null, vat_number: vatNo });
        const r = await authFetch(`${api}/api/order-rules`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) {
          const where = /VAT number|address/i.test(d.error || '') ? 'business' : 'rules';
          setErrs(x => ({ ...x, [where]: d.error || 'Those settings were not saved.' }));
          return;
        }
        const f = fromServer({
          ...d, ...(vatOn ? {} : { vat_rate: null }),
          vat_number_display: 'vat_number_display' in d ? d.vat_number_display : form.vatno,
          business_address: 'business_address' in d ? d.business_address : form.addr,
        });
        setForm(f); setSaved(f); setSavedOnce(true);
      }
      if (keysGiven) {
        if (!keys.secret_key.trim()) { setErrs(x => ({ ...x, pay: 'Paste your Stripe secret key too (Stripe asks for both together).' })); return; }
        const r = await authFetch(`${api}/api/payment-account`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(keys) });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) { setErrs(x => ({ ...x, pay: d.error || 'Stripe didn’t accept those keys.' })); return; }
        setKeys({ secret_key: '', webhook_secret: '' }); setEditKeys(false);
        const p = await authFetch(`${api}/api/payment-account`);
        if (p.ok) setPay(await p.json());
        onPay?.();
      }
      if (welcomeDirty) {
        const w = await welcome.save();
        if (!w.ok) { setErrs(x => ({ ...x, welcome: w.error })); return; }
      }
      if (isNew) {
        const r = await authFetch(`${api}/api/setup/complete`, { method: 'POST' });
        if (r.ok) { setFinished(true); onMe?.(); window.scrollTo({ top: 0, behavior: 'smooth' }); }
      }
      setFlash('Saved');
    } catch { setErrs(x => ({ ...x, rules: 'Cannot reach Yanvio right now.' })); }
    finally { setBusy(false); }
  };

  const off = phase !== 'ready' || busy;
  const name = me?.merchant?.business_name || 'your shop';

  if (phase === 'error') {
    return (
      <div className="card" style={{ padding: 20 }}>
        <div className="ss-alert" style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          Couldn't load your shop settings.
          <button className="chip" style={{ color: 'var(--ember)', borderColor: 'var(--ember)' }} onClick={() => setTick(t => t + 1)}>Try again</button>
        </div>
      </div>
    );
  }

  return (
    <>
      <style>{CSS}</style>

      {finished ? (
        <div className="card lift" style={{ padding: '20px 22px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <span style={{ width: 38, height: 38, borderRadius: '50%', background: 'var(--moss-soft)', color: 'var(--moss)', display: 'grid', placeItems: 'center', flexShrink: 0 }}><Check size={20} /></span>
            <div>
              <div className="dsp" style={{ fontSize: 18 }}>Your shop is set up</div>
              <div className="ss-sub">You can change any of this here in Settings, whenever you like.</div>
            </div>
          </div>
          {!pay?.connected && (
            <div className="ss-note" style={{ marginTop: 14 }}>Stripe isn’t connected yet, so customers can order but can’t pay by card. Add your keys under Getting paid when you’re ready.</div>
          )}
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 16 }}>
            <button className="btn" onClick={() => go?.('products')}>Add what you sell</button>
            <button className="chip" onClick={() => go?.('orders')}>Go to Orders</button>
          </div>
          <p className="ss-hint" style={{ fontSize: 13 }}>Then message your WhatsApp number from your own phone and type <b>menu</b>, the way a customer would.</p>
        </div>
      ) : isNew && (
        <div className="card lift" style={{ padding: '20px 22px' }}>
          <div className="dsp" style={{ fontSize: 20 }}>Welcome to Yanvio, {name}</div>
          <p className="ss-sub" style={{ fontSize: 14, marginTop: 6 }}>
            Set up your shop below: your business details, how you get paid, and delivery &amp; VAT. Skip anything you don’t have to hand; you can finish it later in Settings.
          </p>
          <div className="ss-prog" aria-hidden="true"><i style={{ width: `${(doneCount / 3) * 100}%` }} /></div>
          <div className="ss-hint">{doneCount} of 3 sections done</div>
        </div>
      )}

      <Section id="ss-business" icon={Store} title="Your business" state={states.business}
        sub="Who customers see they’re buying from: on WhatsApp and on their receipts.">
        <div style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
          <div className="ss-logo" aria-label={logo ? 'Your logo' : 'No logo yet'}>
            {logo ? <img src={logo} alt="Your logo" /> : <ImagePlus size={22} />}
          </div>
          <div style={{ minWidth: 0, flex: '1 1 220px' }}>
            <div className="ss-lbl">Logo</div>
            <div className="ss-hint" style={{ marginTop: 4 }}>Shown above your WhatsApp menu, with your shop name, and on product cards that have no photo.</div>
            <div style={{ display: 'flex', gap: 8, marginTop: 9, flexWrap: 'wrap' }}>
              <label className="chip" style={{ cursor: photosOn && !logoBusy ? 'pointer' : 'default', opacity: photosOn ? 1 : 0.55 }}>
                {logoBusy ? 'Uploading…' : logo ? 'Change logo' : 'Upload logo'}
                <input type="file" accept="image/png,image/jpeg,image/webp" hidden disabled={!photosOn || logoBusy || off} onChange={pickLogo} />
              </label>
              {logo && (
                <button className="chip" onClick={removeLogo} disabled={logoBusy || off}><Trash2 size={13} />Remove</button>
              )}
            </div>
            {!photosOn && <div className="ss-hint">{me?.profile_available === false ? 'Logos need the latest database update (migrate_v12).' : 'Picture uploads aren’t set up on this dashboard.'}</div>}
          </div>
        </div>
        {errs.logo && <div role="alert" className="ss-alert">{errs.logo}</div>}

        {rcptOn && (
          <div className="ss-grid">
            <div style={{ minWidth: 0 }}>
              <label htmlFor="ss-addr" className="ss-lbl">Business address</label>
              <textarea id="ss-addr" className="inp" rows={3} maxLength={300} value={form.addr} disabled={off}
                onChange={e => set('addr')(e.target.value)} placeholder={phase === 'loading' ? '' : '12 High Street\nCambridge CB1 1AA'}
                style={{ marginTop: 6, resize: 'vertical', minHeight: 72, lineHeight: 1.45, fontFamily: 'inherit' }} />
              <div className="ss-hint">Printed at the top of every receipt.</div>
            </div>
            <div style={{ minWidth: 0 }}>
              <label htmlFor="ss-vatno" className="ss-lbl">VAT number</label>
              <input id="ss-vatno" className="inp mono" autoComplete="off" value={form.vatno} disabled={off}
                aria-invalid={bad.vatno || undefined} onChange={e => set('vatno')(e.target.value)}
                placeholder={phase === 'loading' ? '' : 'GB 123 4567 89'}
                style={{ marginTop: 6, ...(bad.vatno ? { borderColor: 'var(--ember)' } : null) }} />
              <div className="ss-hint">Only if you’re VAT registered. Printed on receipts for orders with VAT, which makes them VAT receipts.</div>
            </div>
          </div>
        )}
        {bad.vatno && <div role="alert" className="ss-alert">That isn’t a UK VAT number. It’s GB followed by 9 digits, like GB 123 4567 89.</div>}
        {vatNoDoubtful && <div className="ss-note">Please double-check the VAT number: it doesn’t pass the UK VAT number check, so it may have a typo. You can still save it.</div>}
        {errs.business && <div role="alert" className="ss-alert">{errs.business}</div>}
      </Section>

      <Section id="ss-pay" icon={CreditCard} title="Getting paid" state={states.pay}
        sub="Your own Stripe account. Customer payments go straight to your bank; Yanvio never holds your money.">
        {pay?.connected && !editKeys ? (
          <>
            <div style={{ background: 'var(--moss-soft)', color: 'var(--moss)', borderRadius: 11, padding: '11px 15px', fontSize: 13.5, fontWeight: 600, overflowWrap: 'anywhere' }}>
              Stripe connected — <span className="mono">{pay.account_id}</span>
            </div>
            {!pay.has_webhook && (
              <div className="ss-note">No signing secret saved yet, so payments won’t be marked paid on their own. Choose <b>Change keys</b> and add it with your key.</div>
            )}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button className="chip" onClick={() => setEditKeys(true)} disabled={off}>Change keys</button>
              <button className="chip" style={{ color: 'var(--ember)', borderColor: 'var(--ember)' }} onClick={disconnect} disabled={off}>Disconnect</button>
            </div>
          </>
        ) : (
          <>
            <div className="ss-grid">
              <div style={{ minWidth: 0 }}>
                <label htmlFor="ss-sk" className="ss-lbl">Stripe secret key</label>
                <input id="ss-sk" className="inp mono" style={{ marginTop: 6 }} type="password" autoComplete="off" value={keys.secret_key} disabled={off}
                  onChange={e => { setFlash(''); setErrs(x => ({ ...x, pay: '' })); setKeys(k => ({ ...k, secret_key: e.target.value })); }} placeholder="sk_live_… or sk_test_…" />
                <div className="ss-hint">In Stripe: Developers → API keys.</div>
              </div>
              <div style={{ minWidth: 0 }}>
                <label htmlFor="ss-wh" className="ss-lbl">Webhook signing secret</label>
                <input id="ss-wh" className="inp mono" style={{ marginTop: 6 }} type="password" autoComplete="off" value={keys.webhook_secret} disabled={off}
                  onChange={e => { setFlash(''); setErrs(x => ({ ...x, pay: '' })); setKeys(k => ({ ...k, webhook_secret: e.target.value })); }} placeholder="whsec_…" />
                <div className="ss-hint">Lets Yanvio mark orders paid by itself.</div>
              </div>
            </div>
            <div style={{ fontSize: 12.5, color: 'var(--muted)', lineHeight: 1.65, background: 'var(--line-soft)', borderRadius: 10, padding: '11px 13px' }}>
              <b style={{ color: 'var(--ink)' }}>To get the signing secret:</b> in Stripe, open Developers → Webhooks → Add endpoint. Use the URL{' '}
              <code className="mono" style={{ wordBreak: 'break-all' }}>{api}/webhook/stripe</code> and the event{' '}
              <code className="mono">checkout.session.completed</code>, then copy its signing secret (<span className="mono">whsec_…</span>). Both keys are encrypted and never shown again.
            </div>
            {pay?.connected && <div><button className="chip" onClick={() => { setEditKeys(false); setKeys({ secret_key: '', webhook_secret: '' }); }}>Keep the current keys</button></div>}
          </>
        )}
        {errs.pay && <div role="alert" className="ss-alert">{errs.pay}</div>}
      </Section>

      <Section id="ss-rules" icon={Truck} title="Delivery & VAT" state={states.rules}
        sub="Your bot applies these to every WhatsApp basket. Leave a box blank to switch that rule off.">
        <div className="ss-grid">
          <MoneyField id="rule-min" label="Minimum order" value={form.min} onChange={set('min')}
            placeholder={phase === 'loading' ? '' : 'No minimum'} disabled={off} invalid={bad.min}
            hint={vatOn && rate > 0 && !form.incl ? "Items only, before VAT — delivery isn't counted." : "Items only — delivery isn't counted."} />
          <MoneyField id="rule-fee" label="Delivery charge" value={form.fee} onChange={set('fee')}
            placeholder={phase === 'loading' ? '' : 'None'} disabled={off} invalid={bad.fee}
            hint="Added to each order that meets the minimum." />
          <MoneyField id="rule-free" label="Free delivery over" value={form.free} onChange={set('free')}
            placeholder={phase === 'loading' ? '' : 'Optional'} disabled={off} invalid={bad.free}
            hint="Optional. Basket value where delivery becomes free." />
        </div>

        {vatOn && (
          <div>
            <div className="ss-lbl" id="vat-rate-label">VAT</div>
            <div role="radiogroup" aria-labelledby="vat-rate-label" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
              {VAT_CHOICES.map(c => (
                <button key={c.key} type="button" role="radio" aria-checked={form.vat === c.key} disabled={off}
                  className={`chip ${form.vat === c.key ? 'on' : ''}`} onClick={() => set('vat')(c.key)}>
                  {c.label}
                </button>
              ))}
            </div>
            {rate !== null && rate > 0 && <PriceBasis incl={form.incl} onChange={set('incl')} disabled={off} />}
            <div className="ss-hint">
              {phase === 'loading' ? '' : vatExample(rate, form.incl)} 20% is the UK standard rate; 5% and 0% apply only to certain goods. Ask your accountant if you're unsure.
              {rcptOn && rate !== null && ' A product with a different rate can have its own: set it on the Products page.'}
            </div>
          </div>
        )}

        <div style={{ background: 'var(--line-soft)', borderRadius: 11, padding: '13px 15px' }}>
          <div className="ss-lbl">What customers see</div>
          {note && (
            <div style={{ marginTop: 9, display: 'inline-block', maxWidth: '100%', background: 'var(--card)', border: '1px solid var(--line)', borderRadius: '4px 12px 12px 12px', padding: '8px 11px', fontSize: 12.5, color: 'var(--ink)', lineHeight: 1.5 }}>
              {note}
            </div>
          )}
          <p style={{ fontSize: 13, color: 'var(--muted)', marginTop: 9, lineHeight: 1.55 }}>
            {phase === 'loading' ? 'Loading your settings…' : explain(min, fee, free)}
          </p>
        </div>
        {warn && <div className="ss-note">{warn}</div>}
        {moneyBad && <div role="alert" className="ss-alert">Use an amount between £0 and £{MAX.toLocaleString('en-GB')}, or leave the box blank.</div>}
        {errs.rules && <div role="alert" className="ss-alert">{errs.rules}</div>}
      </Section>

      <Section id="ss-welcome" icon={MessageCircle} title="WhatsApp welcome"
        badge={welcome?.ready && welcome.available
          ? <span className={`ss-badge ${welcome.on ? 'done' : 'todo'}`}>{welcome.on && <Check size={13} />}{welcome.on ? 'On' : 'Off'}</span>
          : null}
        sub="What customers get when they say hi to your WhatsApp number, and the number they can call.">
        <Suspense fallback={<div className="ss-hint">Loading…</div>}>
          <WelcomeSettings api={api} authFetch={authFetch} disabled={off} logo={logo} onState={setWelcome} />
        </Suspense>
        {errs.welcome && <div role="alert" className="ss-alert">{errs.welcome}</div>}
      </Section>

      {(dirty || (isNew && !finished) || flash) && (
        <div className="ss-bar" role="region" aria-label="Save your settings">
          <div style={{ fontSize: 13.5, color: 'var(--muted)', minWidth: 0, flex: '1 1 180px' }}>
            {flash && !dirty ? (
              <span role="status" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600, color: 'var(--moss)' }}><Check size={15} />Saved — the next basket uses these</span>
            ) : isNew && !finished ? <>{doneCount} of 3 sections done.<span className="ss-bar-more"> Anything you skip can be added later.</span></> : 'You have unsaved changes.'}
          </div>
          {(dirty || (isNew && !finished)) && (
            <button className="btn" onClick={save} disabled={off || moneyBad || bad.vatno || Boolean(welcomeDirty && welcome.problem)}>
              {busy ? 'Saving…' : isNew && !finished ? 'Save and finish' : 'Save'}
            </button>
          )}
        </div>
      )}
    </>
  );
}
