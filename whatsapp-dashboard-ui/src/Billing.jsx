// src/Billing.jsx — the shop's Yanvio plan, and Yanvio's own Admin page
// ─────────────────────────────────────────────────────────────
// Everything here comes from the server (billing.ts). No price, trial
// length or rule is written into the dashboard, so they all change on
// the Admin page with no new upload.
//
//   useBilling      the shop's plan, kept fresh
//   BillingBanner   the line at the top of every page: trial countdown,
//                   failed payment, paused, plan ending
//   PlanCard        Settings → Your Yanvio plan: choose a plan, pay,
//                   manage billing (all on Stripe's own pages); first on
//                   the page when it needs doing, after the setup otherwise
//   ReadOnlyNotice  says why a change didn't save while the shop is paused
//   AdminPage       Yanvio's own page: billing settings, plans, shops
// ─────────────────────────────────────────────────────────────
import { useCallback, useEffect, useMemo, useState } from 'react';
import { CreditCard, Check, ShieldCheck, AlertTriangle, Clock, Plus, Search, Store, SlidersHorizontal, X, Loader } from 'lucide-react';

export const AdminIcon = ShieldCheck;

const pounds = (p) => { const n = (Number(p) || 0) / 100; return '£' + (Number.isInteger(n) ? String(n) : n.toFixed(2)); };
const withVat = (p, vat) => '£' + ((Number(p) || 0) * (1 + (Number(vat) || 0) / 100) / 100).toFixed(2);
const per = (i) => (i === 'year' ? 'a year' : 'a month');
const day = (iso) => (iso ? new Date(iso).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : '');
const clock = (iso) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
// "today at 18:09", "tomorrow at 18:09", or "on Sun 13 Dec 2026"
function when(iso) {
  const d = new Date(iso), now = new Date(), next = new Date(now.getTime() + 86400000);
  if (d.toDateString() === now.toDateString()) return `today at ${clock(iso)}`;
  if (d.toDateString() === next.toDateString()) return `tomorrow at ${clock(iso)}`;
  return `on ${day(iso)}`;
}
const toPlanCard = () => setTimeout(() => document.getElementById('yanvio-plan')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 150);

