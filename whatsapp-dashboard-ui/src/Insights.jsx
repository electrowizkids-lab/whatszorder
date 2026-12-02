// src/Insights.jsx — Insights for the shop: what sells, when, and who
// ─────────────────────────────────────────────────────────────
// Everything is worked out on the server from the shop's own orders, in
// UK time (insights.ts). This page only draws it.
//
//   What sells   money taken, best sellers (rising and falling only when
//                the change is real), bought together, not selling,
//                baskets left and unpaid orders
//   When         money over time, busy days, busy hours, each product's
//                busiest day
//   Customers    each customer's rhythm and usual basket; who is due this
//                week, overdue or lost (its own switch)
//
// Charts follow one rule set: one colour (the indigo), thin marks, a
// tooltip on hover and keyboard focus, and a table view for every chart.
// ─────────────────────────────────────────────────────────────
import { useState, useEffect, useMemo, useRef } from 'react';
import {
  BarChart3, TrendingUp, TrendingDown, ArrowUp, ArrowDown, Download, Table2, BarChart2, ShoppingBasket,
  Clock, AlertTriangle, UserX, Check, UserPlus, Repeat, User, MessageCircle, Search, Sparkles, PackageX, Link2, Info,
} from 'lucide-react';

export const InsightsIcon = BarChart3;

const CSS = `
.ins{display:grid;gap:16px}
.ins-bar0{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.ins-filter{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.ins-filter .chip{white-space:nowrap}
.ins-dl{position:relative;margin-left:auto}
.ins-dlmenu{position:absolute;right:0;top:calc(100% + 6px);z-index:30;background:var(--card);border:1px solid var(--line);border-radius:12px;
  box-shadow:var(--shadow-lg);padding:5px;min-width:230px;max-width:calc(100vw - 28px)}
.ins-dlmenu button{width:100%;display:flex;gap:9px;align-items:center;text-align:left;border:none;background:none;color:var(--ink);font:inherit;font-size:13.5px;padding:9px 10px;border-radius:8px;cursor:pointer}
.ins-dlmenu button:hover,.ins-dlmenu button:focus-visible{background:var(--line-soft);outline:none}
.ins-note{font-size:12.5px;color:var(--muted);line-height:1.5}
.ins-card{padding:18px 20px;display:grid;gap:12px;min-width:0;align-content:start}
.ins-head{display:flex;align-items:flex-start;gap:10px;min-width:0}
.ins-title{font-size:15.5px}
.ins-sub{font-size:12.5px;color:var(--muted);margin-top:2px;line-height:1.45}
.ins-head .ins-tbtn{margin-left:auto;flex-shrink:0}
.ins-tbtn{display:inline-flex;align-items:center;gap:5px;border:1px solid var(--line);background:var(--card);color:var(--muted);font:inherit;font-size:12px;font-weight:600;padding:5px 9px;border-radius:8px;cursor:pointer}
.ins-tbtn:hover{color:var(--ink);border-color:var(--faint)}
.ins-grid2{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(320px,100%),1fr));gap:16px}
.ins-loading{opacity:.55;transition:opacity .15s}
.ins-err{color:var(--ember);font-size:13.5px}
.ins-empty{padding:22px 4px;color:var(--muted);font-size:13.5px;line-height:1.6}

.ins-kpis{margin-bottom:0}
.ins-delta{display:inline-flex;align-items:center;gap:3px;font-weight:600}
.ins-delta.up{color:var(--moss)} .ins-delta.down{color:var(--ember)}
.ins-kpi-sub{display:flex;flex-wrap:wrap;gap:4px 6px;align-items:center}

.ins-badge{display:inline-flex;align-items:center;gap:4px;font-size:11.5px;font-weight:650;padding:2px 8px;border-radius:999px;white-space:nowrap;vertical-align:middle}
.ins-badge.good{background:var(--moss-soft);color:var(--moss)}
.ins-badge.bad{background:var(--ember-soft);color:var(--ember)}
.ins-badge.warn{background:var(--amber-soft);color:var(--amber)}
.ins-badge.info{background:var(--indigo-soft);color:var(--indigo)}
.ins-badge.plain{background:var(--line-soft);color:var(--muted)}

.ins-rank{list-style:none;margin:0;padding:0;display:grid}
.ins-row{display:grid;grid-template-columns:minmax(0,1.2fr) minmax(150px,1fr);gap:4px 16px;align-items:center;padding:10px 0;border-top:1px solid var(--line-soft)}
.ins-row:first-child{border-top:none}
.ins-rname{display:flex;gap:10px;min-width:0;align-items:baseline}
.ins-n{color:var(--faint);font-size:12px;width:18px;flex-shrink:0;text-align:right}
.ins-pname{font-weight:600;font-size:14px;overflow-wrap:anywhere}
.ins-pname .ins-badge{margin-left:6px}
.ins-small{font-size:12px;color:var(--muted);margin-top:2px;overflow-wrap:anywhere}
.ins-rbar{display:flex;align-items:center;gap:10px;min-width:0}
.ins-track{flex:1;min-width:40px;height:10px}
.ins-fill{display:block;height:10px;background:var(--indigo);border-radius:0 4px 4px 0;min-width:2px}
.ins-val{font-size:13px;white-space:nowrap;min-width:72px;text-align:right}
.ins-more{justify-self:start}

.ins-list{display:grid}
.ins-li{display:flex;gap:10px;align-items:flex-start;padding:10px 0;border-top:1px solid var(--line-soft);min-width:0}
.ins-li:first-child{border-top:none}
.ins-li-main{flex:1;min-width:0}
.ins-li-title{font-weight:600;font-size:14px;overflow-wrap:anywhere}
.ins-li-right{text-align:right;flex-shrink:0}
.ins-ic{flex-shrink:0;margin-top:2px;color:var(--muted)}
.ins-stats3{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(150px,100%),1fr));gap:10px}
.ins-stat{border:1px solid var(--line);border-radius:12px;padding:12px 14px;min-width:0}
.ins-stat .lbl{font-size:11.5px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--faint)}
.ins-stat .v{font-size:20px;margin-top:4px}
.ins-stat .s{font-size:12px;color:var(--muted);margin-top:2px}
.ins-chat{display:inline-flex;align-items:center;gap:5px;border:1px solid var(--line);background:var(--card);color:var(--indigo);font:inherit;font-size:12.5px;font-weight:600;padding:5px 10px;border-radius:999px;cursor:pointer;white-space:nowrap}
.ins-chat:hover{border-color:var(--indigo)}

/* charts */
.ins-chart{position:relative;min-width:0}
.ins-cols{display:grid;grid-template-columns:auto minmax(0,1fr);gap:0 8px}
.ins-yaxis{position:relative;font-size:11px;color:var(--muted);text-align:right;min-width:30px}
.ins-yaxis span{position:absolute;right:0;transform:translateY(-50%);white-space:nowrap}
.ins-plot{position:relative;border-bottom:1px solid var(--faint)}
.ins-grid{position:absolute;left:0;right:0;border-top:1px solid var(--line-soft)}
.ins-colrow{position:absolute;inset:0;display:flex;align-items:flex-end}
.ins-col{flex:1;height:100%;display:flex;align-items:flex-end;justify-content:center;border:none;background:none;padding:0 1px;cursor:default;position:relative;min-width:0}
.ins-col:focus-visible{outline:2px solid var(--indigo);outline-offset:-2px;border-radius:4px}
.ins-col i{display:block;width:100%;max-width:24px;background:var(--indigo);border-radius:4px 4px 0 0;min-height:0}
.ins-col.partial i{opacity:.4}
.ins-col:hover i,.ins-col:focus-visible i{filter:brightness(1.15)}
.ins-col .ins-tip-label{position:absolute;left:50%;transform:translateX(-50%);font-size:11px;font-weight:600;color:var(--ink);white-space:nowrap;pointer-events:none}
.ins-xaxis{position:relative;height:18px;font-size:11px;color:var(--muted)}
.ins-xaxis span{position:absolute;transform:translateX(-50%);white-space:nowrap;top:4px}
.ins-tip{position:absolute;z-index:20;pointer-events:none;background:var(--ink);color:var(--card);border-radius:9px;padding:7px 10px;font-size:12px;line-height:1.35;
  box-shadow:var(--shadow-lg);white-space:nowrap;transform:translate(-50%,calc(-100% - 8px))}
.ins-tip b{font-size:13px}
.ins-tip .k{opacity:.75}

.ins-heat{display:grid;gap:2px;min-width:0}
.ins-hrow{display:grid;align-items:center;gap:2px}
.ins-hcell{height:22px;border-radius:3px;border:none;padding:0;cursor:default;background:var(--line-soft)}
.ins-hcell:focus-visible{outline:2px solid var(--ink);outline-offset:1px}
.ins-hlab{font-size:11px;color:var(--muted);padding-right:6px}
.ins-hx{font-size:10.5px;color:var(--muted);text-align:left;white-space:nowrap;overflow:visible}
.h1{background:#a6b3f4}.h2{background:#8492f1}.h3{background:#646fef}.h4{background:#4b45e8}.h5{background:#3821c8}
.theme-dark .h1{background:#5348a1}.theme-dark .h2{background:#6b5dcf}.theme-dark .h3{background:#8474f8}.theme-dark .h4{background:#9f96ff}.theme-dark .h5{background:#bcb9ff}
.ins-scale{display:flex;align-items:center;gap:6px;font-size:11.5px;color:var(--muted)}
.ins-scale i{width:16px;height:10px;border-radius:2px;display:inline-block}

.ins-table-wrap{overflow-x:auto;max-width:100%}
.ins-table{border-collapse:collapse;font-size:12.5px;width:100%}
.ins-table th,.ins-table td{padding:6px 8px;border-bottom:1px solid var(--line-soft);text-align:right;white-space:nowrap}
.ins-table th:first-child,.ins-table td:first-child{text-align:left}
.ins-table th{color:var(--muted);font-weight:600}

/* customers */
.ins-cchips{display:flex;flex-wrap:wrap;gap:6px}
.ins-cchips .chip .mono{font-size:11px;opacity:.8}
.ins-search{display:flex;align-items:center;gap:8px;border:1px solid var(--line);border-radius:10px;padding:0 10px;background:var(--card);max-width:360px}
.ins-search input{border:none;background:none;outline:none;font:inherit;font-size:14px;color:var(--ink);padding:9px 0;width:100%;min-width:0}
.ins-cust{display:grid;gap:4px;padding:12px 0;border-top:1px solid var(--line-soft);min-width:0}
.ins-cust:first-child{border-top:none}
.ins-ctop{display:flex;gap:8px;align-items:center;flex-wrap:wrap;min-width:0}
.ins-cname{font-weight:650;font-size:14.5px;overflow-wrap:anywhere;min-width:0}
.ins-cphone{font-size:12px;color:var(--faint)}
.ins-cact{margin-left:auto}
.ins-basket{display:flex;flex-wrap:wrap;gap:5px;margin-top:2px}
.ins-basket span{font-size:12px;background:var(--line-soft);border-radius:6px;padding:2px 7px;overflow-wrap:anywhere}
@media (max-width:560px){
  .ins-row{grid-template-columns:minmax(0,1fr)}
  .ins-rbar{padding-left:28px}
  .ins-card{padding:15px 14px}
  .ins-dl{margin-left:0}
  .ins-dlmenu{left:0;right:auto}
  .ins-cact{margin-left:0}
  .ins .yv-tab{padding:7px 10px;font-size:13px}
}
`;

