// src/Landing.jsx — Yanvio public site · "High Street"
// ─────────────────────────────────────────────────────────────
// A shop front for shops. The green fascia and the striped awning
// run across the top of every page. The home page opens on the shop
// window, and behind the glass plays the one moment that sells this
// product: a customer texts, and a paid order lands on the
// merchant's screen (the Stage, unchanged from the previous build).
//
// Everything else on the home page explains what you just watched:
// one order from start to finish, the price on a till receipt (read
// live from /public/plans), who it's for, the questions shops ask,
// and the shutter going up. The inner pages (About / Services /
// Clients / Contact / Privacy) keep their words and take on the new
// look through the shared styles.
//
// Self-contained on purpose: App.jsx only needs to import this.
// ─────────────────────────────────────────────────────────────
import { useState, useEffect, useRef } from 'react';
import PricingPage from './Pricing';

const API = import.meta.env.VITE_API_URL || 'http://localhost:3000';

// The Meta-hosted Embedded Signup link. Kept in .env so the config id can
// change without touching source. If it's unset the signup page still
// renders, but points people at email rather than a dead button.
const SIGNUP_URL = import.meta.env.VITE_SIGNUP_URL || '';

const SITE_NAV = [
  ['home', 'Home'], ['about', 'About'], ['services', 'Services'], ['pricing', 'Pricing'],
  ['clients', 'Clients'], ['contact', 'Contact'],
];

/* ═══════════════════════════════════════════════════════════
   ADDRESSES — every page has its own: yanvio.com/about,
   yanvio.com/pricing, yanvio.com/login …
   Old links with a # (yanvio.com/#signup, and #connected that Meta
   sends people back to) still work: they open the page and the
   address is tidied to the new form. public/.htaccess makes the web
   server (Hostinger) serve the site for these addresses when they're
   typed in.
   ═══════════════════════════════════════════════════════════ */
const PAGES = ['about', 'services', 'pricing', 'clients', 'contact', 'privacy', 'terms',
  'signup', 'login', 'connected', 'connect-failed'];
const pathFor = (p) => (p === 'home' ? '/' : '/' + p);
function pageFromUrl() {
  const { pathname, hash } = window.location;
  const h = hash.replace(/^#/, '').toLowerCase();
  if (PAGES.includes(h)) return { page: h, tidy: true };
  const p = pathname.replace(/^\/+|\/+$/g, '').toLowerCase();
  if (!p || p === 'index.html') return { page: 'home', tidy: p !== '' };
  if (PAGES.includes(p)) return { page: p, tidy: pathname !== '/' + p };
  return { page: 'home', tidy: true };          // an address we don't have: the home page
}
// A real link (open in a new tab works, search engines follow it) that
// changes page without reloading.
function PageLink({ to, go, children, ...rest }) {
  return (
    <a href={pathFor(to)} {...rest} onClick={(e) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault(); go(to);
    }}>{children}</a>
  );
}
const MenuIcon = ({ open }) => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"
    strokeLinecap="round" aria-hidden="true">
    {open ? <path d="M6 6l12 12M18 6L6 18" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
  </svg>
);

const PRODUCTS = [
  ['Yanvio ChatFlow', 'Run your WhatsApp Business on autopilot — automate customer support, marketing, and sales.'],
  ['Yanvio Connect', 'Create automated workflows and seamlessly transfer data between applications.'],
  ['Yanvio Orders', 'An intelligent workflow that captures, confirms, and manages orders from WhatsApp.'],
];

function Mark({ size = 34, radius = 10 }) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <span style={{ width: size, height: size, borderRadius: radius, background: '#F0A830',
        color: '#0E3529', display: 'grid', placeItems: 'center', fontWeight: 800,
        fontSize: size * 0.5, flexShrink: 0 }}>Y</span>
    );
  }
  return (
    <img src="/yanvio-icon.png" alt="" width={size} height={size} onError={() => setFailed(true)}
      style={{ display: 'block', objectFit: 'contain', flexShrink: 0 }} />
  );
}

// The whole logo in the footer, its lettering in Yanvio green for the
// light background. Falls back to the icon and the name if the picture
// is missing.
function FootLogo() {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 11 }}>
        <Mark size={36} radius={10} />
        <span className="dsp" style={{ fontSize: 20, color: 'var(--ink)' }}>Yanvio</span>
      </div>
    );
  }
  return <img src="/yanvio-logo-light.png" alt="Yanvio" className="footlogo" onError={() => setFailed(true)} />;
}

const Err = ({ text }) => (
  <div style={{ marginTop: 12, background: '#FDECEC', color: '#C0392B', fontSize: 13,
    padding: '9px 12px', borderRadius: 9, lineHeight: 1.45 }}>{text}</div>
);

/* ═══════════════════════════════════════════════════════════
   PRICES — read live from the server, like the Pricing page
   Change the price or the free trial on the Admin page and the
   home page follows within a minute. Until the answer arrives,
   or if it never does, every line that needs a price says
   something that is still true.
   ═══════════════════════════════════════════════════════════ */
const pence = (p) => '£' + ((Number(p) || 0) / 100).toFixed(2);
const pounds = (p) => { const n = (Number(p) || 0) / 100; return '£' + (Number.isInteger(n) ? String(n) : n.toFixed(2)); };

function usePlans() {
  const [d, setD] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    fetch(`${API}/public/plans`)
      .then(r => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then(j => { if (live) setD(j); })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, []);
  const plans = d?.available ? d.plans || [] : [];
  // the cheapest plan: "£20 a month", or "from £20" when there are several
  const first = plans.reduce((a, p) => (!a || p.price_pence < a.price_pence ? p : a), null);
  return {
    ready: Boolean(d) || failed,
    first,
    many: plans.length > 1,
    vat: d?.vat_rate ?? 20,
    trial: first ? (d?.trial_days ?? 0) : 0,
  };
}

/* ═══════════════════════════════════════════════════════════
   REVEAL — sections arrive as you reach them
   One observer per element, disconnected after it fires. No
   library, no scroll listener, nothing running once it's done.
   ═══════════════════════════════════════════════════════════ */
function useReveal() {
  const ref = useRef(null);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === 'undefined') { setShown(true); return; }
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) { setShown(true); io.disconnect(); }
    }, { threshold: 0.12, rootMargin: '0px 0px -60px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return [ref, shown];
}

function Reveal({ children, delay = 0, as: Tag = 'div', ...rest }) {
  const [ref, shown] = useReveal();
  return (
    <Tag ref={ref} {...rest}
      style={{ ...(rest.style || {}), opacity: shown ? 1 : 0,
        transform: shown ? 'none' : 'translateY(22px)',
        transition: `opacity .7s cubic-bezier(.22,1,.36,1) ${delay}ms, transform .7s cubic-bezier(.22,1,.36,1) ${delay}ms` }}>
      {children}
    </Tag>
  );
}

/* ═══════════════════════════════════════════════════════════
   THE STAGE — the whole product in one looping scene
   Customer's phone on the left, merchant's screen on the right,
   the same ninety seconds playing out on both at once.
   Everything derives from one elapsed clock, so the two halves
   can never drift out of sync.
   ═══════════════════════════════════════════════════════════ */
const LOOP = 17500;

const BEATS = [
  { t: 500,   k: 'in',  text: 'Hi! Do you have paper cups?' },
  { t: 1700,  k: 'typing' },
  { t: 2600,  k: 'menu' },
  { t: 4300,  k: 'in',  text: 'Paper cups and the wooden cutlery please' },
  { t: 5500,  k: 'ask' },
  { t: 6800,  k: 'in',  text: '4' },
  { t: 7700,  k: 'basket' },
  { t: 9100,  k: 'in',  tap: 'Place order' },
  { t: 10100, k: 'paylink' },
  { t: 11800, k: 'in',  tap: 'Paid · £14.00' },
  { t: 13100, k: 'done' },
];

const MENU_ROWS = [
  ['Paper Cups (250ml)', '£1.00', 'pack of 50'],
  ['Wooden Cutlery Set', '£2.50', 'pack of 50'],
  ['Takeaway Boxes', '£3.20', 'pack of 10'],
];

function Bubble({ side, children, wide }) {
  return (
    <div className={`bub ${side}${wide ? ' wide' : ''}`}>{children}</div>
  );
}

function OrderStage() {
  const [el, setEl] = useState(0);
  const [live, setLive] = useState(false);
  const [reduced, setReduced] = useState(false);
  const hostRef = useRef(null);
  const scrollRef = useRef(null);

  useEffect(() => {
    try {
      const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
      setReduced(mq.matches);
      const h = () => setReduced(mq.matches);
      mq.addEventListener?.('change', h);
      return () => mq.removeEventListener?.('change', h);
    } catch { /* older browsers: motion stays on */ }
  }, []);

  // Only run while on screen — a loop nobody is watching is just
  // a flat battery.
  useEffect(() => {
    const node = hostRef.current;
    if (!node) return;
    if (typeof IntersectionObserver === 'undefined') { setLive(true); return; }
    const io = new IntersectionObserver(([e]) => setLive(e.isIntersecting), { threshold: 0.2 });
    io.observe(node);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!live || reduced) return;
    const t0 = performance.now();
    const id = setInterval(() => setEl((performance.now() - t0) % LOOP), 90);
    return () => clearInterval(id);
  }, [live, reduced]);

  // Reduced motion gets the finished scene rather than no scene.
  const now = reduced ? LOOP - 2000 : el;
  const at = (k) => BEATS.find(b => b.k === k)?.t ?? Infinity;
  const on = (k) => now >= at(k);

  const typing = now >= at('typing') && now < at('menu');
  const docketIn = now >= at('paylink') - 600;
  const docketPaid = now >= at('done') - 700;

  useEffect(() => {
    const s = scrollRef.current;
    if (s) s.scrollTop = s.scrollHeight;
  }, [now]);

  const msgs = BEATS.filter(b => b.t <= now);

  return (
    <div className="stage" ref={hostRef}>
      {/* ── the customer's phone ── */}
      <div className="phonewrap">
        <div className="phone">
          <div className="pnotch" />
          <div className="phd">
            <span className="pback">‹</span>
            <span className="pav"><Mark size={22} radius={11} /></span>
            <span>
              <b>Hamilton Supplies</b>
              <i>online</i>
            </span>
          </div>
          <div className="pbody" ref={scrollRef}>
            <div className="pday">TODAY</div>
            {msgs.map((b, i) => {
              if (b.k === 'in' && b.text) return <Bubble key={i} side="me">{b.text}</Bubble>;
              if (b.k === 'in' && b.tap) return <Bubble key={i} side="me"><span className="tapd">{b.tap}</span></Bubble>;
              if (b.k === 'menu') return (
                <Bubble key={i} side="them" wide>
                  <div className="mtitle">🛍️ Hamilton Supplies</div>
                  <div className="msub">Our price list</div>
                  <div className="mlist">
                    {MENU_ROWS.map(([n, p, u]) => (
                      <div className="mrow" key={n}>
                        <span>{n}<i>{u}</i></span><b>{p}</b>
                      </div>
                    ))}
                  </div>
                  <div className="mcta">View products</div>
                </Bubble>
              );
              if (b.k === 'ask') return (
                <Bubble key={i} side="them">
                  <b>Paper Cups (250ml)</b><br />£1.00 · pack of 50<br /><br />
                  How many would you like?
                </Bubble>
              );
              if (b.k === 'basket') return (
                <Bubble key={i} side="them" wide>
                  🧺 <b>Your basket</b>
                  <div className="rcpt">
                    <div><span>4 × Paper Cups</span><span>£4.00</span></div>
                    <div><span>4 × Wooden Cutlery</span><span>£10.00</span></div>
                    <div className="rl" />
                    <div className="rt"><span>TOTAL</span><span>£14.00</span></div>
                  </div>
                  <div className="mcta">Place order</div>
                </Bubble>
              );
              if (b.k === 'paylink') return (
                <Bubble key={i} side="them">
                  🧾 <b>Order WZ3-MVJ8EB</b><br />
                  <span style={{ opacity: .75 }}>Total £14.00</span><br /><br />
                  💳 Pay securely
                  <div className="paybtn">Pay £14.00</div>
                </Bubble>
              );
              if (b.k === 'done') return (
                <Bubble key={i} side="them">✅ Payment received. We'll have it ready shortly — thank you!</Bubble>
              );
              return null;
            })}
            {typing && (
              <Bubble side="them"><span className="dots"><i /><i /><i /></span></Bubble>
            )}
          </div>
        </div>
        <div className="plabel">Your customer's phone</div>
      </div>

      {/* ── the merchant's screen ── */}
      <div className="deskwrap">
        <div className="desk">
          <div className="dbar">
            <span className="dd r" /><span className="dd y" /><span className="dd g" />
            <span className="dtitle">Yanvio · Orders</span>
            <span className={`dlive${live ? ' on' : ''}`}>live</span>
          </div>

          <div className="dkpis">
            <div><i>Taken today</i><b>{docketPaid ? '£14.00' : '£0.00'}</b></div>
            <div><i>Needs action</i><b className={docketIn && !docketPaid ? 'hot' : ''}>{docketIn ? 1 : 0}</b></div>
            <div><i>All orders</i><b>{docketIn ? 1 : 0}</b></div>
          </div>

          <div className="dstack">
            {!docketIn && (
              <div className="dwait">
                <span className="pulse" />
                Waiting for the first order…
              </div>
            )}
            {docketIn && (
              <div className={`docket${docketPaid ? ' paid' : ''}`}>
                <span className="spine" />
                <div className="dhead">
                  <span className="dno">WZ3-MVJ8EB</span>
                  <span className={`dpill${docketPaid ? ' ok' : ''}`}>{docketPaid ? 'PAID' : 'AWAITING PAYMENT'}</span>
                </div>
                <div className="dcust">Sarah K · +44 7700 900123</div>
                <div className="dperf" />
                <div className="dli"><span>4 × Paper Cups (250ml)</span><span>£4.00</span></div>
                <div className="dli"><span>4 × Wooden Cutlery Set</span><span>£10.00</span></div>
                <div className="dtot"><span>Total</span><span>£14.00</span></div>
                {docketPaid && <div className="dact">Start preparing</div>}
              </div>
            )}
          </div>
        </div>
        <div className="plabel">Your screen, at the same moment</div>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════
   HOME — the High Street
   The shop window first, with the Stage playing behind the
   glass. Then one order from start to finish, the price on a
   till receipt, who it's for, the questions asked at the
   counter, the shutter going up, and the way in for shops that
   are already with us.
   ═══════════════════════════════════════════════════════════ */
const Arrow = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12h14" /><path d="m13 6 6 6-6 6" /></svg>
);

