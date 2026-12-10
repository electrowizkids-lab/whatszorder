// src/Enquiries.jsx — Admin: the messages people send from the Contact
// page on yanvio.com, and whether email to the team is working.
// ─────────────────────────────────────────────────────────────
// The server keeps every message first, then emails it to the team
// (contact.ts: CONTACT_TO, info@yanvio.com unless set). If an email
// doesn't go, the server tries again every 10 minutes for three days,
// and this page shows it with a Try again button. Messages are deleted
// after two years.
// ─────────────────────────────────────────────────────────────
import { useCallback, useEffect, useState } from 'react';
import { Mail, Inbox, Send, Trash2, RotateCw, Loader, Check, AlertTriangle, Phone } from 'lucide-react';

const CSS = `
.ye{display:grid;gap:15px;max-width:980px}
.ye-sec{padding:0;overflow:hidden}
.ye-head{display:flex;align-items:center;gap:10px;padding:16px 20px;border-bottom:1px solid var(--line)}
.ye-head .dsp{font-size:16px}
.ye-sub{font-size:13px;color:var(--muted);margin-top:2px;line-height:1.45}
.ye-body{padding:18px 20px 20px;display:grid;gap:14px}
.ye-badge{margin-left:auto;display:inline-flex;align-items:center;gap:5px;font-size:12px;font-weight:700;padding:3px 10px;border-radius:999px;white-space:nowrap;flex-shrink:0}
.ye-badge.done{background:var(--moss-soft);color:var(--moss)}
.ye-badge.todo{background:var(--line-soft);color:var(--muted)}
.ye-badge.warn{background:var(--amber-soft);color:var(--amber)}
.ye-badge.alert{background:var(--ember-soft);color:var(--ember)}
.ye-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:12px}
.ye-stat{border:1px solid var(--line);border-radius:12px;padding:12px 14px;min-width:0}
.ye-lbl{font-size:11.5px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--faint)}
.ye-val{font-size:14.5px;font-weight:650;margin-top:4px;overflow-wrap:anywhere;line-height:1.4}
.ye-val.no{color:var(--ember)}
.ye-note{display:flex;gap:9px;align-items:flex-start;background:var(--amber-soft);color:var(--ink);border-radius:10px;padding:11px 13px;font-size:13.5px;line-height:1.55}
.ye-note>svg{color:var(--amber);flex-shrink:0;margin-top:2px}
.ye-note code{font-size:12.5px}
.ye-actions{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.ye-btn{display:inline-flex;align-items:center;gap:7px;border:1px solid var(--line);background:var(--card);color:var(--ink);border-radius:10px;
  padding:9px 14px;font:inherit;font-size:13.5px;font-weight:600;cursor:pointer;text-decoration:none;white-space:nowrap}
.ye-btn:hover{border-color:var(--faint)}
.ye-btn:disabled{opacity:.55;cursor:default}
.ye-btn.quiet{border-color:transparent;color:var(--muted);padding-left:8px;padding-right:8px}
.ye-btn.quiet:hover{color:var(--ember)}
.ye-btn.danger{background:var(--ember);border-color:var(--ember);color:#fff}
.ye-ok{color:var(--moss);font-size:13px;line-height:1.5}
.ye-err{color:var(--ember);font-size:13px;line-height:1.5}
.ye-how{font-size:13px;color:var(--muted);line-height:1.6;border-top:1px solid var(--line);padding-top:12px}
.ye-how summary{cursor:pointer;font-weight:650;color:var(--ink);width:max-content;max-width:100%}
.ye-how ol{margin:8px 0 0;padding-left:20px;display:grid;gap:6px}
.ye-how code{font-size:12px;background:var(--line-soft);border-radius:6px;padding:1px 5px;overflow-wrap:anywhere}
.ye-count{font-size:13px;color:var(--muted);background:var(--line-soft);border-radius:999px;padding:4px 11px}
.ye-count b{color:var(--ink)}
.ye-row{border-top:1px solid var(--line-soft);padding:14px 0;display:grid;gap:9px;min-width:0}
.ye-row:first-child{border-top:none;padding-top:2px}
.ye-top{display:flex;gap:10px 16px;align-items:flex-start;justify-content:space-between;flex-wrap:wrap}
.ye-who{min-width:0;flex:1 1 220px}
.ye-name{font-weight:700;font-size:14.5px;overflow-wrap:anywhere}
.ye-meta{display:flex;gap:4px 14px;flex-wrap:wrap;margin-top:3px;font-size:13px}
.ye-meta a{color:var(--indigo);text-decoration:none;display:inline-flex;align-items:center;gap:5px;overflow-wrap:anywhere;min-width:0}
.ye-meta a:hover{text-decoration:underline}
.ye-state{display:grid;gap:4px;justify-items:end;text-align:right}
.ye-state .ye-badge{margin-left:0}
.ye-when{font-size:12.5px;color:var(--faint);white-space:nowrap}
.ye-msg{font-size:14px;line-height:1.6;color:var(--ink);white-space:pre-wrap;overflow-wrap:anywhere;background:var(--line-soft);border-radius:10px;padding:10px 13px}
.ye-msg.clamp{display:-webkit-box;-webkit-line-clamp:5;-webkit-box-orient:vertical;overflow:hidden}
.ye-more{justify-self:start;background:none;border:none;padding:0;font:inherit;font-size:13px;font-weight:650;color:var(--indigo);cursor:pointer}
.ye-why{font-size:12.5px;color:var(--amber);line-height:1.5}
.ye-ask{display:inline-flex;gap:8px;align-items:center;flex-wrap:wrap;font-size:13px;color:var(--ink)}
.ye-empty{display:grid;justify-items:center;gap:8px;text-align:center;padding:22px 10px;color:var(--muted);font-size:13.5px;line-height:1.55}
.ye-empty svg{color:var(--faint)}
.ye-spin{animation:spin 1s linear infinite;flex-shrink:0}
@media (max-width:760px){
  .ye-head{padding:14px 16px} .ye-body{padding:16px}
}
@media (max-width:560px){
  .ye-state{justify-items:start;text-align:left;grid-auto-flow:column;align-items:center;gap:10px}
}
`;

