// src/NewOrder.jsx — Orders → New order: an order taken by phone
// ─────────────────────────────────────────────────────────────
// The shop types in what a customer ordered on the phone. The server
// prices it exactly as WhatsApp would (prices, VAT, delivery, minimum),
// saves it like any other order (marked 📞 Phone), and sends it to the
// customer on WhatsApp: as a normal message with the Pay button if they've
// messaged in the last 24 hours, otherwise as WhatsApp's approved order
// message (phoneOrders.ts on the server).
//
// Loaded only when opened, so the dashboard stays small.
// ─────────────────────────────────────────────────────────────
import { useEffect, useMemo, useRef, useState } from 'react';
import { X, Plus, Minus, Trash2, Search, Phone, Check, Loader, AlertTriangle, MessageCircle } from 'lucide-react';

const gbp = (n) => '£' + Number(n || 0).toFixed(2);

// "07700 900123" → 447700900123, the way the server reads it (phoneOrders.ts).
function waNumber(raw) {
  const s = String(raw ?? '').trim();
  if (!s || s.length > 30 || !/^\+?[\d\s().-]+$/.test(s)) return null;
  let d = s.replace(/\D/g, '');
  if (!s.startsWith('+')) {
    if (d.startsWith('00')) d = d.slice(2);
    else if (d.startsWith('0')) d = '44' + d.slice(1);
    else if (/^7\d{9}$/.test(d)) d = '44' + d;
  }
  if (d.startsWith('440')) d = '44' + d.slice(3);
  return /^[1-9]\d{9,14}$/.test(d) ? d : null;
}
const pretty = (d) => (/^447\d{9}$/.test(d) ? `+44 ${d.slice(2, 6)} ${d.slice(6)}` : `+${d}`);

// What WhatsApp sells: a product with options is sold by its options.
function sellables(products) {
  const out = [];
  const tops = products.filter(p => !p.parent_id && p.active);
  for (const t of tops) {
    const kids = products.filter(k => k.parent_id === t.id && k.active);
    if (kids.length) kids.forEach(k => out.push({ id: k.id, name: `${t.name} — ${k.name}`, price: Number(k.price), unit: k.unit, left: k.stock_qty ?? null }));
    else out.push({ id: t.id, name: t.name, price: Number(t.price), unit: t.unit, left: t.stock_qty ?? null });
  }
  return out;
}

const CSS = `
.no-pane{width:560px}
.no-head{display:flex;align-items:flex-start;gap:12px;padding:14px 16px;border-bottom:1px solid var(--line);background:var(--card)}
.no-body{flex:1;overflow-y:auto;padding:16px;display:grid;gap:18px;align-content:start}
.no-lbl{font-size:11.5px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--faint);display:block}
.no-hint{font-size:12.5px;color:var(--faint);margin-top:6px;line-height:1.45}
.no-hint.ok{color:var(--moss)} .no-hint.bad{color:var(--ember)}
.no-who{display:flex;gap:10px;align-items:center;background:var(--card);border:1px solid var(--line);border-radius:11px;padding:10px 12px;margin-top:9px;font-size:13px;color:var(--muted)}
.no-pick{background:var(--card);border:1px solid var(--line);border-radius:12px;overflow:hidden;margin-top:8px}
.no-pick-row{display:flex;align-items:center;gap:10px;padding:9px 12px;border-top:1px solid var(--line-soft);font-size:13.5px}
.no-pick-row:first-child{border-top:none}
.no-pick-row .nm{flex:1;min-width:0;color:var(--ink);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.no-line{display:flex;align-items:center;gap:10px;padding:10px 0;border-top:1px solid var(--line-soft);font-size:13.5px}
.no-line:first-child{border-top:none}
.no-line .nm{flex:1;min-width:0;color:var(--ink);line-height:1.35}
.no-step{display:inline-flex;align-items:center;border:1px solid var(--line);border-radius:9px;background:var(--card);overflow:hidden;flex-shrink:0}
.no-step button{width:30px;height:30px;display:grid;place-items:center;border:none;background:none;color:var(--muted);cursor:pointer}
.no-step button:disabled{opacity:.35;cursor:default}
.no-step input{width:44px;height:30px;border:none;border-left:1px solid var(--line);border-right:1px solid var(--line);text-align:center;
  background:var(--card);color:var(--ink);font:inherit;font-size:13.5px}
.no-sum{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px 14px;display:grid;gap:5px;font-size:13.5px}
.no-sum .r{display:flex;justify-content:space-between;color:var(--muted)}
.no-sum .t{display:flex;justify-content:space-between;color:var(--ink);font-weight:700;font-size:15px;padding-top:6px;border-top:1px solid var(--line-soft);margin-top:3px}
.no-note{border-radius:10px;padding:10px 12px;font-size:13px;line-height:1.5;display:flex;gap:9px;align-items:flex-start}
.no-note.info{background:var(--line-soft);color:var(--muted)}
.no-note.good{background:var(--moss-soft);color:var(--moss)}
.no-note.warn{background:var(--amber-soft);color:var(--amber)}
.no-note.bad{background:var(--ember-soft);color:var(--ember)}
.no-foot{display:flex;gap:10px;align-items:center;padding:12px 16px calc(12px + env(safe-area-inset-bottom));border-top:1px solid var(--line);background:var(--card)}
@media (max-width:600px){ .no-pane{width:100%} }
@media (max-width:400px){ .no-line{flex-wrap:wrap;row-gap:6px} .no-line .nm{flex-basis:100%} .no-line .no-step{margin-right:auto} }
`;