function HomeHero({ go, price }) {
  // Until the prices arrive, the line under the button says something
  // that is true either way.
  const note = price.trial > 0 ? `Free for ${price.trial} days · no card needed` : 'Set up in about ten minutes';
  return (
    <section className="hs-hero" id="top">
      <div className="hs-herotext">
        <p className="hs-kick">For shops whose customers already WhatsApp them</p>
        <h1 className="dsp">Your shop, open on WhatsApp.</h1>
        <p className="hs-sub">
          Customers message you, pick from your shelves and pay, day or night. You just pack and hand over.
        </p>
        <div className="hs-cta">
          <button className="hs-btn" onClick={() => go('signup')}>Open your WhatsApp shop <Arrow /></button>
          <span className="hs-note" key={note}>{note}</span>
        </div>
      </div>

      <div className="hs-shop">
        <div className="hs-sign" aria-hidden="true">
          <span className="hs-cord" />
          <span className="hs-board"><b>OPEN</b><small>ON WHATSAPP · 24/7</small></span>
        </div>
        <div className="hs-window" role="img"
          aria-label="A customer orders paper cups and wooden cutlery from Hamilton Supplies on WhatsApp and pays £14.00. At the same moment the order lands on the shop's Yanvio screen, first awaiting payment, then paid.">
          <OrderStage />
        </div>
        <div className="hs-sill" aria-hidden="true" />
      </div>
    </section>
  );
}

const STORY = [
  ['8:02 pm', 'Sam messages “menu”', 'chat'],
  ['8:03 pm', 'Taps, adds and pays in the chat', 'card'],
  ['8:03 pm', 'It lands on your screen, already paid', 'docket'],
  ['8:40 am', 'You pack it. One tap tells Sam.', 'bag'],
];

function StoryPic({ kind }) {
  if (kind === 'chat') return (
    <div className="hs-pic col" aria-hidden="true">
      <span className="hs-me">menu</span>
      <span className="hs-them">Swipe to browse, then tap <b>Add</b>.</span>
    </div>
  );
  if (kind === 'card') return (
    <div className="hs-pic" aria-hidden="true">
      <span className="hs-prod">Salmon bagel</span>
      <span className="hs-paypill">Pay £16.20</span>
    </div>
  );
  if (kind === 'docket') return (
    <div className="hs-pic col" aria-hidden="true">
      <span className="hs-new"><i />New order</span>
      <span className="hs-mini"><b>#2077 · Sam</b><span>Paid £16.20</span></span>
    </div>
  );
  return (
    <div className="hs-pic" aria-hidden="true">
      <svg width="64" height="64" viewBox="0 0 24 24" fill="none" stroke="#1D221F" strokeWidth="1.5"
        strokeLinecap="round" strokeLinejoin="round">
        <path d="M5 8h14l-1.2 11.2a2 2 0 0 1-2 1.8H8.2a2 2 0 0 1-2-1.8z" /><path d="M9 8V6.5a3 3 0 0 1 6 0V8" />
      </svg>
      <span className="hs-them">Your order is<br />on its way!</span>
    </div>
  );
}

function HomeStory() {
  return (
    <section className="hs-band" id="story">
      <div className="w">
        <div className="hs-story">
          <Reveal className="hs-head">
            <p className="hs-kick">How it works</p>
            <h2 className="dsp">One order, start to finish.</h2>
          </Reveal>
          <ol className="hs-steps">
            {STORY.map(([time, text, kind], i) => (
              <Reveal as="li" className="hs-step" key={text} delay={i * 90}>
                <span className="hs-time">{time}</span>
                <StoryPic kind={kind} />
                <p>{text}</p>
              </Reveal>
            ))}
          </ol>
        </div>
      </div>
    </section>
  );
}

const RECEIPT = [
  'ORDERS IN WHATSAPP', 'SWIPEABLE PRODUCT CARDS', 'BASKET + DELIVERY ADDRESS', 'PAY BUTTON (STRIPE)',
  'MONEY TO YOUR ACCOUNT', 'MIN. ORDER + DELIVERY FEE', 'VAT RECEIPTS', 'YOUR LOGO ON THE MENU', 'LIVE ORDERS SCREEN',
];

function HomeReceipt({ go, price }) {
  const { first, many, vat, trial, ready } = price;
  const yearly = first?.interval === 'year';
  const lead = `${first ? (many ? 'Simple plans' : yearly ? 'One yearly price' : 'One monthly price') : 'One simple price'}. No commission, no setup fee, cancel any time.`;
  return (
    <section className="hs-receipt" id="receipt">
      <Reveal className="hs-rtext">
        <p className="hs-kick">Pricing</p>
        <h2 className="dsp">Everything’s on the receipt.</h2>
        <p className="hs-sub">{lead}</p>
        <div className="hs-rbtns">
          <button className="hs-btn" onClick={() => go('signup')}>{trial > 0 ? `Start free for ${trial} days` : 'Get started'}</button>
          <button className="hs-link" onClick={() => go('pricing')}>See the Pricing page</button>
        </div>
      </Reveal>
      <Reveal className="hs-rwrap" delay={120}>
        <div className="hs-till">
          <div className="hs-tear top" aria-hidden="true" />
          <div className="hs-paper">
            <div className="hs-rhead"><b>YANVIO</b><span>WHATSAPP ORDERING FOR SHOPS</span><span>MILTON KEYNES · UK</span></div>
            <div className="hs-rule" />
            {RECEIPT.map(t => <div className="hs-row" key={t}><span>{t}</span><span>✓</span></div>)}
            <div className="hs-rule" />
            <div className="hs-row"><span>COMMISSION ON SALES</span><span>£0.00</span></div>
            <div className="hs-row"><span>SETUP FEE</span><span>£0.00</span></div>
            <div className="hs-rule" />
            {first ? (
              <>
                <div className="hs-row big"><span>{many ? 'PLANS FROM' : yearly ? 'YEARLY' : 'MONTHLY'}</span><span>{pence(first.price_pence)}</span></div>
                {vat > 0 && <div className="hs-row"><span>VAT {vat}%</span><span>{pence(first.price_pence * vat / 100)}</span></div>}
                {trial > 0 && <div className="hs-row hi"><span>FIRST {trial} DAYS</span><span>FREE</span></div>}
              </>
            ) : ready ? (
              <div className="hs-row big"><span>PRICE</span><span>ASK US</span></div>
            ) : (
              <div className="hs-wait" role="status" aria-label="Loading the price" />
            )}
            <div className="hs-rule" />
            <div className="hs-rfoot">
              {trial > 0 && <span>NO CARD NEEDED TO START</span>}
              <span>CANCEL ANY TIME</span>
            </div>
            <div className="hs-barcode" aria-hidden="true" />
            <div className="hs-rfoot"><span>THANK YOU FOR SHOPPING LOCAL</span></div>
          </div>
          <div className="hs-tear bottom" aria-hidden="true" />
        </div>
      </Reveal>
    </section>
  );
}

// What's in each shop window: (width, height, corners, colour)
const g = (w, h, r, c, k) => <span key={k} style={{ width: w, height: h, borderRadius: r, background: c }} />;
const SHOPFRONTS = [
  ['Bakery', '#B5522B', 'right', [g(26, 16, '12px 12px 4px 4px', '#C98B4A', 1), g(26, 16, '12px 12px 4px 4px', '#B9783A', 2)]],
  ['Butcher', '#7A1E3A', 'left', [g(18, 24, 9, '#C8505F', 1), g(18, 24, 9, '#B03E4E', 2), g(18, 24, 9, '#C8505F', 3)]],
  ['Corner shop', '#4F6B2C', 'right', [g(16, 22, 4, '#E0A33C', 1), g(16, 30, 4, '#3E7CB0', 2), g(16, 18, 4, '#C45B3B', 3)]],
  ['Wholesaler', '#1F4E79', 'left', [g(24, 20, 3, '#C7A36B', 1),
    <span key={2} className="hs-pile">{g(24, 14, 3, '#B98F57', 'a')}{g(24, 20, 3, '#C7A36B', 'b')}</span>,
    g(24, 20, 3, '#B98F57', 3)]],
  ['Farm shop', '#5E4A2E', 'right', [g(20, 20, '50%', '#D9542F', 1), g(20, 20, '50%', '#E39A2D', 2), g(20, 20, '50%', '#6E9A3A', 3)]],
];

function HomeShops() {
  return (
    <section className="hs-band" id="shops">
      <div className="w">
        <div className="hs-shops">
          <Reveal className="hs-head">
            <p className="hs-kick">Who it’s for</p>
            <h2 className="dsp">Made for the high street.</h2>
          </Reveal>
          <div className="hs-fronts">
            {SHOPFRONTS.map(([name, c, door, goods], i) => (
              <Reveal className="hs-front" key={name} delay={i * 70} style={{ '--c': c }}>
                <div className="hs-fname">{name}</div>
                <div className="hs-fstripes" aria-hidden="true" />
                <div className="hs-fscallop" aria-hidden="true" />
                <div className={`hs-fbody ${door}`} aria-hidden="true">
                  {door === 'left' && <span className="hs-door"><i /></span>}
                  <span className="hs-fwin">{goods}</span>
                  {door === 'right' && <span className="hs-door"><i /></span>}
                </div>
                <div className="hs-fstep" aria-hidden="true" />
              </Reveal>
            ))}
          </div>
          <p className="hs-anyone">…and anyone whose customers already WhatsApp them.</p>
        </div>
      </div>
    </section>
  );
}

function HomeCounter({ go, price }) {
  const { first, many, trial } = price;
  const cost = first
    ? `${many ? 'From ' : ''}${pounds(first.price_pence)} ${first.interval === 'year' ? 'a year' : 'a month'} + VAT${trial > 0 ? ` after a ${trial}-day free trial` : ''}. No commission, ever.`
    : 'One simple price, and no commission, ever. The Pricing page has today’s price.';
  const qa = [
    ['Do my customers need an app?', 'No. They order in WhatsApp, the app they already have.'],
    ['Do I keep my number?', 'Yes. Yanvio works alongside your WhatsApp Business app, and you can still reply yourself.'],
    ['Who holds the money?', 'You do. Payments go into your own Stripe account, then your bank.'],
    ['What does it cost?', cost],
  ];
  return (
    <section className="hs-counter" id="counter">
      <Reveal><h2 className="dsp">Questions at the counter</h2></Reveal>
      <div className="hs-qa">
        {qa.map(([q, a]) => (
          <div className="hs-q" key={q}><h3 className="dsp">{q}</h3><p>{a}</p></div>
        ))}
      </div>
      <div><button className="hs-link" onClick={() => go('pricing')}>More answers on the Pricing page</button></div>
    </section>
  );
}

