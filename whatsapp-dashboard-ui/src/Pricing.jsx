// src/Pricing.jsx — the website's Pricing page
// ─────────────────────────────────────────────────────────────
// Read live from the server (/public/plans): change a price, the free
// trial or what's included on the dashboard's Admin page and this page
// shows it within a minute, with no new upload.
// ─────────────────────────────────────────────────────────────
import { useEffect, useState } from 'react';

const pounds = (p) => { const n = (Number(p) || 0) / 100; return '£' + (Number.isInteger(n) ? String(n) : n.toFixed(2)); };
const withVat = (p, vat) => '£' + ((Number(p) || 0) * (1 + (Number(vat) || 0) / 100) / 100).toFixed(2);

const CSS = `
.sf .pr-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(280px,100%),1fr));gap:22px;margin-top:38px;align-items:stretch}
.sf .pr-card{background:#fff;border:1px solid var(--line);border-radius:20px;padding:28px 26px;display:flex;flex-direction:column;gap:18px;
  box-shadow:0 18px 44px rgba(20,72,58,.08)}
.sf .pr-card.one{max-width:560px}
.sf .pr-name{font-size:20px;font-weight:800;letter-spacing:-.02em}
.sf .pr-desc{font-size:14.5px;color:var(--ink-2);line-height:1.6;margin-top:6px}
.sf .pr-price{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap}
.sf .pr-price b{font-size:52px;line-height:1;font-weight:800;letter-spacing:-.04em;color:var(--green)}
.sf .pr-price span{font-size:15px;color:var(--ink-2);font-weight:600}
.sf .pr-vat{font-size:13px;color:var(--ink-faint);margin-top:6px}
.sf .pr-trial{display:inline-flex;align-items:center;gap:8px;background:var(--amber-soft);border:1px solid #F3E2C0;color:var(--green-ink);
  border-radius:999px;padding:6px 13px;font-size:13.5px;font-weight:700;width:max-content;max-width:100%}
.sf .pr-feat{list-style:none;padding:0;margin:0;display:grid;gap:10px}
.sf .pr-feat li{display:flex;gap:10px;align-items:flex-start;font-size:15px;color:var(--ink);line-height:1.5}
.sf .pr-feat li span{color:var(--green-2);font-weight:800;flex-shrink:0}
.sf .pr-cta{margin-top:auto}
.sf .pr-cta .bigbtn{margin-top:0;width:100%;text-align:center;border:none;cursor:pointer;font-family:inherit}
.sf .pr-cta small{display:block;text-align:center;font-size:13px;color:var(--ink-faint);margin-top:10px}
.sf .pr-wait{margin-top:38px;padding:22px;background:#fff;border:1px solid var(--line);border-radius:16px;font-size:15px;color:var(--ink-2);line-height:1.65;max-width:640px}
.sf .pr-skel{height:420px;max-width:560px;border-radius:20px;background:linear-gradient(90deg,#F1F3F1 25%,#F8F9F8 37%,#F1F3F1 63%);
  background-size:400% 100%;animation:prshim 1.4s ease infinite;margin-top:38px}
@keyframes prshim{0%{background-position:100% 50%}100%{background-position:0 50%}}
@media (max-width:640px){ .sf .pr-card{padding:24px 20px} .sf .pr-price b{font-size:44px} }
`;