// Opens one of Stripe's pages (payment, billing, unpaid invoice) in this
// tab. Returns an error to show, or nothing when it's on its way.
async function openStripe(api, authFetch, path, body) {
  try {
    const r = await authFetch(`${api}/api/billing/${path}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}),
    });
    const j = await r.json().catch(() => ({}));
    if (r.ok && j.url) { window.location.assign(j.url); return null; }
    return j.error || 'Something went wrong. Please try again.';
  } catch (e) {
    return e.message === 'unauthorized' ? null : 'Couldn’t reach Yanvio. Check your connection and try again.';
  }
}

const CSS = `
.yb-banner{display:flex;align-items:center;gap:12px;border-radius:12px;padding:11px 14px;margin-bottom:16px;
  font-size:13.5px;line-height:1.5;color:var(--ink)}
.yb-banner.calm{background:var(--indigo-soft)} .yb-banner.calm>svg{color:var(--indigo)}
.yb-banner.amber{background:var(--amber-soft)} .yb-banner.amber>svg{color:var(--amber)}
.yb-banner.red{background:var(--ember-soft)} .yb-banner.red>svg{color:var(--ember)}
.yb-banner-text{flex:1;min-width:0}
.yb-banner-btn{flex-shrink:0;border:none;border-radius:9px;padding:8px 14px;font:inherit;font-size:13px;font-weight:700;cursor:pointer;color:#fff;background:var(--indigo)}
.yb-banner.amber .yb-banner-btn,.yb-banner.red .yb-banner-btn{background:var(--ink);color:var(--card)}
.yb-banner-btn:disabled{opacity:.6;cursor:default}
.yb-sec{padding:0;overflow:hidden;scroll-margin-top:16px}
.yb-head{display:flex;align-items:center;gap:10px;padding:16px 20px;border-bottom:1px solid var(--line)}
.yb-head .dsp{font-size:16px}
.yb-sub{font-size:13px;color:var(--muted);margin-top:2px;line-height:1.45}
.yb-body{padding:18px 20px 20px;display:grid;gap:14px}
.yb-badge{margin-left:auto;display:inline-flex;align-items:center;gap:5px;font-size:12px;font-weight:700;padding:3px 10px;border-radius:999px;white-space:nowrap}
.yb-badge.done{background:var(--moss-soft);color:var(--moss)}
.yb-badge.todo{background:var(--line-soft);color:var(--muted)}
.yb-badge.warn{background:var(--amber-soft);color:var(--amber)}
.yb-badge.alert{background:var(--ember-soft);color:var(--ember)}
.yb-lead{font-size:14px;line-height:1.62;color:var(--ink)}
.yb-plans{display:grid;gap:12px}
.yb-plan{border:1px solid var(--line);border-radius:12px;padding:15px 16px;display:grid;gap:11px}
.yb-plan-top{display:flex;gap:14px;align-items:flex-start;justify-content:space-between;flex-wrap:wrap}
.yb-plan-name{font-size:16.5px}
.yb-price{text-align:right;white-space:nowrap}
.yb-price b{font-size:25px;letter-spacing:-.02em}
.yb-price span{font-size:13px;color:var(--muted)}
.yb-feat summary{cursor:pointer;font-size:13px;font-weight:650;color:var(--indigo);width:max-content}
.yb-feat ul{list-style:none;padding:9px 0 0;margin:0;display:grid;gap:6px}
.yb-feat li{display:flex;gap:8px;align-items:flex-start;font-size:13.5px;color:var(--muted);line-height:1.45}
.yb-feat li svg{color:var(--moss);flex-shrink:0;margin-top:2px}
.yb-btn2{border:1px solid var(--line);background:var(--card);color:var(--ink);border-radius:10px;padding:10px 16px;
  font:inherit;font-size:14px;font-weight:600;cursor:pointer}
.yb-btn2:hover{border-color:var(--faint)}
.yb-btn2:disabled{opacity:.55;cursor:default}
.yb-actions{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.yb-hint{font-size:12px;color:var(--faint);line-height:1.45}
.yb-small{font-size:12.5px;color:var(--faint);line-height:1.6;border-top:1px solid var(--line);padding-top:12px}
.yb-note{background:var(--amber-soft);color:var(--amber);border-radius:10px;padding:10px 13px;font-size:13px;line-height:1.5}
.yb-good{background:var(--moss-soft);color:var(--moss);border-radius:10px;padding:10px 13px;font-size:13.5px;line-height:1.5;display:flex;gap:8px;align-items:center}
.yb-err{color:var(--ember);font-size:13px;line-height:1.45}
.yb-ok{color:var(--moss);font-size:13px;line-height:1.45}
.yb-spin{animation:spin 1s linear infinite;flex-shrink:0}
.yb-ro{position:fixed;left:0;right:0;margin:0 auto;top:86px;z-index:75;display:flex;gap:12px;align-items:center;
  padding:12px 14px;width:max-content;max-width:calc(100vw - 24px);box-shadow:var(--shadow-lg);font-size:13.5px;line-height:1.45}
.yb-ro>svg{color:var(--ember);flex-shrink:0}
.yb-x{background:none;border:none;color:var(--faint);cursor:pointer;padding:4px;display:grid;place-items:center}
.yb-admin{display:grid;gap:15px;max-width:980px}
.yb-grid3{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px}
.yb-stat{border:1px solid var(--line);border-radius:12px;padding:12px 14px}
.yb-lbl{font-size:11.5px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--faint)}
.yb-val{font-size:16px;font-weight:700;margin:4px 0 2px}
.yb-val.on{color:var(--moss)} .yb-val.test{color:var(--amber)} .yb-val.no{color:var(--ember)}
.yb-copy{display:flex;gap:8px;align-items:center;margin-top:6px;flex-wrap:wrap}
.yb-copy code{background:var(--line-soft);border-radius:8px;padding:8px 10px;font-size:12.5px;flex:1;min-width:0}
.yb-chips{display:flex;gap:8px;flex-wrap:wrap}
.yb-count{font-size:13px;color:var(--muted);background:var(--line-soft);border-radius:999px;padding:4px 11px}
.yb-count b{color:var(--ink)}
.yb-field{display:grid;gap:6px;padding-bottom:14px;border-bottom:1px solid var(--line-soft)}
.yb-flabel{font-size:13.5px;font-weight:650;color:var(--ink);display:block}
.yb-seg{display:flex;gap:8px}
.yb-pe{border:1px solid var(--line);border-radius:12px;padding:14px;display:grid;gap:12px}
.yb-pe.off{background:var(--line-soft)}
.yb-pe-grid{display:grid;grid-template-columns:2fr 1fr 1fr;gap:12px}
.yb-pe-grid .yb-flabel,.yb-pe>div>.yb-flabel{margin-bottom:6px}
.yb-pe-row{display:flex;gap:16px;align-items:center;flex-wrap:wrap}
.yb-check{display:inline-flex;gap:7px;align-items:center;font-size:13.5px;color:var(--ink);cursor:pointer}
.yb-filter{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
.yb-search{position:relative;flex:1;min-width:200px}
.yb-search svg{position:absolute;left:12px;top:50%;transform:translateY(-50%);color:var(--faint)}
.yb-search .inp{padding-left:34px}
.yb-shop{display:grid;grid-template-columns:minmax(0,1.3fr) minmax(0,1fr) auto;gap:12px;align-items:center;padding:12px 0;border-top:1px solid var(--line-soft)}
.yb-shop-name{font-weight:650;font-size:14px}
.yb-shop-state{display:grid;gap:3px;justify-items:start}
.yb-shop-state .yb-badge{margin-left:0}
.yb-shop-act{display:flex;gap:10px;align-items:center;flex-wrap:wrap;justify-content:flex-end}
.yb-days{display:inline-flex;gap:6px;align-items:center}
.yb-days .inp{width:66px;padding:7px 9px;font-size:13.5px}
@media (max-width:760px){
  .yb-head{padding:14px 16px} .yb-body{padding:16px}
  .yb-pe-grid{grid-template-columns:1fr 1fr} .yb-pe-grid>div:first-child{grid-column:1/-1}
  .yb-shop{grid-template-columns:1fr;gap:8px} .yb-shop-act{justify-content:flex-start}
  .yb-ro{top:66px}
}
@media (max-width:560px){
  .yb-banner{flex-wrap:wrap} .yb-banner-btn{width:100%;padding:10px 14px}
  .yb-price{text-align:left}
}
`;

// ── the shop's plan ──────────────────────────────────────────
export function useBilling(api, authFetch, setView) {
  const [b, setB] = useState(null);
  const [back, setBack] = useState(false); // back from Stripe's payment page
  const reload = useCallback(async () => {
    try { const r = await authFetch(`${api}/api/billing`); if (r.ok) setB(await r.json()); } catch {}
  }, [api, authFetch]);
  useEffect(() => {
    reload();
    const t = setInterval(reload, 5 * 60 * 1000);
    window.addEventListener('yanvio:readonly', reload);
    return () => { clearInterval(t); window.removeEventListener('yanvio:readonly', reload); };
  }, [reload]);
  // Stripe sends people back to #billing-done (paid) or #billing.
  useEffect(() => {
    const h = (window.location.hash || '').replace('#', '');
    if (h !== 'billing' && h !== 'billing-done') return;
    setView?.('settings');
    if (h === 'billing-done') setBack(true);
    try { window.history.replaceState(null, '', window.location.pathname + window.location.search); } catch {}
    toPlanCard();
  }, [setView]);
  // Stripe tells Yanvio within seconds of a payment: look again until it has.
  const active = b?.state === 'active';
  useEffect(() => {
    if (!back || active) return;
    let n = 0;
    const t = setInterval(() => { if (++n > 20) clearInterval(t); else reload(); }, 2500);
    return () => clearInterval(t);
  }, [back, active, reload]);
  return { b, reload, back };
}

export function BillingBanner({ billing, go, api, authFetch }) {
  const b = billing?.b;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  if (!b || !b.available) return null;
  const plan = () => { go('settings'); toPlanCard(); };
  const stripe = (path) => async () => {
    setBusy(true); setErr('');
    const e = await openStripe(api, authFetch, path);
    if (e) { setErr(e); setBusy(false); }
  };
  let tone = 'calm', Icon = Clock, text = null, cta = null;
  if (b.state === 'trial' && b.ends_at) {
    tone = b.warn === 'last' ? 'red' : b.warn === 'soon' ? 'amber' : 'calm';
    text = b.warn === 'last'
      ? <>Your free trial ends <b>{when(b.ends_at)}</b>. Choose a plan to keep your WhatsApp bot running.</>
      : <>Free trial: <b>{b.days_left} days left</b> (it ends {day(b.ends_at)}).{b.warn === 'soon' ? ' Choose a plan to keep your WhatsApp bot running.' : ''}</>;
    if (b.warn !== 'none') Icon = AlertTriangle;
    cta = ['Choose a plan', plan];
  } else if (b.state === 'grace') {
    tone = 'red'; Icon = AlertTriangle;
    text = <>Your last payment didn’t go through. Your WhatsApp bot pauses <b>{when(b.ends_at)}</b> unless it’s paid.</>;
    cta = ['Pay now', stripe('pay')];
  } else if (b.state === 'paused') {
    tone = 'red'; Icon = AlertTriangle;
    const why = b.reason === 'payment_failed' ? 'your last payment didn’t go through'
      : b.reason === 'canceled' ? 'your Yanvio plan has ended' : 'your free trial has ended';
    text = <><b>Your WhatsApp bot is paused</b> and the dashboard is read-only, because {why}.</>;
    cta = b.reason === 'payment_failed' ? ['Pay now', stripe('pay')] : ['Choose a plan', plan];
  } else if (b.state === 'active' && b.cancel_at_period_end && b.ends_at) {
    tone = b.warn === 'last' ? 'red' : b.warn === 'soon' ? 'amber' : 'calm';
    if (b.warn !== 'none') Icon = AlertTriangle;
    text = <>Your Yanvio plan ends <b>{when(b.ends_at)}</b>. Renew it to keep your WhatsApp bot running after that.</>;
    cta = ['Renew', stripe('portal')];
  } else return null;
  return (
    <div className={`yb-banner ${tone}`} role={tone === 'red' ? 'alert' : 'status'} data-billing={b.state}>
      <style>{CSS}</style>
      <Icon size={17} style={{ flexShrink: 0 }} />
      <div className="yb-banner-text">{text}{err && <div className="yb-err">{err}</div>}</div>
      {cta && <button className="yb-banner-btn" onClick={cta[1]} disabled={busy}>{busy ? 'Opening…' : cta[0]}</button>}
    </div>
  );
}

// place="top": shown only when something needs doing (Settings puts it
// first then); place="after": only when nothing does (after the setup).
export function PlanCard({ billing, api, authFetch, place }) {
  const { b, reload, back } = billing || {};
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  if (!b || !b.available || b.state === 'off' || b.state === 'exempt') return null;
  const urgent = back || b.state === 'paused' || b.state === 'grace' || (b.state === 'trial' && b.warn !== 'none')
    || (b.state === 'active' && b.cancel_at_period_end && b.warn !== 'none');
  if ((place === 'top' && !urgent) || (place === 'after' && urgent)) return null;
  const open = async (path, body, key) => {
    setBusy(key || path); setErr('');
    const e = await openStripe(api, authFetch, path, body);
    if (e) { setErr(e); setBusy(''); reload?.(); }
  };
  const ready = b.payments_ready;
  const plans = b.plans || [];
  const vat = b.vat_rate;

  let badge = ['Free trial', 'todo'], lead = null, showPlans = false, actions = [];
  if (b.state === 'trial') {
    if (b.warn === 'soon') badge = [`${b.days_left} days left`, 'warn'];
    if (b.warn === 'last') badge = ['Last day', 'alert'];
    lead = b.ends_at
      ? <>Your free trial ends <b>{when(b.ends_at)}</b>{b.days_left > 1 ? ` (${b.days_left} days left)` : ''}. {b.trial_carries_over
        ? 'Choose a plan now and nothing is taken until then.'
        : 'Choose a plan to keep your WhatsApp bot running. The first payment is taken when you do.'}</>
      : 'You’re on the free trial.';
    showPlans = true;
  } else if (b.state === 'active') {
    const name = b.plan ? `${b.plan.name}, ${pounds(b.plan.price_pence)} ${per(b.plan.interval)} + VAT` : 'Your Yanvio plan';
    badge = b.cancel_at_period_end ? [`Ends ${day(b.ends_at || b.period_end)}`, b.warn === 'none' ? 'todo' : 'warn'] : ['Active', 'done'];
    lead = b.cancel_at_period_end
      ? <><b>{name}</b>. Cancelled: it runs until {day(b.ends_at || b.period_end)}, and you can renew it any time before then.</>
      : b.status === 'trialing'
        ? <><b>{name}</b>. Your first payment is on {day(b.period_end)}, when your free trial ends.</>
        : <><b>{name}</b>{b.period_end ? `. Renews on ${day(b.period_end)}.` : '.'}</>;
    actions = [['portal', b.cancel_at_period_end ? 'Renew' : 'Manage billing', true]];
  } else if (b.state === 'grace') {
    badge = ['Payment failed', 'alert'];
    lead = <>Your last payment didn’t go through. Your WhatsApp bot keeps working until <b>{day(b.ends_at)}</b>, then pauses until it’s paid.</>;
    actions = [['pay', 'Pay now', true], ['portal', 'Manage billing', false]];
  } else if (b.state === 'paused') {
    badge = ['Paused', 'alert'];
    if (b.reason === 'payment_failed') {
      lead = 'Your last payment didn’t go through, so your WhatsApp bot is paused and the dashboard is read-only. Pay now and everything switches back on straight away.';
      actions = [['pay', 'Pay now', true], ['portal', 'Manage billing', false]];
    } else {
      lead = `${b.reason === 'canceled' ? 'Your Yanvio plan has ended' : 'Your free trial has ended'}, so your WhatsApp bot is paused and the dashboard is read-only. Choose a plan and everything switches back on straight away.`;
      showPlans = true;
    }
  }

  return (
    <section className="card lift yb-sec" id="yanvio-plan" aria-labelledby="yanvio-plan-title" data-billing={b.state}>
      <style>{CSS}</style>
      <div className="yb-head">
        <CreditCard size={18} style={{ flexShrink: 0 }} />
        <div style={{ minWidth: 0 }}>
          <div className="dsp" id="yanvio-plan-title">Your Yanvio plan</div>
          <div className="yb-sub">One price for everything Yanvio does for your shop.</div>
        </div>
        <span className={`yb-badge ${badge[1]}`}>{badge[1] === 'done' && <Check size={13} />}{badge[0]}</span>
      </div>
      <div className="yb-body">
        {back && b.state !== 'active' && (
          <div className="yb-good"><Loader size={15} className="yb-spin" />Thanks! Stripe is confirming your payment. This takes a few seconds.</div>
        )}
        {back && b.state === 'active' && <div className="yb-good"><Check size={16} />You’re all set: your plan is active and your WhatsApp bot is running.</div>}
        {lead && <div className="yb-lead">{lead}</div>}

        {showPlans && (
          <div className="yb-plans">
            {plans.map(p => (
              <div className="yb-plan" key={p.code}>
                <div className="yb-plan-top">
                  <div style={{ minWidth: 0 }}>
                    <div className="dsp yb-plan-name">{p.name}</div>
                    {p.description && <div className="yb-sub">{p.description}</div>}
                  </div>
                  <div className="yb-price">
                    <b className="dsp">{pounds(p.price_pence)}</b> <span>{per(p.interval)} + VAT</span>
                    {vat > 0 && <div className="yb-hint">{withVat(p.price_pence, vat)} with {vat}% VAT</div>}
                  </div>
                </div>
                {p.features?.length > 0 && (
                  <details className="yb-feat" open={b.state === 'paused' || undefined}>
                    <summary>What’s included</summary>
                    <ul>{p.features.map(f => <li key={f}><Check size={14} />{f}</li>)}</ul>
                  </details>
                )}
                <div className="yb-actions">
                  <button className="btn" disabled={!ready || Boolean(busy)} onClick={() => open('checkout', { plan: p.code }, p.code)}>
                    {busy === p.code ? 'Opening Stripe…' : plans.length > 1 ? `Choose ${p.name}` : 'Choose this plan'}
                  </button>
                </div>
              </div>
            ))}
            {!plans.length && <div className="yb-note">No plan is on sale just now. Please get in touch with Yanvio.</div>}
            {plans.length > 0 && !ready && <div className="yb-note">Payments open soon. You’ll be able to choose your plan here.</div>}
          </div>
        )}

        {actions.length > 0 && (
          <div className="yb-actions">
            {actions.map(([path, label, main]) => (
              <button key={path} className={main ? 'btn' : 'yb-btn2'} disabled={!ready || Boolean(busy)} onClick={() => open(path)}>
                {busy === path ? 'Opening Stripe…' : label}
              </button>
            ))}
            {actions.some(([p]) => p === 'portal') && <span className="yb-hint">Change your card, download VAT invoices or cancel.</span>}
          </div>
        )}
        {err && <div className="yb-err" role="alert">{err}</div>}

        <div className="yb-small">
          Prices are before VAT{vat > 0 ? `; ${vat}% VAT is added at checkout` : ''}. Payments are taken securely by Stripe, and
          every payment comes with a VAT invoice by email. Cancel any time: your plan runs to the end of the period you’ve paid for.
        </div>
      </div>
    </section>
  );
}

export function ReadOnlyNotice({ go }) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let t;
    const show = () => { setOn(true); clearTimeout(t); t = setTimeout(() => setOn(false), 8000); };
    window.addEventListener('yanvio:readonly', show);
    return () => { window.removeEventListener('yanvio:readonly', show); clearTimeout(t); };
  }, []);
  if (!on) return null;
  return (
    <div className="card pop yb-ro" role="alert">
      <style>{CSS}</style>
      <AlertTriangle size={17} />
      <div style={{ flex: 1, minWidth: 0 }}><b>That wasn’t saved.</b> Your dashboard is read-only until your Yanvio plan is active.</div>
      <button className="chip" onClick={() => { setOn(false); go('settings'); toPlanCard(); }}>Choose a plan</button>
      <button className="yb-x" onClick={() => setOn(false)} aria-label="Close"><X size={15} /></button>
    </div>
  );
}

// ── Yanvio's own Admin page ──────────────────────────────────
const STATE = {
  trial: ['Free trial', 'todo'], active: ['Paying', 'done'], grace: ['Payment failed', 'alert'],
  paused: ['Paused', 'alert'], exempt: ['Exempt', 'todo'], off: ['Billing off', 'todo'],
};

export function AdminPage({ api, authFetch }) {
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  const load = useCallback(async () => {
    try {
      const r = await authFetch(`${api}/api/admin/billing`);
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'The Admin page didn’t load. Please try again.');
      setD(j); setErr('');
    } catch (e) { if (e.message !== 'unauthorized') setErr(e.message); }
  }, [api, authFetch]);
  useEffect(() => { load(); }, [load]);
  const send = useCallback(async (method, path, body) => {
    const r = await authFetch(`${api}/api/admin${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'That didn’t save. Please try again.');
    await load();
    return j;
  }, [api, authFetch, load]);

  if (!d) return <div className="yb-admin"><style>{CSS}</style><div className="card" style={{ padding: 20 }}>{err ? <span className="yb-err">{err}</span> : 'Loading…'}</div></div>;
  if (!d.available) {
    return (
      <div className="yb-admin"><style>{CSS}</style>
        <div className="card" style={{ padding: 20, lineHeight: 1.6 }}>
          <div className="dsp" style={{ fontSize: 16 }}>Billing isn’t set up on the database yet</div>
          <p className="yb-sub" style={{ marginTop: 6 }}>Run <code className="mono">npx ts-node src/migrate_v13.ts</code> once in the backend folder, then open this page again.</p>
        </div>
      </div>
    );
  }
  return (
    <div className="yb-admin">
      <style>{CSS}</style>
      <Overview d={d} />
      <SettingsForm d={d} send={send} />
      <Plans d={d} send={send} />
      <Shops d={d} send={send} />
    </div>
  );
}

function Overview({ d }) {
  const on = d.settings.find(s => s.key === 'enforce')?.value === 'on';
  const [copied, setCopied] = useState(false);
  const copy = async () => { try { await navigator.clipboard.writeText(d.webhook_url); setCopied(true); setTimeout(() => setCopied(false), 1800); } catch {} };
  const mode = d.stripe.mode;
  return (
    <section className="card lift yb-sec" aria-labelledby="yb-ov">
      <div className="yb-head">
        <ShieldCheck size={18} style={{ flexShrink: 0 }} />
        <div style={{ minWidth: 0 }}>
          <div className="dsp" id="yb-ov">Yanvio billing</div>
          <div className="yb-sub">What shops pay Yanvio. Everything on this page works straight away: no code change, no upload.</div>
        </div>
        <span className={`yb-badge ${on ? 'done' : 'todo'}`}>{on ? 'Billing on' : 'Billing off'}</span>
      </div>
      <div className="yb-body">
        <div className="yb-grid3">
          <div className="yb-stat">
            <div className="yb-lbl">Yanvio’s Stripe</div>
            <div className={`yb-val ${mode === 'live' ? 'on' : mode === 'test' ? 'test' : 'no'}`}>{mode === 'live' ? 'Live' : mode === 'test' ? 'Test mode' : 'Not set up'}</div>
            <div className="yb-hint">{mode ? 'BILLING_STRIPE_SECRET_KEY is on Render.' : 'Add BILLING_STRIPE_SECRET_KEY on Render.'}</div>
          </div>
          <div className="yb-stat">
            <div className="yb-lbl">Stripe webhook</div>
            <div className={`yb-val ${d.stripe.webhook ? 'on' : 'no'}`}>{d.stripe.webhook ? 'Ready' : 'Not set up'}</div>
            <div className="yb-hint">{d.stripe.webhook ? 'BILLING_STRIPE_WEBHOOK_SECRET is on Render.' : 'Add BILLING_STRIPE_WEBHOOK_SECRET on Render.'}</div>
          </div>
          <div className="yb-stat">
            <div className="yb-lbl">Shops</div>
            <div className="yb-val">{d.shops.length}</div>
            <div className="yb-hint">{(d.counts.active || 0)} paying · {(d.counts.trial || 0)} on a free trial · {(d.counts.paused || 0) + (d.counts.grace || 0)} need attention</div>
          </div>
        </div>
        {d.webhook_url && (
          <div>
            <div className="yb-lbl">Webhook address for Stripe</div>
            <div className="yb-copy"><code className="mono">{d.webhook_url}</code><button className="chip" onClick={copy}>{copied ? 'Copied' : 'Copy'}</button></div>
            <div className="yb-hint" style={{ marginTop: 6 }}>Events to send: checkout.session.completed, customer.subscription.created, .updated and .deleted, invoice.paid, invoice.payment_failed.</div>
          </div>
        )}
      </div>
    </section>
  );
}

function Field({ s, value, onChange }) {
  const id = `yb-set-${s.key}`;
  let input;
  if (s.type === 'onoff') {
    input = (
      <div className="yb-seg" role="group" aria-label={s.label}>
        {['off', 'on'].map(o => (
          <button key={o} type="button" className={`chip${value === o ? ' on' : ''}`} aria-pressed={value === o} onClick={() => onChange(o)}>{o === 'on' ? 'On' : 'Off'}</button>
        ))}
      </div>
    );
  } else if (s.key === 'paused_reply') {
    input = <textarea id={id} className="inp" rows={2} maxLength={s.maxLen} value={value} placeholder="Empty: say nothing" onChange={e => onChange(e.target.value)} />;
  } else {
    input = (
      <input id={id} className="inp" value={value} onChange={e => onChange(e.target.value)}
        inputMode={s.type === 'int' ? 'numeric' : undefined} placeholder={s.type === 'template' ? 'Empty: none' : s.type === 'days' ? 'e.g. 7,3,1' : ''}
        style={s.type === 'int' ? { maxWidth: 140 } : s.type === 'days' || s.key === 'template_language' ? { maxWidth: 220 } : undefined} />
    );
  }
  return (
    <div className="yb-field">
      {s.type === 'onoff' ? <div className="yb-flabel">{s.label}</div> : <label className="yb-flabel" htmlFor={id}>{s.label}</label>}
      {input}
      <div className="yb-hint">{s.help}</div>
    </div>
  );
}

function SettingsForm({ d, send }) {
  const initial = useMemo(() => Object.fromEntries(d.settings.map(s => [s.key, s.value ?? ''])), [d]);
  const [v, setV] = useState(initial);
  useEffect(() => setV(initial), [initial]);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const changed = d.settings.filter(s => String(v[s.key] ?? '') !== String(initial[s.key] ?? ''));
  const save = async () => {
    setBusy(true); setMsg(null);
    try {
      await send('PUT', '/billing/settings', { values: Object.fromEntries(changed.map(s => [s.key, v[s.key]])) });
      setMsg({ ok: true, text: 'Saved. Shops see the change within half a minute.' });
    } catch (e) { setMsg({ ok: false, text: e.message }); } finally { setBusy(false); }
  };
  return (
    <section className="card lift yb-sec" aria-labelledby="yb-st">
      <div className="yb-head">
        <SlidersHorizontal size={18} style={{ flexShrink: 0 }} />
        <div style={{ minWidth: 0 }}>
          <div className="dsp" id="yb-st">Billing settings</div>
          <div className="yb-sub">The rules for every shop.</div>
        </div>
      </div>
      <div className="yb-body">
        {d.settings.map(s => <Field key={s.key} s={s} value={v[s.key] ?? ''} onChange={(x) => setV(o => ({ ...o, [s.key]: x }))} />)}
        {initial.enforce !== 'on' && v.enforce === 'on' && (
          <div className="yb-note">When you save, every shop that isn’t exempt gets a {v.trial_days}-day free trial, starting the next time it’s used. Exempt shops carry on as now.</div>
        )}
        {initial.enforce === 'on' && v.enforce === 'off' && <div className="yb-note">When you save, every shop works as before, whether it has paid or not.</div>}
        <div className="yb-actions">
          <button className="btn" disabled={!changed.length || busy} onClick={save}>
            {busy ? 'Saving…' : changed.length ? `Save ${changed.length} change${changed.length > 1 ? 's' : ''}` : 'Nothing to save'}
          </button>
          {msg && <span className={msg.ok ? 'yb-ok' : 'yb-err'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</span>}
        </div>
      </div>
    </section>
  );
}

const planForm = (p) => (p
  ? { name: p.name, price: (p.price_pence / 100).toFixed(2), interval: p.interval, description: p.description || '', features: (p.features || []).join('\n'), active: Boolean(p.active), sort_order: String(p.sort_order ?? 0) }
  : { name: '', price: '', interval: 'month', description: '', features: '', active: true, sort_order: '10' });

function PlanEditor({ p, send, onDone }) {
  const orig = useMemo(() => planForm(p), [p]);
  const [f, setF] = useState(orig);
  useEffect(() => setF(orig), [orig]);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const changedKeys = Object.keys(f).filter(k => String(f[k]) !== String(orig[k]));
  const set = (k) => (e) => { const val = e.target.type === 'checkbox' ? e.target.checked : e.target.value; setF(o => ({ ...o, [k]: val })); };
  const save = async () => {
    setBusy(true); setMsg(null);
    try {
      if (p) {
        await send('PUT', `/billing/plans/${p.id}`, Object.fromEntries(changedKeys.map(k => [k, f[k]])));
        setMsg({ ok: true, text: 'Saved. The website and the dashboard show it within a minute.' });
      } else {
        await send('POST', '/billing/plans', f);
        onDone?.();
      }
    } catch (e) { setMsg({ ok: false, text: e.message }); } finally { setBusy(false); }
  };
  const key = p ? p.id : 'new';
  return (
    <div className={`yb-pe${p && !p.active ? ' off' : ''}`} data-plan={p ? p.code : 'new'}>
      <div className="yb-pe-grid">
        <div><label className="yb-flabel" htmlFor={`pn-${key}`}>Name</label><input id={`pn-${key}`} className="inp" value={f.name} onChange={set('name')} maxLength={60} /></div>
        <div><label className="yb-flabel" htmlFor={`pp-${key}`}>Price before VAT (£)</label><input id={`pp-${key}`} className="inp" value={f.price} onChange={set('price')} inputMode="decimal" /></div>
        <div>
          <label className="yb-flabel" htmlFor={`pi-${key}`}>Billed</label>
          <select id={`pi-${key}`} className="inp" value={f.interval} onChange={set('interval')}>
            <option value="month">Every month</option><option value="year">Every year</option>
          </select>
        </div>
      </div>
      <div><label className="yb-flabel" htmlFor={`pd-${key}`}>Description</label><input id={`pd-${key}`} className="inp" value={f.description} onChange={set('description')} maxLength={200} /></div>
      <div><label className="yb-flabel" htmlFor={`pf-${key}`}>What’s included (one per line)</label><textarea id={`pf-${key}`} className="inp" rows={5} value={f.features} onChange={set('features')} /></div>
      <div className="yb-pe-row">
        <label className="yb-check"><input type="checkbox" checked={Boolean(f.active)} onChange={set('active')} />On sale</label>
        <label className="yb-check">Order <input className="inp" style={{ width: 70, padding: '7px 9px' }} value={f.sort_order} onChange={set('sort_order')} inputMode="numeric" /></label>
        {p && <span className="yb-hint mono">{p.code}{p.stripe_price_id ? ` · ${p.stripe_price_id}` : ''}</span>}
      </div>
      {p && changedKeys.includes('price') && (
        <div className="yb-note">The new price is for shops that subscribe from now. Shops already paying keep their price until you change it for them in Stripe.</div>
      )}
      <div className="yb-actions">
        <button className="btn" disabled={(p && !changedKeys.length) || busy} onClick={save}>{busy ? 'Saving…' : p ? 'Save plan' : 'Add plan'}</button>
        {!p && <button className="yb-btn2" onClick={onDone}>Cancel</button>}
        {msg && <span className={msg.ok ? 'yb-ok' : 'yb-err'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</span>}
      </div>
    </div>
  );
}

function Plans({ d, send }) {
  const [adding, setAdding] = useState(false);
  return (
    <section className="card lift yb-sec" aria-labelledby="yb-pl">
      <div className="yb-head">
        <CreditCard size={18} style={{ flexShrink: 0 }} />
        <div style={{ minWidth: 0 }}>
          <div className="dsp" id="yb-pl">Plans</div>
          <div className="yb-sub">What shops can choose: on the website’s Pricing page and in each shop’s Settings. Prices are before VAT.</div>
        </div>
      </div>
      <div className="yb-body">
        {d.plans.map(p => <PlanEditor key={p.id} p={p} send={send} />)}
        {adding
          ? <PlanEditor p={null} send={send} onDone={() => setAdding(false)} />
          : <div><button className="chip" onClick={() => setAdding(true)}><Plus size={14} />Add a plan</button></div>}
      </div>
    </section>
  );
}

function ShopRow({ s, send }) {
  const [days, setDays] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [exempt, setExempt] = useState(Boolean(s.exempt)); // ticks at once; put back if it doesn't save
  useEffect(() => setExempt(Boolean(s.exempt)), [s.exempt]);
  const run = async (body) => {
    setBusy(true); setMsg('');
    try { await send('PUT', `/billing/shops/${s.id}`, body); setDays(''); }
    catch (e) { setMsg(e.message); setExempt(Boolean(s.exempt)); }
    finally { setBusy(false); }
  };
  const [label, tone] = STATE[s.state] || [s.state, 'todo'];
  const detail = s.state === 'trial' ? (s.trial_ends_at ? `ends ${day(s.trial_ends_at)}` : 'starts when the shop next uses Yanvio')
    : s.state === 'active' ? (s.cancel_at_period_end ? `cancelled, ends ${day(s.ends_at || s.period_end)}` : s.status === 'trialing' ? `first payment ${day(s.period_end)}` : s.period_end ? `renews ${day(s.period_end)}` : '')
    : s.state === 'grace' ? `pauses ${day(s.ends_at)}`
    : s.state === 'paused' ? (s.reason === 'payment_failed' ? 'payment failed' : s.reason === 'canceled' ? 'plan ended' : 'free trial over') : '';
  return (
    <div className="yb-shop" data-shop={s.id}>
      <div style={{ minWidth: 0 }}>
        <div className="yb-shop-name">{s.name} <span className="mono yb-hint">#{s.id}</span></div>
        {s.phone && <div className="yb-hint mono">+{s.phone}</div>}
      </div>
      <div className="yb-shop-state">
        <span className={`yb-badge ${tone}`}>{label}</span>
        {detail && <div className="yb-hint">{detail}</div>}
      </div>
      <div className="yb-shop-act">
        <label className="yb-check"><input type="checkbox" checked={exempt} disabled={busy} onChange={e => { setExempt(e.target.checked); run({ exempt: e.target.checked }); }} />Exempt</label>
        {!exempt && s.state !== 'active' && (
          <span className="yb-days">
            <input className="inp" value={days} onChange={e => setDays(e.target.value.replace(/\D/g, '').slice(0, 3))} placeholder="days"
              inputMode="numeric" aria-label={`Days of free trial left for ${s.name} (0 ends it now)`} />
            <button className="chip" disabled={busy || days === ''} onClick={() => run({ trial_days_left: Number(days) })}>Set trial</button>
          </span>
        )}
      </div>
      {msg && <div className="yb-err" style={{ gridColumn: '1 / -1' }}>{msg}</div>}
    </div>
  );
}

function Shops({ d, send }) {
  const [q, setQ] = useState('');
  const [only, setOnly] = useState('all');
  const list = d.shops.filter(s => (only === 'all' || s.state === only)
    && (!q || `${s.name} ${s.phone} ${s.id}`.toLowerCase().includes(q.trim().toLowerCase())));
  return (
    <section className="card lift yb-sec" aria-labelledby="yb-sh">
      <div className="yb-head">
        <Store size={18} style={{ flexShrink: 0 }} />
        <div style={{ minWidth: 0 }}>
          <div className="dsp" id="yb-sh">Shops</div>
          <div className="yb-sub">Mark test accounts exempt, or set how many days of free trial a shop has left (0 ends it now).</div>
        </div>
      </div>
      <div className="yb-body" style={{ gap: 10 }}>
        <div className="yb-filter">
          <div className="yb-search"><Search size={15} /><input className="inp" placeholder="Search shops" value={q} onChange={e => setQ(e.target.value)} aria-label="Search shops" /></div>
          <div className="yb-chips">
            {['all', 'trial', 'active', 'grace', 'paused', 'exempt'].map(k => (
              <button key={k} className={`chip${only === k ? ' on' : ''}`} onClick={() => setOnly(k)}>
                {k === 'all' ? 'All' : STATE[k][0]}<span className="mono">{k === 'all' ? d.shops.length : d.counts[k] || 0}</span>
              </button>
            ))}
          </div>
        </div>
        <div>
          {list.map(s => <ShopRow key={s.id} s={s} send={send} />)}
          {!list.length && <div className="yb-hint" style={{ padding: '12px 0' }}>No shops here.</div>}
        </div>
      </div>
    </section>
  );
}