function HomeShutter({ go }) {
  return (
    <section className="hs-shutter" id="open">
      <div className="w">
        <Reveal className="hs-shutin">
          <h2 className="dsp">Lift the shutter on your WhatsApp shop.</h2>
          <p>About ten minutes to set up. Nothing changes on your phone.</p>
          <div className="hs-shutbtns">
            <button className="hs-btn amber" onClick={() => go('signup')}>Open your WhatsApp shop</button>
            <button className="hs-link light" onClick={() => go('contact')}>Talk to us first</button>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

function HomePage({ go, price }) {
  return (
    <>
      <div className="w"><HomeHero go={go} price={price} /></div>
      <HomeStory />
      <div className="w"><HomeReceipt go={go} price={price} /></div>
      <HomeShops />
      <div className="w"><HomeCounter go={go} price={price} /></div>
      <HomeShutter go={go} />
    </>
  );
}

/* ═══════════════════════════════════════════════════════════
   LOG IN — its own page (yanvio.com/login), the box at the top.
   "Log in" sits in the top bar of every page, phones included.
   ═══════════════════════════════════════════════════════════ */
function LoginPage({ go, onLogin }) {
  return (
    <section className="hs-loginpage">
      <div className="logincard"><LoginCard onLogin={onLogin} /></div>
      <div className="hs-loginside">
        <p className="hs-sub">
          Sign in with the WhatsApp number you registered. We'll text you a six-digit code —
          no password to forget, nothing to reset at six in the morning.
        </p>
        <div className="hs-newhere">
          <b className="dsp">New to Yanvio?</b>
          <span>Open your WhatsApp shop in about ten minutes.</span>
          <PageLink to="signup" go={go} className="hs-link">Open your shop</PageLink>
        </div>
      </div>
    </section>
  );
}

/* ═══════════════════════════════════════════════════════════
   INNER PAGES — carried over unchanged
   ═══════════════════════════════════════════════════════════ */

function AboutPage({ go }) {
  return (
    <>
      <section className="sec">
        <div className="kick">Who we are</div>
        <h2 className="dsp">We go beyond</h2>
        <div className="split">
          <div>
            <p>In a world where software abounds, we don't merely build tools; we meticulously craft profound relationships with our clients.</p>
            <p>Our complete approach carefully studies your goals. This allows us to deliver results that not only meet, but also go beyond your expectations.</p>
          </div>
          <div>
            <h3 className="dsp" style={{ fontSize: 22, marginBottom: 12 }}>Digital lovers</h3>
            <p>Passionate about innovation, we thrive on using the latest tools and technologies to create solutions that inspire and connect with your audience.</p>
            <p>Our team constantly explores new ideas to keep your business ahead of the curve. Creativity is at the heart of everything we do.</p>
          </div>
        </div>
      </section>

      <section className="sec" style={{ paddingTop: 0 }}>
        <div className="kick">How we work</div>
        <h2 className="dsp">Four things we hold to</h2>
        <div className="vals">
          {[
            ['We stop at nothing', 'Our dedication knows no bounds. We tackle every challenge head-on, turning obstacles into opportunities.'],
            ['We love to explore', 'Curiosity drives us to innovate. We’re always looking for new ideas and better ways to serve your needs.'],
            ['We take it step-by-step', 'Success is a journey. We break down complex goals into manageable steps to ensure lasting results.'],
            ['We keep it simple', 'Simplicity is the key to clarity. We focus on what matters most to create impactful, streamlined solutions.'],
          ].map(([h, p]) => (
            <div className="val" key={h}><h4 className="dsp">{h}</h4><p>{p}</p></div>
          ))}
        </div>
      </section>

      <div className="band" style={{ borderRadius: 18 }}>
        <div style={{ padding: '0 28px' }}>
          <div style={{ fontSize: 12, fontWeight: 800, letterSpacing: '.14em', textTransform: 'uppercase', color: 'var(--amber)' }}>
            Your dream. Our mission.
          </div>
          <h2 className="dsp" style={{ color: '#fff', fontSize: 'clamp(24px,3.2vw,33px)', margin: '12px 0 0', fontWeight: 800 }}>
            We believe in hard work and dedication
          </h2>
          <p>Your success is our mission. Every project we take on is driven by a commitment to excellence and a focus on achieving your goals.</p>
          <p style={{ marginTop: 10 }}>We pride ourselves on delivering exceptional results through collaboration, creativity, and perseverance.</p>
        </div>
      </div>

      <section className="close">
        <h2 className="dsp">Do you want to grow your business?</h2>
        <p>We can do it together.</p>
        <button className="bigbtn" onClick={() => go('contact')}>Contact us</button>
      </section>
    </>
  );
}

function ServicesPage({ go }) {
  return (
    <>
      <section className="sec">
        <div className="kick">A step-by-step roadmap to success</div>
        <h2 className="dsp">One place for WhatsApp automation</h2>
        <p className="lead">Partner with us for tailored workflows, practical automation, and measurable results. We guide you every step of the way to help your business thrive.</p>
        <div className="three">
          {PRODUCTS.map(([h, p], i) => (
            <div className="c" key={h}>
              <div className="n">{i + 1}</div>
              <h3 className="dsp">{h}</h3><p>{p}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="sec" style={{ paddingTop: 0 }}>
        <div className="kick">What's included</div>
        <h2 className="dsp">Everything you need. Nothing you don't.</h2>
        <div className="inc">
          {[
            ['Answers on your own number', 'Price list, sizes, quantities, basket and confirmation — all inside the chat your customers already use.'],
            ['Every order on one screen', 'Works on the shop tablet, the office laptop, or your phone behind the counter.'],
            ['Money lands with you', 'Connect your own payment account. Payments settle straight to your bank. Yanvio never holds it.'],
            ['A price list you control', 'Add items, add sizes, change prices, hide what has sold out — it updates in the chat instantly.'],
          ].map(([h, p]) => (
            <div className="r" key={h}><h3 className="dsp"><span>✓</span>{h}</h3><p>{p}</p></div>
          ))}
        </div>
      </section>

      {/* Chatbots the team builds for other businesses */}
      <div className="band" id="chatbots" style={{ borderRadius: 18 }}>
        <div style={{ padding: '0 28px' }}>
          <div style={{ fontSize: 12, fontWeight: 800, letterSpacing: '.14em', textTransform: 'uppercase', color: 'var(--amber)' }}>
            Chatbots, made for you
          </div>
          <h2 className="dsp" style={{ color: '#fff', fontSize: 'clamp(24px,3.2vw,33px)', margin: '12px 0 0', fontWeight: 800 }}>
            We also build chatbots for businesses
          </h2>
          <p>Not every business takes orders. Our team designs and builds a chatbot around the way yours works, on WhatsApp, so customers get answers at any time of day and your team steps in when a person is needed.</p>
          <div className="botlist">
            {[
              ['Answers questions, day and night', 'Opening hours, prices, delivery areas, what’s in stock: the questions your team is asked all day.'],
              ['Takes bookings and enquiries', 'Appointments, quotes and call-backs, taken in the chat and sent straight to you.'],
              ['Keeps customers in the loop', 'Confirmations, reminders and updates, sent the moment something changes.'],
              ['Hands over to your team', 'One tap passes the chat to a person, with the whole conversation in front of them.'],
            ].map(([h, p]) => (
              <div key={h}><h3 className="dsp"><span>✓</span>{h}</h3><p>{p}</p></div>
            ))}
          </div>
          <button className="bigbtn amber" onClick={() => go('contact')}>Tell us what you need</button>
        </div>
      </div>

      <section className="sec">
        <div className="kick">Rise to the top</div>
        <h2 className="dsp">Increase sales</h2>
        <div className="vals">
          {[
            ['Increase sales', 'Boost your business with proven workflows designed to capture every order, reduce mistakes, and get you paid faster.'],
            ['Count on us', 'We’re your dedicated partner in success, offering expertise and personalised support every step of the way.'],
            ['Best practices', 'Innovation thrives on persistence. Let’s work together to refine your approach and achieve exceptional results.'],
            ['Built for SMEs', 'Simple and scalable. Everything is designed around how small businesses actually work, not how software wishes they did.'],
          ].map(([h, p]) => (
            <div className="val" key={h}><h4 className="dsp">{h}</h4><p>{p}</p></div>
          ))}
        </div>
      </section>

      <section className="close">
        <h2 className="dsp">We strive to make our clients happy</h2>
        <p>So, let's be happy together.</p>
        <button className="bigbtn" onClick={() => go('clients')}>Meet our clients</button>
      </section>
    </>
  );
}

function ClientsPage({ go }) {
  return (
    <>
      <section className="sec">
        <div className="kick">Service with a smile</div>
        <h2 className="dsp">Built on trust and collaboration</h2>
        <p className="lead">We're proud to work with innovative partners who share our commitment to excellence. Together, we create solutions that make an impact.</p>
      </section>

      <section className="sec" style={{ paddingTop: 0 }}>
        <div className="kick">Who it's for</div>
        <h2 className="dsp">Made for businesses that already run on WhatsApp</h2>
        <div className="tags" style={{ marginTop: 24 }}>
          {['Corner shops', 'Wholesalers', 'Catering suppliers', 'Bakeries', 'Butchers',
            'Party & event supplies', 'Farm shops', 'Garden centres'].map(t => (
            <span key={t} style={{ background: 'var(--amber-soft)', color: 'var(--green)', border: '1px solid #F3E2C0' }}>{t}</span>
          ))}
        </div>
      </section>

      <div className="band" style={{ borderRadius: 18 }}>
        <div style={{ padding: '0 28px' }}>
          <div style={{ fontSize: 12, fontWeight: 800, letterSpacing: '.14em', textTransform: 'uppercase', color: 'var(--amber)' }}>
            Tailor-made automation
          </div>
          <h2 className="dsp" style={{ color: '#fff', fontSize: 'clamp(24px,3.2vw,33px)', margin: '12px 0 0', fontWeight: 800 }}>
            Let's grow your business together
          </h2>
          <p>We believe in building partnerships that empower businesses to grow and thrive. Let's work together to craft innovative solutions tailored to your unique goals.</p>
          <p style={{ marginTop: 10 }}>Our dedicated team is ready to bring your vision to life, combining strategy, creativity, and cutting-edge technology to drive meaningful results.</p>
        </div>
      </div>

      <section className="close">
        <h2 className="dsp">Take a minute to get to know us</h2>
        <p>The people behind Yanvio.</p>
        <button className="bigbtn" onClick={() => go('about')}>About us</button>
      </section>
    </>
  );
}

function PrivacyPage() {
  const S = ({ n, title, children }) => (
    <section style={{ marginBottom: 30 }}>
      <h2 className="dsp" style={{ fontSize: 19, margin: '0 0 10px', letterSpacing: '-.02em' }}>
        <span style={{ color: 'var(--green-2)', marginRight: 9 }}>{n}.</span>{title}
      </h2>
      <div style={{ fontSize: 14.5, color: 'var(--ink-2)', lineHeight: 1.72 }}>{children}</div>
    </section>
  );
  const Row = ({ a, b }) => (
    <tr>
      <td style={{ padding: '9px 14px 9px 0', verticalAlign: 'top', fontWeight: 600, color: 'var(--ink)', width: 190 }}>{a}</td>
      <td style={{ padding: '9px 0', verticalAlign: 'top' }}>{b}</td>
    </tr>
  );
  return (
    <section className="sec" style={{ maxWidth: 780 }}>
      <div style={{ background: 'var(--amber-soft)', border: '1px solid #F3E2C0', borderRadius: 12,
        padding: '13px 16px', fontSize: 13.5, color: 'var(--ink-2)', lineHeight: 1.6, marginBottom: 30 }}>
        <b style={{ color: 'var(--ink)' }}>Last updated:</b> 10 December 2026 &nbsp;·&nbsp;
        <b style={{ color: 'var(--ink)' }}>Data controller:</b> YANVIO LTD, company number 17382620
      </div>

      <S n="1" title="Who we are">
        Yanvio is a service operated by <b>YANVIO LTD</b>, a company registered in England and
        Wales under company number <span className="mono">17382620</span>, with its registered
        office at 6 Winstanley Lane, Milton Keynes, MK5 7BT, United Kingdom.
        <br /><br />
        Yanvio lets businesses (“merchants”) take customer orders through WhatsApp and manage
        those orders on a dashboard. You can contact us at any time about this policy at{' '}
        <a href="mailto:info@yanvio.com" style={{ color: 'var(--green-2)', fontWeight: 600 }}>info@yanvio.com</a>.
      </S>

      <S n="2" title="Our role: controller and processor">
        Our role under UK GDPR depends on whose data it is.
        <br /><br />
        <b>We are the data controller</b> for information about merchants — the businesses who hold
        a Yanvio account. We decide how that information is used to provide and bill for the service.
        <br /><br />
        <b>We are a data processor</b> for information about a merchant’s own customers — the people
        who message that merchant on WhatsApp. The merchant is the controller of that data and
        decides why it is collected; we process it on their instructions in order to run the
        ordering service on their behalf.
      </S>

      <S n="3" title="What we collect">
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14.5 }}>
          <tbody>
            <Row a="Merchant account" b="Business name, the WhatsApp number used to sign in, and your WhatsApp Business account identifiers." />
            <Row a="Product catalogue" b="The items, options, prices and photographs you choose to list." />
            <Row a="Payment connection" b="Your payment provider’s API credentials, held encrypted. We never see or store your customers’ card details — those go directly to Stripe." />
            <Row a="Customer contact" b="The customer’s WhatsApp number and the profile name WhatsApp provides." />
            <Row a="Messages" b="The content of messages exchanged between a customer and the merchant’s WhatsApp number, so the merchant can see the conversation." />
            <Row a="Orders" b="Items ordered, quantities, totals, payment status and order history." />
            <Row a="Website enquiries" b="The name, phone number, email address and message you send us through our Contact page." />
            <Row a="Technical" b="Server logs, IP addresses and timestamps, kept for security and troubleshooting." />
          </tbody>
        </table>
        <br />
        We do not knowingly collect special category data, and we ask that you do not send it
        through Yanvio.
      </S>

      <S n="4" title="Why we use it, and our lawful basis">
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14.5 }}>
          <tbody>
            <Row a="Providing the service" b="Performance of a contract — we cannot deliver orders or take payments without this data." />
            <Row a="Sending order updates" b="Performance of a contract, and the merchant’s own lawful basis for contacting their customer." />
            <Row a="Merchant sign-in codes" b="Performance of a contract, and our legitimate interest in keeping accounts secure." />
            <Row a="Answering enquiries" b="Our legitimate interest in replying to people who contact us, and steps you ask us to take before you sign up." />
            <Row a="Security, fraud prevention, troubleshooting" b="Our legitimate interests in operating a safe and reliable service." />
            <Row a="Legal and accounting records" b="Compliance with a legal obligation." />
          </tbody>
        </table>
      </S>

      <S n="5" title="Who we share it with">
        We do not sell personal data and we never share it for advertising. We use a small number
        of service providers who process data on our behalf:
        <br /><br />
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14.5 }}>
          <tbody>
            <Row a="Meta Platforms" b="Delivers WhatsApp messages between customers and merchants." />
            <Row a="Stripe" b="Processes payments. Card details are handled by Stripe, never by us." />
            <Row a="Render" b="Hosts the application servers." />
            <Row a="Aiven" b="Hosts the database." />
            <Row a="Cloudinary" b="Stores product photographs uploaded by merchants." />
            <Row a="Hostinger" b="Hosts our website and our email inbox." />
            <Row a="Resend" b="Delivers the messages you send through our Contact page to our inbox." />
          </tbody>
        </table>
        <br />
        We may also disclose information where we are legally required to do so.
      </S>

      <S n="6" title="Where your data is held">
        We host data within the United Kingdom and the European Economic Area. Where a provider
        processes data outside the UK, we rely on UK adequacy regulations or on standard
        contractual clauses approved for use in the UK, so that your information keeps an
        equivalent level of protection.
      </S>

      <S n="7" title="How long we keep it">
        We keep merchant account records for as long as the account is open, and for up to six
        years afterwards where we need them for tax and accounting purposes. Messages and order
        records are kept while the merchant’s account is active, and are deleted when the merchant
        deletes them or closes their account. Messages sent through our Contact page are kept for up
        to two years, then deleted. Server logs are kept for a short period for security
        purposes. A merchant may ask us to delete their data at any time.
      </S>

      <S n="8" title="Keeping it secure">
        Connections are encrypted in transit using TLS. Payment credentials are encrypted at rest
        using AES-256-GCM. Access to merchant data is restricted so that each merchant can only
        reach their own records, and administrative access is limited to those who need it.
        No system is perfectly secure, but we take these obligations seriously and will notify you
        and the ICO of a qualifying breach as the law requires.
      </S>

      <S n="9" title="Your rights">
        Under UK data protection law you have the right to access your data, to have inaccurate
        data corrected, to have data erased, to restrict or object to processing, and to receive
        your data in a portable format.
        <br /><br />
        To exercise any of these, email{' '}
        <a href="mailto:info@yanvio.com" style={{ color: 'var(--green-2)', fontWeight: 600 }}>info@yanvio.com</a>.
        We will respond within one month.
        <br /><br />
        If you are a customer of a business that uses Yanvio, please contact that business first,
        as they control your data. If they direct you to us, we will help.
        <br /><br />
        You also have the right to complain to the Information Commissioner’s Office at{' '}
        <a href="https://ico.org.uk" target="_blank" rel="noopener noreferrer"
          style={{ color: 'var(--green-2)', fontWeight: 600 }}>ico.org.uk</a>.
      </S>

      <S n="10" title="Cookies and similar technologies">
        Yanvio does not use advertising or tracking cookies. We store a small amount of information
        in your browser so that you stay signed in to the dashboard and so that your light or dark
        theme choice is remembered. These are necessary for the service to work.
      </S>

      <S n="11" title="Changes to this policy">
        We may update this policy as the service develops. The date at the top shows when it last
        changed, and we will tell merchants directly about any significant change.
      </S>

      <div style={{ borderTop: '1px solid var(--line)', paddingTop: 20, fontSize: 13.5, color: 'var(--ink-faint)', lineHeight: 1.7 }}>
        YANVIO LTD · Company number 17382620 · 6 Winstanley Lane, Milton Keynes, MK5 7BT,
        United Kingdom · <a href="mailto:info@yanvio.com" style={{ color: 'var(--green-2)' }}>info@yanvio.com</a>
      </div>
    </section>
  );
}