// ── formatting ───────────────────────────────────────────────
const GBP = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' });
const GBP0 = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP', maximumFractionDigits: 0, minimumFractionDigits: 0 });
const money = (n) => GBP.format(Number(n) || 0);
const money0 = (n) => GBP0.format(Math.round(Number(n) || 0));
const num = (n) => (Number(n) || 0).toLocaleString('en-GB');
const D = (s) => new Date(`${s}T12:00:00Z`);
const dayLong = (s) => D(s).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const dayShort = (s) => D(s).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const monthShort = (m) => D(`${m}-15`).toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' });
const monthLong = (m) => D(`${m}-15`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const agoDays = (n) => (n === 0 ? 'today' : n === 1 ? 'yesterday' : `${n} days ago`);
const whenAgo = (iso) => {
  const h = (Date.now() - new Date(iso).getTime()) / 3_600_000;
  if (h < 1) return 'within the hour';
  if (h < 24) return `${Math.round(h)} hour${Math.round(h) === 1 ? '' : 's'} ago`;
  const d = Math.round(h / 24);
  return `${d} day${d === 1 ? '' : 's'} ago`;
};
const phoneShow = (p) => {
  const s = String(p || '').replace(/\D/g, '');
  if (s.length === 12 && s.startsWith('442')) return `+44 ${s.slice(2, 4)} ${s.slice(4, 8)} ${s.slice(8)}`;
  if (s.length === 12 && s.startsWith('44')) return `+44 ${s.slice(2, 6)} ${s.slice(6)}`;
  if (s.length === 12 && s.startsWith('91')) return `+91 ${s.slice(2, 7)} ${s.slice(7)}`;
  return s ? '+' + s : '';
};
const plural = (n, one, many) => `${num(n)} ${n === 1 ? one : (many || one + 's')}`;
const listAnd = (a) => (a.length <= 1 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);

const PERIODS = [
  { days: 7, label: '7 days', before: 'the 7 days before' },
  { days: 28, label: '4 weeks', before: 'the 4 weeks before' },
  { days: 84, label: '12 weeks', before: 'the 12 weeks before' },
  { days: 365, label: '12 months', before: 'the 12 months before' },
];
const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* private window */ } },
};