// "Today at 14:05", "Yesterday at 09:30", "Fri 4 Dec at 17:12"
function when(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const t = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (d.getTime() >= today) return `Today at ${t}`;
  if (d.getTime() >= today - 86400000) return `Yesterday at ${t}`;
  const opts = { weekday: 'short', day: 'numeric', month: 'short' };
  if (d.getFullYear() !== now.getFullYear()) opts.year = 'numeric';
  return `${d.toLocaleDateString('en-GB', opts)} at ${t}`;
}
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

export function Enquiries({ api, authFetch }) {
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  const load = useCallback(async () => {
    try {
      const r = await authFetch(`${api}/api/admin/enquiries`);
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'The enquiries didn’t load. Please try again.');
      setD(j); setErr('');
    } catch (e) { if (e.message !== 'unauthorized') setErr(e.message); }
  }, [api, authFetch]);
  useEffect(() => { load(); }, [load]);
  const call = useCallback(async (method, path) => {
    const r = await authFetch(`${api}/api/admin/enquiries${path}`, {
      method, headers: { 'Content-Type': 'application/json' }, body: method === 'POST' ? '{}' : undefined,
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'That didn’t work. Please try again.');
    return j;
  }, [api, authFetch]);

  if (!d) {
    return (
      <div className="ye"><style>{CSS}</style>
        <div className="card" style={{ padding: 20 }} role={err ? 'alert' : undefined}>
          {err ? <span className="ye-err">{err}</span> : 'Loading…'}
          {err && <div style={{ marginTop: 10 }}><button className="ye-btn" onClick={load}><RotateCw size={14} />Try again</button></div>}
        </div>
      </div>
    );
  }
  return (
    <div className="ye">
      <style>{CSS}</style>
      <EmailSetup d={d} call={call} />
      <Messages d={d} call={call} reload={load} />
    </div>
  );
}

