// src/Features.jsx — Admin: switch special features on or off, and the
// history of every change on the Admin page.
// ─────────────────────────────────────────────────────────────
// For each shop, the first rule that applies decides (features.ts):
//   1. Off everywhere (emergency)   2. Needs another feature
//   3. This shop: on or off, until a date   4. All shops: on
//   5. The shop's plan includes it   6. The feature's default
// Every change works within two minutes (the server within half a minute;
// open dashboards check every two minutes), with no upload, and is saved
// in the history.
// ─────────────────────────────────────────────────────────────
import { useState, useEffect, useCallback, useMemo } from 'react';
import { ToggleRight, Store, History, Search, AlertOctagon, Check, X, ChevronDown, ChevronUp } from 'lucide-react';

const CSS = `
.fx{display:grid;gap:16px}
.fx-sec{padding:0;overflow:hidden}
.fx-head{display:flex;gap:10px;align-items:flex-start;padding:16px 20px;border-bottom:1px solid var(--line)}
.fx-sub{font-size:12.5px;color:var(--muted);margin-top:3px;line-height:1.5}
.fx-body{padding:14px 20px 18px;display:grid;gap:14px}
.fx-rules{margin:0;padding-left:20px;list-style:decimal;font-size:12.5px;color:var(--muted);line-height:1.6}
.fx-feat{border:1px solid var(--line);border-radius:12px;padding:14px 16px;display:grid;gap:10px;min-width:0}
.fx-feat.killed{border-color:var(--ember);background:var(--ember-soft)}
.fx-ftop{display:flex;gap:10px;align-items:flex-start;flex-wrap:wrap}
.fx-fname{font-weight:650;font-size:14.5px}
.fx-help{font-size:12.5px;color:var(--muted);line-height:1.5;margin-top:2px}
.fx-count{margin-left:auto;font-size:12px;font-weight:600;color:var(--muted);background:var(--line-soft);padding:3px 9px;border-radius:999px;white-space:nowrap}
.fx-line{display:flex;gap:8px 12px;align-items:center;flex-wrap:wrap}
.fx-lab{font-size:12px;font-weight:600;color:var(--muted);min-width:118px}
.fx-seg{display:inline-flex;border:1px solid var(--line);border-radius:10px;overflow:hidden}
.fx-seg button{border:none;background:var(--card);color:var(--muted);font:inherit;font-size:12.5px;font-weight:600;padding:6px 11px;cursor:pointer;border-left:1px solid var(--line)}
.fx-seg button:first-child{border-left:none}
.fx-seg button[aria-pressed="true"]{background:var(--ink);color:var(--card)}
.fx-seg button:disabled{cursor:default;opacity:.6}
.fx-check{display:inline-flex;gap:6px;align-items:center;font-size:13px;cursor:pointer}
.fx-kill{display:inline-flex;align-items:center;gap:6px;border:1px solid var(--ember);color:var(--ember);background:var(--card);font:inherit;font-size:12.5px;font-weight:650;padding:6px 11px;border-radius:9px;cursor:pointer}
.fx-kill.lift{border-color:var(--line);color:var(--ink)}
.fx-ok{font-size:12.5px;color:var(--moss)} .fx-err{font-size:12.5px;color:var(--ember)}
.fx-shop{border-top:1px solid var(--line-soft);padding:12px 0;display:grid;gap:8px;min-width:0}
.fx-shop:first-child{border-top:none}
.fx-stop{display:flex;gap:8px 12px;align-items:center;flex-wrap:wrap;min-width:0}
.fx-sname{font-weight:650;font-size:14px;overflow-wrap:anywhere}
.fx-chips{display:flex;gap:6px;flex-wrap:wrap}
.fx-pill{display:inline-flex;align-items:center;gap:5px;font-size:11.5px;font-weight:600;padding:3px 9px;border-radius:999px;background:var(--line-soft);color:var(--muted);max-width:100%;overflow-wrap:anywhere}
.fx-pill.on{background:var(--moss-soft);color:var(--moss)}
.fx-edit{display:grid;gap:10px;background:var(--paper);border:1px solid var(--line);border-radius:12px;padding:12px 14px}
.fx-erow{display:grid;grid-template-columns:minmax(0,1.2fr) auto;gap:8px 12px;align-items:center;padding:8px 0;border-top:1px solid var(--line-soft)}
.fx-erow:first-child{border-top:none}
.fx-eopts{display:flex;gap:8px;flex-wrap:wrap;align-items:center;grid-column:1/-1}
.fx-eopts .inp{padding:7px 9px;font-size:13px;max-width:180px}
.fx-hist{display:grid}
.fx-h{display:grid;grid-template-columns:118px minmax(0,1fr);gap:4px 12px;padding:9px 0;border-top:1px solid var(--line-soft);font-size:13px}
.fx-h:first-child{border-top:none}
.fx-hwhen{color:var(--muted);font-size:12px}
.fx-hwho{color:var(--faint);font-size:11.5px;margin-top:2px}
.fx-search{display:flex;align-items:center;gap:8px;border:1px solid var(--line);border-radius:10px;padding:0 10px;background:var(--card);max-width:320px}
.fx-search input{border:none;background:none;outline:none;font:inherit;font-size:14px;color:var(--ink);padding:8px 0;width:100%;min-width:0}
@media (max-width:560px){
  .fx-head,.fx-body{padding-left:14px;padding-right:14px}
  .fx-lab{min-width:0;width:100%}
  .fx-h{grid-template-columns:minmax(0,1fr)}
  .fx-erow{grid-template-columns:minmax(0,1fr)}
  .fx-count{margin-left:0}
}
`;