// ── data ─────────────────────────────────────────────────────
function useInsight(api, authFetch, path, tick) {
  const [s, setS] = useState({ data: null, err: '', loading: true, off: false });
  useEffect(() => {
    let live = true;
    setS(x => ({ ...x, loading: true, err: '' }));
    (async () => {
      try {
        const r = await authFetch(`${api}/api/insights/${path}`);
        const j = await r.json().catch(() => ({}));
        if (!live) return;
        if (r.status === 403 && j.feature) return setS({ data: null, err: j.error, loading: false, off: true });
        if (!r.ok) return setS(x => ({ ...x, loading: false, err: j.error || 'Insights didn’t load. Please try again.' }));
        setS({ data: j, err: '', loading: false, off: false });
      } catch (e) {
        if (live && e.message !== 'unauthorized') setS(x => ({ ...x, loading: false, err: 'Insights didn’t load. Check your connection and try again.' }));
      }
    })();
    return () => { live = false; };
  }, [api, authFetch, path, tick]);
  return s;
}

function useWidth(ref) {
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    setW(el.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return w;
}

// ── the page ─────────────────────────────────────────────────
export function Insights({ api, authFetch, features = {}, openChat }) {
  const tabs = [
    { id: 'sales', label: 'What sells' },
    { id: 'when', label: 'When' },
    ...(features.insights_customers ? [{ id: 'customers', label: 'Customers' }] : []),
  ];
  const [tab, setTabRaw] = useState(() => store.get('yv_ins_tab') || 'sales');
  const cur = tabs.some(t => t.id === tab) ? tab : 'sales';
  const setTab = (t) => { setTabRaw(t); store.set('yv_ins_tab', t); };
  const [days, setDaysRaw] = useState(() => { const n = Number(store.get('yv_ins_days')); return PERIODS.some(p => p.days === n) ? n : 28; });
  const setDays = (n) => { setDaysRaw(n); store.set('yv_ins_days', String(n)); };
  const [tick, setTick] = useState(0);
  const period = PERIODS.find(p => p.days === days);

  const onTabKey = (e) => {
    const i = tabs.findIndex(t => t.id === cur);
    const j = e.key === 'ArrowRight' ? (i + 1) % tabs.length : e.key === 'ArrowLeft' ? (i - 1 + tabs.length) % tabs.length : -1;
    if (j < 0) return;
    e.preventDefault();
    setTab(tabs[j].id);
    document.getElementById(`ins-tab-${tabs[j].id}`)?.focus();
  };

  return (
    <div className="ins">
      <style>{CSS}</style>
      <div className="ins-bar0">
        <div className="yv-tabs" role="tablist" aria-label="Insights" onKeyDown={onTabKey}>
          {tabs.map(t => (
            <button key={t.id} id={`ins-tab-${t.id}`} role="tab" className="yv-tab" aria-selected={cur === t.id} aria-controls="ins-panel"
              tabIndex={cur === t.id ? 0 : -1} onClick={() => setTab(t.id)}>{t.label}</button>
          ))}
        </div>
      </div>
      {(cur !== 'customers' || features.insights_export) && (
        <div className="ins-filter">
          {cur !== 'customers' && (
            <div role="radiogroup" aria-label="Period" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {PERIODS.map(p => (
                <button key={p.days} role="radio" aria-checked={days === p.days} className={`chip${days === p.days ? ' on' : ''}`} onClick={() => setDays(p.days)}>{p.label}</button>
              ))}
            </div>
          )}
          {features.insights_export && <Downloads api={api} authFetch={authFetch} days={days} customers={features.insights_customers} />}
        </div>
      )}
      <div id="ins-panel" role="tabpanel" aria-labelledby={`ins-tab-${cur}`} style={{ display: 'grid', gap: 16, minWidth: 0 }}>
        {cur === 'sales' && <Sales api={api} authFetch={authFetch} days={days} period={period} tick={tick} openChat={openChat} />}
        {cur === 'when' && <When api={api} authFetch={authFetch} days={days} period={period} tick={tick} />}
        {cur === 'customers' && <Customers api={api} authFetch={authFetch} tick={tick} openChat={openChat} />}
      </div>
      <div className="ins-note" style={{ display: 'flex', gap: 6, alignItems: 'flex-start' }}>
        <Info size={14} style={{ flexShrink: 0, marginTop: 2 }} />
        <span>
          Worked out from your paid or completed orders, in UK time. Cancelled orders, and orders you place from your own WhatsApp number, are left out.{' '}
          <button className="ins-tbtn" style={{ padding: '1px 7px' }} onClick={() => setTick(t => t + 1)}>Refresh</button>
        </span>
      </div>
    </div>
  );
}

function Downloads({ api, authFetch, days, customers }) {
  const [open, setOpen] = useState(false);
  const [msg, setMsg] = useState('');
  const wrap = useRef(null);
  useEffect(() => {
    if (!open) return;
    const away = (e) => { if (!wrap.current?.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', away); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc); };
  }, [open]);
  const get = async (kind) => {
    setOpen(false); setMsg('');
    try {
      const r = await authFetch(`${api}/api/insights/export/${kind}.csv?days=${days}`);
      if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.error || 'That download didn’t work. Please try again.'); }
      const name = (r.headers.get('Content-Disposition') || '').match(/filename="([^"]+)"/)?.[1] || `yanvio-${kind}.csv`;
      const url = URL.createObjectURL(await r.blob());
      const a = document.createElement('a');
      a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    } catch (e) { if (e.message !== 'unauthorized') setMsg(e.message); }
  };
  const label = PERIODS.find(p => p.days === days)?.label;
  return (
    <div className="ins-dl" ref={wrap}>
      <button className="chip" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(o => !o)}><Download size={14} />Download</button>
      {open && (
        <div className="ins-dlmenu" role="menu">
          <button role="menuitem" onClick={() => get('products')}>Products, last {label}</button>
          <button role="menuitem" onClick={() => get('orders')}>Orders, last {label}</button>
          {customers && <button role="menuitem" onClick={() => get('customers')}>Customers</button>}
        </div>
      )}
      {msg && <div className="ins-err" role="alert" style={{ marginTop: 6 }}>{msg}</div>}
    </div>
  );
}

function Shell({ s, children }) {
  if (s.off) return <div className="card ins-card"><div className="ins-empty">{s.err}</div></div>;
  if (!s.data) {
    return (
      <div className="card ins-card" aria-busy={s.loading}>
        {s.err ? <div className="ins-err" role="alert">{s.err}</div> : <div className="ins-empty">Working it out…</div>}
      </div>
    );
  }
  return (
    <div className={s.loading ? 'ins-loading' : ''} style={{ display: 'grid', gap: 16, minWidth: 0 }} aria-busy={s.loading}>
      {s.err && <div className="ins-err" role="alert">{s.err}</div>}
      {children(s.data)}
    </div>
  );
}

