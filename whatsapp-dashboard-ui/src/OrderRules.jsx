// src/OrderRules.jsx — minimum order + delivery charge (Settings card)
// ─────────────────────────────────────────────────────────────
// Two rules the merchant sets once. The bot reads them on every basket:
//   Minimum order   — a basket below it can't be placed; the customer
//                     is told how much more to add
//   Delivery charge — added to every order that meets the minimum,
//                     optionally free once the basket reaches a threshold
// Blank (or 0) switches a rule off, which is the default.
// The preview line is worded exactly like the one the bot puts under
// the WhatsApp price list, so what the merchant sees is what customers see.
// ─────────────────────────────────────────────────────────────
import { useEffect, useState } from 'react';
import { Truck, Check } from 'lucide-react';

const MAX = 10000; // £ — the server refuses anything bigger, it's a typo
const money = (n) => '£' + Number(n || 0).toFixed(2);

// '' → null (rule off); a sensible amount → pounds to the penny; else NaN.
function parse(v) {
  const s = String(v ?? '').replace(/[£,\s]/g, '');
  if (s === '') return null;
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0 || n > MAX) return NaN;
  return Math.round(n * 100) / 100;
}
const same = (a, b) => (parse(a) || 0) === (parse(b) || 0);
const fromServer = (d) => ({
  min: Number(d.min_order_value) > 0 ? Number(d.min_order_value).toFixed(2) : '',
  fee: Number(d.delivery_fee) > 0 ? Number(d.delivery_fee).toFixed(2) : '',
  free: Number(d.free_delivery_over) > 0 ? Number(d.free_delivery_over).toFixed(2) : '',
});

// Same wording as rulesNote() in bot.ts.
function noteFor(min, fee, free) {
  const bits = [];
  if (min > 0) bits.push(`Minimum order ${money(min)}`);
  if (fee > 0) bits.push(`Delivery ${money(fee)}` + (free > 0 ? ` (free over ${money(free)})` : ''));
  if (!bits.length) return '';
  return (fee > 0 ? '🚚 ' : '🧺 ') + bits.join(' · ');
}

// The rules in one plain sentence, so nobody has to guess what they do.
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

const LBL = { fontSize: 11.5, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--faint)' };
const HINT = { fontSize: 12, color: 'var(--faint)', marginTop: 6, lineHeight: 1.45 };

function MoneyField({ id, label, hint, value, onChange, placeholder, disabled, invalid }) {
  return (
    <div style={{ minWidth: 0 }}>
      <label htmlFor={id} style={LBL}>{label}</label>
      <div style={{ position: 'relative', marginTop: 6 }}>
        <span className="mono" aria-hidden="true"
          style={{ position: 'absolute', left: 13, top: '50%', transform: 'translateY(-50%)', color: 'var(--faint)', pointerEvents: 'none' }}>£</span>
        <input id={id} className="inp mono" inputMode="decimal" autoComplete="off" value={value} disabled={disabled}
          aria-invalid={invalid || undefined}
          onChange={e => onChange(e.target.value)} placeholder={placeholder}
          style={{ paddingLeft: 28, ...(invalid ? { borderColor: 'var(--ember)' } : null) }} />
      </div>
      <div style={HINT}>{hint}</div>
    </div>
  );
}