const SOURCE = {
  emergency: () => 'off everywhere (emergency)',
  needs: (f, all) => `needs ${(f.needs || []).map(n => (all.find(x => x.key === n)?.label || n).replace(/^Insights: /, '')).join(', ')}`,
  shop: () => 'this shop',
  everyone: () => 'all shops',
  plan: (_f, _a, shop) => `plan ${shop.plan}`,
  default: () => 'default',
};
const fmtWhen = (iso) => {
  try { return new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' }); } catch { return iso; }
};
const day = (iso) => (iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/London' }) : '');
const tomorrow = () => new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);

export function FeaturesAdmin({ api, authFetch }) {
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  const load = useCallback(async () => {
    try {
      const r = await authFetch(`${api}/api/admin/features`);
      if (r.status === 404) throw new Error('Feature switches need the new backend: put PATCHES19’s backend live on Render, then open this page again.');
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'The feature switches didn’t load. Please try again.');
      setD(j); setErr('');
    } catch (e) { if (e.message !== 'unauthorized') setErr(e.message); }
  }, [api, authFetch]);
  useEffect(() => { load(); }, [load]);
  const send = useCallback(async (path, body) => {
    const r = await authFetch(`${api}/api/admin/features${path}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'That didn’t save. Please try again.');
    await load();
    return j;
  }, [api, authFetch, load]);

  if (!d) return <div className="fx"><style>{CSS}</style><div className="card" style={{ padding: 20 }}>{err ? <span className="fx-err">{err}</span> : 'Loading…'}</div></div>;
  if (!d.available) {
    return (
      <div className="fx"><style>{CSS}</style>
        <div className="card" style={{ padding: 20, lineHeight: 1.6 }}>
          <div className="dsp" style={{ fontSize: 16 }}>Feature switches aren’t set up on the database yet</div>
          <p className="fx-sub">Run <code className="mono">npx ts-node src/migrate_v14.ts</code> once in the backend folder, then open this page again.</p>
        </div>
      </div>
    );
  }
  return (
    <div className="fx">
      <style>{CSS}</style>
      <section className="card fx-sec" aria-labelledby="fx-f">
        <div className="fx-head">
          <ToggleRight size={18} style={{ flexShrink: 0, marginTop: 1 }} />
          <div style={{ minWidth: 0 }}>
            <div className="dsp" id="fx-f">Feature switches</div>
            <div className="fx-sub">Special features, switched on or off without an upload. Shops see a change within two minutes, or straight away when they reload the page. Switching off never deletes anything.</div>
          </div>
        </div>
        <div className="fx-body">
          <div>
            <div className="fx-sub" style={{ marginTop: 0 }}>For each shop, the first rule that applies decides:</div>
            <ol className="fx-rules">
              <li><b>Off everywhere</b>: the emergency switch below.</li>
              <li><b>Needs</b>: a feature that needs another is off while that one is off.</li>
              <li><b>This shop</b>: on or off for one shop, until a date if you set one (Shops, below).</li>
              <li><b>All shops</b>: on for every shop.</li>
              <li><b>Plan</b>: on for shops paying for a plan that includes it.</li>
              <li><b>Default</b>: off.</li>
            </ol>
          </div>
          {d.features.map(f => <FeatureRow key={f.key} f={f} all={d.features} plans={d.plans} total={d.shops.length} send={send} />)}
        </div>
      </section>
      <Shops d={d} send={send} />
      <HistoryList d={d} api={api} authFetch={authFetch} />
    </div>
  );
}

function FeatureRow({ f, all, plans, total, send }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const run = async (body, ok) => {
    setBusy(true); setMsg(null);
    try { await send(`/${f.key}`, body); setMsg({ ok: true, text: ok }); }
    catch (e) { setMsg({ ok: false, text: e.message }); }
    finally { setBusy(false); }
  };
  const everyone = f.everyone || 'default';
  // ticks at once; put back if it doesn't save
  const [ticked, setTicked] = useState(f.plans);
  useEffect(() => setTicked(f.plans), [f.plans]);
  const togglePlan = async (code) => {
    const next = ticked.includes(code) ? ticked.filter(c => c !== code) : [...ticked, code];
    setTicked(next);
    setBusy(true); setMsg(null);
    try { await send(`/${f.key}`, { plans: next }); setMsg({ ok: true, text: 'Saved.' }); }
    catch (e) { setTicked(f.plans); setMsg({ ok: false, text: e.message }); }
    finally { setBusy(false); }
  };
  const kill = () => {
    if (!window.confirm(`Switch “${f.label}” off for every shop, now?\n\nUse this if something is wrong. Shops keep their data; lift it to go back to the rules.`)) return;
    run({ kill: true }, 'Off everywhere.');
  };
  return (
    <div className={`fx-feat${f.kill ? ' killed' : ''}`} data-feature={f.key}>
      <div className="fx-ftop">
        <div style={{ minWidth: 0, flex: '1 1 260px' }}>
          <div className="fx-fname">{f.label}</div>
          <div className="fx-help">{f.help}</div>
          {f.needs.length > 0 && <div className="fx-help">Needs {f.needs.map(n => all.find(x => x.key === n)?.label || n).join(', ')}.</div>}
        </div>
        <span className="fx-count">On for {f.shops_on} of {total} shop{total === 1 ? '' : 's'}</span>
      </div>
      {f.kill && (
        <div className="fx-line" role="alert" style={{ color: 'var(--ember)', fontWeight: 600, fontSize: 13 }}>
          <AlertOctagon size={16} />Off everywhere, for every shop.
        </div>
      )}
      <div className="fx-line">
        <span className="fx-lab" id={`fx-all-${f.key}`}>All shops</span>
        <div className="fx-seg" role="group" aria-labelledby={`fx-all-${f.key}`}>
          {[['default', `Default (${f.def})`], ['on', 'On'], ['off', 'Off']].map(([v, l]) => (
            <button key={v} type="button" aria-pressed={everyone === v} disabled={busy} onClick={() => everyone !== v && run({ everyone: v }, v === 'on' ? 'On for all shops.' : 'Saved.')}>{l}</button>
          ))}
        </div>
      </div>
      {plans.length > 0 && (
        <div className="fx-line">
          <span className="fx-lab">Included in plans</span>
          {plans.map(p => (
            <label key={p.code} className="fx-check">
              <input type="checkbox" checked={ticked.includes(p.code)} disabled={busy} onChange={() => togglePlan(p.code)} />
              {p.name}{!p.active && <span className="fx-sub" style={{ marginTop: 0 }}>(off sale)</span>}
            </label>
          ))}
        </div>
      )}
      <div className="fx-line">
        {f.kill
          ? <button className="fx-kill lift" disabled={busy} onClick={() => run({ kill: false }, 'Back to the rules.')}><Check size={14} />Lift the emergency off</button>
          : <button className="fx-kill" disabled={busy} onClick={kill}><AlertOctagon size={14} />Switch off everywhere</button>}
        {msg && <span className={msg.ok ? 'fx-ok' : 'fx-err'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</span>}
      </div>
    </div>
  );
}

function Shops({ d, send }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(null);
  const ql = q.trim().toLowerCase();
  const list = d.shops.filter(s => !ql || `${s.name} ${s.phone} ${s.id}`.toLowerCase().includes(ql));
  return (
    <section className="card fx-sec" aria-labelledby="fx-s">
      <div className="fx-head">
        <Store size={18} style={{ flexShrink: 0, marginTop: 1 }} />
        <div style={{ minWidth: 0 }}>
          <div className="dsp" id="fx-s">Shops</div>
          <div className="fx-sub">What each shop has, and why. Change a shop to switch a feature on or off for it alone; an end date makes a free trial.</div>
        </div>
      </div>
      <div className="fx-body" style={{ gap: 6 }}>
        <label className="fx-search"><Search size={15} aria-hidden="true" /><input placeholder="Search shops" value={q} onChange={e => setQ(e.target.value)} aria-label="Search shops" /></label>
        <div>
          {list.map(s => <ShopRow key={s.id} s={s} feats={d.features} open={open === s.id} toggle={() => setOpen(o => (o === s.id ? null : s.id))} send={send} />)}
          {!list.length && <div className="fx-sub" style={{ padding: '10px 0' }}>No shops match.</div>}
        </div>
      </div>
    </section>
  );
}

function ShopRow({ s, feats, open, toggle, send }) {
  return (
    <div className="fx-shop" data-shop={s.id}>
      <div className="fx-stop">
        <span className="fx-sname">{s.name} <span className="mono fx-sub">#{s.id}</span></span>
        <span className="fx-sub" style={{ marginTop: 0 }}>{s.plan ? `Plan: ${s.plan}` : `Billing: ${s.billing}`}</span>
        <button className="chip" style={{ marginLeft: 'auto' }} aria-expanded={open} onClick={toggle}>
          {open ? <><ChevronUp size={14} />Close</> : <><ChevronDown size={14} />Change</>}
        </button>
      </div>
      <div className="fx-chips">
        {feats.map(f => {
          const e = s.effective[f.key];
          return (
            <span key={f.key} className={`fx-pill${e?.on ? ' on' : ''}`} title={SOURCE[e?.source || 'default'](f, feats, s)}>
              {e?.on ? <Check size={12} /> : <X size={12} />}{f.label.replace(/^Insights: /, '')}
              <span style={{ fontWeight: 500 }}>· {SOURCE[e?.source || 'default'](f, feats, s)}{e?.source === 'shop' && e.ends_at ? ` until ${day(e.ends_at)}` : ''}</span>
            </span>
          );
        })}
      </div>
      {open && (
        <div className="fx-edit">
          {feats.map(f => <ShopFeature key={f.key} s={s} f={f} send={send} />)}
        </div>
      )}
    </div>
  );
}

function ShopFeature({ s, f, send }) {
  const o = s.overrides[f.key];
  const initial = useMemo(() => ({ state: o?.state || 'follow', until: o?.ends_at ? o.ends_at.slice(0, 10) : '', note: o?.note || '' }), [o]);
  const [v, setV] = useState(initial);
  useEffect(() => setV(initial), [initial]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const changed = v.state !== initial.state || v.until !== initial.until || v.note !== initial.note;
  const save = async () => {
    setBusy(true); setMsg(null);
    try {
      await send(`/shops/${s.id}`, { feature: f.key, state: v.state, until: v.state === 'follow' ? null : (v.until || null), note: v.note || null });
      setMsg({ ok: true, text: 'Saved.' });
    } catch (e) { setMsg({ ok: false, text: e.message }); } finally { setBusy(false); }
  };
  const id = `fx-${s.id}-${f.key}`;
  return (
    <div className="fx-erow">
      <div style={{ minWidth: 0 }}>
        <div style={{ fontWeight: 600, fontSize: 13.5 }} id={id}>{f.label}</div>
        {o?.updated_at && <div className="fx-hwho">Set {fmtWhen(o.updated_at)}{o.note ? ` · ${o.note}` : ''}</div>}
      </div>
      <div className="fx-seg" role="group" aria-labelledby={id}>
        {[['follow', 'Follow the rules'], ['on', 'On'], ['off', 'Off']].map(([k, l]) => (
          <button key={k} type="button" aria-pressed={v.state === k} disabled={busy} onClick={() => setV(x => ({ ...x, state: k }))}>{l}</button>
        ))}
      </div>
      {v.state !== 'follow' && (
        <div className="fx-eopts">
          <label className="fx-sub" style={{ marginTop: 0, display: 'inline-flex', gap: 6, alignItems: 'center' }}>Until
            <input className="inp" type="date" min={tomorrow()} value={v.until} onChange={e => setV(x => ({ ...x, until: e.target.value }))} aria-label={`${f.label} for ${s.name}: until (empty: no end)`} />
          </label>
          <input className="inp" style={{ maxWidth: 240 }} maxLength={200} placeholder="Note (why)" value={v.note} onChange={e => setV(x => ({ ...x, note: e.target.value }))} aria-label="Note" />
        </div>
      )}
      <div className="fx-eopts">
        <button className="btn" style={{ padding: '7px 14px', fontSize: 13 }} disabled={!changed || busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
        {msg && <span className={msg.ok ? 'fx-ok' : 'fx-err'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</span>}
      </div>
    </div>
  );
}

function HistoryList({ d, api, authFetch }) {
  const [rows, setRows] = useState(d.history);
  const [more, setMore] = useState(false);
  useEffect(() => { if (!more) setRows(d.history); }, [d.history, more]);
  const loadMore = async () => {
    try {
      const r = await authFetch(`${api}/api/admin/features/history?limit=300`);
      const j = await r.json();
      if (r.ok) { setRows(j.history); setMore(true); }
    } catch { /* keep what's shown */ }
  };
  return (
    <section className="card fx-sec" aria-labelledby="fx-h">
      <div className="fx-head">
        <History size={18} style={{ flexShrink: 0, marginTop: 1 }} />
        <div style={{ minWidth: 0 }}>
          <div className="dsp" id="fx-h">History</div>
          <div className="fx-sub">Every change on the Admin page: feature switches and billing. Newest first, UK time.</div>
        </div>
      </div>
      <div className="fx-body" style={{ gap: 0 }}>
        <div className="fx-hist">
          {rows.map(h => (
            <div className="fx-h" key={h.id}>
              <div className="fx-hwhen">{fmtWhen(h.at)}</div>
              <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                {h.what}
                {h.note && <span className="fx-sub"> · “{h.note}”</span>}
                <div className="fx-hwho">{h.area === 'billing' ? 'Billing' : 'Features'}{h.admin ? ` · by ${h.admin.name}` : ''}</div>
              </div>
            </div>
          ))}
          {!rows.length && <div className="fx-sub" style={{ padding: '6px 0' }}>Nothing changed yet.</div>}
        </div>
        {!more && rows.length >= 60 && <button className="chip" style={{ justifySelf: 'start', marginTop: 10 }} onClick={loadMore}>Show older changes</button>}
      </div>
    </section>
  );
}