export default function PricingPage({ api, go }) {
  const [d, setD] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    fetch(`${api}/public/plans`)
      .then(r => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then(j => { if (live) setD(j); })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [api]);

  const plans = d?.available ? d.plans || [] : [];
  const vat = d?.vat_rate ?? 20;
  const trial = d?.trial_days ?? 0;
  // the cheapest plan, for “Then £20 a month” (or “from £20” with several)
  const first = plans.reduce((a, p) => (!a || p.price_pence < a.price_pence ? p : a), null);

  return (
    <>
      <style>{CSS}</style>
      <section className="sec">
        <div className="kick">Pricing</div>
        <h2 className="dsp">{plans.length > 1 ? 'Simple plans. Everything included.' : 'One plan. Everything included.'}</h2>
        <p className="lead">
          {first
            ? <>{trial > 0 ? `Start with a ${trial}-day free trial: no card needed. ` : ''}Then {plans.length > 1 ? 'from ' : ''}{pounds(first.price_pence)} {first.interval === 'year' ? 'a year' : 'a month'} + VAT. Cancel any time.</>
            : 'Everything your shop needs to take orders on WhatsApp, for one monthly price.'}
        </p>

        {!d && !failed && <div className="pr-skel" aria-label="Loading prices" />}
        {(failed || (d && !plans.length)) && (
          <div className="pr-wait">
            Our prices are being updated. <button onClick={() => go('contact')}
              style={{ background: 'none', border: 'none', padding: 0, color: 'var(--green-2)', fontWeight: 700, cursor: 'pointer', font: 'inherit' }}>
              Contact us</button> and we’ll tell you everything.
          </div>
        )}

        {plans.length > 0 && (
          <div className="pr-grid">
            {plans.map(p => (
              <div className={`pr-card${plans.length === 1 ? ' one' : ''}`} key={p.code}>
                <div>
                  <div className="dsp pr-name">{p.name}</div>
                  {p.description && <div className="pr-desc">{p.description}</div>}
                </div>
                <div>
                  <div className="pr-price"><b className="dsp">{pounds(p.price_pence)}</b>{' '}<span>{p.interval === 'year' ? 'a year' : 'a month'} + VAT</span></div>
                  {vat > 0 && <div className="pr-vat">{withVat(p.price_pence, vat)} {p.interval === 'year' ? 'a year' : 'a month'} with {vat}% VAT</div>}
                </div>
                {trial > 0 && <div className="pr-trial">🎁 {trial}-day free trial · no card needed</div>}
                {p.features?.length > 0 && (
                  <ul className="pr-feat">{p.features.map(f => <li key={f}><span>✓</span>{f}</li>)}</ul>
                )}
                <div className="pr-cta">
                  <button className="bigbtn amber" onClick={() => go('signup')}>{trial > 0 ? 'Start your free trial' : 'Get started'}</button>
                  <small>Connect your WhatsApp in about ten minutes.</small>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="sec" style={{ paddingTop: 0 }}>
        <div className="kick">Good to know</div>
        <h2 className="dsp">Questions shops ask us</h2>
        <div className="inc">
          {[
            ['Do I need a card for the free trial?', trial > 0
              ? `No. Use everything for ${trial} days first. You only add a card when you choose a plan.`
              : 'You add a card when you choose a plan.'],
            ['What happens when the trial ends?', 'Choose a plan in your dashboard before it ends: it counts down the days for you. If you don’t, your WhatsApp ordering bot pauses until you do. Your customers’ messages still reach your WhatsApp Business app.'],
            ['Can I cancel?', 'Any time, from your dashboard. Your plan runs to the end of the period you’ve paid for.'],
            ['Is VAT included?', `Prices are shown before VAT. UK VAT${vat > 0 ? ` at ${vat}%` : ''} is added, and every payment comes with a VAT invoice.`],
            ['Do you take a cut of my sales?', 'No. Your customers pay into your own Stripe account and the money goes to your bank. Yanvio never holds it.'],
            ['Are there any other costs?', 'Stripe charges its usual card fees on your customers’ payments, in your own Stripe account. Any WhatsApp message charges are billed by Meta to your WhatsApp Business account.'],
          ].map(([h, p]) => (
            <div className="r" key={h}><h3 className="dsp"><span>✓</span>{h}</h3><p>{p}</p></div>
          ))}
        </div>
      </section>

      <section className="close">
        <h2 className="dsp">Ready when you are</h2>
        <p>Your customers message the number they already have. Yanvio does the rest.</p>
        <button className="bigbtn" onClick={() => go('signup')} style={{ border: 'none', cursor: 'pointer', fontFamily: 'inherit' }}>Connect your WhatsApp</button>
      </section>
    </>
  );
}