// The Contact page. Send posts the message to Yanvio's server, which
// keeps it and emails it to the team (contact.ts); the visitor's own
// email app isn't needed. A hidden field and the time spent on the page
// keep robots out.
const CONTACT_FIELDS = ['name', 'phone', 'email', 'message'];
const TEAM_EMAIL = 'info@yanvio.com';
function ContactPage({ go }) {
  const empty = { name: '', phone: '', email: '', message: '', company_website: '' };
  const [f, setF] = useState(empty);
  const [errs, setErrs] = useState({});
  const [state, setState] = useState({ step: 'form', error: '' }); // form · sending · sent
  const opened = useRef(Date.now());
  const refs = { name: useRef(null), phone: useRef(null), email: useRef(null), message: useRef(null) };
  const sentRef = useRef(null);
  // the thank-you takes the focus, so screen readers read it and phones show it
  useEffect(() => { if (state.step === 'sent') sentRef.current?.focus(); }, [state.step]);
  const set = (k) => (e) => {
    const v = e.target.value;
    setF(x => ({ ...x, [k]: v }));
    // an email or a phone number: typing either clears that message
    if (errs[k] || ((k === 'email' || k === 'phone') && (errs.email || errs.phone))) {
      setErrs(x => ({ ...x, [k]: '', ...(k === 'email' || k === 'phone' ? { email: '', phone: '' } : {}) }));
    }
  };
  const check = () => {
    const e = {};
    const email = f.email.trim(), phone = f.phone.trim();
    if (!f.name.trim()) e.name = 'Please tell us your name.';
    if (phone && (!/^[+()\d\s.-]+$/.test(phone) || phone.replace(/\D/g, '').length < 7 || phone.replace(/\D/g, '').length > 15)) e.phone = 'That phone number doesn’t look right.';
    if (email && !/^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[A-Za-z]{2,}$/.test(email)) e.email = 'That email address doesn’t look right.';
    if (!email && !phone) e.email = 'Please give an email address or a phone number, so we can reply.';
    if (f.message.trim().length < 2) e.message = 'Please write a few words about what you need.';
    return e;
  };
  const send = async (ev) => {
    ev.preventDefault();
    if (state.step === 'sending') return;
    const e = check();
    setErrs(e);
    const first = CONTACT_FIELDS.find(k => e[k]);
    if (first) { refs[first].current?.focus(); return; }
    setState({ step: 'sending', error: '' });
    try {
      const r = await fetch(`${API}/public/contact`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...f, page: 'contact', t: Date.now() - opened.current }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        if (d.field && refs[d.field]) {
          setErrs({ [d.field]: d.error });
          setState({ step: 'form', error: '' });
          refs[d.field].current?.focus();
          return;
        }
        setState({ step: 'form', error: d.error || 'Sorry, we couldn’t send your message just now. Please try again in a few minutes.' });
        return;
      }
      setState({ step: 'sent', error: '', first: f.name.trim().split(/\s+/)[0] });
    } catch {
      setState({ step: 'form', error: 'We couldn’t reach Yanvio just now. Please check your connection and try again.' });
    }
  };
  const again = () => { setF(empty); setErrs({}); opened.current = Date.now(); setState({ step: 'form', error: '' }); };
  const field = (k) => ({
    id: `c-${k}`, ref: refs[k], value: f[k], onChange: set(k),
    'aria-invalid': errs[k] ? 'true' : undefined,
    'aria-describedby': [errs[k] && `c-${k}-err`, (k === 'phone' || k === 'email') && 'c-reach'].filter(Boolean).join(' ') || undefined,
  });
  const err = (k) => errs[k] ? <div className="ferr" id={`c-${k}-err`}>{errs[k]}</div> : null;
  const sending = state.step === 'sending';
  return (
    <>
      <section className="sec">
        <div className="split">
          {state.step === 'sent' ? (
            <div className="cform csent" role="status" tabIndex={-1} ref={sentRef}>
              <div className="tick" aria-hidden="true">✓</div>
              <h2 className="dsp">Thanks{state.first ? `, ${state.first}` : ''}. We’ve got your message.</h2>
              <p>The Yanvio team will get back to you as soon as we can, during our business hours (Monday to Friday, 9am to 6pm).</p>
              <button type="button" className="btn ghost" onClick={again}>Send another message</button>
            </div>
          ) : (
          <form className="cform" onSubmit={send} noValidate aria-label="Send us a message">
            <label htmlFor="c-name">Name</label>
            <input className="inp" {...field('name')} placeholder="Your name" autoComplete="name" maxLength={80} required />
            {err('name')}
            <label htmlFor="c-phone">Phone</label>
            <input className="inp" {...field('phone')} type="tel" placeholder="Your number" autoComplete="tel" maxLength={30} />
            {err('phone')}
            <label htmlFor="c-email">Email</label>
            <input className="inp" {...field('email')} type="email" placeholder="you@business.co.uk" autoComplete="email" maxLength={160} />
            {err('email')}
            <div className="fhint" id="c-reach">A phone number or an email is enough: whichever suits you.</div>
            <label htmlFor="c-message">Message</label>
            <textarea {...field('message')} placeholder="Tell us about your shop and how we can help" maxLength={4000} required />
            {err('message')}
            {/* for robots only: people never see or fill this in */}
            <div className="hp" aria-hidden="true">
              <label htmlFor="c-hp">Leave this empty</label>
              <input id="c-hp" tabIndex={-1} autoComplete="off" value={f.company_website} onChange={set('company_website')} />
            </div>
            {state.error && (
              <div className="cerr" role="alert">
                {state.error.includes(TEAM_EMAIL)
                  ? state.error.split(TEAM_EMAIL).flatMap((t, i) => (i ? [<a key={i} href={`mailto:${TEAM_EMAIL}`}>{TEAM_EMAIL}</a>, t] : [t]))
                  : <>{state.error} You can also email <a href={`mailto:${TEAM_EMAIL}`}>{TEAM_EMAIL}</a>.</>}
              </div>
            )}
            <button className="btn" type="submit" style={{ width: '100%', marginTop: 16 }} disabled={sending} aria-busy={sending || undefined}>
              {sending ? 'Sending…' : 'Send message'}
            </button>
            <p className="cnote">
              We’ll only use your details to reply to you. See our <PageLink to="privacy" go={go}>Privacy Policy</PageLink>.
            </p>
          </form>
          )}

          <div>
            <div className="kick">Get in touch with us</div>
            <h2 className="dsp" style={{ fontSize: 'clamp(23px,3vw,30px)', margin: '12px 0 12px' }}>
              Let's connect and talk about how we can help your business
            </h2>
            <p style={{ fontSize: 15.5, color: 'var(--ink-2)', lineHeight: 1.7, marginBottom: 26 }}>
              We're here to answer your questions, discuss your goals, and explore ways we can work together to bring your vision to life.
            </p>
            <div className="cdetail">
              <div className="d"><h4>Write us</h4><p><a href="mailto:info@yanvio.com" style={{ color: 'var(--green-2)', fontWeight: 600 }}>info@yanvio.com</a></p></div>
              <div className="d"><h4>We're on the map</h4><p>Milton Keynes, United Kingdom</p></div>
              <div className="d"><h4>Business hours</h4><p>Monday – Friday: 9am – 6pm</p></div>
            </div>
          </div>
        </div>
      </section>

      <section className="close" style={{ paddingTop: 0 }}>
        <h2 className="dsp">Want to learn more about our services?</h2>
        <p>Let's talk.</p>
        <a href="mailto:info@yanvio.com" className="bigbtn" style={{ textDecoration: 'none' }}>Email info@yanvio.com</a>
      </section>
    </>
  );
}

/* ═══════════════════════════════════════════════════════════
   ARRIVAL — after Embedded Signup
   ═══════════════════════════════════════════════════════════ */
function ConnectedPage({ go, onLogin }) {
  return (
    <section className="sec" style={{ maxWidth: 680 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 13, marginBottom: 10 }}>
        <div style={{ width: 42, height: 42, borderRadius: '50%', background: '#E4F4EE',
          display: 'grid', placeItems: 'center', fontSize: 21, color: '#12855F' }}>✓</div>
        <div style={{ fontSize: 19, fontWeight: 700 }}>WhatsApp connected</div>
      </div>
      <p style={{ fontSize: 16, lineHeight: 1.7, color: 'var(--ink-2)', marginBottom: 26 }}>
        Your WhatsApp Business account is now linked to Yanvio. Nothing on your phone has changed —
        carry on using WhatsApp exactly as you do today. Yanvio works alongside you, and steps back
        whenever you answer a customer yourself.
      </p>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 24, alignItems: 'start' }}>
        <div>
          <div style={{ fontWeight: 700, fontSize: 16.5, marginBottom: 6 }}>Log in to set up your shop</div>
          <p style={{ fontSize: 14.5, lineHeight: 1.65, color: 'var(--ink-2)', margin: 0 }}>
            Use the business number you just connected, not your personal one. We send a 6-digit code to it on
            WhatsApp, and then you go straight to your shop’s setup: your logo, address, payments, delivery and VAT.
          </p>
          <p style={{ fontSize: 13.5, color: 'var(--ink-faint)', marginTop: 12, lineHeight: 1.55 }}>
            Just finished signing up? Give it a minute before asking for the code.
          </p>
        </div>
        <div className="logincard"><LoginCard onLogin={onLogin} /></div>
      </div>
      <div style={{ marginTop: 30, padding: '15px 17px', background: 'var(--amber-soft)', borderRadius: 11,
        fontSize: 14, lineHeight: 1.65, color: 'var(--ink-2)' }}>
        <b style={{ color: 'var(--ink)' }}>If login says it doesn't recognise your number</b>, your account is
        probably still being set up — wait a minute and try again. If it still won't have you, email{' '}
        <a href="mailto:info@yanvio.com" style={{ color: 'var(--green-2)', fontWeight: 600 }}>info@yanvio.com</a> and
        we'll sort it out.
      </div>
    </section>
  );
}

/* ═══════════════════════════════════════════════════════════
   SIGNUP — the front door
   Everything here exists to lower the fear of the next screen.
   A shop owner is about to hand their livelihood's phone number
   to a company they met ten minutes ago, on a Facebook page that
   isn't ours. Telling them exactly what's coming, and what won't
   change, is the difference between finishing and closing the tab.
   ═══════════════════════════════════════════════════════════ */
function SignupPage({ go, onLogin }) {
  const need = [
    ['A Facebook account',
      'Meta signs you in with Facebook, not with your WhatsApp number. Use your own Facebook login. If you manage a Facebook page for the business, use that account.'],
    ['Your phone, with the WhatsApp Business app up to date',
      'Keep it beside you. Partway through, Meta sends a message to your WhatsApp Business app and you tap Connect. Update the app first if you have not done so recently.'],
    ['Your business details',
      'Name and address as they appear on your paperwork.'],
    ['A card for your Meta account',
      'Meta charges for messages directly, usually a few pence per conversation. That bill is between you and Meta and never passes through Yanvio.'],
  ];
  const num = (n, on) => (
    <div style={{ width: 28, height: 28, borderRadius: '50%', flexShrink: 0,
      background: on ? 'var(--green)' : 'var(--amber-soft)', color: on ? '#fff' : '#B57516',
      display: 'grid', placeItems: 'center', fontSize: 13, fontWeight: 800 }}>{n}</div>
  );
  const row = { display: 'flex', gap: 15, padding: '19px 0', borderTop: '1px solid var(--line)' };
  const h = { fontWeight: 700, fontSize: 15.5, marginBottom: 4 };
  const t = { fontSize: 14.5, lineHeight: 1.65, color: 'var(--ink-2)' };
  const linkbtn = { display: 'inline-block', marginTop: 12, textDecoration: 'none' };

  return (
    <section className="sec" style={{ maxWidth: 760 }}>
      <div className="kick">Before you start</div>
      <h2 className="dsp" style={{ fontSize: 'clamp(23px,3vw,30px)', margin: '11px 0 26px' }}>
        Four things to have to hand
      </h2>
      <div style={{ display: 'grid', gap: 2, background: 'var(--line)', borderRadius: 14, overflow: 'hidden' }}>
        {need.map(([hd, p], i) => (
          <div key={hd} style={{ background: '#fff', padding: '17px 19px', display: 'flex', gap: 14 }}>
            {num(i + 1, false)}
            <div><div style={h}>{hd}</div><div style={t}>{p}</div></div>
          </div>
        ))}
      </div>

      <div className="kick" style={{ marginTop: 44 }}>Connect</div>
      <h2 className="dsp" style={{ fontSize: 'clamp(23px,3vw,30px)', margin: '11px 0 20px' }}>
        Do these in order
      </h2>

      <div style={row}>
        {num(1, true)}
        <div>
          <div style={h}>Log in to Facebook first</div>
          <div style={t}>
            Open Facebook in this browser and log in, then come back to this tab. Doing this first
            is what makes the next step work.
          </div>
          <a className="bigbtn" style={{ ...linkbtn, background: '#fff', color: 'var(--green)',
            boxShadow: 'inset 0 0 0 1.5px var(--line)', padding: '11px 22px', fontSize: 14.5 }}
            href="https://www.facebook.com/login/" target="_blank" rel="noopener noreferrer">
            Open Facebook login
          </a>
        </div>
      </div>

      <div style={row}>
        {num(2, true)}
        <div>
          <div style={h}>Continue to Meta</div>
          <div style={t}>
            You should see a Meta page that names Yanvio, with a blue <b>Get started</b> button.
            Press it, then <b>Continue</b>.
          </div>
          {SIGNUP_URL ? (
            <a className="bigbtn" style={{ ...linkbtn, padding: '13px 28px', fontSize: 15.5 }}
              href={SIGNUP_URL} target="_blank" rel="noopener noreferrer">
              Continue to Meta →
            </a>
          ) : (
            <div style={{ marginTop: 12, padding: '13px 16px', background: 'var(--amber-soft)',
              border: '1px solid #F3E2C0', borderRadius: 11, fontSize: 14.5, lineHeight: 1.6 }}>
              <b>Signing up is not open here yet.</b> Email{' '}
              <a href="mailto:info@yanvio.com" style={{ color: 'var(--green-2)', fontWeight: 700 }}>info@yanvio.com</a>{' '}
              and we will connect you ourselves.
            </div>
          )}
          <div style={{ marginTop: 14, padding: '13px 16px', background: 'var(--amber-soft)',
            border: '1px solid #F3E2C0', borderRadius: 11, fontSize: 14, lineHeight: 1.62, color: 'var(--ink-2)' }}>
            <b style={{ color: 'var(--ink)' }}>Landed on a Meta home page instead?</b> That happens when
            Facebook asks you to log in on the way and loses its place. You are logged in now, so come
            back to this tab and press Continue to Meta again.
          </div>
        </div>
      </div>

      <div style={row}>
        {num(3, true)}
        <div>
          <div style={h}>Link your WhatsApp Business app</div>
          <div style={t}>
            Enter your WhatsApp Business number when Meta asks. Meta shows you a code. On your phone,
            open the message from Facebook in your WhatsApp Business app, tap <b>Connect</b>, confirm,
            and type the code back into the Meta page.
          </div>
        </div>
      </div>

      <div style={row}>
        {num(4, true)}
        <div>
          <div style={h}>Come back here and log in</div>
          <div style={t}>
            Meta finishes with a small green message, <b>successfully shared with Yanvio LTD</b>, and
            then stays on its own page. That means it worked. Do not press Get started again. Close
            the Meta tab, come back to this one, and log in with the WhatsApp number you connected.
          </div>
          <div className="logincard" style={{ marginTop: 14, maxWidth: 420 }}>
            <LoginCard onLogin={onLogin} />
          </div>
        </div>
      </div>

      <div style={{ marginTop: 26, padding: '18px 20px', background: '#EEF6F2',
        border: '1px solid #D6E8DF', borderRadius: 13, fontSize: 14.5, lineHeight: 1.68, color: 'var(--ink-2)' }}>
        <b style={{ color: 'var(--ink)' }}>Nothing on your phone changes.</b> You keep your number, your chats,
        your contacts and your history. Whenever you reply to a customer yourself, Yanvio steps back from
        that conversation automatically.
      </div>

      <div style={{ marginTop: 24, fontSize: 14, color: 'var(--ink-faint)' }}>
        Stuck, or rather talk to someone first?{' '}
        <button onClick={() => go('contact')} style={{ background: 'none', border: 'none', padding: 0,
          color: 'var(--green-2)', fontWeight: 700, cursor: 'pointer', fontSize: 14, fontFamily: 'inherit' }}>
          Get in touch
        </button>.
      </div>
    </section>
  );
}