// ── is email to the team working? ────────────────────────────
function EmailSetup({ d, call }) {
  const e = d.email || {};
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState(null); // { ok, text }
  const test = async () => {
    setBusy(true); setRes(null);
    try {
      const j = await call('POST', '/test');
      setRes({ ok: true, text: `Test email sent to ${(j.to || e.to || []).join(', ')} via ${j.via}. If it isn’t in the inbox in a minute or two, look in the spam folder.` });
    } catch (x) { setRes({ ok: false, text: x.message }); }
    finally { setBusy(false); }
  };
  const via = e.kind === 'resend' ? 'Resend' : e.kind === 'smtp' ? `Mailbox (${e.via})` : 'Not set up yet';
  return (
    <section className="card lift ye-sec" aria-labelledby="ye-em">
      <div className="ye-head">
        <Mail size={18} style={{ flexShrink: 0 }} />
        <div style={{ minWidth: 0 }}>
          <div className="dsp" id="ye-em">Contact page email</div>
          <div className="ye-sub">Every message from the Contact page on yanvio.com is kept below and emailed to the team.</div>
        </div>
        <span className={`ye-badge ${e.ready ? 'done' : 'alert'}`}>{e.ready ? 'Email on' : 'Email off'}</span>
      </div>
      <div className="ye-body">
        <div className="ye-grid">
          <div className="ye-stat"><div className="ye-lbl">Sent with</div><div className={`ye-val${e.kind ? '' : ' no'}`}>{via}</div></div>
          <div className="ye-stat"><div className="ye-lbl">From</div><div className="ye-val">{e.from || '—'}</div></div>
          <div className="ye-stat"><div className="ye-lbl">To</div><div className="ye-val">{(e.to || []).join(', ') || '—'}</div></div>
        </div>
        {!e.ready && (
          <div className="ye-note" role="status">
            <AlertTriangle size={16} />
            <div>
              {e.problem} Messages are still kept below. Once email works, the ones from the last three days are emailed by themselves; older ones have a Try again button.
            </div>
          </div>
        )}
        <div className="ye-actions">
          <button className="ye-btn" onClick={test} disabled={busy || !e.ready}>
            {busy ? <Loader size={14} className="ye-spin" /> : <Send size={14} />}{busy ? 'Sending…' : 'Send a test email'}
          </button>
          {res && <span className={res.ok ? 'ye-ok' : 'ye-err'} role="status">{res.text}</span>}
        </div>
        <details className="ye-how" open={!e.ready}>
          <summary>How to switch email on, or change it</summary>
          <ol>
            <li><b>Resend</b> (works on any Render plan): verify yanvio.com at resend.com, then add <code>RESEND_API_KEY</code> and <code>MAIL_FROM</code> (for example <code>Yanvio website &lt;info@yanvio.com&gt;</code>) on Render.</li>
            <li><b>Your Hostinger mailbox</b> (paid Render plans only, as the free plan blocks email ports): add <code>SMTP_HOST</code> = <code>smtp.hostinger.com</code>, <code>SMTP_PORT</code> = <code>465</code>, <code>SMTP_USER</code> = <code>info@yanvio.com</code> and <code>SMTP_PASS</code> (that mailbox's password) on Render.</li>
            <li><code>CONTACT_TO</code> on Render changes who gets the emails (several addresses: separate them with commas).</li>
          </ol>
          <div style={{ marginTop: 8 }}>Render restarts the server when you save, and the change works straight away. Then press Send a test email.</div>
        </details>
      </div>
    </section>
  );
}

// ── the messages ─────────────────────────────────────────────
function Messages({ d, call, reload }) {
  const list = d.enquiries || [];
  return (
    <section className="card lift ye-sec" aria-labelledby="ye-in">
      <div className="ye-head">
        <Inbox size={18} style={{ flexShrink: 0 }} />
        <div style={{ minWidth: 0 }}>
          <div className="dsp" id="ye-in">Website enquiries</div>
          <div className="ye-sub">Newest first. Messages are deleted after two years.</div>
        </div>
        {d.available && d.unsent > 0 && <span className="ye-badge warn">{plural(d.unsent, 'not emailed', 'not emailed')}</span>}
      </div>
      <div className="ye-body" style={{ gap: 10 }}>
        {!d.available ? (
          <div className="ye-note">
            <AlertTriangle size={16} />
            <div>Messages aren’t kept yet, so they’re only emailed. Run <code className="mono">npx ts-node src/migrate_v17.ts</code> once in the backend folder, then open this page again.</div>
          </div>
        ) : !list.length ? (
          <div className="ye-empty">
            <Inbox size={26} />
            <div>No messages yet. When someone sends the form on the Contact page, it appears here.</div>
          </div>
        ) : (
          <>
            <div className="ye-actions">
              <span className="ye-count"><b>{d.total}</b> {d.total === 1 ? 'message' : 'messages'}</span>
              {d.total > list.length && <span className="ye-sub" style={{ marginTop: 0 }}>Showing the newest {list.length}.</span>}
            </div>
            <div>{list.map(m => <Row key={m.id} m={m} call={call} reload={reload} />)}</div>
          </>
        )}
      </div>
    </section>
  );
}

function Row({ m, call, reload }) {
  const [busy, setBusy] = useState('');
  const [res, setRes] = useState(null);
  const [ask, setAsk] = useState(false);
  const [open, setOpen] = useState(false);
  const text = String(m.message || '');
  const long = text.length > 320 || text.split('\n').length > 5;
  const resend = async () => {
    setBusy('send'); setRes(null);
    try { const j = await call('POST', `/${m.id}/send`); setRes({ ok: true, text: `Emailed via ${j.via}.` }); await reload(); }
    catch (x) { setRes({ ok: false, text: x.message }); }
    finally { setBusy(''); }
  };
  const del = async () => {
    setBusy('delete'); setRes(null);
    try { await call('DELETE', `/${m.id}`); await reload(); }
    catch (x) { setRes({ ok: false, text: x.message }); setBusy(''); setAsk(false); }
  };
  const first = String(m.name || '').split(/\s+/)[0];
  const tries = Number(m.email_attempts) || 0;
  return (
    <article className="ye-row" data-enquiry={m.id} aria-label={`Message from ${m.name}`}>
      <div className="ye-top">
        <div className="ye-who">
          <div className="ye-name">{m.name}</div>
          <div className="ye-meta">
            {m.email && <a href={`mailto:${m.email}`}><Mail size={13} />{m.email}</a>}
            {m.phone && <a href={`tel:${m.phone.replace(/[^\d+]/g, '')}`}><Phone size={13} />{m.phone}</a>}
          </div>
        </div>
        <div className="ye-state">
          <span className="ye-when">{when(m.created_at)}</span>
          {m.emailed_at
            ? <span className="ye-badge done"><Check size={12} />Emailed</span>
            : <span className="ye-badge warn">Not emailed yet</span>}
        </div>
      </div>
      <div className={`ye-msg${long && !open ? ' clamp' : ''}`}>{text}</div>
      {long && <button className="ye-more" onClick={() => setOpen(o => !o)} aria-expanded={open}>{open ? 'Show less' : 'Show all'}</button>}
      {!m.emailed_at && m.email_error && (
        <div className="ye-why">{m.email_error}{tries > 0 ? ` (${plural(tries, 'try', 'tries')} so far)` : ''}</div>
      )}
      <div className="ye-actions">
        {m.email && (
          <a className="ye-btn" href={`mailto:${m.email}?subject=${encodeURIComponent('Your message to Yanvio')}&body=${encodeURIComponent(`Hi ${first},\n\n`)}`}>
            <Mail size={14} />Reply by email
          </a>
        )}
        {!m.emailed_at && (
          <button className="ye-btn" onClick={resend} disabled={!!busy}>
            {busy === 'send' ? <Loader size={14} className="ye-spin" /> : <RotateCw size={14} />}{busy === 'send' ? 'Sending…' : 'Try again'}
          </button>
        )}
        {ask ? (
          <span className="ye-ask" role="group" aria-label="Delete this message?">
            Delete this message?
            <button className="ye-btn danger" onClick={del} disabled={!!busy}>{busy === 'delete' ? 'Deleting…' : 'Delete'}</button>
            <button className="ye-btn" onClick={() => setAsk(false)} disabled={!!busy}>Keep it</button>
          </span>
        ) : (
          <button className="ye-btn quiet" onClick={() => setAsk(true)} disabled={!!busy}><Trash2 size={14} />Delete</button>
        )}
        {res && <span className={res.ok ? 'ye-ok' : 'ye-err'} role="status">{res.text}</span>}
      </div>
    </article>
  );
}
