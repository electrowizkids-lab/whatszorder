// src/Landing.jsx — Yanvio public site · "The Stage"
// ─────────────────────────────────────────────────────────────
// Built around the one moment that sells this product: a customer
// texts, and a paid order lands on the merchant's screen. That
// moment is the hero, at full size, playing on a loop — not a
// feature buried three sections down.
//
// Everything else on the page exists to explain what you just
// watched. The inner pages (About / Services / Clients / Contact /
// Privacy) are carried over unchanged from the previous build.
//
// Self-contained on purpose: App.jsx only needs to import this.
// ─────────────────────────────────────────────────────────────
import { useState, useEffect, useRef } from 'react';

const API = import.meta.env.VITE_API_URL || 'http://localhost:3000';

// The Meta-hosted Embedded Signup link. Kept in .env so the config id can
// change without touching source. If it's unset the signup page still
// renders, but points people at email rather than a dead button.
const SIGNUP_URL = import.meta.env.VITE_SIGNUP_URL || '';

const SITE_NAV = [
  ['home', 'Home'], ['about', 'About'], ['services', 'Services'],
  ['clients', 'Clients'], ['contact', 'Contact'],
];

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
    <img src="/yanvio-mark.png" alt="" width={size} height={size} onError={() => setFailed(true)}
      style={{ display: 'block', objectFit: 'contain', flexShrink: 0 }} />
  );
}

const Err = ({ text }) => (
  <div style={{ marginTop: 12, background: '#FDECEC', color: '#C0392B', fontSize: 13,
    padding: '9px 12px', borderRadius: 9, lineHeight: 1.45 }}>{text}</div>
);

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
   HOME
   ═══════════════════════════════════════════════════════════ */
function HomePage({ go }) {
  return (
    <>
      <Reveal as="section" className="sec" style={{ paddingTop: 54 }}>
        <div className="kick">What just happened</div>
        <h2 className="dsp">Nobody downloaded anything.<br />Nobody rang anybody.</h2>
        <p className="lead">
          Your customer used the app already on their phone. You got an order you can pack,
          with the money already in your account. That is the entire product.
        </p>
        <div className="three">
          {[
            ['They text your number', 'The same number on your shopfront and your van. No new app, no account to make, no link to remember.'],
            ['Yanvio takes it from there', 'Your price list, their basket, the total, the payment. All inside the chat, in the time it takes to boil a kettle.'],
            ['You pack it', 'It lands on your screen the second the money clears. One tap marks it done and texts your customer.'],
          ].map(([h, p], i) => (
            <Reveal className="c" key={h} delay={i * 90}>
              <div className="n">{i + 1}</div>
              <h3 className="dsp">{h}</h3><p>{p}</p>
            </Reveal>
          ))}
        </div>
      </Reveal>

      <div className="band bandround">
        <div className="w">
          <div className="bandgrid">
            <Reveal>
              <div className="bkick">Why it's different</div>
              <h2 className="dsp" style={{ color: '#fff' }}>Your number. Your money.<br />Your customers.</h2>
            </Reveal>
            <div className="bcols">
              {[
                ['Keep the number you have', 'Yanvio works alongside the WhatsApp Business app already on your phone. Your chats, your contacts, your history — nothing moves.'],
                ['Answer whenever you like', 'Pick up your phone and reply and Yanvio steps back from that conversation automatically. It never talks over you.'],
                ['Payments go straight to you', 'Connect your own Stripe account. Money moves from your customer to your bank. Yanvio never holds a penny of it.'],
                ['Nothing for customers to learn', 'No app, no sign-up, no password. They already know how to send you a message.'],
              ].map(([h, p], i) => (
                <Reveal className="bcol" key={h} delay={i * 70}>
                  <h4>{h}</h4><p>{p}</p>
                </Reveal>
              ))}
            </div>
          </div>
        </div>
      </div>

      <Reveal as="section" className="sec">
        <div className="kick">We solve real problems</div>
        <h2 className="dsp">What can we do for you?</h2>
        <div className="three">
          {PRODUCTS.map(([h, p], i) => (
            <Reveal className="c" key={h} delay={i * 90}>
              <div className="n">{i + 1}</div>
              <h3 className="dsp">{h}</h3><p>{p}</p>
            </Reveal>
          ))}
        </div>
        <div className="soon">
          <h3 className="dsp">Launching soon</h3>
          <p>Reach out for demos, details, and partnerships at <a href="mailto:info@yanvio.com">info@yanvio.com</a></p>
        </div>
      </Reveal>

      <Reveal as="section" className="sec" style={{ paddingTop: 0 }}>
        <div className="kick">Getting going</div>
        <h2 className="dsp">Set up in an afternoon</h2>
        <div className="three">
          {[
            ['Connect your WhatsApp', 'One link, a few taps, done. You keep using your phone exactly as you do now.'],
            ['Add what you sell', 'Items, sizes, prices, photos. Change them whenever you like and the chat updates instantly.'],
            ['Connect your bank', 'Link your own Stripe account and start taking payments the same day.'],
          ].map(([h, p], i) => (
            <Reveal className="c" key={h} delay={i * 90}>
              <div className="n">{i + 1}</div>
              <h3 className="dsp">{h}</h3><p>{p}</p>
            </Reveal>
          ))}
        </div>
      </Reveal>

      <section className="close">
        <Reveal>
          <h2 className="dsp">Ready to take orders this week?</h2>
          <p>Connect your WhatsApp in about five minutes. Nothing on your phone changes.</p>
          <div style={{ display: 'flex', gap: 12, justifyContent: 'center', flexWrap: 'wrap' }}>
            <button className="bigbtn" onClick={() => go('signup')}>Connect your WhatsApp</button>
            <button className="bigbtn" style={{ background: 'transparent', color: 'var(--green)',
              boxShadow: 'inset 0 0 0 1.5px var(--line)' }} onClick={() => go('contact')}>Talk to us first</button>
          </div>
        </Reveal>
      </section>
    </>
  );
}