function Card({ title, sub, icon: Icon, right, children, id }) {
  return (
    <section className="card ins-card" aria-labelledby={id}>
      <div className="ins-head">
        {Icon && <Icon size={17} style={{ flexShrink: 0, marginTop: 2, color: 'var(--muted)' }} />}
        <div style={{ minWidth: 0 }}>
          <div className="dsp ins-title" id={id}>{title}</div>
          {sub && <div className="ins-sub">{sub}</div>}
        </div>
        {right}
      </div>
      {children}
    </section>
  );
}

const Badge = ({ tone, icon: Icon, children }) => (
  <span className={`ins-badge ${tone}`}>{Icon && <Icon size={12} aria-hidden="true" />}{children}</span>
);

function Delta({ now, before, label, invert }) {
  if (before == null) return null;
  if (!before) return now ? <span className="ins-delta up"><ArrowUp size={12} aria-hidden="true" />new vs {label}</span> : null;
  const p = Math.round(((now - before) / before) * 100);
  if (p === 0) return <span>same as {label}</span>;
  const up = p > 0;
  const good = invert ? !up : up;
  return (
    <span className={`ins-delta ${good ? 'up' : 'down'}`}>
      {up ? <ArrowUp size={12} aria-hidden="true" /> : <ArrowDown size={12} aria-hidden="true" />}
      {Math.abs(p)}% {up ? 'more' : 'less'} than {label}
    </span>
  );
}