function ConnectFailedPage({ go }) {
  return (
    <section className="sec" style={{ maxWidth: 620 }}>
      <p style={{ fontSize: 16, lineHeight: 1.7, color: 'var(--ink-2)' }}>
        The connection didn't complete. Nothing has changed on your WhatsApp account and nothing has
        been charged — you can simply start again.
      </p>
      <p style={{ fontSize: 16, lineHeight: 1.7, color: 'var(--ink-2)', marginTop: 16 }}>
        This usually means the window was closed partway through, or a permission wasn't granted.
        If it happens twice, send us the time it happened and we'll look at our side.
      </p>
      <div style={{ marginTop: 26, display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        <button className="btn" onClick={() => go('contact')}>Contact us</button>
        <button className="bigbtn" style={{ marginTop: 0, padding: '11px 22px', fontSize: 14.5 }} onClick={() => go('home')}>Back to home</button>
      </div>
    </section>
  );
}

/* ═══════════════════════════════════════════════════════════
   LOGIN
   ═══════════════════════════════════════════════════════════ */
function LoginCard({ onLogin }) {
  const [step, setStep] = useState('phone');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(0);

  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait(w => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  const clean = phone.replace(/\D/g, '');

  const request = async () => {
    setErr('');
    if (clean.length < 10 || clean.length > 15) {
      setErr('Enter your full WhatsApp number including the country code, for example 447700900123.');
      return;
    }
    setBusy(true);
    try {
      const r = await fetch(`${API}/api/auth/request-otp`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: clean }),
      });
      const d = await r.json();
      if (!r.ok) setErr(d.error || 'That code could not be sent. Try again in a moment.');
      else { setStep('code'); setCode(''); setWait(60); }
    } catch { setErr('Cannot reach Yanvio right now. Check your connection and try again.'); }
    finally { setBusy(false); }
  };

  const verify = async () => {
    setErr('');
    if (!/^\d{6}$/.test(code)) { setErr('Enter the 6-digit code.'); return; }
    setBusy(true);
    try {
      const r = await fetch(`${API}/api/auth/verify-otp`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: clean, code }),
      });
      const d = await r.json();
      if (!r.ok) setErr(d.error || 'That code did not match. Check it and try again.');
      else onLogin(d.token, d.merchant);
    } catch { setErr('Cannot reach Yanvio right now. Check your connection and try again.'); }
    finally { setBusy(false); }
  };

  return (
    <div id="login" className="card" style={{ padding: 24, scrollMarginTop: 90 }}>
      {step === 'phone' ? (
        <>
          <div className="dsp" style={{ fontSize: 19 }}>Log in</div>
          <p style={{ fontSize: 13.5, color: 'var(--ink-faint)', margin: '6px 0 18px', lineHeight: 1.5 }}>
            We'll send a 6-digit code to your WhatsApp number.
          </p>
          <label style={{ fontSize: 11.5, fontWeight: 700, letterSpacing: '.07em', textTransform: 'uppercase', color: 'var(--ink-faint)' }}>
            WhatsApp number
          </label>
          <input className="inp mono" style={{ marginTop: 7 }} value={phone} inputMode="tel" autoComplete="tel" aria-label="WhatsApp number"
            onChange={e => setPhone(e.target.value)} onKeyDown={e => e.key === 'Enter' && !busy && request()}
            placeholder="44 7700 900123" />
          {err && <Err text={err} />}
          <button className="btn" style={{ width: '100%', marginTop: 16 }} onClick={request} disabled={busy}>
            {busy ? 'Sending…' : 'Send code'}
          </button>
        </>
      ) : (
        <>
          <div className="dsp" style={{ fontSize: 19 }}>Enter your code</div>
          <p style={{ fontSize: 13.5, color: 'var(--ink-faint)', margin: '6px 0 18px', lineHeight: 1.5 }}>
            Sent to <b className="mono">+{clean}</b> on WhatsApp.
          </p>
          <input className="inp mono" autoFocus inputMode="numeric" autoComplete="one-time-code" aria-label="6-digit code" value={code}
            style={{ fontSize: 23, letterSpacing: 10, textAlign: 'center' }}
            onChange={e => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
            onKeyDown={e => e.key === 'Enter' && !busy && verify()} placeholder="······" />
          {err && <Err text={err} />}
          <button className="btn" style={{ width: '100%', marginTop: 16 }} onClick={verify} disabled={busy}>
            {busy ? 'Checking…' : 'Log in'}
          </button>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 14, fontSize: 13 }}>
            <button onClick={() => { setStep('phone'); setErr(''); }}
              style={{ background: 'none', border: 'none', color: 'var(--ink-faint)', cursor: 'pointer', padding: 0 }}>
              Use a different number
            </button>
            <button onClick={request} disabled={wait > 0 || busy}
              style={{ background: 'none', border: 'none', color: wait > 0 ? 'var(--ink-faint)' : 'var(--green-2)',
                fontWeight: 600, cursor: wait > 0 ? 'default' : 'pointer', padding: 0 }}>
              {wait > 0 ? `Resend in ${wait}s` : 'Resend code'}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════
   THE SITE
   ═══════════════════════════════════════════════════════════ */
const TITLES = {
  about: 'About us', services: 'Our services', pricing: 'Pricing', clients: 'Our clients',
  contact: 'Contact us', privacy: 'Privacy Policy', terms: 'Terms of Service',
  connected: "You're connected", 'connect-failed': "That didn't finish",
  signup: 'Connect your WhatsApp', login: 'Welcome back',
};
const SUBS = {
  login: 'Your orders are waiting',
  about: 'Behind the scenes at Yanvio',
  services: 'Just say the word — we can automate it',
  pricing: 'One simple price for everything your shop needs',
  clients: 'Built on trust and collaboration',
  contact: "We'd love to hear from you",
  privacy: 'How Yanvio handles personal data',
  terms: 'The agreement between you and YANVIO LTD',
  connected: 'Your WhatsApp is linked to Yanvio. Log in below to set up your shop.',
  'connect-failed': 'Nothing was changed on your WhatsApp account',
  signup: 'About ten minutes, and nothing on your phone changes',
};
export default function Landing({ onLogin }) {
  const [page, setPage] = useState(() => pageFromUrl().page);
  const [menu, setMenu] = useState(false);
  const [stuck, setStuck] = useState(false);
  const price = usePlans();
  const navRef = useRef(null);

  // The address decides the page: on load, Back and Forward, or a #link typed in.
  useEffect(() => {
    const sync = (e) => {
      const r = pageFromUrl();
      if (r.tidy) { try { window.history.replaceState(null, '', pathFor(r.page) + window.location.search); } catch { /* keep the old address */ } }
      setPage(r.page);
      setMenu(false);
      if (e) window.scrollTo(0, 0);
    };
    sync();
    window.addEventListener('popstate', sync);
    window.addEventListener('hashchange', sync);
    return () => { window.removeEventListener('popstate', sync); window.removeEventListener('hashchange', sync); };
  }, []);

  useEffect(() => {
    const onScroll = () => setStuck(window.scrollY > 12);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // The phone menu closes on Escape, or a tap anywhere outside it.
  useEffect(() => {
    if (!menu) return undefined;
    const key = (e) => { if (e.key === 'Escape') setMenu(false); };
    const tap = (e) => { if (navRef.current && !navRef.current.contains(e.target)) setMenu(false); };
    window.addEventListener('keydown', key);
    document.addEventListener('pointerdown', tap);
    return () => { window.removeEventListener('keydown', key); document.removeEventListener('pointerdown', tap); };
  }, [menu]);

  // The browser tab says which page this is; the dashboard takes over after login.
  useEffect(() => {
    document.title = page === 'home' ? 'Yanvio · Your shop, open on WhatsApp'
      : page === 'login' ? 'Log in · Yanvio' : `${TITLES[page] || 'Yanvio'} · Yanvio`;
  }, [page]);
  useEffect(() => () => { document.title = 'Yanvio'; }, []);

  const go = (p) => {
    if (window.location.pathname !== pathFor(p) || window.location.hash) {
      try { window.history.pushState(null, '', pathFor(p)); } catch { /* the page still changes */ }
    }
    setPage(p); setMenu(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const home = page === 'home';

  return (
    <div className="sf">
      <style>{CSS}</style>

      {/* the fascia: stays at the top as you scroll */}
      <div className={`navwrap${stuck ? ' stuck' : ''}`}>
        <div className="w">
          <nav className="sfnav" ref={navRef} aria-label="Main">
            <PageLink to="home" go={go} className="sflogo" aria-label="Yanvio home">
              <img src="/yanvio-mark.png" alt="Yanvio" className="navmark" />
            </PageLink>
            {/* on phones, Log in stays in the bar next to the menu button */}
            <PageLink to="login" go={go} className={`mlink hs-login-bar${page === 'login' ? ' on' : ''}`}>Log in</PageLink>
            <button className="burger" onClick={() => setMenu(m => !m)} aria-expanded={menu} aria-controls="site-menu"
              aria-label={menu ? 'Close the menu' : 'Open the menu'}><MenuIcon open={menu} /></button>
            <div id="site-menu" className={`menu${menu ? ' open' : ''}`}>
              {SITE_NAV.map(([id, label]) => (
                <PageLink key={id} to={id} go={go} className={`mlink${page === id ? ' on' : ''}`}
                  aria-current={page === id ? 'page' : undefined}>{label}</PageLink>
              ))}
              <PageLink to="login" go={go} className={`mlink hs-login-menu${page === 'login' ? ' on' : ''}`}
                aria-current={page === 'login' ? 'page' : undefined}>Log in</PageLink>
              <PageLink to="signup" go={go} className="navlink">Open your shop</PageLink>
            </div>
          </nav>
        </div>
      </div>

      {/* the striped awning, on every page */}
      <div className="hs-awning" aria-hidden="true">
        <div className="hs-stripes" />
        <div className="hs-scallops" />
      </div>

      {home ? <HomePage go={go} price={price} /> : (
        <div className="w">
          <header className="phead">
            <h1 className="dsp">{TITLES[page]}</h1>
            <p className="kk">{SUBS[page]}</p>
          </header>
          {page === 'about' && <AboutPage go={go} />}
          {page === 'services' && <ServicesPage go={go} />}
          {page === 'pricing' && <PricingPage api={API} go={go} />}
          {page === 'clients' && <ClientsPage go={go} />}
          {page === 'contact' && <ContactPage go={go} />}
          {page === 'privacy' && <PrivacyPage />}
          {page === 'connected' && <ConnectedPage go={go} onLogin={onLogin} />}
          {page === 'connect-failed' && <ConnectFailedPage go={go} />}
          {page === 'signup' && <SignupPage go={go} onLogin={onLogin} />}
          {page === 'login' && <LoginPage go={go} onLogin={onLogin} />}
        </div>
      )}

      <footer className="hs-foot">
        <div className="w">
          <div className="sffoot">
            <div>
              <FootLogo />
              <div>Turn WhatsApp conversations into automated order workflows — simple, scalable, and built for SMEs.</div>
              <div className="hs-trust"><i />Meta-approved WhatsApp Tech Provider · Registered in the UK</div>
            </div>
            <div>
              <h5>Quick links</h5>
              {SITE_NAV.slice(1).map(([id, label]) => (
                <PageLink key={id} to={id} go={go}>{label}</PageLink>
              ))}
              <PageLink to="privacy" go={go}>Privacy Policy</PageLink>
              <PageLink to="login" go={go}>Log in</PageLink>
            </div>
            <div>
              <h5>Get in touch</h5>
              <div><a href="mailto:info@yanvio.com" style={{ color: 'var(--green-2)', fontWeight: 600 }}>info@yanvio.com</a></div>
              <div>Milton Keynes, United Kingdom</div>
              <div style={{ marginTop: 8 }}>Open Mon–Fri, 9am–6pm</div>
            </div>
          </div>
          <div className="legal">
            Yanvio is operated by YANVIO LTD, a company registered in England and Wales, company number 17382620.
            Registered office: 6 Winstanley Lane, Milton Keynes, MK5 7BT, United Kingdom. © 2026 YANVIO LTD. All rights reserved.
          </div>
        </div>
      </footer>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════
   STYLE
   ═══════════════════════════════════════════════════════════ */
const CSS = `
@import url('https://fonts.googleapis.com/css2?family=Fraunces:ital,opsz,wght@0,9..144,500..800;1,9..144,500..800&family=Hanken+Grotesk:wght@400..800&display=swap');

.sf{
  --green:#14483A; --green-2:#1B5E4A; --green-ink:#0E3529; --green-deep:#0B2C22;
  --cream:#F5EFE3; --paper:#FBF6EA; --card:#FFFDF8; --stripe:#FBF6EA;
  --amber:#F0A830; --amber-soft:#FDF3E1;
  --ink:#1D221F; --ink-2:#4E544F; --ink-faint:#656B66; --line:#E4DAC6; --dots:#CDBF9F;
  background:var(--cream); color:var(--ink); min-height:100vh;
  /* clip, not hidden: hidden would stop the fascia staying at the top */
  overflow-x:hidden; overflow-x:clip;
  font-family:'Hanken Grotesk','Inter Tight',system-ui,sans-serif;
}
.sf *{box-sizing:border-box}
.sf .w{max-width:1200px;margin:0 auto;padding:0 24px}
.sf .dsp{color:var(--ink);font-family:'Fraunces',Georgia,serif;letter-spacing:-.02em}
.sf .mono{font-family:'JetBrains Mono',ui-monospace,monospace}
.sf :focus-visible{outline:3px solid var(--green-2);outline-offset:3px}

/* ── the fascia ── */
.navwrap{position:sticky;top:0;z-index:50;background-color:var(--green);
  background-image:linear-gradient(rgba(0,0,0,.22),rgba(0,0,0,.22));transition:box-shadow .25s}
.navwrap.stuck{box-shadow:0 2px 24px rgba(0,0,0,.26)}
.sfnav{display:flex;align-items:center;gap:14px;padding:14px 0;min-height:72px}
.sflogo{background:none;border:none;padding:0;cursor:pointer;display:flex;align-items:center}
.navmark{height:40px;width:auto;display:block;object-fit:contain;transition:transform .2s}
.sflogo:hover .navmark{transform:translateY(-1px)}
.menu{display:flex;gap:2px;margin-left:auto;align-items:center}
.mlink{background:none;border:none;color:rgba(255,248,236,.82);font-size:15px;font-weight:600;text-decoration:none;
  padding:10px 13px;border-radius:9px;cursor:pointer;transition:.16s;position:relative;font-family:inherit}
.mlink:hover,.mlink.on{color:#FFF8EC}
/* Log in is a link, and the app's ".yv a{color:inherit}" would paint it dark */
.sf a.mlink{color:rgba(255,248,236,.82)}
.sf a.mlink:hover{color:#FFF8EC}
.mlink.on::after{content:'';position:absolute;left:13px;right:13px;bottom:3px;height:2px;border-radius:2px;background:var(--amber)}
.navlink{padding:11px 18px;border-radius:12px;font-weight:800;font-size:15px;min-height:44px;
  background:var(--amber);color:#1D221F;margin-left:10px;transition:.16s;border:none;cursor:pointer;font-family:inherit}
.navlink:hover{background:#F5B649;transform:translateY(-1px)}
.sf a.navlink{color:#1D221F;text-decoration:none;display:inline-flex;align-items:center;justify-content:center}
.hs-login-bar{display:none}
.burger{display:none;margin-left:6px;background:rgba(255,255,255,.14);border:none;color:#fff;place-items:center;
  width:44px;height:44px;border-radius:10px;cursor:pointer;font-size:18px}

/* ── the awning: green and cream stripes, scalloped edge ── */
.hs-awning{--sw:56px;--sh:28px;--stripes:44px;position:relative;z-index:2;filter:drop-shadow(0 6px 6px rgba(0,0,0,.12))}
.hs-stripes,.hs-scallops{background:repeating-linear-gradient(90deg,var(--green) 0 var(--sw),var(--stripe) var(--sw) calc(var(--sw) * 2))}
.hs-stripes{height:var(--stripes)}
.hs-scallops{height:var(--sh);
  -webkit-mask:radial-gradient(circle at 50% 0,#000 var(--sh),transparent calc(var(--sh) + .5px)) 0 0/var(--sw) var(--sh) repeat-x;
  mask:radial-gradient(circle at 50% 0,#000 var(--sh),transparent calc(var(--sh) + .5px)) 0 0/var(--sw) var(--sh) repeat-x}

/* ── home: the shop window ── */
.hs-kick{font-family:'Fraunces',Georgia,serif;font-style:italic;font-weight:500;font-size:21px;line-height:1.3;color:var(--green);text-wrap:balance}
.hs-sub{font-size:clamp(18px,1.5vw,21px);line-height:1.55;color:var(--ink-2);max-width:40ch;text-wrap:pretty}
.hs-hero{padding:24px 0 96px;display:flex;flex-direction:column;align-items:center}
.hs-herotext{display:flex;flex-direction:column;gap:14px;align-items:center;text-align:center;max-width:920px}
.sf .hs-hero h1{font-weight:800;font-size:clamp(38px,5.2vw,76px);line-height:.95;letter-spacing:-.03em;text-wrap:balance}
.hs-hero .hs-sub{max-width:48ch}
.hs-cta{display:flex;flex-wrap:wrap;gap:10px 22px;align-items:center;justify-content:center;margin-top:4px}
.hs-btn{display:inline-flex;align-items:center;justify-content:center;gap:10px;border:none;cursor:pointer;font-family:inherit;
  background:var(--green);color:#FFF8EC;font-weight:800;font-size:18px;padding:17px 28px;border-radius:14px;min-height:52px;
  box-shadow:0 6px 0 rgba(0,0,0,.25);transition:transform .15s,box-shadow .15s,background .15s;text-decoration:none}
.hs-btn:hover{background:var(--green-2);transform:translateY(-2px);box-shadow:0 8px 0 rgba(0,0,0,.25)}
.hs-btn:active{transform:translateY(3px);box-shadow:0 3px 0 rgba(0,0,0,.25)}
.hs-btn.amber{background:var(--amber);color:#1D221F}
.hs-btn.amber:hover{background:#F5B649}
.hs-note{font-size:15px;font-weight:600;color:var(--ink-2);animation:hsFade .5s ease both}
.hs-link{background:none;border:none;padding:8px 0;font-family:inherit;font-weight:700;font-size:16px;color:var(--green);
  cursor:pointer;min-height:44px;text-decoration:underline;text-decoration-thickness:2px;text-underline-offset:5px;
  text-decoration-color:rgba(20,72,58,.35)}
.hs-link:hover{text-decoration-color:var(--green)}
.hs-link.light{color:#FFF8EC;text-decoration-color:rgba(255,248,236,.45)}
.hs-link.light:hover{text-decoration-color:#FFF8EC}

.hs-shop{position:relative;width:100%;max-width:1080px;margin:28px auto 0;padding-top:34px}
.hs-sign{position:absolute;z-index:3;top:0;right:70px;display:flex;flex-direction:column;align-items:center;
  transform-origin:50% 0;animation:hsSwing 5s ease-in-out infinite}
.hs-cord{width:2px;height:34px;background:#3A3F3B}
.hs-board{background:var(--amber);color:#1D221F;border-radius:12px;padding:10px 18px 9px;text-align:center;
  box-shadow:0 10px 22px -10px rgba(0,0,0,.45);display:flex;flex-direction:column;gap:1px}
.hs-board b{font-family:'Fraunces',Georgia,serif;font-weight:800;font-size:28px;line-height:1}
.hs-board small{font-size:10.5px;font-weight:800;letter-spacing:.14em}
/* The glass: the old hero's green and glow, a little darker behind the
   window, and the Stage's own font, so it plays exactly as it always has. */
.hs-window{position:relative;overflow:hidden;border:14px solid var(--green);
  border-radius:50% 50% 18px 18px/120px 120px 18px 18px;background-color:var(--green);
  background-image:linear-gradient(115deg,transparent 30%,rgba(255,255,255,.05) 36%,transparent 43%,transparent 62%,rgba(255,255,255,.035) 66%,transparent 70%),
    radial-gradient(900px 420px at 78% -8%,rgba(240,168,48,.17),transparent 62%),
    radial-gradient(700px 340px at 8% 108%,rgba(27,94,74,.85),transparent 68%),
    linear-gradient(rgba(0,0,0,.3),rgba(0,0,0,.3));
  padding:clamp(36px,4vw,52px) clamp(14px,4.5vw,56px) 34px;
  box-shadow:inset 0 0 0 4px rgba(255,255,255,.12),0 44px 70px -40px rgba(29,34,31,.6);
  font-family:'Inter Tight',system-ui,sans-serif;color:#fff}
.hs-sill{height:20px;margin:0 -16px;border-radius:6px;background-color:var(--green);
  background-image:linear-gradient(rgba(0,0,0,.28),rgba(0,0,0,.28));box-shadow:0 12px 20px -12px rgba(0,0,0,.5)}
@keyframes hsSwing{0%,100%{transform:rotate(5deg)}50%{transform:rotate(-3deg)}}
@keyframes hsFade{from{opacity:0}to{opacity:1}}
@keyframes hsBlink{0%,100%{opacity:1}50%{opacity:.35}}
@keyframes hsShim{0%{background-position:100% 50%}100%{background-position:0 50%}}
@keyframes bpulse{0%{box-shadow:0 0 0 0 rgba(74,222,128,.55)}70%{box-shadow:0 0 0 9px rgba(74,222,128,0)}100%{box-shadow:0 0 0 0 rgba(74,222,128,0)}}

/* ── the stage ── */
.phonewrap,.deskwrap{display:flex;flex-direction:column;justify-content:space-between;height:100%}
.stage{display:grid;grid-template-columns:272px minmax(0,1fr);gap:42px;align-items:stretch;
  margin-top:34px;padding-bottom:6px;text-align:left}
.plabel{text-align:center;margin-top:14px;font-size:11.5px;font-weight:700;letter-spacing:.13em;
  text-transform:uppercase;color:rgba(255,255,255,.44)}

.phone{width:272px;height:498px;background:#0C0F0E;border-radius:38px;padding:9px;position:relative;
  box-shadow:0 40px 80px rgba(0,0,0,.42),0 0 0 1px rgba(255,255,255,.08);margin:0 auto;
  animation:float 7s ease-in-out infinite}
@keyframes float{50%{transform:translateY(-9px)}}
.pnotch{position:absolute;top:9px;left:50%;transform:translateX(-50%);width:96px;height:21px;
  background:#0C0F0E;border-radius:0 0 14px 14px;z-index:4}
.phd{background:#115E4A;color:#fff;border-radius:30px 30px 0 0;padding:28px 15px 11px;
  display:flex;align-items:center;gap:10px;font-size:14px;position:relative;z-index:2}
.pback{font-size:21px;opacity:.75;line-height:1}
.pav{width:31px;height:31px;border-radius:50%;background:rgba(255,255,255,.17);display:grid;place-items:center;flex-shrink:0}
.phd b{display:block;font-size:14px;font-weight:600;line-height:1.2}
.phd i{display:block;font-size:11px;opacity:.68;font-style:normal;margin-top:1px}
.pbody{height:calc(100% - 66px);color:#17201C;background:#ECE3DB;border-radius:0 0 30px 30px;padding:12px 11px 18px;
  overflow:hidden;display:flex;flex-direction:column;gap:7px;scroll-behavior:smooth;
  background-image:radial-gradient(rgba(0,0,0,.035) 1px,transparent 1px);background-size:17px 17px}
.pday{align-self:center;background:rgba(255,255,255,.78);color:#6B726E;font-size:9.5px;font-weight:700;
  letter-spacing:.09em;padding:3px 11px;border-radius:9px;margin-bottom:3px;flex-shrink:0}

.bub{max-width:82%;padding:8px 11px;border-radius:12px;font-size:12.8px;line-height:1.46;
  box-shadow:0 1px 1px rgba(0,0,0,.09);flex-shrink:0;
  animation:pop .42s cubic-bezier(.22,1,.36,1) both;overflow-wrap:anywhere}
.bub.wide{max-width:93%}
.bub.them{background:#fff;align-self:flex-start;border-top-left-radius:3px;color:#17201C}
.bub.me{background:#DCF8C6;align-self:flex-end;border-top-right-radius:3px;color:#17201C}
@keyframes pop{from{opacity:0;transform:translateY(9px) scale(.97)}to{opacity:1;transform:none}}
.tapd{display:inline-block;font-weight:600}
.dots{display:inline-flex;gap:3.5px;padding:2px 1px}
.dots i{width:5.5px;height:5.5px;border-radius:50%;background:#A8B0AB;animation:dot 1.3s infinite}
.dots i:nth-child(2){animation-delay:.18s}.dots i:nth-child(3){animation-delay:.36s}
@keyframes dot{0%,60%,100%{opacity:.33;transform:translateY(0)}30%{opacity:1;transform:translateY(-3px)}}

.mtitle{font-weight:700;font-size:13px}
.msub{font-size:11px;color:#7A827D;margin-bottom:6px}
.mlist{background:#F5F7F4;border-radius:8px;padding:7px 9px;margin-bottom:7px}
.mrow{display:flex;justify-content:space-between;gap:10px;padding:2.5px 0;font-size:11.6px}
.mrow i{display:block;font-style:normal;font-size:9.6px;color:#8E958F}
.mrow b{font-family:'JetBrains Mono',monospace;font-size:11.4px;white-space:nowrap}
.mcta{margin:7px -11px -8px;padding:8px;text-align:center;border-top:1px solid #E8EBE7;
  color:#1B8A6B;font-weight:600;font-size:12.4px}
.rcpt{background:#F5F7F4;border-radius:8px;padding:8px 9px;margin:6px 0 0;font-size:11.6px}
.rcpt>div{display:flex;justify-content:space-between;gap:10px;padding:1.5px 0}
.rl{border-top:1px dashed #CFD6D0;margin:5px 0!important;padding:0!important}
.rt{font-weight:700}
.paybtn{margin:9px -11px -8px;padding:9px;text-align:center;background:#1B8A6B;color:#fff;
  font-weight:700;font-size:12.6px;border-radius:0 0 12px 12px}

/* ── merchant screen ── */
.desk{background:#fff;color:#1A1D1B;border-radius:16px;overflow:hidden;
  box-shadow:0 34px 70px rgba(0,0,0,.3),0 0 0 1px rgba(255,255,255,.1)}
.dbar{display:flex;align-items:center;gap:6px;padding:11px 15px;background:#F7F8F6;border-bottom:1px solid #EAEDE9}
.dd{width:9px;height:9px;border-radius:50%}
.dd.r{background:#F2655C}.dd.y{background:#F5BD4F}.dd.g{background:#61C454}
.dtitle{margin-left:10px;font-size:12px;font-weight:700;color:#6D746F;letter-spacing:.01em}
.dlive{margin-left:auto;font-size:9.5px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;
  color:#A7AEA9;display:flex;align-items:center;gap:5px}
.dlive::before{content:'';width:6px;height:6px;border-radius:50%;background:#CBD2CC}
.dlive.on{color:#12855F}
.dlive.on::before{background:#22C55E;animation:bpulse 2.2s infinite}

.dkpis{display:grid;grid-template-columns:repeat(3,1fr);gap:1px;background:#EAEDE9}
.dkpis>div{background:#fff;padding:13px 15px}
.dkpis i{display:block;font-style:normal;font-size:10px;font-weight:700;letter-spacing:.09em;
  text-transform:uppercase;color:#99A09B;margin-bottom:5px}
.dkpis b{font-family:'JetBrains Mono',monospace;font-size:19px;font-weight:700;color:#1A1D1B;
  transition:color .4s}
.dkpis b.hot{color:#D4663C}

.dstack{padding:17px;min-height:266px;background:#FBFCFA}
.dwait{height:232px;display:grid;place-items:center;gap:11px;border:1.5px dashed #DDE2DD;border-radius:13px;
  color:#A7AEA9;font-size:13px;align-content:center}
.pulse{width:9px;height:9px;border-radius:50%;background:#C8CFC9;animation:bpulse 2s infinite}

.docket{position:relative;background:#fff;border:1px solid #E6E9E6;border-radius:13px;overflow:hidden;
  box-shadow:0 12px 30px rgba(20,72,58,.12);animation:slam .55s cubic-bezier(.34,1.3,.5,1) both}
@keyframes slam{from{opacity:0;transform:translateY(22px) scale(.95)}to{opacity:1;transform:none}}
.docket.paid{animation:slam .55s cubic-bezier(.34,1.3,.5,1) both,glow 1.1s ease-out}
@keyframes glow{0%{box-shadow:0 0 0 0 rgba(34,197,94,.42),0 12px 30px rgba(20,72,58,.12)}
  100%{box-shadow:0 0 0 17px rgba(34,197,94,0),0 12px 30px rgba(20,72,58,.12)}}
.spine{position:absolute;left:0;top:0;bottom:0;width:4px;background:var(--amber);transition:background .45s}
.docket.paid .spine{background:#22C55E}
.dhead{padding:15px 17px 7px;display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.dno{font-family:'JetBrains Mono',monospace;font-weight:700;font-size:13.5px}
.dpill{font-family:'JetBrains Mono',monospace;font-size:9px;font-weight:800;letter-spacing:.07em;
  padding:3px 8px;border-radius:20px;background:#FDF0DC;color:#B57516;transition:.4s}
.dpill.ok{background:#E4F4EE;color:#12855F}
.dcust{padding:0 17px 9px;font-size:12px;color:#6D746F}
.dperf{border-top:1.5px dashed #E6E9E6;margin:0 11px}
.dli{display:flex;justify-content:space-between;padding:4px 17px;font-size:13px;color:#565C58}
.dli:first-of-type{padding-top:11px}
.dtot{display:flex;justify-content:space-between;padding:10px 17px 14px;margin-top:6px;
  border-top:1px solid #EAEDE9;font-weight:700;font-size:14.5px}
.dact{margin:0 11px 13px;padding:9px;text-align:center;background:#14483A;color:#fff;
  border-radius:9px;font-size:12.8px;font-weight:700;animation:pop .45s both}

/* ── home: the rest of the street ── */
.hs-band{background:var(--paper);border-top:1px solid var(--line);border-bottom:1px solid var(--line)}
.hs-head{display:flex;flex-direction:column;gap:10px;align-items:center;text-align:center}
.sf .hs-head h2{font-weight:800;font-size:clamp(36px,4.4vw,62px);line-height:1;letter-spacing:-.025em;text-wrap:balance}

.hs-story{padding:100px 0;display:flex;flex-direction:column;gap:48px}
.hs-steps{position:relative;list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:26px}
.hs-steps::before{content:'';position:absolute;left:4%;right:4%;top:120px;border-top:3px dashed var(--dots)}
.hs-step{position:relative;display:flex;flex-direction:column;gap:14px}
.hs-time{font-family:'Fraunces',Georgia,serif;font-style:italic;font-weight:700;font-size:22px;line-height:1.3;color:var(--green)}
.hs-pic{height:156px;background:var(--card);border:1px solid var(--line);border-radius:22px;padding:18px;
  display:flex;align-items:center;justify-content:center;gap:14px;box-shadow:0 14px 28px -22px rgba(29,34,31,.4)}
.hs-pic.col{flex-direction:column;align-items:stretch;gap:8px}
.hs-me{align-self:flex-end;background:#D3EDDC;border-radius:14px 14px 4px 14px;padding:7px 12px;font-size:14px}
.hs-them{align-self:flex-start;background:#F1ECE0;border-radius:14px 14px 14px 4px;padding:7px 12px;font-size:13px;line-height:1.35}
.hs-pic:not(.col) .hs-them{align-self:center}
.hs-prod{width:84px;height:100px;border-radius:13px;background:linear-gradient(135deg,#173E6B,#2C6CB0);color:#fff;padding:9px;
  display:flex;flex-direction:column;justify-content:flex-end;font-weight:800;font-size:13px;line-height:1.1;transform:rotate(-5deg)}
.hs-paypill{background:var(--green);color:#FFF8EC;font-weight:800;font-size:14px;border-radius:999px;padding:9px 14px;white-space:nowrap}
.hs-new{display:flex;align-items:center;gap:7px;font-size:12.5px;font-weight:700;color:var(--green)}
.hs-new i{width:8px;height:8px;border-radius:50%;background:#1FA36B;animation:hsBlink 1.4s ease-in-out infinite}
.hs-mini{display:flex;justify-content:space-between;align-items:center;gap:8px;background:#fff;border:1px solid var(--line);
  border-radius:12px;padding:10px 12px}
.hs-mini b{font-size:14.5px}
.hs-mini span{background:#E4F1E9;color:var(--green);font-weight:800;font-size:11.5px;border-radius:999px;padding:3px 9px;white-space:nowrap}
.hs-step p{font-size:18px;font-weight:700;line-height:1.35}

.hs-receipt{padding:110px 0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:56px;align-items:center}
.hs-rtext{display:flex;flex-direction:column;gap:22px;align-items:flex-start}
.sf .hs-rtext h2{font-weight:800;font-size:clamp(38px,4.6vw,66px);line-height:.98;letter-spacing:-.025em;text-wrap:balance}
.hs-rtext .hs-sub{max-width:30ch}
.hs-rbtns{display:flex;flex-wrap:wrap;gap:12px 24px;align-items:center}
.hs-rwrap{display:flex;justify-content:center}
.hs-till{width:100%;max-width:400px;transform:rotate(-2deg);filter:drop-shadow(0 30px 40px rgba(29,34,31,.22))}
.hs-tear{height:10px}
.hs-tear.top{background:radial-gradient(circle at 7px 0,transparent 6px,var(--card) 6.5px) 0 0/14px 10px repeat-x}
.hs-tear.bottom{background:radial-gradient(circle at 7px 10px,transparent 6px,var(--card) 6.5px) 0 0/14px 10px repeat-x}
.hs-paper{background:var(--card);padding:26px 30px 22px;font-family:'JetBrains Mono',ui-monospace,Menlo,monospace;
  font-size:13.5px;line-height:1.75;color:#232823;display:flex;flex-direction:column}
.hs-rhead{text-align:center;display:flex;flex-direction:column;gap:2px;padding-bottom:12px}
.hs-rhead b{font-size:20px;letter-spacing:.2em}
.hs-rhead span,.hs-rfoot span{font-size:11.5px}
.hs-rule{border-top:2px dashed #B9B2A3;margin:8px 0}
.hs-row{display:flex;justify-content:space-between;gap:10px}
.hs-row.big{font-size:16px;font-weight:700}
.hs-row.hi{font-weight:700;background:var(--amber);margin:6px -10px 0;padding:2px 10px}
.hs-rfoot{text-align:center;display:flex;flex-direction:column;gap:2px}
.hs-barcode{height:42px;margin:14px 24px 6px;background:repeating-linear-gradient(90deg,#232823 0 2px,transparent 2px 4px,#232823 4px 7px,transparent 7px 9px,#232823 9px 10px,transparent 10px 13px)}
.hs-wait{height:24px;border-radius:6px;background:linear-gradient(90deg,#EFE8DA 25%,#F8F3EA 37%,#EFE8DA 63%);
  background-size:400% 100%;animation:hsShim 1.4s ease infinite}

.hs-shops{padding:100px 0 90px;display:flex;flex-direction:column;gap:46px}
.hs-fronts{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(150px,100%),1fr));gap:22px}
.hs-front{display:flex;flex-direction:column}
.hs-fname{background:var(--c);color:#FFF8EC;font-family:'Fraunces',Georgia,serif;font-weight:800;font-size:22px;line-height:1.2;
  text-align:center;padding:10px 8px;border-radius:10px 10px 0 0}
.hs-fstripes{height:20px;background:repeating-linear-gradient(90deg,var(--c) 0 20px,#FFF8EC 20px 40px)}
.hs-fscallop{height:12px;background:repeating-linear-gradient(90deg,var(--c) 0 20px,#FFF8EC 20px 40px);
  -webkit-mask:radial-gradient(circle at 50% 0,#000 10px,transparent 10.5px) 0 0/20px 12px repeat-x;
  mask:radial-gradient(circle at 50% 0,#000 10px,transparent 10.5px) 0 0/20px 12px repeat-x}
.hs-fbody{background:var(--c);padding:10px 10px 0;display:grid;grid-template-columns:1.5fr 1fr;gap:10px;height:138px}
.hs-fbody.left{grid-template-columns:1fr 1.5fr}
.hs-fwin{background:#DCEBE4;border-radius:6px 6px 0 0;display:flex;align-items:flex-end;justify-content:center;gap:5px;padding-bottom:10px}
.hs-pile{display:flex;flex-direction:column;gap:3px}
.hs-door{background:#2A2F2C;border-radius:30px 30px 0 0;position:relative}
.hs-door i{position:absolute;top:58%;right:9px;width:6px;height:6px;border-radius:50%;background:var(--amber)}
.hs-fbody.left .hs-door i{right:auto;left:9px}
.hs-fstep{height:10px;background:#8C8576;border-radius:0 0 4px 4px}
.hs-anyone{text-align:center;font-family:'Fraunces',Georgia,serif;font-style:italic;font-size:21px;line-height:1.4;color:var(--ink-2)}

.hs-counter{padding:100px 0 84px;display:flex;flex-direction:column;gap:36px;align-items:flex-start}
.sf .hs-counter h2{font-weight:800;font-size:clamp(34px,4vw,54px);line-height:1;letter-spacing:-.025em}
.hs-qa{width:100%;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0 56px}
.hs-q{border-top:2px dotted var(--dots);padding:24px 0;display:flex;flex-direction:column;gap:8px}
.sf .hs-q h3{font-weight:700;font-size:24px;line-height:1.25}
.hs-q p{font-size:17px;color:var(--ink-2);line-height:1.55}

.hs-shutter{background-color:var(--green);color:#FFF8EC;
  background-image:repeating-linear-gradient(180deg,rgba(0,0,0,0) 0 26px,rgba(0,0,0,.16) 26px 28px)}
.hs-shutin{padding:104px 0;display:flex;flex-direction:column;gap:24px;align-items:center;text-align:center}
.sf .hs-shutter h2{color:#FFF8EC;font-weight:800;font-size:clamp(40px,5.4vw,78px);line-height:.98;letter-spacing:-.03em;
  text-wrap:balance;max-width:16ch}
.hs-shutter p{font-size:19px;color:rgba(255,248,236,.88)}
.hs-shutbtns{display:flex;flex-wrap:wrap;gap:14px 26px;align-items:center;justify-content:center}
.sf .navwrap :focus-visible,.sf .hs-shutter :focus-visible{outline-color:var(--amber)}

/* ── log in: its own page ── */
.hs-loginpage{display:grid;grid-template-columns:minmax(0,430px) minmax(0,1fr);gap:48px;align-items:start;padding:30px 0 88px}
.hs-loginside{display:flex;flex-direction:column;gap:24px;padding-top:6px}
.hs-loginside .hs-sub{font-size:17px;max-width:44ch}
.hs-newhere{display:flex;flex-direction:column;gap:4px;align-items:flex-start;border-top:2px dotted var(--dots);padding-top:20px;max-width:44ch}
.sf .hs-newhere b{font-size:21px;font-weight:700}
.hs-newhere span{font-size:16px;color:var(--ink-2);line-height:1.5}
.logincard{background:var(--card);border-radius:20px;padding:26px;border:1px solid var(--line);
  box-shadow:0 22px 60px -28px rgba(29,34,31,.35)}

/* ── inner pages: their own words, the same street ── */
.phead{padding:56px 0 6px}
.sf .phead h1{font-size:clamp(40px,5.6vw,76px);line-height:1;letter-spacing:-.03em;font-weight:800;text-wrap:balance}
.phead .kk{font-family:'Fraunces',Georgia,serif;font-style:italic;font-weight:500;font-size:clamp(19px,1.8vw,22px);
  line-height:1.4;color:var(--green);margin-top:14px;max-width:52ch}

.sf .card{background:transparent;border:none;padding:0!important}
.sf .inp{width:100%;padding:12px 14px;font-size:15px;font-family:inherit;background:#fff;min-height:46px;
  border:1.5px solid var(--line);color:var(--ink);border-radius:11px;outline:none;transition:.14s}
.sf .inp:focus{border-color:var(--green-2);box-shadow:0 0 0 3px rgba(27,94,74,.14)}
.sf .inp::placeholder{color:#878C86}
.sf .btn{border:none;border-radius:12px;padding:13px 20px;font-size:15px;font-weight:800;min-height:46px;
  background:var(--green);color:#FFF8EC;cursor:pointer;transition:.16s;font-family:inherit;box-shadow:0 4px 0 rgba(0,0,0,.22)}
.sf .btn:hover{background:var(--green-2)}
.sf .btn:active{transform:translateY(2px);box-shadow:0 2px 0 rgba(0,0,0,.22)}
.sf .btn:disabled{opacity:.55;cursor:default;transform:none}
.sf .btn.ghost{background:transparent;color:var(--green);border:1.5px solid var(--line);box-shadow:none}
.sf .btn.ghost:hover{background:var(--paper);border-color:var(--green-2)}
.sf .btn.ghost:active{transform:none}

.sec{padding:64px 0}
.kick{font-family:'Fraunces',Georgia,serif;font-style:italic;font-weight:500;font-size:20px;line-height:1.3;color:var(--green)}
.sf .sec h2{font-size:clamp(30px,3.8vw,48px);letter-spacing:-.025em;font-weight:800;margin:8px 0 14px;line-height:1.05}
.sec .lead{font-size:17.5px;color:var(--ink-2);max-width:58ch;line-height:1.65}

.three{display:grid;grid-template-columns:repeat(3,1fr);gap:22px;margin-top:40px}
.three .c{padding:28px 24px;background:var(--card);border:1px solid var(--line);border-radius:22px;
  box-shadow:0 14px 28px -22px rgba(29,34,31,.4);transition:transform .22s,box-shadow .22s}
.three .c:hover{transform:translateY(-4px);box-shadow:0 22px 40px -24px rgba(29,34,31,.45)}
.three .n{width:38px;height:38px;border-radius:50%;background:var(--amber);color:#1D221F;display:grid;place-items:center;
  font-family:'Fraunces',Georgia,serif;font-style:italic;font-weight:700;font-size:18px;margin-bottom:16px}
.sf .three h3{font-size:21px;font-weight:700;margin-bottom:8px;letter-spacing:-.01em}
.three p{font-size:15.5px;color:var(--ink-2);line-height:1.6}

.inc{display:grid;grid-template-columns:1fr 1fr;gap:0 56px;margin-top:30px}
.inc .r{border-top:2px dotted var(--dots);padding:22px 0}
.sf .inc .r h3{font-size:21px;font-weight:700;margin-bottom:7px;display:flex;gap:10px;align-items:baseline;line-height:1.3}
.inc .r h3 span{color:var(--green-2)}
.inc .r p{font-size:16px;color:var(--ink-2);line-height:1.6;padding-left:25px}

.band{background-color:var(--green);color:#FFF8EC;padding:56px 0;
  background-image:repeating-linear-gradient(180deg,rgba(0,0,0,0) 0 26px,rgba(0,0,0,.14) 26px 28px)}
.sf .band h2{letter-spacing:-.025em;line-height:1.1}
.band p{color:rgba(255,248,236,.86);font-size:16.5px;margin-top:12px;max-width:56ch;line-height:1.6}
/* Services: the chatbots the team builds */
.botlist{display:grid;grid-template-columns:1fr 1fr;gap:0 44px;margin-top:24px;max-width:900px}
.botlist>div{border-top:2px dotted rgba(255,248,236,.3);padding:16px 0}
.sf .botlist h3{font-size:19px;font-weight:700;color:#FFF8EC;display:flex;gap:10px;align-items:baseline;line-height:1.3}
.botlist h3 span{color:var(--amber)}
.band .botlist p{font-size:15.5px;margin-top:6px;padding-left:24px}

.tags{display:flex;flex-wrap:wrap;gap:10px;margin-top:22px}
.tags span{padding:10px 18px;border-radius:999px;background:rgba(255,255,255,.13);font-size:15px;font-weight:600}

.vals{display:grid;grid-template-columns:1fr 1fr;gap:22px;margin-top:36px}
.val{padding:24px;background:var(--card);border:1px solid var(--line);border-radius:20px}
.sf .val h4{font-size:20px;font-weight:700;margin-bottom:7px}
.val p{font-size:15.5px;color:var(--ink-2);line-height:1.6}

.split{display:grid;grid-template-columns:1fr 1fr;gap:48px;align-items:start;margin-top:36px}
.split p{font-size:16.5px;color:var(--ink-2);line-height:1.7;margin-bottom:14px}

.cform{background:var(--card);border:1px solid var(--line);border-radius:20px;padding:28px;
  box-shadow:0 22px 50px -30px rgba(29,34,31,.35)}
.cform label{display:block;font-size:12px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;
  color:var(--ink-faint);margin:14px 0 6px}
.cform label:first-of-type{margin-top:0}
.cform textarea{width:100%;padding:12px 14px;font-size:15px;font-family:inherit;border:1.5px solid var(--line);
  border-radius:11px;background:#fff;color:var(--ink);outline:none;min-height:110px;resize:vertical}
.cform textarea:focus{border-color:var(--green-2);box-shadow:0 0 0 3px rgba(27,94,74,.14)}
.cform .ferr{color:#B3261E;font-size:13.5px;font-weight:600;margin-top:6px;line-height:1.45}
.cform .inp[aria-invalid="true"],.cform textarea[aria-invalid="true"]{border-color:#B3261E}
.cform .fhint{font-size:13px;color:var(--ink-faint);margin-top:8px;line-height:1.45}
.cform .cerr{margin-top:16px;padding:12px 14px;border-radius:11px;background:#FDECEA;color:#8C1D18;font-size:14px;line-height:1.55}
.cform .cerr a{color:#8C1D18;font-weight:700}
.cform .cnote{margin:12px 0 0;font-size:13px;color:var(--ink-faint);line-height:1.5;text-align:center}
.cform .cnote a{color:var(--green-2);font-weight:600}
.cform .hp{position:absolute;left:-10000px;top:auto;width:1px;height:1px;overflow:hidden}
.csent{text-align:center;padding:44px 28px}
.sf .csent:focus,.sf .csent:focus-visible{outline:none}
.csent .tick{width:58px;height:58px;border-radius:50%;background:#E4F4EE;color:#12855F;display:grid;place-items:center;font-size:28px;margin:0 auto 16px}
.sf .sec .csent h2{font-size:clamp(23px,2.6vw,28px);margin:0 0 10px;line-height:1.15;letter-spacing:-.02em;text-wrap:balance}
.csent p{font-size:15.5px;color:var(--ink-2);line-height:1.65;margin:0 auto 22px;max-width:380px}
.cdetail{display:grid;gap:22px}
.cdetail .d h4{font-family:'Fraunces',Georgia,serif;font-style:italic;font-weight:600;font-size:19px;color:var(--green);margin-bottom:4px}
.cdetail .d p{font-size:17px;line-height:1.6;color:var(--ink)}

.close{text-align:center;padding:72px 0 84px}
.sf .close h2{font-size:clamp(30px,4.2vw,52px);letter-spacing:-.028em;font-weight:800;margin-bottom:14px;line-height:1.05;text-wrap:balance}
.close p{font-size:17.5px;color:var(--ink-2);max-width:48ch;margin:0 auto}
.bigbtn{display:inline-block;margin-top:26px;background:var(--green);color:#FFF8EC;text-decoration:none;
  padding:16px 30px;border-radius:14px;font-size:17px;font-weight:800;border:none;cursor:pointer;font-family:inherit;
  box-shadow:0 6px 0 rgba(0,0,0,.25);transition:transform .15s,box-shadow .15s,background .15s}
.bigbtn:hover{background:var(--green-2);transform:translateY(-2px)}
.bigbtn.amber{background:var(--amber);color:#1D221F}
.bigbtn.amber:hover{background:#F5B649}
/* the same for links drawn as buttons (Continue to Meta, Email us) */
.sf a.bigbtn{color:#FFF8EC}
.sf a.bigbtn.amber{color:#1D221F}

/* ── footer ── */
.hs-foot{border-top:1px solid var(--line)}
.sffoot{padding:52px 0 40px;display:grid;grid-template-columns:1.4fr 1fr 1fr;gap:32px;font-size:15px;color:var(--ink-2);line-height:1.7}
.sffoot h5{font-size:12px;font-weight:800;letter-spacing:.12em;text-transform:uppercase;color:var(--ink-faint);margin-bottom:10px}
.sffoot button{background:none;border:none;color:var(--ink-2);font-size:15px;cursor:pointer;padding:4px 0;display:block;
  font-family:inherit;text-align:left}
.sffoot button:hover{color:var(--green)}
.sf .sffoot a{display:block;color:var(--ink-2);text-decoration:none;padding:4px 0}
.sf .sffoot a:hover{color:var(--green)}
.footlogo{height:48px;width:auto;display:block;margin:0 0 14px}
.hs-trust{display:flex;align-items:center;gap:8px;margin-top:14px;font-size:13.5px;font-weight:700;line-height:1.4;color:var(--green)}
.hs-trust i{width:7px;height:7px;border-radius:50%;background:#1FA36B;flex-shrink:0}
.legal{border-top:1px solid var(--line);padding:20px 0 40px;font-size:13px;color:var(--ink-faint);line-height:1.7}

/* ── responsive ── */
@media (max-width:1000px){
  .stage{grid-template-columns:1fr;gap:34px;justify-items:center}
  .deskwrap{width:100%;max-width:520px}
  .logincard{max-width:430px}
  .hs-receipt{grid-template-columns:1fr;gap:48px;padding:84px 0}
  .hs-steps{grid-template-columns:repeat(2,minmax(0,1fr))}
  .hs-steps::before{display:none}
}
@media (max-width:900px){
  .menu{display:none}
  .menu.open{display:flex;position:absolute;top:calc(100% + 6px);left:16px;right:16px;flex-direction:column;
    align-items:stretch;background:var(--card);border-radius:16px;padding:10px;z-index:30;
    box-shadow:0 18px 40px rgba(10,40,30,.28)}
  .menu.open .mlink,.sf .menu.open a.mlink{color:var(--ink);text-align:left;padding:12px 14px}
  .menu.open .mlink.on{background:var(--amber-soft);color:var(--green)}
  .menu.open .mlink.on::after{display:none}
  .menu.open .navlink{margin:6px 0 0;text-align:center}
  .menu.open .hs-login-menu{display:none}
  .hs-login-bar{display:inline-flex;align-items:center;margin-left:auto;min-height:44px}
  .burger{display:grid}
  .hs-loginpage{grid-template-columns:1fr;gap:30px;padding:22px 0 64px}
  .three,.inc,.vals,.split,.sffoot,.botlist{grid-template-columns:1fr}
  .sec{padding:52px 0}
  .hs-qa{grid-template-columns:1fr}
}
@media (min-width:620px) and (max-width:900px){
  .three,.inc,.vals,.sffoot,.botlist{grid-template-columns:1fr 1fr}
  .three .c:last-child:nth-child(odd),
  .inc .r:last-child:nth-child(odd){grid-column:1 / -1}
}
@media (max-width:640px){
  .hs-awning{--sw:40px;--sh:20px;--stripes:30px}
  .hs-sign{display:none}
  .hs-shop{margin-top:24px;padding-top:0}
  .hs-hero{padding:22px 0 56px}
  .hs-herotext{gap:12px}
  .hs-hero .hs-kick{font-size:17px}
  .sf .hs-hero h1{font-size:clamp(36px,10.5vw,46px)}
  .hs-hero .hs-sub{font-size:17px}
  .hs-story,.hs-counter{padding:64px 0}
  .hs-shops{padding:64px 0 58px}
  .hs-steps{grid-template-columns:1fr}
  .hs-receipt{padding:64px 0}
  .hs-till{transform:rotate(-1deg);max-width:360px}
  .hs-paper{padding:22px 20px 18px;font-size:12.5px}
  .hs-shutin{padding:72px 0}
  .phead{padding:36px 0 4px}
}
/* short laptop screens (1366×768 and the like): a slimmer awning and
   headline, so the Stage is on screen, and playing, as the page opens */
@media (min-width:641px) and (max-height:820px){
  .hs-awning{--sw:48px;--sh:24px;--stripes:32px}
  .hs-hero{padding-top:14px}
  .sf .hs-hero h1{font-size:clamp(38px,4.6vw,66px)}
  .hs-shop{margin-top:22px}
}
@media (max-width:430px){
  .sf .w{padding:0 16px}
  .sec{padding:42px 0}
  .close{padding:48px 0 54px}
  .band{padding:38px 0}
  .band>div{padding:0 18px!important}
  .cform,.logincard{padding:20px}
  .cform .inp,.cform textarea{font-size:16px}
  .tags span{font-size:14px;padding:8px 14px}
  .bigbtn{padding:14px 24px;font-size:16px}
  .phone{width:270px;height:508px}
  .dstack{padding:13px;min-height:210px}
  .hs-shop{width:calc(100% + 16px);margin-left:-8px;margin-right:-8px}
  .hs-window{border-width:8px;padding-left:6px;padding-right:6px;border-radius:50% 50% 14px 14px/80px 80px 14px 14px}
  .hs-sill{margin:0 -4px}
  .hs-btn{font-size:17px;padding:16px 22px}
  .hs-kick{font-size:19px}
}
@media (max-width:360px){
  .sf .w{padding:0 13px}
  .navmark{height:32px}
  .three .c,.val{padding:20px 18px}
  .phone{width:248px;height:474px;border-radius:32px}
  .bub{font-size:12px}
  .dkpis b{font-size:16px}
}
@media (prefers-reduced-motion:reduce){
  .phone{animation:none}
  .bub,.docket,.dact{animation:none!important}
  .bdot,.pulse,.dlive.on::before{animation:none}
  .hs-sign,.hs-new i,.hs-note,.hs-wait{animation:none}
  .hs-btn,.bigbtn,.three .c,.navlink{transition:none}
}
`;