/* ═══════════════════════════════════════════════════════════
   INNER PAGES — carried over unchanged
   ═══════════════════════════════════════════════════════════ */
function SoonBox() {
  return (
    <div className="soon">
      <h3 className="dsp">Launching soon</h3>
      <p>Reach out for demos, details, and partnerships at <a href="mailto:info@yanvio.com">info@yanvio.com</a></p>
    </div>
  );
}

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
        <SoonBox />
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

      <section className="sec" style={{ paddingTop: 0 }}>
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
        <SoonBox />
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
        <b style={{ color: 'var(--ink)' }}>Last updated:</b> 15 September 2026 &nbsp;·&nbsp;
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
            <Row a="IONOS" b="Hosts the website." />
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
        deletes them or closes their account. Server logs are kept for a short period for security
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

function ContactPage() {
  const [f, setF] = useState({ name: '', phone: '', email: '', msg: '' });
  const send = () => {
    const body = `Name: ${f.name}%0D%0APhone: ${f.phone}%0D%0AEmail: ${f.email}%0D%0A%0D%0A${f.msg}`;
    window.location.href = `mailto:info@yanvio.com?subject=Enquiry from ${encodeURIComponent(f.name || 'the Yanvio site')}&body=${body}`;
  };
  return (
    <>
      <section className="sec">
        <div className="split">
          <div className="cform">
            <label>Name</label>
            <input className="inp" value={f.name} onChange={e => setF({ ...f, name: e.target.value })} placeholder="Your name" />
            <label>Phone</label>
            <input className="inp" value={f.phone} onChange={e => setF({ ...f, phone: e.target.value })} placeholder="Your number" />
            <label>Email</label>
            <input className="inp" value={f.email} onChange={e => setF({ ...f, email: e.target.value })} placeholder="you@business.co.uk" />
            <label>Write us</label>
            <textarea value={f.msg} onChange={e => setF({ ...f, msg: e.target.value })} placeholder="How can we help?" />
            <button className="btn" style={{ width: '100%', marginTop: 16 }} onClick={send}>Send</button>
          </div>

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
              <div className="d"><h4>We're on the map</h4><p>6 Winstanley Lane<br />Milton Keynes MK5 7BT<br />United Kingdom</p></div>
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
function ConnectedPage({ go }) {
  const step = (n, title, body) => (
    <div style={{ display: 'flex', gap: 15, alignItems: 'flex-start', padding: '17px 0', borderTop: '1px solid var(--line)' }}>
      <div style={{ width: 27, height: 27, borderRadius: '50%', flexShrink: 0, background: 'var(--green)',
        color: '#fff', display: 'grid', placeItems: 'center', fontSize: 13, fontWeight: 700 }}>{n}</div>
      <div>
        <div style={{ fontWeight: 700, fontSize: 15.5, marginBottom: 4 }}>{title}</div>
        <div style={{ fontSize: 14.5, lineHeight: 1.65, color: 'var(--ink-2)' }}>{body}</div>
      </div>
    </div>
  );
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
      {step(1, 'Log in with the number you just connected',
        'Not your personal number — the business number your customers already message. We send a 6-digit code to it.')}
      {step(2, 'Add what you sell',
        'Three or four items is plenty to begin with. This becomes the list your customers tap through inside WhatsApp.')}
      {step(3, 'Connect your Stripe account',
        'Payments go straight from your customer to your own bank. Yanvio never holds your money at any point.')}
      {step(4, 'Send yourself a test order',
        'Message your own business number, type menu, and walk through it the way a customer would. Two minutes, and it tells you everything.')}
      <div style={{ marginTop: 30, display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
        <button className="btn" onClick={() => { go('home'); setTimeout(() => { window.location.hash = 'login'; }, 60); }}>
          Log in to Yanvio
        </button>
        <span style={{ fontSize: 13.5, color: 'var(--ink-faint)' }}>
          Just finished signing up? Give it a minute before logging in.
        </span>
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
function SignupPage({ go }) {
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
          <button className="bigbtn" style={{ ...linkbtn, background: '#fff', color: 'var(--green)',
            boxShadow: 'inset 0 0 0 1.5px var(--line)', padding: '11px 22px', fontSize: 14.5 }}
            onClick={() => { go('home'); setTimeout(() => { window.location.hash = 'login'; }, 60); }}>
            Log in to Yanvio
          </button>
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
          <input className="inp mono" style={{ marginTop: 7 }} value={phone} inputMode="tel"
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
          <input className="inp mono" autoFocus inputMode="numeric" value={code}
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
  about: 'About us', services: 'Our services', clients: 'Our clients',
  contact: 'Contact us', privacy: 'Privacy Policy', terms: 'Terms of Service',
  connected: "You're connected", 'connect-failed': "That didn't finish",
  signup: 'Connect your WhatsApp',
};
const SUBS = {
  about: 'Behind the scenes at Yanvio',
  services: 'Just say the word — we can automate it',
  clients: 'Built on trust and collaboration',
  contact: "We'd love to hear from you",
  privacy: 'How Yanvio handles personal data',
  terms: 'The agreement between you and YANVIO LTD',
  connected: 'Your WhatsApp is linked to Yanvio — here is what happens next',
  'connect-failed': 'Nothing was changed on your WhatsApp account',
  signup: 'About ten minutes, and nothing on your phone changes',
};
const DEEP = ['privacy', 'terms', 'connected', 'connect-failed', 'signup'];

export default function Landing({ onLogin }) {
  const [page, setPage] = useState('home');
  const [menu, setMenu] = useState(false);
  const [stuck, setStuck] = useState(false);

  useEffect(() => {
    const fromHash = () => {
      const h = (window.location.hash || '').replace('#', '');
      if (DEEP.includes(h)) setPage(h);
    };
    fromHash();
    window.addEventListener('hashchange', fromHash);
    return () => window.removeEventListener('hashchange', fromHash);
  }, []);

  useEffect(() => {
    const onScroll = () => setStuck(window.scrollY > 12);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const go = (p) => { setPage(p); setMenu(false); window.scrollTo({ top: 0, behavior: 'smooth' }); };
  const home = page === 'home';

  return (
    <div className="sf">
      <style>{CSS}</style>

      <div className={`awning ${home ? 'tall' : 'short'}`} style={{ position: 'relative' }}>
        <div className={`navwrap${stuck ? ' stuck' : ''}`}>
          <div className="w">
            <nav className="sfnav">
              <button className="sflogo dsp" onClick={() => go('home')} aria-label="Yanvio home">
                <img src="/yanvio-mark.png" alt="Yanvio" className="navmark" />
              </button>
              <button className="burger" onClick={() => setMenu(m => !m)}>{menu ? '✕' : '☰'}</button>
              <div className={`menu${menu ? ' open' : ''}`}>
                {SITE_NAV.map(([id, label]) => (
                  <button key={id} className={`mlink${page === id ? ' on' : ''}`} onClick={() => go(id)}>{label}</button>
                ))}
                <a href="#login" className="mlink" onClick={() => { setMenu(false); setPage('home'); }}>Log in</a>
                <button className="navlink" onClick={() => go('signup')}>Get started</button>
              </div>
            </nav>
          </div>
        </div>

        <div className="w">
          {home && (
            <section className="hero">
              <div className="herotop">
                <div className="badge">
                  <span className="bdot" />
                  Meta-approved WhatsApp Tech Provider · Registered in the UK
                </div>
                <h1 className="dsp">A text message in.<br /><u>A paid order out.</u></h1>
                <p>
                  Your customers message the number they already have. Yanvio takes the order,
                  takes the payment, and puts it on your screen ready to pack.
                </p>
                <div className="herocta">
                  <button className="bigbtn amber" onClick={() => go('signup')}>Connect your WhatsApp</button>
                  <a href="#login" className="ghost" style={{ textDecoration: 'none' }}>Log in</a>
                </div>
              </div>
              <OrderStage />
            </section>
          )}

          {!home && (
            <div className="phead">
              <h1 className="dsp">{TITLES[page]}</h1>
              <p className="kk">{SUBS[page]}</p>
            </div>
          )}
        </div>
      </div>

      <div className="w">
        {home && <HomePage go={go} />}
        {page === 'about' && <AboutPage go={go} />}
        {page === 'services' && <ServicesPage go={go} />}
        {page === 'clients' && <ClientsPage go={go} />}
        {page === 'contact' && <ContactPage />}
        {page === 'privacy' && <PrivacyPage />}
        {page === 'connected' && <ConnectedPage go={go} />}
        {page === 'connect-failed' && <ConnectFailedPage go={go} />}
        {page === 'signup' && <SignupPage go={go} />}
      </div>

      {home && (
        <div className="w">
          <section className="loginsec">
            <Reveal className="loginpitch">
              <div className="kick">Already with us?</div>
              <h2 className="dsp">Your orders are waiting</h2>
              <p>
                Sign in with the WhatsApp number you registered. We'll text you a six-digit code —
                no password to forget, nothing to reset at six in the morning.
              </p>
            </Reveal>
            <Reveal delay={120}>
              <div className="logincard"><LoginCard onLogin={onLogin} /></div>
            </Reveal>
          </section>
        </div>
      )}

      <div className="w">
        <footer className="sffoot">
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 11 }}>
              <Mark size={30} radius={9} />
              <span className="dsp" style={{ fontSize: 18, color: 'var(--ink)' }}>Yanvio</span>
            </div>
            <div>Turn WhatsApp conversations into automated order workflows — simple, scalable, and built for SMEs.</div>
          </div>
          <div>
            <h5>Quick links</h5>
            {SITE_NAV.slice(1).map(([id, label]) => (
              <button key={id} onClick={() => go(id)}>{label}</button>
            ))}
            <button onClick={() => go('privacy')}>Privacy Policy</button>
          </div>
          <div>
            <h5>Get in touch</h5>
            <div><a href="mailto:info@yanvio.com" style={{ color: 'var(--green-2)', fontWeight: 600 }}>info@yanvio.com</a></div>
            <div>6 Winstanley Lane<br />Milton Keynes MK5 7BT<br />United Kingdom</div>
            <div style={{ marginTop: 8 }}>Open Mon–Fri, 9am–6pm</div>
          </div>
        </footer>
        <div className="legal">
          Yanvio is operated by YANVIO LTD, a company registered in England and Wales, company number 17382620.
          Registered office: 6 Winstanley Lane, Milton Keynes, MK5 7BT, United Kingdom. © 2026 YANVIO LTD. All rights reserved.
        </div>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════
   STYLE
   ═══════════════════════════════════════════════════════════ */
const CSS = `
.sf{
  --green:#14483A; --green-2:#1B5E4A; --green-ink:#0E3529; --green-deep:#0B2C22;
  --cream:#FCFCFA; --amber:#F0A830; --amber-soft:#FDF3E1;
  --ink:#1A1D1B; --ink-2:#565C58; --ink-faint:#8E948F; --line:#E6E9E6;
  background:var(--cream); color:var(--ink); min-height:100vh; overflow-x:hidden;
}
.sf *{box-sizing:border-box}
.sf .w{max-width:1120px;margin:0 auto;padding:0 24px}
.sf .dsp{color:var(--ink)}
.sf .mono{font-family:'JetBrains Mono',ui-monospace,monospace}

.awning{background:var(--green);position:relative;color:#fff;
  background-image:radial-gradient(1100px 440px at 78% -8%,rgba(240,168,48,.17),transparent 62%),
                   radial-gradient(760px 340px at 8% 108%,rgba(27,94,74,.85),transparent 68%)}
.awning.tall{padding-bottom:58px}
.awning.short{padding-bottom:44px}
.awning::after{content:'';position:absolute;left:0;right:0;bottom:-21px;height:22px;
  background:var(--green);z-index:1;
  -webkit-mask:radial-gradient(circle 21px at 50% 0,#0000 99%,#000) 50% 0/44px 100% repeat-x;
  mask:radial-gradient(circle 21px at 50% 0,#0000 99%,#000) 50% 0/44px 100% repeat-x;
  transform:scaleY(-1)}

.navwrap{position:sticky;top:0;z-index:50;transition:box-shadow .25s,background .25s,backdrop-filter .25s}
.navwrap.stuck{box-shadow:0 2px 24px rgba(0,0,0,.26);background:rgba(14,53,41,.9);backdrop-filter:blur(12px)}
.sfnav{display:flex;align-items:center;gap:14px;padding:15px 0}
.sflogo{background:none;border:none;padding:0;cursor:pointer;display:flex;align-items:center}
.navmark{height:36px;width:auto;display:block;object-fit:contain;
  filter:drop-shadow(0 2px 6px rgba(0,0,0,.18));transition:transform .2s,filter .2s}
.sflogo:hover .navmark{transform:translateY(-1px);filter:drop-shadow(0 5px 12px rgba(0,0,0,.26))}
.menu{display:flex;gap:4px;margin-left:auto;align-items:center}
.mlink{background:none;border:none;color:rgba(255,255,255,.74);font-size:14.5px;font-weight:600;
  padding:9px 14px;border-radius:9px;cursor:pointer;transition:.16s;position:relative;font-family:inherit}
.mlink:hover,.mlink.on{color:#fff}
.mlink.on::after{content:'';position:absolute;left:14px;right:14px;bottom:2px;height:2px;border-radius:2px;background:var(--amber)}
.navlink{padding:9px 18px;border-radius:9px;text-decoration:none;font-weight:700;font-size:14px;
  background:var(--amber);color:var(--green-ink);margin-left:8px;transition:.16s;
  border:none;cursor:pointer;font-family:inherit}
.navlink:hover{filter:brightness(1.07);transform:translateY(-1px)}
.burger{display:none;margin-left:auto;background:rgba(255,255,255,.14);border:none;color:#fff;
  width:38px;height:38px;border-radius:9px;cursor:pointer;font-size:17px}

/* ── hero ── */
/* .sf .dsp sets ink for the whole site, which out-specifies a bare
   .hero h1 and paints the headline near-black on dark green. These
   two selectors carry more weight, so white wins on the awning. */
.sf .hero h1,.sf .phead h1{color:#fff}
.hero{padding:26px 0 0;text-align:center}
.herotop{max-width:820px;margin:0 auto}
.badge{display:inline-flex;align-items:center;gap:9px;background:rgba(255,255,255,.1);
  border:1px solid rgba(255,255,255,.17);color:rgba(255,255,255,.9);font-size:12.5px;font-weight:600;
  padding:7px 15px;border-radius:30px;letter-spacing:.01em;backdrop-filter:blur(6px)}
.bdot{width:7px;height:7px;border-radius:50%;background:#4ADE80;box-shadow:0 0 0 0 rgba(74,222,128,.6);
  animation:bpulse 2.4s infinite}
@keyframes bpulse{0%{box-shadow:0 0 0 0 rgba(74,222,128,.55)}70%{box-shadow:0 0 0 9px rgba(74,222,128,0)}100%{box-shadow:0 0 0 0 rgba(74,222,128,0)}}
.hero h1{font-size:clamp(34px,5.3vw,58px);line-height:1.04;letter-spacing:-.035em;font-weight:800;margin:16px 0 0}
.hero h1 u{text-decoration:none;color:var(--amber)}
.hero p{font-size:clamp(16px,1.75vw,18.5px);line-height:1.58;color:rgba(255,255,255,.84);margin:15px auto 0;max-width:56ch}
.herocta{display:flex;gap:13px;align-items:center;margin-top:22px;flex-wrap:wrap;justify-content:center}
.bigbtn.amber{background:var(--amber);color:var(--green-ink);margin-top:0;box-shadow:0 10px 28px rgba(240,168,48,.3)}
.bigbtn.amber:hover{background:#F5B649;transform:translateY(-2px)}
.ghost{background:rgba(255,255,255,.1);border:1px solid rgba(255,255,255,.22);color:#fff;
  padding:15px 30px;border-radius:12px;font-size:16px;font-weight:700;cursor:pointer;
  transition:.16s;font-family:inherit}
.ghost:hover{background:rgba(255,255,255,.17)}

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

/* ── body sections ── */
.phead{padding:30px 0 6px}
.phead h1{font-size:clamp(34px,5vw,52px);line-height:1.06;letter-spacing:-.03em;font-weight:800;color:#fff}
.phead .kk{font-size:16.5px;color:rgba(255,255,255,.8);margin-top:14px;max-width:52ch;line-height:1.6}

.sf .card{background:transparent;border:none;padding:0!important}
.sf .inp{width:100%;padding:11px 13px;font-size:14.5px;font-family:inherit;background:#fff;
  border:1.5px solid var(--line);color:var(--ink);border-radius:10px;outline:none;transition:.14s}
.sf .inp:focus{border-color:var(--green-2);box-shadow:0 0 0 3px rgba(27,94,74,.12)}
.sf .inp::placeholder{color:var(--ink-faint)}
.sf .btn{border:none;border-radius:10px;padding:12px 20px;font-size:14.5px;font-weight:700;
  background:var(--green);color:#fff;cursor:pointer;transition:.16s;font-family:inherit}
.sf .btn:hover{background:var(--green-2)}
.sf .btn:disabled{opacity:.55;cursor:default}

.sec{padding:70px 0}
.kick{font-size:12px;font-weight:800;letter-spacing:.14em;text-transform:uppercase;color:var(--green-2)}
.sec h2{font-size:clamp(26px,3.6vw,40px);letter-spacing:-.03em;font-weight:800;margin:12px 0 12px;line-height:1.1}
.sec .lead{font-size:16.5px;color:var(--ink-2);max-width:58ch;line-height:1.65}

.three{display:grid;grid-template-columns:repeat(3,1fr);gap:20px;margin-top:40px}
.three .c{padding:26px 22px;background:#fff;border:1px solid var(--line);border-radius:16px;
  transition:transform .22s,box-shadow .22s}
.three .c:hover{transform:translateY(-4px);box-shadow:0 16px 38px rgba(20,72,58,.11)}
.three .n{width:34px;height:34px;border-radius:10px;background:var(--green);color:#fff;
  display:grid;place-items:center;font-weight:800;font-size:15px;margin-bottom:15px}
.three h3{font-size:17.5px;font-weight:700;margin-bottom:8px;letter-spacing:-.015em}
.three p{font-size:14.5px;color:var(--ink-2);line-height:1.6}

.inc{display:grid;grid-template-columns:1fr 1fr;gap:24px 42px;margin-top:36px}
.inc .r h3{font-size:17px;font-weight:700;margin-bottom:7px;display:flex;gap:10px;align-items:baseline}
.inc .r h3 span{color:var(--green-2)}
.inc .r p{font-size:14.5px;color:var(--ink-2);line-height:1.6;padding-left:25px}

.band{background:var(--green);color:#fff;padding:52px 0}
.bandround{border-radius:24px;margin:10px 0 0;padding:56px 0;
  background-image:radial-gradient(760px 300px at 88% 0%,rgba(240,168,48,.15),transparent 60%)}
.band h2{font-size:clamp(23px,3.1vw,34px);font-weight:800;letter-spacing:-.028em;line-height:1.12}
.band p{color:rgba(255,255,255,.82);font-size:16px;margin-top:12px;max-width:56ch;line-height:1.6}
.bandgrid{display:grid;grid-template-columns:.85fr 1.15fr;gap:46px;align-items:start}
.bkick{font-size:12px;font-weight:800;letter-spacing:.14em;text-transform:uppercase;color:var(--amber);margin-bottom:12px}
.bcols{display:grid;grid-template-columns:1fr 1fr;gap:28px 34px}
.bcol h4{font-size:16px;font-weight:700;color:#fff;margin-bottom:7px}
.bcol p{font-size:14.5px;color:rgba(255,255,255,.76);line-height:1.62;margin-top:0}

.tags{display:flex;flex-wrap:wrap;gap:10px;margin-top:22px}
.tags span{padding:9px 17px;border-radius:24px;background:rgba(255,255,255,.13);font-size:14.5px}

.soon{background:var(--amber-soft);border:1px solid #F3E2C0;border-radius:16px;padding:26px 24px;
  margin-top:36px;text-align:center}
.soon h3{font-size:21px;font-weight:800;letter-spacing:-.02em}
.soon p{font-size:15.5px;color:var(--ink-2);margin-top:9px;line-height:1.6}
.soon a{color:var(--green-2);font-weight:700}

.vals{display:grid;grid-template-columns:1fr 1fr;gap:22px;margin-top:36px}
.val{padding:22px;background:#fff;border:1px solid var(--line);border-radius:14px}
.val h4{font-size:16.5px;font-weight:700;margin-bottom:7px}
.val p{font-size:14.5px;color:var(--ink-2);line-height:1.6}

.split{display:grid;grid-template-columns:1fr 1fr;gap:44px;align-items:start;margin-top:36px}
.split p{font-size:15.5px;color:var(--ink-2);line-height:1.7;margin-bottom:14px}

.cform{background:#fff;border:1px solid var(--line);border-radius:18px;padding:26px;
  box-shadow:0 10px 34px rgba(20,72,58,.07)}
.cform label{display:block;font-size:12px;font-weight:700;letter-spacing:.07em;
  text-transform:uppercase;color:var(--ink-faint);margin:14px 0 6px}
.cform label:first-of-type{margin-top:0}
.cform textarea{width:100%;padding:11px 13px;font-size:14.5px;font-family:inherit;
  border:1.5px solid var(--line);border-radius:10px;background:#fff;color:var(--ink);
  outline:none;min-height:104px;resize:vertical}
.cform textarea:focus{border-color:var(--green-2)}
.cdetail{display:grid;gap:22px}
.cdetail .d h4{font-size:12px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;
  color:var(--green-2);margin-bottom:6px}
.cdetail .d p{font-size:16px;line-height:1.6;color:var(--ink)}

.loginsec{display:grid;grid-template-columns:1fr 400px;gap:52px;align-items:center;
  padding:12px 0 74px}
.loginpitch h2{font-size:clamp(25px,3.3vw,36px);letter-spacing:-.03em;font-weight:800;margin:11px 0 13px}
.loginpitch p{font-size:16px;color:var(--ink-2);line-height:1.68;max-width:46ch}
.logincard{background:#fff;border-radius:18px;padding:26px;box-shadow:0 22px 60px rgba(10,40,30,.14);
  border:1px solid var(--line)}

.close{text-align:center;padding:70px 0 78px}
.close h2{font-size:clamp(26px,3.8vw,42px);letter-spacing:-.032em;font-weight:800;margin-bottom:13px}
.close p{font-size:16.5px;color:var(--ink-2);max-width:48ch;margin:0 auto}
.bigbtn{display:inline-block;margin-top:26px;background:var(--green);color:#fff;text-decoration:none;
  padding:15px 36px;border-radius:12px;font-size:16px;font-weight:700;transition:.16s;border:none;
  cursor:pointer;font-family:inherit}
.bigbtn:hover{background:var(--green-2);transform:translateY(-2px)}

.sffoot{border-top:1px solid var(--line);padding:34px 0 44px;display:grid;
  grid-template-columns:1.4fr 1fr 1fr;gap:32px;font-size:14px;color:var(--ink-2);line-height:1.7}
.sffoot h5{font-size:11.5px;font-weight:800;letter-spacing:.12em;text-transform:uppercase;
  color:var(--ink-faint);margin-bottom:10px}
.sffoot button{background:none;border:none;color:var(--ink-2);font-size:14px;cursor:pointer;
  padding:0 0 6px;display:block;font-family:inherit}
.sffoot button:hover{color:var(--green-2)}
.legal{border-top:1px solid var(--line);padding:20px 0 40px;font-size:12.5px;color:var(--ink-faint);line-height:1.7}

/* ── responsive ── */
@media (max-width:1000px){
  .stage{grid-template-columns:1fr;gap:34px;justify-items:center}
  .deskwrap{width:100%;max-width:520px}
  .bandgrid{grid-template-columns:1fr;gap:28px}
  .loginsec{grid-template-columns:1fr;gap:28px;padding-bottom:58px}
  .logincard{max-width:430px}
}
@media (max-width:900px){
  .menu{display:none}
  .menu.open{display:flex;position:absolute;top:62px;left:16px;right:16px;flex-direction:column;
    align-items:stretch;background:#fff;border-radius:14px;padding:10px;z-index:30;
    box-shadow:0 18px 40px rgba(10,40,30,.28)}
  .menu.open .mlink{color:var(--ink);text-align:left}
  .menu.open .mlink.on{background:var(--amber-soft);color:var(--green)}
  .menu.open .navlink{margin:6px 0 0;text-align:center}
  .burger{display:block}
  .three,.inc,.vals,.split,.sffoot,.bcols{grid-template-columns:1fr}
  .sec{padding:52px 0}
  .hero{padding-top:24px}
}
@media (min-width:620px) and (max-width:900px){
  .three,.inc,.vals,.sffoot,.bcols{grid-template-columns:1fr 1fr}
  .three .c:last-child:nth-child(odd),
  .inc .r:last-child:nth-child(odd){grid-column:1 / -1}
}
@media (max-width:430px){
  .sf .w{padding:0 16px}
  .sec{padding:42px 0}
  .close{padding:48px 0 54px}
  .phead{padding:22px 0 4px}
  .band{padding:38px 0}
  .bandround{padding:40px 0;border-radius:18px}
  .band>div,.awning .band>div{padding:0 18px!important}
  .cform,.logincard{padding:20px}
  .tags span{font-size:13.5px;padding:8px 14px}
  .herocta{gap:10px}
  .bigbtn,.ghost{padding:13px 24px;font-size:15px}
  .phone{width:270px;height:508px}
  .dstack{padding:13px;min-height:210px}
}
@media (max-width:360px){
  .sf .w{padding:0 13px}
  .navmark{height:30px}
  .three .c,.val{padding:19px 17px}
  .phone{width:248px;height:474px;border-radius:32px}
  .bub{font-size:12px}
  .dkpis b{font-size:16px}
}
@media (prefers-reduced-motion:reduce){
  .phone{animation:none}
  .bub,.docket,.dact{animation:none!important}
  .bdot,.pulse,.dlive.on::before{animation:none}
}
`;