// ── what sells ───────────────────────────────────────────────
function Sales({ api, authFetch, days, period, tick, openChat }) {
  const s = useInsight(api, authFetch, `sales?days=${days}`, tick);
  return (
    <Shell s={s}>{(d) => {
      const k = d.kpis, p = k.prev;
      if (!k.orders && !d.products.length) {
        return (
          <div className="card ins-card"><div className="ins-empty">
            No sales in the last {period.label} yet. Insights fills in as paid orders come in.
          </div></div>
        );
      }
      const before = period.before;
      return (
        <>
          <div className="kpis ins-kpis">
            <div className="kpi hero">
              <div className="lab">Money taken</div>
              <div className="val dsp mono">{money(k.money)}</div>
              <div className="sub ins-kpi-sub">{p ? <Delta now={k.money} before={p.money} label={before} /> : <span>in the last {period.label}</span>}</div>
            </div>
            <div className="kpi">
              <div className="lab">Orders</div>
              <div className="val dsp mono">{num(k.orders)}</div>
              <div className="sub ins-kpi-sub">{p ? <Delta now={k.orders} before={p.orders} label="before" /> : <span>paid or completed</span>}</div>
            </div>
            <div className="kpi">
              <div className="lab">Average order</div>
              <div className="val dsp mono">{money(k.average)}</div>
              <div className="sub ins-kpi-sub">{p ? <Delta now={k.average} before={p.average} label="before" /> : <span>money taken ÷ orders</span>}</div>
            </div>
            <div className="kpi">
              <div className="lab">Customers</div>
              <div className="val dsp mono">{num(k.customers)}</div>
              <div className="sub ins-kpi-sub"><span>{num(k.new_customers)} new</span>{p && <Delta now={k.customers} before={p.customers} label="before" />}</div>
            </div>
          </div>
          {!d.comparable && (
            <div className="ins-note">
              Rising and falling show once your shop has sold for two whole periods of {period.label}{d.first_sale ? ` (your first sale was on ${dayLong(d.first_sale)})` : ''}.
            </div>
          )}
          <BestSellers d={d} period={period} />
          <div className="ins-grid2">
            {d.top.count > 0 && d.products.length >= 3 && (
              <Card id="ins-top" icon={Sparkles} title="Your top products"
                sub={`${plural(d.top.count, 'product')} of ${num(d.top.of)} bring in ${d.top.share}% of your sales.`}>
                <div style={{ fontSize: 14, lineHeight: 1.55 }}>{listAnd(d.top.names)}</div>
                <div className="ins-note">Worth keeping in stock and at the top of your menu.</div>
              </Card>
            )}
            <Card id="ins-tog" icon={Link2} title="Bought together" sub={`Pairs that turn up in the same order more often than chance, last ${period.label}.`}>
              {d.together.length ? (
                <div className="ins-list">
                  {d.together.map((t, i) => (
                    <div className="ins-li" key={i}>
                      <div className="ins-li-main">
                        <div className="ins-li-title">{t.a} + {t.b}</div>
                        <div className="ins-small">together in {plural(t.orders, 'order')}</div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : <div className="ins-empty" style={{ padding: '6px 0' }}>No clear pairs yet. Try a longer period.</div>}
            </Card>
          </div>
          <div className="ins-grid2">
            <Card id="ins-slow" icon={PackageX} title="Not selling" sub="On your menu, but no sale for 30 days or more.">
              {d.slow.length ? (
                <div className="ins-list">
                  {d.slow.slice(0, 12).map((x, i) => (
                    <div className="ins-li" key={i}>
                      <div className="ins-li-main">
                        <div className="ins-li-title">{x.name}</div>
                        <div className="ins-small">{x.last_sold ? `Last sold ${dayLong(x.last_sold)} (${agoDays(x.days)})` : 'Never sold'}</div>
                      </div>
                      <div className="ins-li-right mono" style={{ fontSize: 13 }}>{money(x.price)}</div>
                    </div>
                  ))}
                  {d.slow.length > 12 && <div className="ins-small" style={{ paddingTop: 8 }}>and {num(d.slow.length - 12)} more</div>}
                </div>
              ) : <div className="ins-empty" style={{ padding: '6px 0' }}>Everything on your menu has sold in the last 30 days.</div>}
              {d.stopped.length > 0 && (
                <div className="ins-note">Stopped selling this period: {listAnd(d.stopped.map(x => `${x.name} (${num(x.prev_units)} sold the period before)`))}.</div>
              )}
            </Card>
            <Lost d={d} period={period} openChat={openChat} />
          </div>
        </>
      );
    }}</Shell>
  );
}

function BestSellers({ d, period }) {
  const [by, setBy] = useState('money');
  const [all, setAll] = useState(false);
  const metric = { money: (p) => p.money, units: (p) => p.units, customers: (p) => p.customers }[by];
  const list = useMemo(() => [...d.products].sort((a, b) => metric(b) - metric(a) || b.money - a.money), [d.products, by]); // eslint-disable-line react-hooks/exhaustive-deps
  const max = Math.max(1, ...list.map(metric));
  const shown = all ? list : list.slice(0, 10);
  const fmt = by === 'money' ? money : num;
  return (
    <Card id="ins-best" icon={TrendingUp} title="Best sellers"
      sub={`Last ${period.label}. “Rising” and “Falling” compare with ${period.before}, and only show when the change is too big to be chance.`}>
      <div role="radiogroup" aria-label="Rank by" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {[['money', 'Sales value'], ['units', 'Number sold'], ['customers', 'Customers']].map(([k, l]) => (
          <button key={k} role="radio" aria-checked={by === k} className={`chip${by === k ? ' on' : ''}`} onClick={() => setBy(k)}>{l}</button>
        ))}
      </div>
      {list.length ? (
        <ol className="ins-rank">
          {shown.map((p, i) => (
            <li className="ins-row" key={p.key}>
              <div className="ins-rname">
                <span className="ins-n mono">{i + 1}</span>
                <div style={{ minWidth: 0 }}>
                  <div className="ins-pname">
                    {p.name}
                    {p.trend === 'rising' && <Badge tone="good" icon={TrendingUp}>Rising{p.change != null ? ` +${Math.round(p.change)}%` : ''}</Badge>}
                    {p.trend === 'falling' && <Badge tone="bad" icon={TrendingDown}>Falling{p.change != null ? ` −${Math.abs(Math.round(p.change))}%` : ''}</Badge>}
                  </div>
                  <div className="ins-small">
                    {[by !== 'units' && plural(p.units, 'sold', 'sold'), plural(p.orders, 'order'), by !== 'customers' && plural(p.customers, 'customer'), by !== 'money' && money(p.money)].filter(Boolean).join(' · ')}
                    {p.options.length > 0 && <> · {p.options.slice(0, 4).map(o => `${o.name} ${num(o.units)}`).join(', ')}{p.options.length > 4 ? '…' : ''}</>}
                  </div>
                </div>
              </div>
              <div className="ins-rbar">
                <div className="ins-track" aria-hidden="true"><span className="ins-fill" style={{ width: `${(metric(p) / max) * 100}%` }} /></div>
                <span className="ins-val mono">{fmt(metric(p))}</span>
              </div>
            </li>
          ))}
        </ol>
      ) : <div className="ins-empty">Nothing sold in the last {period.label}.</div>}
      {list.length > 10 && <button className="ins-tbtn ins-more" onClick={() => setAll(a => !a)}>{all ? 'Show the top 10' : `Show all ${list.length}`}</button>}
    </Card>
  );
}

function Lost({ d, period, openChat }) {
  const L = d.lost;
  const [show, setShow] = useState(null);
  return (
    <Card id="ins-lost" icon={ShoppingBasket} title="Sales that got away" sub={`Last ${period.label}.`}>
      <div className="ins-stats3">
        <button className="ins-stat" style={{ textAlign: 'left', background: 'none', cursor: L.baskets.count ? 'pointer' : 'default', font: 'inherit', color: 'inherit' }}
          aria-expanded={show === 'baskets'} disabled={!L.baskets.count} onClick={() => setShow(s => s === 'baskets' ? null : 'baskets')}>
          <div className="lbl">Baskets left</div>
          <div className="v dsp mono">{num(L.baskets.count)}</div>
          <div className="s">{money(L.baskets.value)} in them</div>
        </button>
        <button className="ins-stat" style={{ textAlign: 'left', background: 'none', cursor: L.unpaid.count ? 'pointer' : 'default', font: 'inherit', color: 'inherit' }}
          aria-expanded={show === 'unpaid'} disabled={!L.unpaid.count} onClick={() => setShow(s => s === 'unpaid' ? null : 'unpaid')}>
          <div className="lbl">Never paid</div>
          <div className="v dsp mono">{num(L.unpaid.count)}</div>
          <div className="s">{money(L.unpaid.value)}, left a day or more</div>
        </button>
        <div className="ins-stat">
          <div className="lbl">Cancelled</div>
          <div className="v dsp mono">{num(L.cancelled.count)}</div>
          <div className="s">{money(L.cancelled.value)}</div>
        </div>
      </div>
      {L.baskets.top_items.length > 0 && (
        <div className="ins-note">Most often left in baskets: {listAnd(L.baskets.top_items.slice(0, 3).map(x => `${x.name} (${plural(x.baskets, 'basket')})`))}.</div>
      )}
      {show === 'baskets' && (
        <div className="ins-list">
          {L.baskets.list.map((b, i) => (
            <div className="ins-li" key={i}>
              <ShoppingBasket size={15} className="ins-ic" aria-hidden="true" />
              <div className="ins-li-main">
                <div className="ins-li-title">{b.customer || phoneShow(b.phone)}</div>
                <div className="ins-small">{b.items.map(x => `${x.qty} × ${x.name}`).join(', ')} · {whenAgo(b.at)}</div>
              </div>
              <div className="ins-li-right">
                <div className="mono" style={{ fontSize: 13 }}>{money(b.value)}</div>
                {openChat && <button className="ins-chat" style={{ marginTop: 5 }} onClick={() => openChat(b.customer_id)}><MessageCircle size={13} />Chat</button>}
              </div>
            </div>
          ))}
        </div>
      )}
      {show === 'unpaid' && (
        <div className="ins-list">
          {L.unpaid.list.map((o, i) => (
            <div className="ins-li" key={i}>
              <Clock size={15} className="ins-ic" aria-hidden="true" />
              <div className="ins-li-main">
                <div className="ins-li-title">{o.customer || phoneShow(o.phone)}</div>
                <div className="ins-small"><span className="mono">{o.order_no}</span> · {whenAgo(o.at)}</div>
              </div>
              <div className="ins-li-right">
                <div className="mono" style={{ fontSize: 13 }}>{money(o.total)}</div>
                {openChat && <button className="ins-chat" style={{ marginTop: 5 }} onClick={() => openChat(o.customer_id)}><MessageCircle size={13} />Chat</button>}
              </div>
            </div>
          ))}
        </div>
      )}
      <div className="ins-note">A basket counts as left when the customer stopped two hours or more ago. Messages to customers who last wrote more than 24 hours ago need an approved WhatsApp template.</div>
    </Card>
  );
}

// ── charts ───────────────────────────────────────────────────
function niceMax(v) {
  if (v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  for (const m of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

// Columns: one colour, the biggest labelled, every value on hover, focus
// and in the table.
function Columns({ points, fmt, axisFmt, title, height = 170, tableHead }) {
  const ref = useRef(null);
  const w = useWidth(ref);
  const [tip, setTip] = useState(null);
  const [table, setTable] = useState(false);
  const top = niceMax(Math.max(0, ...points.map(p => p.value)));
  const iMax = points.reduce((b, p, i) => (p.value > points[b].value ? i : b), 0);
  const each = w ? Math.max(1, Math.ceil(points.length / Math.max(2, Math.floor(w / 54)))) : 1;
  const show = (i, el) => {
    const box = ref.current?.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    if (!box) return;
    const x = Math.min(Math.max(r.left + r.width / 2 - box.left, 70), box.width - 70);
    setTip({ i, x, y: r.top - box.top + r.height - (points[i].value / top) * (height) });
  };
  return (
    <div className="ins-chart" ref={ref}>
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 6 }}>
        <button className="ins-tbtn" onClick={() => setTable(t => !t)} aria-pressed={table}>
          {table ? <><BarChart2 size={13} />Chart</> : <><Table2 size={13} />Table</>}
        </button>
      </div>
      {table ? (
        <div className="ins-table-wrap">
          <table className="ins-table">
            <thead><tr>{tableHead.map((h, i) => <th key={i} scope="col">{h}</th>)}</tr></thead>
            <tbody>{points.map((p, i) => <tr key={i}>{p.row.map((c, j) => <td key={j} className={j ? 'mono' : ''}>{c}</td>)}</tr>)}</tbody>
          </table>
        </div>
      ) : (
        <div role="group" aria-label={title}>
          <div className="ins-cols">
            <div className="ins-yaxis" style={{ height }} aria-hidden="true">
              {[0, 0.5, 1].map(f => <span key={f} style={{ top: `${(1 - f) * 100}%` }}>{axisFmt(top * f)}</span>)}
            </div>
            <div className="ins-plot" style={{ height }} onMouseLeave={() => setTip(null)}>
              {[0.5, 1].map(f => <div key={f} className="ins-grid" style={{ top: `${(1 - f) * 100}%` }} />)}
              <div className="ins-colrow">
                {points.map((p, i) => (
                  <button key={i} type="button" className={`ins-col${p.partial ? ' partial' : ''}`} aria-label={p.aria}
                    onMouseEnter={(e) => show(i, e.currentTarget)} onFocus={(e) => show(i, e.currentTarget)} onBlur={() => setTip(null)}
                    onClick={(e) => show(i, e.currentTarget)}>
                    <i style={{ height: `${(p.value / top) * 100}%` }} />
                    {i === iMax && p.value > 0 && (
                      <span className="ins-tip-label mono" style={{ bottom: `calc(${(p.value / top) * 100}% + 3px)` }} aria-hidden="true">{fmt(p.value)}</span>
                    )}
                  </button>
                ))}
              </div>
            </div>
            <div />
            <div className="ins-xaxis" aria-hidden="true">
              {points.map((p, i) => (i % each === 0 ? (
                <span key={i} style={{ left: `${((i + 0.5) / points.length) * 100}%` }}>{p.short}</span>
              ) : null))}
            </div>
          </div>
          {tip && (
            <div className="ins-tip" style={{ left: tip.x, top: tip.y }} role="status">
              <b className="mono">{fmt(points[tip.i].value)}</b> <span className="k">{points[tip.i].tip}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

const HOURS = (h) => `${String(h).padStart(2, '0')}:00`;
function Heat({ heat }) {
  const ref = useRef(null);
  const w = useWidth(ref);
  const [table, setTable] = useState(false);
  const [tip, setTip] = useState(null);
  const [act, setAct] = useState([0, 0]);
  const cells = useRef({});
  // the hours with any orders, at least 8 wide
  const used = [];
  for (let h = 0; h < 24; h++) if (heat.some(r => r[h] > 0)) used.push(h);
  let h0 = used.length ? used[0] : 11, h1 = used.length ? used[used.length - 1] : 21;
  while (h1 - h0 < 7) { if (h0 > 0) h0--; if (h1 - h0 < 7 && h1 < 23) h1++; }
  const step = w && w < 380 ? 3 : w && w < 600 ? 2 : 1;
  h0 = Math.floor(h0 / step) * step;
  const cols = [];
  for (let h = h0; h <= h1; h += step) cols.push(h);
  const grid = heat.map(r => cols.map(h => r.slice(h, h + step).reduce((s, x) => s + x, 0)));
  const max = Math.max(0, ...grid.flat());
  const bin = (v) => (v <= 0 ? 0 : Math.max(1, Math.ceil((v / max) * 5)));
  const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const span = (h) => `${HOURS(h)}–${HOURS(Math.min(24, h + step))}`;
  const say = (d, c) => `${DAYS[d]} ${span(cols[c])}: ${plural(grid[d][c], 'order')}`;
  const place = (d, c, el) => {
    const box = ref.current?.getBoundingClientRect(); const r = el.getBoundingClientRect();
    if (!box) return;
    setTip({ text: say(d, c), x: Math.min(Math.max(r.left + r.width / 2 - box.left, 90), box.width - 90), y: r.top - box.top + 28 });
  };
  const move = (e) => {
    const [d, c] = act;
    let nd = d, nc = c;
    if (e.key === 'ArrowRight') nc = Math.min(cols.length - 1, c + 1);
    else if (e.key === 'ArrowLeft') nc = Math.max(0, c - 1);
    else if (e.key === 'ArrowDown') nd = Math.min(6, d + 1);
    else if (e.key === 'ArrowUp') nd = Math.max(0, d - 1);
    else if (e.key === 'Home') nc = 0;
    else if (e.key === 'End') nc = cols.length - 1;
    else return;
    e.preventDefault();
    setAct([nd, nc]);
    cells.current[`${nd}-${nc}`]?.focus(); // every square is already there: focus it now
  };
  const labelEvery = Math.max(1, Math.ceil(cols.length / Math.max(3, Math.floor((w - 40) / 40))));
  const tmpl = `34px repeat(${cols.length}, minmax(0,1fr))`;
  return (
    <div className="ins-chart" ref={ref}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8, flexWrap: 'wrap' }}>
        <div className="ins-scale" aria-hidden="true">Fewer {[1, 2, 3, 4, 5].map(n => <i key={n} className={`h${n}`} />)} More orders</div>
        <button className="ins-tbtn" style={{ marginLeft: 'auto' }} onClick={() => setTable(t => !t)} aria-pressed={table}>
          {table ? <><BarChart2 size={13} />Chart</> : <><Table2 size={13} />Table</>}
        </button>
      </div>
      {table ? (
        <div className="ins-table-wrap">
          <table className="ins-table">
            <thead><tr><th scope="col">Day</th>{cols.map(h => <th key={h} scope="col">{step === 1 ? HOURS(h) : span(h)}</th>)}</tr></thead>
            <tbody>{grid.map((r, d) => <tr key={d}><th scope="row" style={{ textAlign: 'left' }}>{DAYS[d].slice(0, 3)}</th>{r.map((v, c) => <td key={c} className="mono">{v}</td>)}</tr>)}</tbody>
          </table>
        </div>
      ) : (
        <div className="ins-heat" role="grid" aria-label="Orders by day and hour" onKeyDown={move} onMouseLeave={() => setTip(null)}>
          {grid.map((r, d) => (
            <div className="ins-hrow" role="row" key={d} style={{ gridTemplateColumns: tmpl }}>
              <div className="ins-hlab" role="rowheader">{DAYS[d].slice(0, 3)}</div>
              {r.map((v, c) => (
                <button key={c} type="button" role="gridcell" ref={el => { cells.current[`${d}-${c}`] = el; }}
                  className={`ins-hcell${bin(v) ? ` h${bin(v)}` : ''}`} aria-label={say(d, c)}
                  tabIndex={act[0] === d && act[1] === c ? 0 : -1}
                  onMouseEnter={(e) => place(d, c, e.currentTarget)} onFocus={(e) => { setAct([d, c]); place(d, c, e.currentTarget); }}
                  onBlur={() => setTip(null)} onClick={(e) => place(d, c, e.currentTarget)} />
              ))}
            </div>
          ))}
          <div className="ins-hrow" style={{ gridTemplateColumns: tmpl }} aria-hidden="true">
            <div />
            {cols.map((h, c) => <div key={h} className="ins-hx">{c % labelEvery === 0 ? HOURS(h).slice(0, 2) : ''}</div>)}
          </div>
          {tip && <div className="ins-tip" style={{ left: tip.x, top: tip.y }} role="status">{tip.text}</div>}
        </div>
      )}
    </div>
  );
}

// ── when ─────────────────────────────────────────────────────
function When({ api, authFetch, days, period, tick }) {
  const s = useInsight(api, authFetch, `when?days=${days}`, tick);
  return (
    <Shell s={s}>{(d) => {
      if (!d.orders) {
        return <div className="card ins-card"><div className="ins-empty">No sales in the last {period.label} yet. Busy days and hours show once orders come in.</div></div>;
      }
      const unitWord = { day: 'day', week: 'week', month: 'month' }[d.unit];
      const pts = d.series.map(p => {
        const name = d.unit === 'day' ? dayLong(p.from) : d.unit === 'week' ? `Week from ${dayShort(p.from)}` : monthLong(p.label);
        const short = d.unit === 'day' ? (days <= 7 ? dayLong(p.from).split(' ')[0] : dayShort(p.from)) : d.unit === 'week' ? dayShort(p.from) : monthShort(p.label);
        return {
          value: p.money, partial: p.partial, short,
          tip: `${name}${p.partial ? ' (so far)' : ''} · ${plural(p.orders, 'order')}`,
          aria: `${name}${p.partial ? ' so far' : ''}: ${money(p.money)}, ${plural(p.orders, 'order')}`,
          row: [`${name}${p.partial ? ' (so far)' : ''}`, money(p.money), num(p.orders)],
        };
      });
      const wd = d.weekdays;
      const best = wd.reduce((b, x) => (x.avg_money > b.avg_money ? x : b), wd[0]);
      const low = wd.reduce((b, x) => (x.avg_money < b.avg_money ? x : b), wd[0]);
      const avg = wd.reduce((s2, x) => s2 + x.avg_money, 0) / 7;
      const FULL = { Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday', Sun: 'Sunday' };
      const dayPts = wd.map(x => ({
        value: x.avg_money, short: x.day,
        tip: `average ${FULL[x.day]} · ${x.avg_orders} orders (from ${plural(x.days, FULL[x.day])})`,
        aria: `${FULL[x.day]}: ${money(x.avg_money)} on average, ${x.avg_orders} orders`,
        row: [FULL[x.day], money(x.avg_money), String(x.avg_orders), num(x.days)],
      }));
      const hourTotals = Array.from({ length: 24 }, (_, h) => d.heat.reduce((s2, r) => s2 + r[h], 0));
      const peaks = hourTotals.map((v, h) => [v, h]).filter(([v]) => v > 0).sort((a, b) => b[0] - a[0]).slice(0, 2).map(([, h]) => h).sort((a, b) => a - b);
      return (
        <>
          <Card id="ins-time" icon={BarChart3} title="Money taken over time"
            sub={`Each ${unitWord}, last ${period.label}.${d.series.some(p => p.partial) ? ' The last month is so far.' : ''}`}>
            <Columns points={pts} fmt={money} axisFmt={money0} title={`Money taken each ${unitWord}`} tableHead={[unitWord[0].toUpperCase() + unitWord.slice(1), 'Money taken', 'Orders']} />
          </Card>
          <div className="ins-grid2">
            <Card id="ins-days" icon={Clock} title="Busiest days"
              sub={`${FULL[best.day]}s take the most: ${money(best.avg_money)} on average${avg > 0 ? `, ${Math.round((best.avg_money / avg - 1) * 100)}% more than an average day` : ''}. ${FULL[low.day]}s take the least.`}>
              <Columns points={dayPts} fmt={money} axisFmt={money0} title="Average money taken on each day of the week" height={150}
                tableHead={['Day', 'Average money taken', 'Average orders', 'Days counted']} />
            </Card>
            <Card id="ins-hours" icon={Clock} title="Busiest hours"
              sub={peaks.length ? `Most orders come in around ${listAnd(peaks.map(h => HOURS(h)))}. Each square is a day and hour, last ${period.label}.` : `Last ${period.label}.`}>
              <Heat heat={d.heat} />
            </Card>
          </div>
          <Card id="ins-pat" icon={TrendingUp} title="Each product’s busiest day"
            sub={`Products that sell clearly more on one day of the week, last ${period.label}. Useful for what to prepare, and when.`}>
            {d.patterns.length ? (
              <div className="ins-list">
                {d.patterns.map((p, i) => (
                  <div className="ins-li" key={i}>
                    <div className="ins-li-main">
                      <div className="ins-li-title">{p.name}</div>
                      <div className="ins-small">
                        {FULL[p.busiest]}s: {p.lift >= 95 ? `about ${(1 + p.lift / 100).toFixed(1).replace(/\.0$/, '')} times` : `${p.lift}% more than`} an average day. Quietest on {FULL[p.quietest]}s{p.dip >= 10 ? ` (${p.dip}% less)` : ''}.
                      </div>
                    </div>
                    <div className="ins-li-right ins-small">{num(p.units)} sold</div>
                  </div>
                ))}
              </div>
            ) : <div className="ins-empty" style={{ padding: '6px 0' }}>No product sells clearly more on one day yet. This needs at least 20 sold of a product; try a longer period.</div>}
          </Card>
        </>
      );
    }}</Shell>
  );
}

// ── customers ────────────────────────────────────────────────
const STATUS = {
  due: { label: 'Due this week', tone: 'info', icon: Clock, help: 'Likely to order in the next 7 days (a 50% chance or more), from their rhythm.' },
  overdue: { label: 'Overdue', tone: 'warn', icon: AlertTriangle, help: 'Well past their usual gap between orders. Worth a message.' },
  regular: { label: 'Regular', tone: 'good', icon: Check, help: 'On their usual rhythm, and not likely to order in the next 7 days.' },
  returning: { label: 'Returning', tone: 'plain', icon: Repeat, help: 'Two orders so far.' },
  new: { label: 'New', tone: 'info', icon: UserPlus, help: 'First order in the last 30 days.' },
  lost: { label: 'Lost', tone: 'bad', icon: UserX, help: 'Regulars who stopped: more than three times their usual gap, and at least 45 days (90 for customers with two orders).' },
  'one-off': { label: 'One-off', tone: 'plain', icon: User, help: 'One order, more than 30 days ago.' },
};
const ORDER = ['due', 'overdue', 'regular', 'returning', 'new', 'lost', 'one-off'];

function Customers({ api, authFetch, tick, openChat }) {
  const [only, setOnly] = useState('due');
  const [q, setQ] = useState('');
  const [qd, setQd] = useState('');
  useEffect(() => { const t = setTimeout(() => setQd(q.trim()), 300); return () => clearTimeout(t); }, [q]);
  const path = `customers?status=${only}&q=${encodeURIComponent(qd)}&limit=25`;
  const s = useInsight(api, authFetch, path, tick);
  const [extra, setExtra] = useState([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => setExtra([]), [s.data]);
  const more = async () => {
    setBusy(true);
    try {
      const r = await authFetch(`${api}/api/insights/${path}&offset=${25 + extra.length}`);
      if (r.ok) { const j = await r.json(); setExtra(x => [...x, ...j.list]); }
    } catch { /* the button stays */ } finally { setBusy(false); }
  };
  return (
    <Shell s={s}>{(d) => {
      if (!d.total) return <div className="card ins-card"><div className="ins-empty">No customers with a paid or completed order yet.</div></div>;
      const list = [...d.list, ...extra];
      const left = d.matches - list.length;
      return (
        <>
          <div className="kpis ins-kpis">
            <div className="kpi hero">
              <div className="lab">Expected in the next 7 days</div>
              <div className="val dsp mono">{d.expected_7d.toLocaleString('en-GB', { maximumFractionDigits: 1 })}</div>
              <div className="sub">orders from {plural(d.counts.due + d.counts.regular + d.counts.overdue, 'regular')}</div>
            </div>
            <div className="kpi">
              <div className="lab">Due this week</div>
              <div className="val dsp mono">{num(d.counts.due)}</div>
              <div className="sub">customers</div>
            </div>
            <div className="kpi">
              <div className="lab">Overdue</div>
              <div className="val dsp mono" style={{ color: d.counts.overdue ? 'var(--amber)' : undefined }}>{num(d.counts.overdue)}</div>
              <div className="sub">worth a message</div>
            </div>
            <div className="kpi">
              <div className="lab">Come back</div>
              <div className="val dsp mono">{d.repeat_rate}%</div>
              <div className="sub">of {plural(d.total, 'customer')} ordered again</div>
            </div>
          </div>
          <Card id="ins-cust" icon={User} title="Your customers"
            sub={d.rhythm_from === 'shop' ? 'Each customer’s rhythm is their usual gap between orders; the chance of an order this week comes from how your regulars actually order.'
              : 'Each customer’s rhythm is their usual gap between orders. With more regulars, the chances will follow your own shop’s pattern.'}>
            <div className="ins-cchips" role="radiogroup" aria-label="Show">
              {ORDER.filter(k => d.counts[k] > 0 || k === 'due').map(k => (
                <button key={k} role="radio" aria-checked={only === k} className={`chip${only === k ? ' on' : ''}`} onClick={() => setOnly(k)} title={STATUS[k].help}>
                  {STATUS[k].label}<span className="mono">{num(d.counts[k])}</span>
                </button>
              ))}
              <button role="radio" aria-checked={only === 'all'} className={`chip${only === 'all' ? ' on' : ''}`} onClick={() => setOnly('all')}>All<span className="mono">{num(d.total)}</span></button>
            </div>
            {only !== 'all' && <div className="ins-note">{STATUS[only].help}</div>}
            <label className="ins-search"><Search size={15} aria-hidden="true" /><input value={q} onChange={e => setQ(e.target.value)} placeholder="Search by name or number" aria-label="Search customers" /></label>
            <div>
              {list.map(c => <CustomerRow key={c.id} c={c} today={d.today} openChat={openChat} />)}
              {!list.length && <div className="ins-empty">{d.q ? 'Nobody matches that search.' : only === 'due' ? 'Nobody is due this week.' : 'Nobody here right now.'}</div>}
            </div>
            {left > 0 && <button className="ins-tbtn ins-more" disabled={busy} onClick={more}>{busy ? 'Loading…' : `Show ${Math.min(25, left)} more (${num(left)} left)`}</button>}
          </Card>
          {d.top.length > 0 && (
            <Card id="ins-topc" icon={Sparkles} title="Top customers" sub="By money spent in the last 90 days.">
              <div className="ins-list">
                {d.top.map((c, i) => (
                  <div className="ins-li" key={c.id}>
                    <span className="ins-n mono" style={{ marginTop: 2 }}>{i + 1}</span>
                    <div className="ins-li-main">
                      <div className="ins-li-title">{c.name || phoneShow(c.phone)}</div>
                      <div className="ins-small">{plural(c.orders, 'order')} in all</div>
                    </div>
                    <div className="ins-li-right mono" style={{ fontSize: 13 }}>{money(c.spend_90d)}</div>
                  </div>
                ))}
              </div>
            </Card>
          )}
        </>
      );
    }}</Shell>
  );
}

function CustomerRow({ c, today, openChat }) {
  const st = STATUS[c.status];
  const rhythm = c.visits >= 3 && c.gap ? `Orders about every ${c.gap % 1 ? c.gap.toFixed(1) : c.gap} days`
    : c.visits === 2 && c.gap ? `2 orders, ${c.gap} days apart` : '1 order';
  const nextTxt = c.next && c.status !== 'lost' && c.status !== 'overdue'
    ? (c.next < today ? `expected ${agoDays(Math.round((D(today) - D(c.next)) / 86_400_000))}` : c.next === today ? 'expected today' : `expected around ${dayLong(c.next)}`) : null;
  return (
    <div className="ins-cust">
      <div className="ins-ctop">
        <span className="ins-cname">{c.name || phoneShow(c.phone)}</span>
        <Badge tone={st.tone} icon={st.icon}>{st.label}{c.status === 'due' && c.chance_7d != null ? ` · ${Math.round(c.chance_7d * 100)}%` : ''}</Badge>
        {openChat && <button className="ins-chat ins-cact" onClick={() => openChat(c.id)}><MessageCircle size={13} />Chat</button>}
      </div>
      <div className="ins-small">
        {c.name && <span className="mono ins-cphone">{phoneShow(c.phone)} · </span>}
        {rhythm} · last order {agoDays(c.days_since)}{nextTxt ? ` · ${nextTxt}` : ''}
      </div>
      {c.basket.length > 0 && (
        <div className="ins-basket" aria-label="Usual basket">
          {c.basket.map((b, i) => <span key={i}>{b.qty} × {b.name}</span>)}
        </div>
      )}
      <div className="ins-small">{plural(c.orders, 'order')} · {money(c.spend)} in all{c.spend_90d ? ` · ${money(c.spend_90d)} in the last 90 days` : ''}</div>
    </div>
  );
}