export default function OrderRules({ api, authFetch }) {
  const [form, setForm] = useState({ min: '', fee: '', free: '' });
  const [saved, setSaved] = useState(null);      // what the server last confirmed
  const [phase, setPhase] = useState('loading'); // loading | ready | error
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [done, setDone] = useState(false);
  const [tick, setTick] = useState(0);           // bump to retry loading

  useEffect(() => {
    let live = true;
    setPhase('loading');
    (async () => {
      try {
        const r = await authFetch(`${api}/api/order-rules`);
        if (!r.ok) throw new Error('load');
        const f = fromServer(await r.json());
        if (live) { setForm(f); setSaved(f); setPhase('ready'); }
      } catch { if (live) setPhase('error'); }
    })();
    return () => { live = false; };
  }, [api, authFetch, tick]);

  const v = { min: parse(form.min), fee: parse(form.fee), free: parse(form.free) };
  const bad = { min: Number.isNaN(v.min), fee: Number.isNaN(v.fee), free: Number.isNaN(v.free) };
  const anyBad = bad.min || bad.fee || bad.free;
  const dirty = !!saved && !(same(form.min, saved.min) && same(form.fee, saved.fee) && same(form.free, saved.free));
  const min = bad.min ? 0 : v.min || 0;
  const fee = bad.fee ? 0 : v.fee || 0;
  const free = bad.free ? 0 : v.free || 0;
  const note = noteFor(min, fee, free);

  // Not errors, just things the merchant probably didn't mean.
  let warn = '';
  if (free > 0 && fee === 0) warn = 'Free delivery over an amount only matters once there is a delivery charge.';
  else if (free > 0 && min > 0 && free <= min) warn = `Every order that meets the ${money(min)} minimum will get free delivery, so the delivery charge will never apply.`;

  const set = (k) => (val) => { setDone(false); setMsg(''); setForm(f => ({ ...f, [k]: val })); };

  const save = async () => {
    if (anyBad) return;
    setMsg(''); setBusy(true);
    try {
      const r = await authFetch(`${api}/api/order-rules`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ min_order_value: v.min, delivery_fee: v.fee, free_delivery_over: v.free }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { setMsg(d.error || 'Those amounts were not saved.'); return; }
      const f = fromServer(d);
      setForm(f); setSaved(f); setDone(true);
    } catch { setMsg('Cannot reach Yanvio right now.'); }
    finally { setBusy(false); }
  };

  const off = phase !== 'ready' || busy;

  return (
    <div className="card lift" style={{ padding: 20, animationDelay: '.08s' }}>
      <div className="dsp" style={{ fontSize: 16, display: 'flex', alignItems: 'center', gap: 8 }}><Truck size={17} />Minimum order &amp; delivery</div>
      <p style={{ fontSize: 13.5, color: 'var(--muted)', margin: '7px 0 14px', lineHeight: 1.55 }}>
        Your bot applies these to every WhatsApp basket. Leave a box blank to switch that rule off.
      </p>

      {phase === 'error' ? (
        <div style={{ background: 'var(--ember-soft)', color: 'var(--ember)', fontSize: 13, padding: '11px 14px', borderRadius: 10, lineHeight: 1.5, display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          Couldn't load your delivery settings.
          <button className="chip" style={{ color: 'var(--ember)', borderColor: 'var(--ember)' }} onClick={() => setTick(t => t + 1)}>Try again</button>
        </div>
      ) : (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 14 }}>
            <MoneyField id="rule-min" label="Minimum order" value={form.min} onChange={set('min')}
              placeholder={phase === 'loading' ? '' : 'No minimum'} disabled={off} invalid={bad.min}
              hint="Items only — delivery isn't counted." />
            <MoneyField id="rule-fee" label="Delivery charge" value={form.fee} onChange={set('fee')}
              placeholder={phase === 'loading' ? '' : 'None'} disabled={off} invalid={bad.fee}
              hint="Added to each order that meets the minimum." />
            <MoneyField id="rule-free" label="Free delivery over" value={form.free} onChange={set('free')}
              placeholder={phase === 'loading' ? '' : 'Optional'} disabled={off} invalid={bad.free}
              hint="Optional. Basket value where delivery becomes free." />
          </div>

          <div style={{ marginTop: 16, background: 'var(--line-soft)', borderRadius: 11, padding: '13px 15px' }}>
            <div style={LBL}>What customers see</div>
            {note && (
              <div style={{ marginTop: 9, display: 'inline-block', maxWidth: '100%', background: 'var(--card)', border: '1px solid var(--line)', borderRadius: '4px 12px 12px 12px', padding: '8px 11px', fontSize: 12.5, color: 'var(--ink)', lineHeight: 1.5 }}>
                {note}
              </div>
            )}
            <p style={{ fontSize: 13, color: 'var(--muted)', marginTop: 9, lineHeight: 1.55 }}>
              {phase === 'loading' ? 'Loading your settings…' : explain(min, fee, free)}
            </p>
          </div>

          {warn && (
            <div style={{ marginTop: 12, background: 'var(--amber-soft)', color: 'var(--amber)', borderRadius: 10, padding: '10px 13px', fontSize: 13, lineHeight: 1.5 }}>
              {warn}
            </div>
          )}
          {anyBad && (
            <div role="alert" style={{ marginTop: 12, background: 'var(--ember-soft)', color: 'var(--ember)', fontSize: 13, padding: '9px 12px', borderRadius: 9, lineHeight: 1.45 }}>
              Use an amount between £0 and £{MAX.toLocaleString('en-GB')}, or leave the box blank.
            </div>
          )}
          {msg && (
            <div role="alert" style={{ marginTop: 12, background: 'var(--ember-soft)', color: 'var(--ember)', fontSize: 13, padding: '9px 12px', borderRadius: 9, lineHeight: 1.45 }}>
              {msg}
            </div>
          )}

          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 14, flexWrap: 'wrap' }}>
            <button className="btn" onClick={save} disabled={off || !dirty || anyBad}>
              {busy ? 'Saving…' : 'Save'}
            </button>
            {done && !dirty && (
              <span role="status" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600, color: 'var(--moss)' }}>
                <Check size={15} />Saved — the next basket uses these
              </span>
            )}
          </div>
        </>
      )}
    </div>
  );
}