export default function NewOrder({ api, authFetch, products, onClose, onPlaced }) {
  const [setup, setSetup] = useState(null);          // what the server says first
  const [phone, setPhone] = useState('');
  const [who, setWho] = useState(null);               // the customer found from the number
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [lines, setLines] = useState([]);             // [{ id, qty }]
  const [find, setFind] = useState('');
  const [quote, setQuote] = useState(null);
  const [quoteErr, setQuoteErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState(null);             // the placed order
  const touched = useRef({ name: false, address: false });
  const firstRef = useRef(null);

  const items = useMemo(() => sellables(products || []), [products]);
  const byId = useMemo(() => new Map(items.map(i => [i.id, i])), [items]);
  const digits = waNumber(phone);

  // ── first: is it available, and the order messages' approval ──
  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const r = await authFetch(`${api}/api/phone-orders/setup`);
        const d = await r.json().catch(() => ({}));
        if (!live) return;
        setSetup(r.ok ? d : { available: false, error: d.error || 'New order isn’t available right now.' });
      } catch (e) {
        if (live && e.message !== 'unauthorized') setSetup({ available: false, error: 'Couldn’t reach Yanvio. Check your connection and try again.' });
      }
    })();
    return () => { live = false; };
  }, [api, authFetch]);
  useEffect(() => { firstRef.current?.focus(); }, []);
  useEffect(() => {
    const k = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);

  // ── the customer, from the number typed ──
  useEffect(() => {
    setWho(null);
    if (!digits) return;
    let live = true;
    const t = setTimeout(async () => {
      try {
        const r = await authFetch(`${api}/api/phone-orders/customer?phone=${encodeURIComponent(digits)}`);
        const d = r.ok ? await r.json() : null;
        if (!live || !d?.valid) return;
        setWho(d);
        if (d.customer?.name && !touched.current.name) setName(d.customer.name);
        if (d.customer?.address && !touched.current.address) setAddress(d.customer.address);
      } catch { /* the order can still be typed in */ }
    }, 350);
    return () => { live = false; clearTimeout(t); };
  }, [digits, api, authFetch]);

  // ── the sums, as WhatsApp works them out ──
  useEffect(() => {
    setQuoteErr('');
    if (!lines.length || lines.some(l => !(l.qty >= 1))) { setQuote(null); return; }
    let live = true;
    const t = setTimeout(async () => {
      try {
        const r = await authFetch(`${api}/api/phone-orders/quote`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ items: lines.map(l => ({ product_id: l.id, qty: l.qty })) }),
        });
        const d = await r.json().catch(() => ({}));
        if (!live) return;
        if (r.ok) setQuote(d); else { setQuote(null); setQuoteErr(d.error || 'Couldn’t work out the total.'); }
      } catch (e) { if (live && e.message !== 'unauthorized') setQuoteErr('Couldn’t reach Yanvio to work out the total.'); }
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [lines, api, authFetch]);

  const add = (id) => {
    setErr('');
    setLines(ls => ls.some(l => l.id === id) ? ls.map(l => l.id === id ? { ...l, qty: Math.min(9999, l.qty + 1) } : l) : [...ls, { id, qty: 1 }]);
  };
  const setQty = (id, q) => setLines(ls => ls.map(l => l.id === id ? { ...l, qty: q } : l));
  const remove = (id) => setLines(ls => ls.filter(l => l.id !== id));

  const shown = useMemo(() => {
    const q = find.trim().toLowerCase();
    const list = q ? items.filter(i => i.name.toLowerCase().includes(q)) : items;
    return list.slice(0, q ? 12 : 8);
  }, [find, items]);

  const isNew = digits && who && !who.customer;
  const qtyOk = lines.every(l => Number.isInteger(l.qty) && l.qty >= 1 && l.qty <= 9999);
  const short = quote ? quote.lines.filter(l => l.left !== null && l.left < l.qty) : [];
  const ready = setup?.available && digits && (!isNew || name.trim()) && lines.length && qtyOk && address.trim() &&
    quote && quote.meets_minimum && !short.length && !quoteErr;

  const tpl = setup?.templates?.[setup?.message || 'pay'];
  const how = !digits ? null
    : who?.window_open ? { kind: 'good', text: `${who.customer?.name || 'They'} messaged you in the last 24 hours, so they get the order straight away, like a WhatsApp order${setup?.message === 'pay' ? ', with the Pay button' : ''}.` }
    : tpl?.status === 'APPROVED' ? { kind: 'info', text: 'They haven’t messaged you in the last 24 hours, so they get WhatsApp’s approved order message (about 1.6p, paid by your WhatsApp account).' }
    : tpl && ['REJECTED', 'PAUSED', 'DISABLED', 'MISSING', 'NOT_MADE'].includes(tpl.status) ? { kind: 'bad', text: `The order message isn’t usable (${tpl.text}), so the order goes once the customer messages you.` }
    : { kind: 'warn', text: setup?.template_problem && !tpl
        ? `Yanvio couldn’t add the order message to your WhatsApp account yet (${setup.template_problem}). The order is saved and sent as soon as it can be, or once the customer messages you.`
        : 'WhatsApp is still approving the order message. The order is saved now and sent by itself once approved (usually a few minutes), or as soon as the customer messages you.' };

  const place = async () => {
    if (!ready || busy) return;
    setBusy(true); setErr('');
    try {
      const r = await authFetch(`${api}/api/phone-orders`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: digits, name: name.trim(), address, items: lines.map(l => ({ product_id: l.id, qty: l.qty })) }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { setErr(d.error || 'The order wasn’t placed. Please try again.'); return; }
      setDone(d);
      onPlaced?.();
    } catch (e) {
      if (e.message !== 'unauthorized') setErr('Couldn’t reach Yanvio. Check your connection and try again.');
    } finally { setBusy(false); }
  };
  const again = () => {
    setDone(null); setPhone(''); setWho(null); setName(''); setAddress(''); setLines([]); setFind(''); setQuote(null); setErr('');
    touched.current = { name: false, address: false };
    setTimeout(() => firstRef.current?.focus(), 0);
  };

  const sentText = (d) => d.wa_status === 'sent' ? 'Sent to the customer on WhatsApp.'
    : d.wa_status === 'template' ? 'Sent to the customer as WhatsApp’s approved order message.'
    : d.wa_status === 'waiting' ? `Not sent yet. ${d.wa_error || ''}`
    : `Not sent: ${d.wa_error || 'WhatsApp didn’t take it.'} You can send it from the order with Send on WhatsApp.`;

  return (
    <div className="drawer" onClick={onClose}>
      <style>{CSS}</style>
      <div className="scrim" />
      <div className="pane no-pane" role="dialog" aria-modal="true" aria-labelledby="no-title" onClick={e => e.stopPropagation()}>
        <div className="no-head">
          <div style={{ minWidth: 0, flex: 1 }}>
            <div className="dsp" id="no-title" style={{ fontSize: 17, display: 'flex', alignItems: 'center', gap: 8 }}><Phone size={16} />New order</div>
            <div style={{ fontSize: 12.5, color: 'var(--muted)', marginTop: 3, lineHeight: 1.45 }}>
              For an order taken by phone. It works like a WhatsApp order: the same prices, delivery and VAT, and the customer gets it on WhatsApp.
            </div>
          </div>
          <button className="iconbtn" onClick={onClose} aria-label="Close"><X size={17} /></button>
        </div>

        {done ? (
          <div className="no-body">
            <div className="no-note good" role="status" style={{ fontSize: 14 }}>
              <Check size={18} style={{ flexShrink: 0, marginTop: 1 }} />
              <div><b>Order <span className="mono">{done.order_no}</span> placed · {gbp(done.total)}</b><br />{sentText(done)}</div>
            </div>
            {['waiting', 'failed'].includes(done.wa_status) && (
              <div className="no-note warn"><AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
                The order is on the Orders page either way, marked 📞 Phone. It can be prepared once it’s paid, like any order.</div>
            )}
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <button className="btn" onClick={again} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Plus size={15} />Another order</button>
              <button className="chip" onClick={onClose}>Done</button>
            </div>
          </div>
        ) : (
          <>
            <div className="no-body">
              {!setup && <div className="no-hint" style={{ display: 'flex', gap: 8, alignItems: 'center' }}><Loader size={14} className="spin" />Loading…</div>}
              {setup && !setup.available && <div className="no-note bad" role="alert"><AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />{setup.error}</div>}
              {setup?.available && !setup.channel && (
                <div className="no-note bad" role="alert"><AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />Connect your WhatsApp number first: phone orders are sent to the customer on WhatsApp.</div>
              )}

              <div>
                <label className="no-lbl" htmlFor="no-phone">Customer’s mobile number</label>
                <input id="no-phone" ref={firstRef} className="inp mono" type="tel" inputMode="tel" autoComplete="off" value={phone}
                  onChange={e => { setPhone(e.target.value); setErr(''); }} placeholder="07700 900123" style={{ marginTop: 6 }} />
                {digits ? <div className="no-hint ok">WhatsApp: {pretty(digits)}</div>
                  : phone.trim().length >= 6 ? <div className="no-hint bad">Not a mobile number yet. A number from abroad needs + and its country code.</div>
                  : <div className="no-hint">Their WhatsApp number: the order and its Pay button go there.</div>}
                {who?.customer && (
                  <div className="no-who">
                    <MessageCircle size={15} style={{ flexShrink: 0 }} />
                    <span><b style={{ color: 'var(--ink)' }}>{who.customer.name || 'A customer'}</b> · {who.customer.orders} order{who.customer.orders === 1 ? '' : 's'} before
                      {who.window_open ? ' · messaged you today' : ''}</span>
                  </div>
                )}
              </div>

              <div>
                <label className="no-lbl" htmlFor="no-name">Name {who?.customer ? <span style={{ textTransform: 'none', letterSpacing: 0, fontWeight: 500 }}>(optional)</span> : null}</label>
                <input id="no-name" className="inp" autoComplete="off" maxLength={60} value={name}
                  onChange={e => { touched.current.name = true; setName(e.target.value); }} placeholder="Customer’s name" style={{ marginTop: 6 }} />
              </div>

              <div>
                <span className="no-lbl">Items</span>
                {lines.length > 0 && (
                  <div className="no-pick" style={{ padding: '0 12px' }}>
                    {lines.map(l => {
                      const it = byId.get(l.id);
                      const q = quote?.lines.find(x => x.product_id === l.id);
                      const low = q && q.left !== null && q.left < l.qty;
                      return (
                        <div className="no-line" key={l.id}>
                          <div className="nm">{it?.name || 'Item'}
                            <div style={{ fontSize: 12, color: low ? 'var(--ember)' : 'var(--faint)' }}>
                              {gbp(it?.price)}{it?.unit ? ` · ${it.unit}` : ''}{low ? ` · only ${q.left} left` : ''}
                            </div>
                          </div>
                          <div className="no-step">
                            <button type="button" aria-label={`One fewer ${it?.name || ''}`} disabled={l.qty <= 1} onClick={() => setQty(l.id, Math.max(1, l.qty - 1))}><Minus size={14} /></button>
                            <input inputMode="numeric" aria-label={`How many ${it?.name || ''}`} value={l.qty}
                              onChange={e => { const v = e.target.value.replace(/\D/g, ''); setQty(l.id, v === '' ? 0 : Math.min(9999, Number(v))); }} />
                            <button type="button" aria-label={`One more ${it?.name || ''}`} disabled={l.qty >= 9999} onClick={() => setQty(l.id, l.qty + 1)}><Plus size={14} /></button>
                          </div>
                          <span className="mono" style={{ width: 72, textAlign: 'right', flexShrink: 0 }}>{gbp((it?.price || 0) * l.qty)}</span>
                          <button className="iconbtn" aria-label={`Remove ${it?.name || ''}`} onClick={() => remove(l.id)}><Trash2 size={14} /></button>
                        </div>
                      );
                    })}
                  </div>
                )}
                <div style={{ position: 'relative', marginTop: 8 }}>
                  <Search size={15} style={{ position: 'absolute', left: 12, top: 11, color: 'var(--faint)' }} />
                  <input className="inp" value={find} onChange={e => setFind(e.target.value)} aria-label="Find an item"
                    placeholder={items.length ? `Find an item (${items.length} on sale)` : 'No products yet: add them on the Products page'} style={{ paddingLeft: 34 }} />
                </div>
                {shown.length > 0 && (
                  <div className="no-pick">
                    {shown.map(i => {
                      const out = i.left === 0;
                      return (
                        <div className="no-pick-row" key={i.id}>
                          <span className="nm" title={i.name}>{i.name}</span>
                          <span className="mono" style={{ color: 'var(--muted)', fontSize: 12.5 }}>{gbp(i.price)}</span>
                          {i.left !== null && <span style={{ fontSize: 12, color: out ? 'var(--ember)' : 'var(--faint)', whiteSpace: 'nowrap' }}>{out ? 'Sold out' : `${i.left} left`}</span>}
                          <button className="chip" disabled={out} onClick={() => add(i.id)} aria-label={`Add ${i.name}`}><Plus size={13} />Add</button>
                        </div>
                      );
                    })}
                  </div>
                )}
                {find.trim() && !shown.length && <div className="no-hint">Nothing on sale matches “{find.trim()}”.</div>}
              </div>

              <div>
                <label className="no-lbl" htmlFor="no-addr">Delivery address</label>
                <textarea id="no-addr" className="inp" rows={3} maxLength={300} value={address}
                  onChange={e => { touched.current.address = true; setAddress(e.target.value); }}
                  placeholder={'12 High Street\nLondon E1 6AN'} style={{ marginTop: 6, resize: 'vertical', minHeight: 70, lineHeight: 1.45, fontFamily: 'inherit' }} />
                <div className="no-hint">House number, street and postcode, as WhatsApp asks for them.</div>
              </div>

              {quote && (
                <div className="no-sum" aria-live="polite">
                  <div className="r"><span>Items</span><span className="mono">{gbp(quote.subtotal)}</span></div>
                  {(quote.delivery > 0 || quote.free_delivery) && <div className="r"><span>Delivery</span><span className="mono">{quote.free_delivery ? 'FREE' : gbp(quote.delivery)}</span></div>}
                  {!quote.vat_included && quote.vat_lines.filter(l => l.vat > 0).map(l => <div className="r" key={l.rate}><span>VAT ({l.rate}%)</span><span className="mono">{gbp(l.vat)}</span></div>)}
                  <div className="t"><span>Total</span><span className="mono">{gbp(quote.total)}</span></div>
                  {quote.vat_included && quote.vat_lines.filter(l => l.vat > 0).map(l => <div className="r" key={'i' + l.rate} style={{ fontSize: 12 }}><span>Includes VAT ({l.rate}%)</span><span className="mono">{gbp(l.vat)}</span></div>)}
                </div>
              )}
              {quote && !quote.meets_minimum && <div className="no-note warn" role="alert">Your minimum order is {gbp(quote.min_order)}: add {gbp(quote.shortfall)} more.</div>}
              {short.length > 0 && <div className="no-note bad" role="alert">Not enough in stock: {short.map(l => `${l.name} (${l.left} left)`).join(', ')}.</div>}
              {quoteErr && <div className="no-note bad" role="alert">{quoteErr}</div>}
              {how && setup?.available && <div className={`no-note ${how.kind}`}>{how.text}</div>}
              {err && <div className="no-note bad" role="alert"><AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />{err}</div>}
            </div>
            <div className="no-foot">
              <button className="chip" onClick={onClose}>Cancel</button>
              <button className="btn" style={{ marginLeft: 'auto' }} onClick={place} disabled={!ready || busy}>
                {busy ? 'Placing…' : quote ? `Place order · ${gbp(quote.total)}` : 'Place order'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
