// src/App.jsx — Yanvio · "The Pass"
// ─────────────────────────────────────────────────────────────
// Light-first editorial design (deliberate counter-programming to
// the dark + electric-accent default). 248px sidebar on desktop,
// native-feeling bottom tabs on mobile, ⌘K command palette,
// light/dark themes shipped together.
//
// Signature element: the DOCKET — spike hole, perforated tear,
// mono serial, status spine. Grounded in the merchant's counter.
//
// All API calls, socket handling and business logic are IDENTICAL
// to the previous version. This is a presentation rebuild.
// ─────────────────────────────────────────────────────────────
import { useState, useEffect, useRef, useCallback, useMemo, lazy, Suspense } from 'react';
import {
  Search, Send, Clock, Loader, CheckCircle2, X, Phone, LogOut,
  Plus, Trash2, ArrowUp, ArrowDown, CreditCard, Store, Receipt,
  MessagesSquare, Tags, SlidersHorizontal, Sun, Moon,
  TrendingUp, Inbox, ChevronRight, ChevronDown, Circle, ImagePlus, MapPin, Menu, BarChart3,
  Pencil, AlertTriangle,
} from 'lucide-react';
import { io } from 'socket.io-client';
import Landing from './Landing';
import ShopSetup from './ShopSetup';
import { useBilling, BillingBanner, PlanCard, ReadOnlyNotice, AdminPage, AdminIcon } from './Billing';
import { MenuPreview, MarkChips, MarkBadges, SECTION_IDEAS, MENU_CSS } from './MenuStudio';
// Insights and the Admin feature switches load only when opened
const Insights = lazy(() => import('./Insights').then(m => ({ default: m.Insights })));
const FeaturesAdmin = lazy(() => import('./Features').then(m => ({ default: m.FeaturesAdmin })));
const Enquiries = lazy(() => import('./Enquiries').then(m => ({ default: m.Enquiries })));
const NewOrder = lazy(() => import('./NewOrder'));
const InsightsIcon = BarChart3;
const Waiting = () => <div className="card" style={{ padding: 20, color: 'var(--muted)' }}>Loading…</div>;

const API = import.meta.env.VITE_API_URL || 'http://localhost:3000';

/* ═══════════════════════════════════════════════════════════
   DESIGN TOKENS + GLOBAL STYLE
   ═══════════════════════════════════════════════════════════ */
const CSS = `
@import url('https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,500;12..96,700;12..96,800&family=Inter+Tight:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;700&display=swap');

:root{
  --ink:#17191F; --paper:#F5F6F8; --card:#FFFFFF;
  --line:#E4E6EB; --line-soft:#EFF1F4;
  --muted:#5A6070; --faint:#8A90A0;
  --indigo:#4636E8; --indigo-soft:#EEEBFE;
  --ember:#E8552F; --ember-soft:#FDEEE9;
  --moss:#12855F; --moss-soft:#E4F4EE;
  --amber:#B26A00; --amber-soft:#FDF1DC;
  --sky:#1B5FD9; --sky-soft:#E7EFFC;
  --shadow:0 1px 2px rgba(23,25,31,.05), 0 4px 14px rgba(23,25,31,.05);
  --shadow-lg:0 12px 40px rgba(23,25,31,.16);
  --radius:14px;
}
.theme-dark{
  --ink:#ECEEF3; --paper:#0F1116; --card:#171A21;
  --line:#262A34; --line-soft:#1E222B;
  --muted:#9AA1B2; --faint:#6E7688;
  --indigo:#8A7BFF; --indigo-soft:#231F45;
  --ember:#FF7C57; --ember-soft:#38201A;
  --moss:#3CC08D; --moss-soft:#143026;
  --amber:#E0A44A; --amber-soft:#332616;
  --sky:#6BA5FF; --sky-soft:#17253D;
  --shadow:0 1px 2px rgba(0,0,0,.4), 0 4px 14px rgba(0,0,0,.3);
  --shadow-lg:0 12px 44px rgba(0,0,0,.55);
}

*{box-sizing:border-box;margin:0}
/* overflow-x:clip behaves like hidden but does NOT create a scroll
   container, which is what breaks momentum scrolling on iOS. The hidden
   value stays first as a fallback for browsers without clip support. */
html,body{overflow-x:hidden;overflow-x:clip;max-width:100%}
/* Long unbreakable strings — URLs, Stripe keys, order numbers — are all
   .mono, so this is the one place that needs to allow a mid-word break.
   Short strings are untouched: anywhere only breaks when it must. */
.mono{overflow-wrap:anywhere}
/* Grid and flex children default to min-width:auto and refuse to shrink
   below their content. Every one of these is a layout wrapper, never the
   thing being measured. */
.page>div,.page>div>div,.card{min-width:0}
body{background:var(--paper)}
.yv{font-family:'Inter Tight',system-ui,sans-serif;color:var(--ink);background:var(--paper);
  -webkit-font-smoothing:antialiased}
.dsp{font-family:'Bricolage Grotesque','Inter Tight',sans-serif;letter-spacing:-.02em;font-weight:700}
.mono{font-family:'JetBrains Mono',ui-monospace,monospace;font-variant-numeric:tabular-nums}
.yv button{font-family:inherit}
.yv a{color:inherit}
:focus-visible{outline:2px solid var(--indigo);outline-offset:2px;border-radius:8px}

@keyframes lift{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
@keyframes slideL{from{transform:translateX(100%)}to{transform:none}}
@keyframes pop{from{opacity:0;transform:translateY(10px) scale(.98)}to{opacity:1;transform:none}}
@keyframes spin{to{transform:rotate(360deg)}}
@keyframes shim{0%{background-position:-380px 0}100%{background-position:380px 0}}
.lift{animation:lift .34s cubic-bezier(.22,1,.36,1) both}
.pop{animation:pop .2s cubic-bezier(.22,1,.36,1) both}
.spin{animation:spin 1.1s linear infinite}
.skel{background:linear-gradient(90deg,var(--line-soft) 25%,var(--line) 37%,var(--line-soft) 63%);
  background-size:760px 100%;animation:shim 1.3s infinite linear;border-radius:8px}
@media (prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}

/* 100vh on iOS is the viewport WITH the URL bar collapsed, so it is taller
   than what you can actually see. dvh tracks the real visible area. */
.shell{display:flex;min-height:100vh;min-height:100dvh}
.rail{width:248px;flex-shrink:0;background:var(--card);border-right:1px solid var(--line);
  display:flex;flex-direction:column;padding:18px 12px;position:sticky;top:0;
  height:100vh;height:100dvh;overflow-y:auto}
.brand{display:flex;align-items:center;gap:9px;padding:4px 8px 18px}
.mark{width:30px;height:30px;border-radius:9px;background:var(--ink);color:var(--card);
  display:grid;place-items:center;font-size:15px;flex-shrink:0}
.navbtn{width:100%;display:flex;align-items:center;gap:11px;padding:9px 11px;border:none;
  background:none;color:var(--muted);border-radius:10px;font-size:14px;font-weight:500;
  cursor:pointer;text-align:left;transition:background .12s,color .12s}
.navbtn:hover{background:var(--line-soft);color:var(--ink)}
.navbtn.on{background:var(--indigo-soft);color:var(--indigo);font-weight:600}
.navcount{margin-left:auto;font-size:11px;font-weight:700;padding:1px 7px;border-radius:9px;
  background:var(--ember);color:#fff}
.main{flex:1;min-width:0;display:flex;flex-direction:column}
.topbar{display:flex;align-items:center;gap:10px;padding:14px 26px;border-bottom:1px solid var(--line);
  background:var(--card);position:sticky;top:0;z-index:20}
.page{flex:1;padding:24px 26px 90px;max-width:1180px;width:100%;margin:0 auto}

.iconbtn{width:34px;height:34px;border-radius:9px;border:1px solid var(--line);background:var(--card);
  color:var(--muted);display:grid;place-items:center;cursor:pointer;transition:.12s}
.iconbtn:hover{color:var(--ink);border-color:var(--faint)}
.iconbtn:disabled{opacity:.35;cursor:default}
/* the account menu, top right on computers and tablets: the shop's logo (or
   first letter) and name; its menu has Settings, Dark mode and Log out */
.acct-wrap{position:relative;min-width:0}
.acct{display:flex;align-items:center;gap:9px;max-width:260px;min-width:0;padding:4px 10px 4px 4px;border:1px solid var(--line);
  border-radius:999px;background:var(--card);color:var(--ink);cursor:pointer;font-family:inherit;transition:border-color .12s,box-shadow .12s}
.acct:hover{border-color:var(--faint)}
.acct[aria-expanded="true"]{border-color:var(--indigo);box-shadow:0 0 0 3px var(--indigo-soft)}
.acct-av{border-radius:50%;background:var(--indigo-soft);color:var(--indigo);display:grid;place-items:center;font-weight:700;
  flex-shrink:0;overflow:hidden}
.acct-av img{width:100%;height:100%;object-fit:cover;display:block;background:#fff}
.acct-name{font-size:13.5px;font-weight:600;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.acct-chev{flex-shrink:0;color:var(--faint);transition:transform .15s}
.acct[aria-expanded="true"] .acct-chev{transform:rotate(180deg)}
.acct-menu{position:absolute;top:calc(100% + 8px);right:0;width:290px;max-width:calc(100vw - 24px);background:var(--card);
  border:1px solid var(--line);border-radius:14px;box-shadow:var(--shadow-lg);padding:6px;z-index:60;
  max-height:calc(100vh - 72px);max-height:calc(100dvh - 72px);overflow-y:auto;overscroll-behavior:contain}
.acct-head{display:flex;align-items:center;gap:11px;padding:10px 10px 12px;margin-bottom:6px;border-bottom:1px solid var(--line)}
.acct-biz{font-weight:700;font-size:14px;line-height:1.3;overflow-wrap:anywhere}
.acct-phone{font-size:12px;color:var(--muted);margin-top:2px}
.acct-item{width:100%;display:flex;align-items:center;gap:11px;padding:9px 10px;border:none;background:none;color:var(--ink);
  font-size:14px;border-radius:9px;cursor:pointer;text-align:left;min-height:40px}
.acct-item:hover,.acct-item:focus-visible{background:var(--line-soft);outline:none}
.acct-item svg{color:var(--muted);flex-shrink:0}
.acct-hint{margin-left:auto;font-size:11px;padding:2px 6px;border-radius:6px;background:var(--line-soft);color:var(--muted)}
.acct-sep{height:1px;background:var(--line);margin:6px 4px}
.acct-item.acct-out,.acct-item.acct-out svg{color:var(--ember)}
.switch{margin-left:auto;width:34px;height:20px;border-radius:999px;background:var(--line);position:relative;flex-shrink:0;
  transition:background .15s}
.switch::after{content:'';position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;background:#fff;
  box-shadow:0 1px 2px rgba(0,0,0,.25);transition:transform .15s}
.switch.on{background:var(--indigo)}
.switch.on::after{transform:translateX(14px)}
/* the ☰ button: phones only (computers and tablets have the menu down the left) */
.menubtn{display:none;position:relative}
.menudot{position:absolute;top:7px;right:7px;width:8px;height:8px;border-radius:50%;background:var(--ember);
  box-shadow:0 0 0 2px var(--card)}
.toast{position:fixed;left:20px;bottom:20px;z-index:70;padding:14px 18px;display:flex;gap:12px;align-items:center;
  box-shadow:var(--shadow-lg)}
/* the ☰ menu: slides in from the right, Log out at the bottom */
.drawer .mnav{width:min(340px,88vw);background:var(--card);padding:16px 14px calc(14px + env(safe-area-inset-bottom));
  overflow-y:auto}
.mnav-head{display:flex;align-items:center;gap:11px;padding:2px 2px 15px;border-bottom:1px solid var(--line)}
.mnav-biz{font-size:12.5px;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-top:2px}
.mnav-list{display:grid;gap:2px;padding:12px 0}
.mnav .navbtn{padding:11px 12px;font-size:15px;min-height:46px}
.mnav-foot{margin-top:auto;display:grid;gap:12px;padding-top:14px;border-top:1px solid var(--line)}
.mnav-live{display:flex;align-items:center;gap:8px;font-size:12.5px;color:var(--muted);padding:0 4px}
.mnav .mnav-out{color:var(--ember);font-weight:600}

.kpis{display:grid;grid-template-columns:1.5fr 1fr 1fr 1fr;gap:12px;margin-bottom:22px}
.kpi{background:var(--card);border:1px solid var(--line);border-radius:var(--radius);padding:16px 18px}
.kpi .lab{font-size:11.5px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:var(--faint)}
.kpi .val{font-size:26px;line-height:1.1;margin-top:7px}
.kpi.hero .val{font-size:40px}
.kpi .sub{display:flex;align-items:center;gap:5px;font-size:12px;color:var(--muted);margin-top:6px}

.dockets{display:grid;grid-template-columns:1fr 1fr;gap:14px}
.docket{background:var(--card);border:1px solid var(--line);border-radius:var(--radius);
  position:relative;overflow:hidden;transition:box-shadow .16s,transform .16s}
.docket:hover{box-shadow:var(--shadow);transform:translateY(-1px)}
.spine{position:absolute;left:0;top:0;bottom:0;width:3px}
.spike{position:absolute;top:11px;left:50%;transform:translateX(-50%);width:34px;height:5px;
  border-radius:3px;background:var(--line-soft);border:1px solid var(--line)}
.dhead{padding:24px 18px 11px;display:flex;align-items:center;gap:9px;flex-wrap:wrap}
.serial{font-size:13.5px;font-weight:700;letter-spacing:.02em;overflow-wrap:anywhere}
.tag{font-size:10px;font-weight:700;letter-spacing:.07em;padding:3px 8px;border-radius:20px}
.tear{position:relative;border-top:1.5px dashed var(--line);margin:0 12px}
.tear::before,.tear::after{content:'';position:absolute;top:-9px;width:16px;height:16px;
  border-radius:50%;background:var(--paper)}
.tear::before{left:-20px}.tear::after{right:-20px}
.lines{padding:11px 18px 0;font-size:13.5px}
.lines .row{display:flex;justify-content:space-between;gap:12px;padding:3px 0;color:var(--muted);overflow-wrap:anywhere}
.lines .row>span:last-child,.total>span:last-child{white-space:nowrap;flex-shrink:0}
.total{display:flex;justify-content:space-between;padding:10px 18px 0;margin-top:8px;
  border-top:1px solid var(--line-soft);font-weight:700;font-size:15px}
.dfoot{padding:13px 18px 15px;display:flex;align-items:center;gap:9px;flex-wrap:wrap}
.act{border:1px solid var(--ink);background:var(--ink);color:var(--card);border-radius:9px;
  padding:7px 14px;font-size:12.5px;font-weight:600;cursor:pointer;transition:.12s}
.act:hover{opacity:.86}

.card{background:var(--card);border:1px solid var(--line);border-radius:var(--radius)}
.chip{display:inline-flex;align-items:center;gap:6px;padding:6px 12px;border-radius:20px;
  font-size:12.5px;font-weight:600;border:1px solid var(--line);background:var(--card);
  color:var(--muted);cursor:pointer;white-space:nowrap;transition:.12s}
.chip:hover{border-color:var(--faint)}
.chip.on{background:var(--ink);color:var(--card);border-color:var(--ink)}
.inp{width:100%;min-width:0;padding:11px 13px;font-size:14.5px;font-family:inherit;border:1px solid var(--line);
  border-radius:10px;background:var(--card);color:var(--ink);outline:none;transition:border-color .12s}
.inp:focus{border-color:var(--indigo)}
.inp::placeholder{color:var(--faint)}
.btn{border:none;border-radius:10px;padding:11px 18px;font-size:14.5px;font-weight:600;
  background:var(--indigo);color:#fff;cursor:pointer;transition:.12s}
.btn:hover{filter:brightness(1.08)}
.btn:disabled{opacity:.55;cursor:default}
.empty{text-align:center;padding:56px 22px;color:var(--muted);font-size:14.5px;line-height:1.65}

.scrim{position:fixed;inset:0;background:rgba(15,17,22,.5);backdrop-filter:blur(3px);z-index:90}
.palette{position:fixed;top:14vh;left:50%;transform:translateX(-50%);width:560px;max-width:calc(100vw - 28px);
  background:var(--card);border:1px solid var(--line);border-radius:16px;box-shadow:var(--shadow-lg);
  z-index:91;overflow:hidden}
.pitem{display:flex;align-items:center;gap:11px;padding:11px 16px;cursor:pointer;font-size:14px;
  color:var(--muted);border-radius:9px}
.pitem.sel{background:var(--indigo-soft);color:var(--indigo)}

.drawer{position:fixed;inset:0;display:flex;justify-content:flex-end;z-index:80}
.drawer .scrim{z-index:1}
.drawer .pane{z-index:2}
.pane{width:440px;max-width:100%;background:var(--paper);display:flex;flex-direction:column;
  box-shadow:var(--shadow-lg);animation:slideL .24s cubic-bezier(.22,1,.36,1) both;position:relative;z-index:2}
.drawer .scrim{z-index:1}
.bub{max-width:78%;padding:9px 12px;border-radius:13px;font-size:14px;line-height:1.45;
  white-space:pre-wrap;overflow-wrap:anywhere}
.bub.in{background:var(--card);border:1px solid var(--line);border-bottom-left-radius:4px;align-self:flex-start}
.bub.out{background:var(--indigo);color:#fff;border-bottom-right-radius:4px;align-self:flex-end}
.bub.sys{align-self:center;background:var(--amber-soft);color:var(--amber);font-size:12.5px;
  border-radius:9px;text-align:center;max-width:88%}

/* ── products studio ── */
.studio{display:grid;grid-template-columns:1fr 340px;gap:22px;align-items:start}
.pcard{background:var(--card);border:1px solid var(--line);border-radius:var(--radius);overflow:hidden;
  transition:box-shadow .16s,border-color .16s}
.pcard:hover{box-shadow:var(--shadow)}
.prow{display:flex;align-items:center;gap:14px;padding:14px 16px;flex-wrap:wrap;row-gap:10px}
/* The name keeps at least 200px (less on a small phone); when the buttons
   don't fit beside it, they move to their own line instead of squeezing it. */
.pinfo{flex:1 1 min(200px, calc(100% - 140px));min-width:0}
.pthumb{width:64px;height:64px;border-radius:12px;object-fit:cover;flex-shrink:0;background:var(--line-soft)}
.pthumb.ph{display:grid;place-items:center;color:var(--faint);border:1px dashed var(--line)}
.pname{font-size:16px;font-weight:700;letter-spacing:-.01em;line-height:1.25;overflow-wrap:anywhere}
.pprice{font-size:15px;font-weight:700;margin-top:3px;white-space:nowrap}
.pmeta{font-size:12.5px;color:var(--faint)}
.pacts{display:flex;align-items:center;gap:7px;margin-left:auto;flex-wrap:wrap;justify-content:flex-end}
.vrow .pinfo{flex:1 1 min(160px, calc(100% - 110px))}
.vrow{display:flex;align-items:center;gap:12px;padding:10px 16px 10px 34px;border-top:1px solid var(--line-soft);flex-wrap:wrap;row-gap:8px;
  position:relative}
.vrow::before{content:'';position:absolute;left:20px;top:0;bottom:0;width:2px;background:var(--line)}
.badge-grp{font-size:10px;font-weight:800;letter-spacing:.07em;padding:3px 8px;border-radius:20px;
  background:var(--indigo-soft);color:var(--indigo)}
.pfoot{padding:10px 16px 13px 34px;border-top:1px solid var(--line-soft)}
/* stock counts and ✏️ Edit (PATCHES20) */
.pstock{display:flex;align-items:flex-start;gap:5px;margin-top:3px;font-size:12.5px;line-height:1.35;color:var(--faint)}
.pstock.low,.pstock.out{color:var(--ember);font-weight:600}
.pstock svg{flex-shrink:0;margin-top:1px}
.pstock span{min-width:0}
.pedit{padding:12px 16px 14px;border-top:1px solid var(--line-soft)}
.vrow + .pedit,.pedit.opt{padding-left:34px}
.pedit-row{display:flex;gap:8px;flex-wrap:wrap;align-items:flex-start}
.pedit label{display:grid;gap:4px;font-size:11.5px;font-weight:600;color:var(--muted);min-width:0}
.pedit .inp{width:100%;padding:8px 11px;font-size:13.5px}
.pedit-note{margin-top:8px;font-size:12px;color:var(--faint);line-height:1.45}
.pedit-err{margin-top:8px;font-size:12.5px;color:var(--ember);font-weight:600}
.stockwarn{display:flex;gap:10px;align-items:flex-start;background:var(--ember-soft);color:var(--ember);
  border-radius:12px;padding:11px 14px;margin-bottom:14px;font-size:13.5px;line-height:1.5;overflow-wrap:anywhere}
.stockwarn b{font-weight:700}

/* live whatsapp preview */
.wapv{position:sticky;top:88px;background:var(--card);border:1px solid var(--line);border-radius:18px;
  overflow:hidden;box-shadow:var(--shadow)}
.wapv .bar{background:#075E54;color:#fff;padding:11px 14px;display:flex;align-items:center;gap:9px;font-size:13.5px}
.wapv .body{background:#ECE5DD;padding:14px 12px;min-height:260px;max-height:min(560px,60vh);overflow-y:auto}
.theme-dark .wapv .body{background:#0C1317}
.wamsg{background:#fff;border-radius:9px;padding:11px 12px;box-shadow:0 1px 1px rgba(11,20,26,.14);
  font-size:13px;color:#111B21;max-width:96%}
.theme-dark .wamsg{background:#1F2C34;color:#E9EDEF}
.wahdr{font-weight:700;font-size:13.5px;margin-bottom:4px}
.wabody{font-size:12.5px;line-height:1.5;opacity:.86}
.wabtn{margin-top:10px;border-top:1px solid rgba(0,0,0,.09);padding-top:8px;text-align:center;
  color:#00A5F4;font-weight:600;font-size:13px}
.theme-dark .wabtn{border-color:rgba(255,255,255,.12)}
.wasec{font-size:10.5px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:#8696A0;
  padding:11px 2px 5px}
.warow{display:flex;justify-content:space-between;gap:10px;padding:7px 2px;border-bottom:1px solid rgba(0,0,0,.06);
  font-size:12.5px;color:#111B21}
.theme-dark .warow{color:#E9EDEF;border-color:rgba(255,255,255,.08)}
.warow small{display:block;color:#667781;font-size:11.5px;margin-top:2px}
.theme-dark .warow small{color:#8696A0}
.pvnote{font-size:11.5px;color:var(--faint);padding:11px 14px;border-top:1px solid var(--line);line-height:1.5}

@media (max-width:1180px){ .studio{grid-template-columns:1fr} .wapv{position:static;max-width:400px} }
@media (max-height:520px) and (min-width:761px){ .rail{padding:10px 10px} .brand{padding-bottom:8px} .rail .navbtn{padding:6px 11px} }
/* long words (setting names such as BILLING_STRIPE_WEBHOOK_SECRET) break instead of spilling */
.yb-hint{overflow-wrap:anywhere}
.convo-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}

.yv-tabs{display:inline-flex;gap:3px;padding:3px;border:1px solid var(--line);border-radius:12px;background:var(--card);max-width:100%;overflow:hidden}
.yv-tab{border:none;background:none;color:var(--muted);font:inherit;font-size:13.5px;font-weight:600;padding:7px 13px;border-radius:9px;cursor:pointer;white-space:nowrap}
.yv-tab[aria-selected="true"]{background:var(--ink);color:var(--card)}
.tabbar{display:none}
@media (max-width:980px){ .kpis{grid-template-columns:1fr 1fr} .dockets{grid-template-columns:1fr} }
@media (max-width:760px){
  .rail{display:none}
  .acct-wrap{display:none}
  .menubtn{display:grid;width:42px;height:42px}
  .toptitle{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .toast{left:12px;right:12px;bottom:calc(74px + env(safe-area-inset-bottom))}
  .page{padding:16px 14px 96px}
  .topbar{padding:12px 14px}
  .kpi.hero .val{font-size:32px}
  .kpi .val{font-size:21px}
  .tabbar{display:flex;position:fixed;left:0;right:0;bottom:0;background:var(--card);
    border-top:1px solid var(--line);padding:7px 6px calc(7px + env(safe-area-inset-bottom));z-index:40}
  .tabbtn{flex:1;display:flex;flex-direction:column;align-items:center;gap:3px;padding:6px 2px;
    border:none;background:none;color:var(--faint);font-size:10.5px;font-weight:600;
    cursor:pointer;position:relative}
  .tabbtn.on{color:var(--indigo)}
  .pane{width:100%}
  .inp{font-size:16px}
  .palette{top:8vh}
}
@media (max-width:420px){ .kpis{grid-template-columns:1fr} }
@media (max-width:360px){
  .page{padding:12px 9px 96px}
  .topbar{padding:10px 10px}
  .kpi{padding:13px 14px}
  .kpi.hero .val{font-size:28px}
  .dhead,.lines,.total,.dfoot{padding-left:13px;padding-right:13px}
  .tabbtn{font-size:9.5px}
  .convo-chev{display:none}
  .chip{padding:5px 10px;font-size:12px}
}
`;

/* ═══════════════════════════════════════════════════════════
   HELPERS
   ═══════════════════════════════════════════════════════════ */
const gbp = (n) => '£' + Number(n || 0).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const gbp0 = (n) => '£' + Number(n || 0).toLocaleString('en-GB', { maximumFractionDigits: 0 });
// A WhatsApp number written the way people read it: +44 7700 900122
const phoneShow = (p) => {
  const s = String(p || '').replace(/\D/g, '');
  if (s.length === 12 && s.startsWith('442')) return `+44 ${s.slice(2, 4)} ${s.slice(4, 8)} ${s.slice(8)}`;
  if (s.length === 12 && s.startsWith('44')) return `+44 ${s.slice(2, 6)} ${s.slice(6)}`;
  if (s.length === 12 && s.startsWith('91')) return `+91 ${s.slice(2, 7)} ${s.slice(7)}`;
  return s ? '+' + s : '';
};

function ago(ts) {
  if (!ts) return '';
  const m = Math.floor((Date.now() - new Date(ts).getTime()) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}
const clock = (ts) => ts ? new Date(ts).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '';
const today = (ts) => ts && new Date(ts).toDateString() === new Date().toDateString();
// Stock (PATCHES20). stock_qty null = the shop doesn't count this item.
// 'low' at or below its own warning level (5 unless the shop changed it),
// 'out' at 0: then WhatsApp doesn't show it until more are added.
const LOW_STOCK_DEFAULT = 5;
const isCounted = (p) => Boolean(p) && p.stock_qty !== null && p.stock_qty !== undefined;
const stockState = (p) => !isCounted(p) ? null
  : p.stock_qty <= 0 ? 'out' : p.stock_qty <= (p.low_stock_at ?? LOW_STOCK_DEFAULT) ? 'low' : 'ok';
const digits = (v) => String(v).replace(/\D/g, '').slice(0, 6);

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} },
};

// Conversation triage (customers.status)
const TRIAGE = {
  pending:    { label: 'New',     c: 'var(--amber)', bg: 'var(--amber-soft)' },
  processing: { label: 'In hand', c: 'var(--sky)',   bg: 'var(--sky-soft)' },
  fulfilled:  { label: 'Done',    c: 'var(--moss)',  bg: 'var(--moss-soft)' },
};
const NEXT_TRIAGE = { pending: 'processing', processing: 'fulfilled', fulfilled: 'pending' };

// Real order lifecycle (orders.status)
const LIFE = {
  received:   { label: 'Received',  c: 'var(--amber)', bg: 'var(--amber-soft)' },
  processing: { label: 'Preparing', c: 'var(--sky)',   bg: 'var(--sky-soft)' },
  fulfilled:  { label: 'Fulfilled', c: 'var(--moss)',  bg: 'var(--moss-soft)' },
  closed:     { label: 'Closed',    c: 'var(--faint)', bg: 'var(--line-soft)' },
  cancelled:  { label: 'Cancelled', c: 'var(--ember)', bg: 'var(--ember-soft)' },
  awaiting:   { label: 'Awaiting payment', c: 'var(--indigo)', bg: 'var(--indigo-soft)' },
};
const NEXT_LIFE = { received: 'processing', processing: 'fulfilled', fulfilled: 'closed' };
// An order that was sent a Pay button waits for the money: it can't be
// prepared until it's paid, or the shop marks it paid (the server says the same).
const awaitingPay = (o) => Boolean(o.pay_online) && o.payment_status !== 'paid' && !['closed', 'cancelled'].includes(o.status);
const stage = (o) => (awaitingPay(o) ? 'awaiting' : o.status);
const ACTION = {
  received:   { label: 'Start preparing' },
  processing: { label: 'Mark fulfilled', note: 'Customer is texted automatically' },
  fulfilled:  { label: 'Close order' },
};

const NAV = [
  { id: 'orders',   label: 'Orders',   icon: Receipt },
  { id: 'chats',    label: 'Messages', icon: MessagesSquare },
  { id: 'products', label: 'Products', icon: Tags },
  { id: 'settings', label: 'Settings', icon: SlidersHorizontal },
];

function useTheme() {
  const [dark, setDark] = useState(() => store.get('yv_theme') === 'dark');
  useEffect(() => {
    document.documentElement.classList.toggle('theme-dark', dark);
    store.set('yv_theme', dark ? 'dark' : 'light');
  }, [dark]);
  return [dark, setDark];
}

function useCountUp(target, ms = 700) {
  const [v, setV] = useState(target);
  const prev = useRef(target);
  useEffect(() => {
    const from = prev.current, to = target, t0 = performance.now();
    if (from === to) return;
    let raf;
    const tick = (t) => {
      const p = Math.min(1, (t - t0) / ms);
      setV(from + (to - from) * (1 - Math.pow(1 - p, 3)));
      if (p < 1) raf = requestAnimationFrame(tick); else prev.current = to;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  return v;
}

const Err = ({ text }) => (
  <div style={{ marginTop: 12, background: 'var(--ember-soft)', color: 'var(--ember)', fontSize: 13, padding: '9px 12px', borderRadius: 9, lineHeight: 1.45 }}>
    {text}
  </div>
);

/* ═══════════════════════════════════════════════════════════
   ROOT
   ═══════════════════════════════════════════════════════════ */
export default function App() {
  const [token, setToken] = useState(() => store.get('wz_token'));
  const [merchant, setMerchant] = useState(() => {
    try { return JSON.parse(store.get('wz_merchant') || 'null'); } catch { return null; }
  });

  const onLogin = (tok, m) => {
    store.set('wz_token', tok); store.set('wz_merchant', JSON.stringify(m));
    // leave /login, /connected or /signup behind: the dashboard lives at yanvio.com/,
    // and logging out lands on the home page
    try { window.history.replaceState(null, '', '/' + window.location.search); } catch {}
    setToken(tok); setMerchant(m);
  };
  const onLogout = useCallback(() => {
    store.del('wz_token'); store.del('wz_merchant');
    setToken(null); setMerchant(null);
  }, []);

  return (
    <div className="yv">
      <style>{CSS}</style>
      {token
        ? <Dashboard token={token} merchant={merchant} onLogout={onLogout} />
        : <Landing onLogin={onLogin} />}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════
   DOCKET — the signature element
   ═══════════════════════════════════════════════════════════ */
// The order's VAT, one row per rate that has some (older orders have one).
const vatRows = (o) => (Array.isArray(o.vat_lines) ? o.vat_lines
  : Number(o.vat_amount) > 0 ? [{ rate: Number(o.vat_rate), vat: Number(o.vat_amount) }] : [])
  .filter(l => Number(l.vat) > 0);

// How a phone order reached the customer on WhatsApp (phoneOrders.ts).
const WA_LINE = {
  sent:     { c: 'var(--moss)',  text: () => 'Sent on WhatsApp' },
  template: { c: 'var(--moss)',  text: () => 'Sent on WhatsApp (approved order message)' },
  waiting:  { c: 'var(--amber)', text: (o) => `Not sent yet. ${o.wa_error || ''}` },
  failed:   { c: 'var(--ember)', text: (o) => `Not sent: ${o.wa_error || 'WhatsApp didn’t take it.'}` },
};

function Docket({ o, onAdvance, onPaid, onCancel, onSendWa, waBusy, demo }) {
  const s = LIFE[stage(o)] || LIFE.received;
  const a = ACTION[o.status];
  const paid = o.payment_status === 'paid';
  const wa = o.source === 'phone' && o.status !== 'cancelled' ? WA_LINE[o.wa_status] : null;
  return (
    <div className="docket">
      <div className="spine" style={{ background: s.c }} />
      <div className="spike" />
      <div className="dhead">
        <span className="serial mono">{o.order_no}</span>
        <span className="tag mono" style={{ background: paid ? 'var(--moss-soft)' : 'var(--amber-soft)', color: paid ? 'var(--moss)' : 'var(--amber)' }}>
          {paid ? 'PAID' : 'UNPAID'}
        </span>
        {o.source === 'phone' && (
          <span className="tag" title="Taken by phone" style={{ background: 'var(--sky-soft)', color: 'var(--sky)', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <Phone size={11} />Phone
          </span>
        )}
        <span className="mono" style={{ marginLeft: 'auto', fontSize: 11.5, color: 'var(--faint)' }}>
          {ago(o.created_at)} · {clock(o.created_at)}
        </span>
      </div>
      <div style={{ padding: '0 18px 10px', fontSize: 13, color: 'var(--muted)' }}>
        {o.customer_name} · <span className="mono">+{o.whatsapp_id}</span>
        {o.delivery_address && (
          <div style={{ display: 'flex', gap: 6, alignItems: 'flex-start', marginTop: 7, color: 'var(--ink)', lineHeight: 1.45, overflowWrap: 'anywhere' }}>
            <MapPin size={14} style={{ flexShrink: 0, marginTop: 2, color: 'var(--muted)' }} />
            <span>
              {o.delivery_address}{' '}
              <a href={'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(o.delivery_pin || o.delivery_address)}
                target="_blank" rel="noreferrer" style={{ color: 'var(--indigo)', fontWeight: 600, whiteSpace: 'nowrap' }}>Map</a>
            </span>
          </div>
        )}
        {wa && (
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 8, fontSize: 12.5, color: wa.c, lineHeight: 1.45 }}>
            {['waiting', 'failed'].includes(o.wa_status) ? <AlertTriangle size={13} style={{ flexShrink: 0 }} /> : <CheckCircle2 size={13} style={{ flexShrink: 0 }} />}
            <span style={{ flex: '1 1 200px', minWidth: 0 }}>{wa.text(o)}</span>
            {!demo && onSendWa && ['waiting', 'failed'].includes(o.wa_status) && (
              <button className="chip" onClick={() => onSendWa(o)} disabled={waBusy === o.id}>
                {waBusy === o.id ? <Loader size={13} className="spin" /> : <Send size={13} />}Send on WhatsApp
              </button>
            )}
          </div>
        )}
      </div>
      <div className="tear" />
      <div className="lines">
        {(o.items || []).map((it, i) => (
          <div className="row" key={i}>
            <span><b className="mono" style={{ color: 'var(--ink)' }}>{it.qty}</b> × {it.name_snap}</span>
            <span className="mono">{gbp(it.line_total)}</span>
          </div>
        ))}
        {Number(o.delivery_fee) > 0 && (
          <div className="row"><span>Delivery</span><span className="mono">{gbp(o.delivery_fee)}</span></div>
        )}
        {!o.vat_included && vatRows(o).map(l => (
          <div className="row" key={'vat' + l.rate}><span>VAT ({l.rate}%)</span><span className="mono">{gbp(l.vat)}</span></div>
        ))}
      </div>
      <div className="total"><span>Total</span><span className="mono">{gbp(o.total_amount)}</span></div>
      {o.vat_included && vatRows(o).length > 0 && (
        <div className="lines" style={{ paddingTop: 4 }}>
          {vatRows(o).map(l => (
            <div className="row" style={{ fontSize: 12 }} key={'vat' + l.rate}><span>Includes VAT ({l.rate}%)</span><span className="mono">{gbp(l.vat)}</span></div>
          ))}
        </div>
      )}
      <div className="dfoot">
        <span className="tag" style={{ background: s.bg, color: s.c, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Circle size={7} fill="currentColor" strokeWidth={0} />{s.label}
        </span>
        {!demo && awaitingPay(o) && (
          <>
            <button className="chip" onClick={() => onPaid(o)}>Mark as paid</button>
            <button className="chip" onClick={() => onCancel(o)}>Cancel order</button>
            <span style={{ fontSize: 11.5, color: 'var(--faint)' }}>Preparing unlocks when the customer pays</span>
          </>
        )}
        {!demo && !awaitingPay(o) && a && <button className="act" onClick={() => onAdvance(o.id, o.status)}>{a.label}</button>}
        {!demo && !awaitingPay(o) && a?.note && <span style={{ fontSize: 11.5, color: 'var(--faint)' }}>{a.note}</span>}
        {!demo && !o.pay_online && !paid && ['received', 'processing', 'fulfilled'].includes(o.status) && (
          <button className="chip" onClick={() => onPaid(o)}>Mark as paid</button>
        )}
        {!demo && !o.pay_online && !paid && o.status === 'received' && (
          <button className="chip" onClick={() => onCancel(o)}>Cancel order</button>
        )}
        {!demo && paid && o.receipt_url && (
          <a className="chip" href={o.receipt_url} target="_blank" rel="noreferrer"
            style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 5, textDecoration: 'none' }}>
            <Receipt size={13} />Receipt
          </a>
        )}
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════
   PUBLIC SITE — Home · About · Services · Clients · Contact
   Content sourced from yanvio.com (genuine Yanvio copy).
   Identity details use YANVIO LTD's real UK registration.
   ═══════════════════════════════════════════════════════════ */
// ── Brand mark ──────────────────────────────────────────────
// The SQUARE, TRANSPARENT icon is at: public/yanvio-icon.png
// (just the circular icon — no wordmark; the word is live text
// so it stays crisp at every size). Falls back to a lettered
// tile if the file is missing, so nothing ever looks broken.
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

const SITE_NAV = [
  ['home', 'Home'], ['about', 'About'], ['services', 'Services'],
  ['clients', 'Clients'], ['contact', 'Contact'],
];

function LandingOld({ onLogin }) {
  const [page, setPage] = useState('home');
  const [menu, setMenu] = useState(false);
  const [stuck, setStuck] = useState(false);
  // Deep links: yanvio.com/#privacy and #terms open those pages directly
  useEffect(() => {
    const fromHash = () => {
      const h = (window.location.hash || '').replace('#', '');
      if (['privacy', 'terms', 'connected', 'connect-failed'].includes(h)) setPage(h);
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

  return (
    <div className="sf">
      <style>{`
        .sf{
          --green:#14483A; --green-2:#1B5E4A; --green-ink:#0E3529;
          --cream:#FCFCFA; --amber:#F0A830; --amber-soft:#FDF3E1;
          --ink:#1A1D1B; --ink-2:#565C58; --ink-faint:#8E948F; --line:#E6E9E6;
          background:var(--cream); color:var(--ink); min-height:100vh; overflow-x:hidden;
        }
        .sf *{box-sizing:border-box}
        .sf .w{max-width:1080px;margin:0 auto;padding:0 24px}

        .awning{background:var(--green);color:#fff;position:relative}
        .awning.tall{padding-bottom:56px}
        .awning.short{padding-bottom:44px}
        .awning::after{content:'';position:absolute;left:0;right:0;bottom:-21px;height:22px;
          background:var(--green);z-index:1;
          -webkit-mask:radial-gradient(circle 21px at 50% 0,#0000 99%,#000) 50% 0/44px 100% repeat-x;
          mask:radial-gradient(circle 21px at 50% 0,#0000 99%,#000) 50% 0/44px 100% repeat-x;
          transform:scaleY(-1)}
        .navwrap{position:sticky;top:0;z-index:50;background:var(--green);
          transition:box-shadow .2s,background .2s}
        .navwrap.stuck{box-shadow:0 2px 20px rgba(0,0,0,.22);
          background:rgba(15,58,46,.96);backdrop-filter:blur(10px)}
        .sfnav{display:flex;align-items:center;gap:14px;padding:16px 0}
        .sflogo{display:flex;align-items:center;gap:11px;font-size:21px;font-weight:800;
          letter-spacing:-.025em;color:#fff;cursor:pointer;background:none;border:none;padding:0}
        .sflogo:hover{opacity:.92}
        .sflogo .lockup{display:flex;flex-direction:column;align-items:flex-start;line-height:1}
        .sflogo .tag{font-size:10px;font-weight:600;letter-spacing:.15em;text-transform:uppercase;
          color:rgba(255,255,255,.5);margin-top:3px}
        .menu{display:flex;gap:4px;margin-left:auto;align-items:center}
        .mlink{background:none;border:none;color:rgba(255,255,255,.74);font-size:14.5px;font-weight:600;
          padding:9px 14px;border-radius:9px;cursor:pointer;transition:.16s;position:relative}
        .mlink:hover{color:#fff}
        .mlink.on{color:#fff}
        .mlink.on::after{content:'';position:absolute;left:14px;right:14px;bottom:2px;height:2px;
          border-radius:2px;background:var(--amber)}
        .navlink{padding:9px 18px;border-radius:9px;text-decoration:none;font-weight:700;font-size:14px;
          background:var(--amber);color:var(--green-ink);margin-left:8px;transition:.16s}
        .navlink:hover{filter:brightness(1.06)}
        .burger{display:none;margin-left:auto;background:rgba(255,255,255,.14);border:none;color:#fff;
          width:38px;height:38px;border-radius:9px;cursor:pointer;font-size:17px}

        .phead{padding:30px 0 6px}
        .phead h1{font-size:clamp(34px,5vw,52px);line-height:1.06;letter-spacing:-.03em;font-weight:800}
        .phead .kk{font-size:16.5px;color:rgba(255,255,255,.8);margin-top:14px;max-width:52ch;line-height:1.6}

        .hero{display:grid;grid-template-columns:1.1fr .9fr;gap:50px;align-items:center;padding:26px 0 10px}
        .hero h1{font-size:clamp(34px,5.2vw,55px);line-height:1.05;letter-spacing:-.032em;font-weight:800}
        .hero h1 u{text-decoration:none;color:var(--amber)}
        .hero p{font-size:17.5px;line-height:1.6;color:rgba(255,255,255,.82);margin-top:19px;max-width:44ch}
        .ticks{display:grid;gap:10px;margin-top:24px}
        .ticks div{display:flex;align-items:center;gap:11px;font-size:15px;color:rgba(255,255,255,.9)}
        .ticks i{width:21px;height:21px;border-radius:50%;background:rgba(255,255,255,.16);
          display:grid;place-items:center;font-style:normal;font-size:11px;color:var(--amber);flex-shrink:0}
        .logincard{background:#fff;border-radius:18px;padding:26px;box-shadow:0 22px 60px rgba(10,40,30,.32)}

        .sf .card{background:transparent;border:none;padding:0!important}
        .sf .inp{background:#fff;border:1.5px solid var(--line);color:var(--ink);border-radius:10px}
        .sf .inp:focus{border-color:var(--green-2);box-shadow:0 0 0 3px rgba(27,94,74,.12)}
        .sf .btn{background:var(--green);border-radius:10px}
        .sf .btn:hover{background:var(--green-2);filter:none}
        .sf .dsp{color:var(--ink)}

        .sec{padding:70px 0}
        .kick{font-size:12px;font-weight:800;letter-spacing:.14em;text-transform:uppercase;color:var(--green-2)}
        .sec h2{font-size:clamp(26px,3.5vw,37px);letter-spacing:-.028em;font-weight:800;margin:12px 0 12px;line-height:1.12}
        .sec .lead{font-size:16.5px;color:var(--ink-2);max-width:56ch;line-height:1.65}

        /* automation demo */
        .demo{display:grid;grid-template-columns:1fr 62px 1fr;align-items:center;margin-top:38px}
        .chatbox{background:#fff;border:1px solid var(--line);border-radius:16px;padding:17px;
          box-shadow:0 4px 18px rgba(20,72,58,.06);min-height:196px;display:flex;flex-direction:column}
        .chatbox .who{font-size:11.5px;color:var(--ink-faint);font-weight:700;letter-spacing:.06em;
          text-transform:uppercase;margin-bottom:12px;display:flex;align-items:center;gap:8px}
        .lamp{width:7px;height:7px;border-radius:50%;background:#22C55E;animation:lamp 1.5s infinite}
        @keyframes lamp{50%{opacity:.3}}
        .m{max-width:92%;padding:11px 14px;border-radius:14px;font-size:14px;line-height:1.5;overflow-wrap:anywhere}
        .m.them{background:#F1F3F1;border-bottom-left-radius:4px}
        .m.us{background:var(--green);color:#fff;border-bottom-right-radius:4px;margin:9px 0 0 auto;max-width:88%;
          animation:popin .4s cubic-bezier(.22,1,.36,1) both}
        @keyframes popin{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:none}}
        .cur{display:inline-block;width:2px;height:14px;background:var(--ink-2);vertical-align:-2px;
          animation:bl .85s step-end infinite}
        @keyframes bl{50%{opacity:0}}
        .arrow{display:grid;place-items:center;gap:6px;color:var(--ink-faint);font-size:10.5px;
          font-weight:800;letter-spacing:.1em;text-transform:uppercase}
        .arrow b{width:34px;height:34px;border-radius:50%;background:var(--amber-soft);color:var(--green);
          display:grid;place-items:center;font-size:16px;flex-shrink:0}
        .dk{background:#fff;border:1px solid var(--line);border-radius:16px;position:relative;overflow:hidden;
          box-shadow:0 10px 34px rgba(20,72,58,.1);min-height:196px}
        .dk.in{animation:slam .5s cubic-bezier(.34,1.3,.5,1) both}
        @keyframes slam{from{opacity:0;transform:translateY(18px) scale(.95)}to{opacity:1;transform:none}}
        .dk .sp{position:absolute;left:0;top:0;bottom:0;width:4px;background:var(--amber)}
        .dk .hd{padding:16px 18px 8px;display:flex;align-items:center;gap:9px;flex-wrap:wrap}
        .dk .no{font-family:'JetBrains Mono',monospace;font-weight:700;font-size:13px}
        .dk .pd{font-family:'JetBrains Mono',monospace;font-size:9.5px;font-weight:800;letter-spacing:.08em;
          padding:3px 8px;border-radius:20px;background:#E4F4EE;color:#12855F}
        .dk .cu{padding:0 18px 10px;font-size:12.5px;color:var(--ink-2)}
        .dk .dash{border-top:1.5px dashed var(--line);margin:0 12px}
        .dk .li{display:flex;justify-content:space-between;padding:4px 18px;font-size:13.5px;color:var(--ink-2)}
        .dk .li:first-of-type{padding-top:11px}
        .dk .to{display:flex;justify-content:space-between;padding:10px 18px 15px;margin-top:6px;
          border-top:1px solid var(--line);font-weight:700;font-size:15px}
        .waiting{min-height:196px;display:grid;place-items:center;border:1.5px dashed var(--line);
          border-radius:16px;color:var(--ink-faint);font-size:13.5px}

        .three{display:grid;grid-template-columns:repeat(3,1fr);gap:20px;margin-top:40px}
        .three .c{padding:26px 22px;background:#fff;border:1px solid var(--line);border-radius:16px;transition:.2s}
        .three .c:hover{transform:translateY(-3px);box-shadow:0 12px 32px rgba(20,72,58,.1)}
        .three .n{width:34px;height:34px;border-radius:10px;background:var(--green);color:#fff;
          display:grid;place-items:center;font-weight:800;font-size:15px;margin-bottom:15px}
        .three h3{font-size:17.5px;font-weight:700;margin-bottom:8px;letter-spacing:-.015em}
        .three p{font-size:14.5px;color:var(--ink-2);line-height:1.6}

        .inc{display:grid;grid-template-columns:1fr 1fr;gap:24px 42px;margin-top:36px}
        .inc .r h3{font-size:17px;font-weight:700;margin-bottom:7px;display:flex;gap:10px;align-items:baseline}
        .inc .r h3 span{color:var(--green-2)}
        .inc .r p{font-size:14.5px;color:var(--ink-2);line-height:1.6;padding-left:25px}

        .band{background:var(--green);color:#fff;padding:52px 0}
        .band h2{font-size:clamp(23px,3.1vw,32px);font-weight:800;letter-spacing:-.025em}
        .band p{color:rgba(255,255,255,.82);font-size:16px;margin-top:12px;max-width:56ch;line-height:1.6}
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

        .close{text-align:center;padding:70px 0 78px}
        .close h2{font-size:clamp(26px,3.8vw,40px);letter-spacing:-.03em;font-weight:800;margin-bottom:13px}
        .close p{font-size:16.5px;color:var(--ink-2);max-width:48ch;margin:0 auto}
        .bigbtn{display:inline-block;margin-top:26px;background:var(--green);color:#fff;text-decoration:none;
          padding:15px 36px;border-radius:12px;font-size:16px;font-weight:700;transition:.16s;border:none;cursor:pointer}
        .bigbtn:hover{background:var(--green-2);transform:translateY(-2px)}

        .sffoot{border-top:1px solid var(--line);padding:34px 0 44px;display:grid;
          grid-template-columns:1.4fr 1fr 1fr;gap:32px;font-size:14px;color:var(--ink-2);line-height:1.7}
        .sffoot h5{font-size:11.5px;font-weight:800;letter-spacing:.12em;text-transform:uppercase;
          color:var(--ink-faint);margin-bottom:10px}
        .sffoot button{background:none;border:none;color:var(--ink-2);font-size:14px;cursor:pointer;
          padding:0 0 6px;display:block;font-family:inherit}
        .sffoot button:hover{color:var(--green-2)}
        .legal{border-top:1px solid var(--line);padding:20px 0 40px;font-size:12.5px;color:var(--ink-faint);
          line-height:1.7}

        @media (max-width:900px){
          .menu{display:none}
          .menu.open{display:flex;position:absolute;top:64px;left:16px;right:16px;flex-direction:column;
            align-items:stretch;background:#fff;border-radius:14px;padding:10px;z-index:30;
            box-shadow:0 18px 40px rgba(10,40,30,.28)}
          .menu.open .mlink{color:var(--ink);text-align:left}
          .menu.open .mlink.on{background:var(--amber-soft);color:var(--green)}
          .menu.open .navlink{margin:6px 0 0;text-align:center}
          .burger{display:block}
          .hero{grid-template-columns:1fr;gap:32px;padding:12px 0 4px}
          .logincol{order:-1}
          .demo{grid-template-columns:1fr;gap:16px}
          .arrow b{transform:rotate(90deg)}
          .three,.inc,.vals,.split,.sffoot{grid-template-columns:1fr}
          .sec{padding:52px 0}
        }
        /* tablets & large foldables: two columns beats one */
        @media (min-width:620px) and (max-width:900px){
          .three,.inc,.vals,.sffoot{grid-template-columns:1fr 1fr}
          .three .c:last-child:nth-child(odd),
          .inc .r:last-child:nth-child(odd){grid-column:1 / -1}
        }
        /* small phones */
        @media (max-width:430px){
          .sf .w{padding:0 16px}
          .logincard{padding:20px;border-radius:15px}
          .sec{padding:42px 0}
          .close{padding:48px 0 54px}
          .phead{padding:22px 0 4px}
          .hero p,.phead .kk{font-size:16px}
          .band{padding:38px 0}
          .band>div,.awning .band>div{padding:0 18px!important}
          .chatbox,.dk,.waiting{min-height:0}
          .cform{padding:20px}
          .tags span{font-size:13.5px;padding:8px 14px}
        }
        /* foldable cover screens (~280-360px) */
        @media (max-width:360px){
          .sf .w{padding:0 13px}
          .sflogo{font-size:18px}
          .sflogo i{width:29px;height:29px}
          .three .c,.val{padding:19px 17px}
          .dk .hd,.dk .cu,.dk .li,.dk .to{padding-left:14px;padding-right:14px}
          .m{font-size:13.5px}
        }
      `}</style>

      <div className={`awning ${page === 'home' ? 'tall' : 'short'}`} style={{ position: 'relative' }}>
        <div className={`navwrap${stuck ? ' stuck' : ''}`}>
          <div className="w">
          <nav className="sfnav">
<button 
  className="sflogo dsp" 
  onClick={() => go('home')} 
  aria-label="Yanvio home"
>
  <img 
    src="/yanvio-mark.png" 
    alt="Yanvio" 
    style={{ 
      height: '36px', 
      width: 'auto', 
      display: 'block', 
      objectFit: 'contain',
      filter: 'drop-shadow(0 2px 6px rgba(0, 0, 0, 0.15))',
      transition: 'transform 0.2s ease, filter 0.2s ease'
    }} 
    onMouseOver={(e) => {
      e.currentTarget.style.transform = 'translateY(-1px)';
      e.currentTarget.style.filter = 'drop-shadow(0 4px 10px rgba(0, 0, 0, 0.25))';
    }}
    onMouseOut={(e) => {
      e.currentTarget.style.transform = 'translateY(0)';
      e.currentTarget.style.filter = 'drop-shadow(0 2px 6px rgba(0, 0, 0, 0.15))';
    }}
  />
</button>
            <button className="burger" onClick={() => setMenu(m => !m)}>{menu ? '✕' : '☰'}</button>
            <div className={`menu${menu ? ' open' : ''}`}>
              {SITE_NAV.map(([id, label]) => (
                <button key={id} className={`mlink${page === id ? ' on' : ''}`} onClick={() => go(id)}>{label}</button>
              ))}
              <a href="#login" className="navlink" onClick={() => { setMenu(false); setPage('home'); }}>Log in</a>
            </div>
          </nav>
          </div>
        </div>
        <div className="w">

          {page === 'home' && (
            <section className="hero">
              <div>
                <h1 className="dsp">Turn conversations into <u>automated orders</u></h1>
                <p>Turn WhatsApp conversations into automated order workflows — simple, scalable, and built for SMEs.</p>
                <div className="ticks">
                  <div><i>✓</i>Nothing for your customers to download</div>
                  <div><i>✓</i>Payments settle straight to your bank</div>
                  <div><i>✓</i>Set up in an afternoon, not a fortnight</div>
                </div>
              </div>
              <div className="logincol">
                <div className="logincard" id="login" style={{ scrollMarginTop: 20 }}>
                  <LoginCard onLogin={onLogin} />
                </div>
              </div>
            </section>
          )}

          {page !== 'home' && (
            <div className="phead">
              <h1 className="dsp">{
                { about: 'About us', services: 'Our services', clients: 'Our clients',
                  contact: 'Contact us', privacy: 'Privacy Policy', terms: 'Terms of Service',
                  connected: "You're connected", 'connect-failed': "That didn't finish" }[page]
              }</h1>
              <p className="kk">{
                {
                  about: 'Behind the scenes at Yanvio',
                  services: 'Just say the word — we can automate it',
                  clients: 'Built on trust and collaboration',
                  contact: "We'd love to hear from you",
                  privacy: 'How Yanvio handles personal data',
                  terms: 'The agreement between you and YANVIO LTD',
                  connected: 'Your WhatsApp is linked to Yanvio — here is what happens next',
                  'connect-failed': 'Nothing was changed on your WhatsApp account',
                }[page]
              }</p>
            </div>
          )}
        </div>
      </div>

      <div className="w">
        {page === 'home' && <HomePage go={go} />}
        {page === 'about' && <AboutPage go={go} />}
        {page === 'services' && <ServicesPage go={go} />}
        {page === 'clients' && <ClientsPage go={go} />}
        {page === 'contact' && <ContactPage />}
        {page === 'privacy' && <PrivacyPage />}
        {page === 'connected' && <ConnectedPage go={go} />}
        {page === 'connect-failed' && <ConnectFailedPage go={go} />}
      </div>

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

/* ── the automation demo: message in → docket out ── */
function AutoDemo() {
  const [typed, setTyped] = useState('');
  const [replied, setReplied] = useState(false);
  const [docket, setDocket] = useState(false);
  const MSG = 'Morning! 2 boxes of the large white plates and a cutlery pack for Saturday please 🙏';

  useEffect(() => {
    let alive = true;
    const wait = (ms) => new Promise(r => setTimeout(r, ms));
    const loop = async () => {
      while (alive) {
        setTyped(''); setReplied(false); setDocket(false);
        await wait(600);
        for (let i = 0; i <= MSG.length; i += 2) {
          if (!alive) return;
          setTyped(MSG.slice(0, i)); await wait(24);
        }
        await wait(560); if (!alive) return; setReplied(true);
        await wait(900); if (!alive) return; setDocket(true);
        await wait(4200);
      }
    };
    loop();
    return () => { alive = false; };
  }, []);

  return (
    <div className="demo">
      <div className="chatbox">
        <div className="who"><span className="lamp" />WhatsApp · Ellis Catering · 09:14</div>
        <div className="m them">{typed}{typed.length < MSG.length && <span className="cur" />}</div>
        {replied && (
          <div className="m us">
            2 × Plates (large white) · 1 × Cutlery pack<br />
            <b>Total £29.97</b> — tap to pay
          </div>
        )}
      </div>

      <div className="arrow"><b>→</b>becomes</div>

      {docket ? (
        <div className="dk in">
          <div className="sp" />
          <div className="hd">
            <span className="no">YV-4K2P8A</span>
            <span className="pd">PAID</span>
            <span style={{ marginLeft: 'auto', fontSize: 11.5, color: 'var(--ink-faint)' }}>09:15</span>
          </div>
          <div className="cu">Ellis Catering · +44 7700 900123</div>
          <div className="dash" />
          <div className="li"><span><b style={{ color: 'var(--ink)' }}>2</b> × Plates — large white</span><span>£17.98</span></div>
          <div className="li"><span><b style={{ color: 'var(--ink)' }}>1</b> × Cutlery pack</span><span>£11.99</span></div>
          <div className="to"><span>Total</span><span>£29.97</span></div>
        </div>
      ) : (
        <div className="waiting">waiting for the order…</div>
      )}
    </div>
  );
}

const PRODUCTS = [
  ['Yanvio ChatFlow', 'Run your WhatsApp Business on autopilot — automate customer support, marketing, and sales.'],
  ['Yanvio Connect', 'Create automated workflows and seamlessly transfer data between applications.'],
  ['Yanvio Orders', 'An intelligent workflow that captures, confirms, and manages orders from WhatsApp.'],
];

function SoonBox() {
  return (
    <div className="soon">
      <h3 className="dsp">Launching soon</h3>
      <p>Reach out for demos, details, and partnerships at <a href="mailto:info@yanvio.com">info@yanvio.com</a></p>
    </div>
  );
}

function HomePage({ go }) {
  return (
    <>
      <section className="sec">
        <div className="kick">See it work</div>
        <h2 className="dsp">A message on Saturday morning.<br />An order you can pack.</h2>
        <p className="lead">This is the whole product. A customer types the way they always do, and you get something you can actually work from.</p>
        <AutoDemo />
        <SoonBox />
      </section>

      <section className="sec" style={{ paddingTop: 0 }}>
        <div className="kick">We solve real problems</div>
        <h2 className="dsp">What can we do for you?</h2>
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
        <div className="kick">How it runs</div>
        <h2 className="dsp">Three steps, then it looks after itself</h2>
        <div className="three">
          {[
            ['They say hello', 'Your price list opens in the chat — your items, your sizes, your prices, updated the moment you change them.'],
            ['They pick and pay', 'Yanvio builds the basket, adds it up and sends a secure payment link. Card, Apple Pay, Google Pay.'],
            ['You pack the order', 'It lands on your screen the second the money clears. One tap marks it done and lets your customer know.'],
          ].map(([h, p], i) => (
            <div className="c" key={h}>
              <div className="n">{i + 1}</div>
              <h3 className="dsp">{h}</h3><p>{p}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="close">
        <h2 className="dsp">Do you want to boost your business?</h2>
        <p>Drop us a line and keep in touch.</p>
        <button className="bigbtn" onClick={() => go('contact')}>Contact us</button>
      </section>
    </>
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
            ['We love to explore', 'Curiosity drives us to innovate. We\u2019re always looking for new ideas and better ways to serve your needs.'],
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
            ['Count on us', 'We\u2019re your dedicated partner in success, offering expertise and personalised support every step of the way.'],
            ['Best practices', 'Innovation thrives on persistence. Let\u2019s work together to refine your approach and achieve exceptional results.'],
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

/* ═══════════════════════════════════════════════════════════
   ARRIVAL — where a merchant lands after Embedded Signup
   The account is created by the PARTNER_ADDED webhook, which can
   land a moment after the browser redirect. That gap is why this
   page says "give it a minute" rather than sending them straight
   to a login that might not know them yet.
   ═══════════════════════════════════════════════════════════ */
function ConnectedPage({ go }) {
  const step = (n, title, body) => (
    <div style={{ display: 'flex', gap: 15, alignItems: 'flex-start', padding: '17px 0',
                  borderTop: '1px solid var(--line)' }}>
      <div style={{ width: 27, height: 27, borderRadius: '50%', flexShrink: 0,
                    background: 'var(--green)', color: '#fff', display: 'grid',
                    placeItems: 'center', fontSize: 13, fontWeight: 700 }}>{n}</div>
      <div>
        <div style={{ fontWeight: 700, fontSize: 15.5, marginBottom: 4 }}>{title}</div>
        <div style={{ fontSize: 14.5, lineHeight: 1.65, color: 'var(--ink-2)' }}>{body}</div>
      </div>
    </div>
  );

  return (
    <div style={{ padding: '38px 0 60px', maxWidth: 680 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 13, marginBottom: 10 }}>
        <div style={{ width: 42, height: 42, borderRadius: '50%', background: 'var(--moss-soft)',
                      display: 'grid', placeItems: 'center', fontSize: 21, color: 'var(--moss)' }}>✓</div>
        <div style={{ fontSize: 19, fontWeight: 700 }}>WhatsApp connected</div>
      </div>

      <p style={{ fontSize: 16, lineHeight: 1.7, color: 'var(--ink-2)', marginBottom: 26 }}>
        Your WhatsApp Business account is now linked to Yanvio. Nothing on your phone
        has changed — carry on using WhatsApp exactly as you do today. Yanvio simply
        works alongside you, and steps back whenever you answer a customer yourself.
      </p>

      {step(1, 'Log in with the number you just connected',
        'Not your personal number — the business number your customers already message. We send a 6-digit code to it.')}
      {step(2, 'Add what you sell',
        'Three or four items is plenty to begin with. This becomes the list your customers tap through inside WhatsApp.')}
      {step(3, 'Connect your Stripe account',
        'Payments go straight from your customer to your own bank. Yanvio never holds your money at any point.')}
      {step(4, 'Send yourself a test order',
        'Message your own business number, type menu, and walk through it the way a customer would. Takes two minutes and tells you everything.')}

      <div style={{ marginTop: 30, display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
        <button className="btn" onClick={() => { go('home'); setTimeout(() => { window.location.hash = 'login'; }, 60); }}>
          Log in to Yanvio
        </button>
        <span style={{ fontSize: 13.5, color: 'var(--ink-faint)' }}>
          Just finished signing up? Give it a minute before logging in.
        </span>
      </div>

      <div style={{ marginTop: 30, padding: '15px 17px', background: 'var(--amber-soft)',
                    borderRadius: 11, fontSize: 14, lineHeight: 1.65, color: 'var(--ink-2)' }}>
        <b style={{ color: 'var(--ink)' }}>If login says it doesn't recognise your number</b>, your
        account is probably still being set up — wait a minute and try again. If it still
        won't have you, email <a href="mailto:info@yanvio.com" style={{ color: 'var(--green-2)', fontWeight: 600 }}>info@yanvio.com</a> and
        we'll sort it out.
      </div>
    </div>
  );
}

function ConnectFailedPage({ go }) {
  return (
    <div style={{ padding: '38px 0 60px', maxWidth: 620 }}>
      <p style={{ fontSize: 16, lineHeight: 1.7, color: 'var(--ink-2)' }}>
        The connection didn't complete. Nothing has changed on your WhatsApp
        account and nothing has been charged — you can simply start again.
      </p>
      <p style={{ fontSize: 16, lineHeight: 1.7, color: 'var(--ink-2)', marginTop: 16 }}>
        This usually means the window was closed partway through, or a permission
        wasn't granted. If it happens twice, send us the time it happened and we'll
        look at our side.
      </p>
      <div style={{ marginTop: 26, display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        <button className="btn" onClick={() => go('contact')}>Contact us</button>
        <button className="chip" onClick={() => go('home')}>Back to home</button>
      </div>
    </div>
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
   LOGIN CARD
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
    <div id="login" className="card" style={{ padding: 24, scrollMarginTop: 20 }}>
      {step === 'phone' ? (
        <>
          <div className="dsp" style={{ fontSize: 19 }}>Log in</div>
          <p style={{ fontSize: 13.5, color: 'var(--muted)', margin: '6px 0 18px', lineHeight: 1.5 }}>
            We'll send a 6-digit code to your WhatsApp number.
          </p>
          <label style={{ fontSize: 11.5, fontWeight: 700, letterSpacing: '.07em', textTransform: 'uppercase', color: 'var(--faint)' }}>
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
          <p style={{ fontSize: 13.5, color: 'var(--muted)', margin: '6px 0 18px', lineHeight: 1.5 }}>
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
              style={{ background: 'none', border: 'none', color: 'var(--muted)', cursor: 'pointer', padding: 0 }}>
              Use a different number
            </button>
            <button onClick={request} disabled={wait > 0 || busy}
              style={{ background: 'none', border: 'none', color: wait > 0 ? 'var(--faint)' : 'var(--indigo)', fontWeight: 600, cursor: wait > 0 ? 'default' : 'pointer', padding: 0 }}>
              {wait > 0 ? `Resend in ${wait}s` : 'Resend code'}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════
   COMMAND PALETTE (⌘K)
   ═══════════════════════════════════════════════════════════ */
function Palette({ open, close, actions }) {
  const [q, setQ] = useState('');
  const [i, setI] = useState(0);
  const list = useMemo(() => actions.filter(a => a.label.toLowerCase().includes(q.toLowerCase())), [actions, q]);
  useEffect(() => { if (open) { setQ(''); setI(0); } }, [open]);
  if (!open) return null;
  const run = (a) => { a.run(); close(); };
  return (
    <>
      <div className="scrim" onClick={close} />
      <div className="palette pop" role="dialog">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '14px 16px', borderBottom: '1px solid var(--line)' }}>
          <Search size={16} color="var(--faint)" />
          <input autoFocus value={q} placeholder="Search pages and actions…" aria-label="Search pages and actions"
            onChange={e => { setQ(e.target.value); setI(0); }}
            onKeyDown={e => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setI(x => Math.min(x + 1, list.length - 1)); }
              if (e.key === 'ArrowUp') { e.preventDefault(); setI(x => Math.max(x - 1, 0)); }
              if (e.key === 'Enter' && list[i]) run(list[i]);
              if (e.key === 'Escape') close();
            }}
            style={{ flex: 1, border: 'none', outline: 'none', background: 'none', fontSize: 15.5, color: 'var(--ink)', fontFamily: 'inherit' }} />
          <span className="mono" style={{ fontSize: 11, color: 'var(--faint)' }}>ESC</span>
        </div>
        <div style={{ maxHeight: 320, overflowY: 'auto', padding: 6 }}>
          {list.length === 0 && <div style={{ padding: 20, textAlign: 'center', color: 'var(--faint)', fontSize: 13.5 }}>Nothing matches that.</div>}
          {list.map((a, n) => (
            <div key={a.label} className={`pitem${n === i ? ' sel' : ''}`} onMouseEnter={() => setI(n)} onClick={() => run(a)}>
              <a.icon size={15} />{a.label}
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

/* ═══════════════════════════════════════════════════════════
   ACCOUNT MENU — top right on computers and tablets (phones have ☰)
   The shop's logo, or its first letter, and its name. The menu has
   the login number, Settings, Dark mode, Quick actions and Log out.
   ═══════════════════════════════════════════════════════════ */
function ShopAvatar({ logo, initial, size }) {
  return (
    <span className="acct-av" style={{ width: size, height: size, fontSize: Math.round(size * 0.46) }} aria-hidden="true">
      {logo ? <img src={logo} alt="" /> : initial}
    </span>
  );
}

function AccountMenu({ biz, phone, logo, dark, setDark, onSettings, onQuick, onLogout, isMac }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef(null);
  const btn = useRef(null);
  const list = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const items = () => [...(list.current?.querySelectorAll('[role^="menuitem"]') || [])];
    const tap = (e) => { if (wrap.current && !wrap.current.contains(e.target)) setOpen(false); };
    const key = (e) => {
      if (e.key === 'Escape') { setOpen(false); btn.current?.focus(); }
      if (e.key === 'Tab') setOpen(false);                          // moving on: the menu closes
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const all = items(); if (!all.length) return;
        e.preventDefault();
        const i = all.indexOf(document.activeElement);
        all[e.key === 'ArrowDown' ? (i + 1) % all.length : (i <= 0 ? all.length - 1 : i - 1)].focus();
      }
    };
    document.addEventListener('pointerdown', tap);
    document.addEventListener('keydown', key);
    const f = requestAnimationFrame(() => items()[0]?.focus());   // the keyboard carries on from here
    return () => { cancelAnimationFrame(f); document.removeEventListener('pointerdown', tap); document.removeEventListener('keydown', key); };
  }, [open]);
  const initial = (biz || 'Y').trim().charAt(0).toUpperCase();
  const run = (fn) => () => { setOpen(false); fn(); };
  return (
    <div className="acct-wrap" ref={wrap}>
      <button ref={btn} className="acct" onClick={() => setOpen(o => !o)} title={biz}
        aria-haspopup="menu" aria-expanded={open} aria-controls="yv-account">
        <ShopAvatar logo={logo} initial={initial} size={28} />
        <span className="acct-name">{biz}</span>
        <ChevronDown size={15} className="acct-chev" aria-hidden="true" />
      </button>
      {open && (
        <div id="yv-account" className="acct-menu pop" role="menu" aria-label="Your account" ref={list}>
          <div className="acct-head">
            <ShopAvatar logo={logo} initial={initial} size={38} />
            <div style={{ minWidth: 0 }}>
              <div className="acct-biz">{biz}</div>
              {phone && <div className="acct-phone mono">{phoneShow(phone)}</div>}
            </div>
          </div>
          <button role="menuitem" className="acct-item" onClick={run(onSettings)}><SlidersHorizontal size={16} />Settings</button>
          <button role="menuitemcheckbox" aria-checked={dark} className="acct-item" onClick={() => setDark(!dark)}>
            <Moon size={16} />Dark mode<span className={`switch${dark ? ' on' : ''}`} aria-hidden="true" />
          </button>
          <button role="menuitem" className="acct-item" onClick={run(onQuick)}>
            <Search size={16} />Quick actions<span className="acct-hint mono">{isMac ? '⌘K' : 'Ctrl K'}</span>
          </button>
          <div className="acct-sep" role="separator" />
          <button role="menuitem" className="acct-item acct-out" onClick={run(onLogout)}><LogOut size={16} />Log out</button>
        </div>
      )}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════
   SETUP GUIDE — shown until the merchant has taken a live order
   A new merchant's dashboard is four zeros and an empty list.
   Nothing in that tells them products come first, then Stripe,
   then a test order. This does, and then removes itself for good.
   ═══════════════════════════════════════════════════════════ */
function SetupGuide({ products, pay, orders, channel, me, go, onDismiss }) {
  const shopDone = me?.setup_completed !== false && Boolean(pay?.connected);
  const items = [
    {
      done: shopDone, icon: Store,
      title: 'Set up your shop',
      body: me?.setup_completed !== false && !pay?.connected
        ? 'Connect Stripe so customers can pay by card inside WhatsApp.'
        : 'Your logo, address, how you get paid, delivery and VAT. One page.',
      cta: 'Open Settings', act: () => go('settings'),
    },
    {
      done: products.length > 0, icon: Tags,
      title: 'Add what you sell',
      body: 'This becomes the menu your customers swipe through in WhatsApp. Three or four items is enough to start.',
      cta: 'Open Products', act: () => go('products'),
    },
    {
      done: orders.length > 0, icon: MessagesSquare,
      title: 'Send yourself a test order',
      body: channel?.display_number
        ? <>Message <b className="mono">{channel.display_number}</b> from your own phone and type <b>menu</b>. Walk it through as a customer would.</>
        : <>Message your Yanvio number and type <b>menu</b>, the way a customer would.</>,
      cta: null, act: null,
    },
  ];
  const done = items.filter(s => s.done).length;

  return (
    <div className="card lift" style={{ padding: '20px 22px', marginBottom: 18 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <div className="dsp" style={{ fontSize: 16.5 }}>Finish setting up</div>
        <button onClick={onDismiss} title="Hide this"
          style={{ marginLeft: 'auto', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--faint)', fontSize: 13, padding: '4px 6px' }}>Hide</button>
      </div>
      <div aria-hidden="true" style={{ height: 6, borderRadius: 99, background: 'var(--line-soft)', overflow: 'hidden', margin: '12px 0 6px' }}>
        <div style={{ width: `${(done / items.length) * 100}%`, height: '100%', borderRadius: 99, background: 'var(--moss)' }} />
      </div>
      <div style={{ fontSize: 12.5, color: 'var(--faint)', marginBottom: 6 }}>{done} of {items.length} done</div>

      {items.map(s => (
        <div key={s.title} style={{ display: 'flex', gap: 14, alignItems: 'center', padding: '14px 0', borderTop: '1px solid var(--line)' }}>
          <div style={{ width: 36, height: 36, borderRadius: 10, flexShrink: 0, display: 'grid', placeItems: 'center',
            background: s.done ? 'var(--moss-soft)' : 'var(--line-soft)', color: s.done ? 'var(--moss)' : 'var(--muted)' }}>
            {s.done ? <CheckCircle2 size={18} /> : <s.icon size={17} />}
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 650, fontSize: 14.5, color: s.done ? 'var(--faint)' : 'var(--ink)' }}>{s.title}</div>
            {!s.done && <div style={{ fontSize: 13.5, lineHeight: 1.6, color: 'var(--muted)', marginTop: 2 }}>{s.body}</div>}
          </div>
          {!s.done && s.cta && <button className="chip" onClick={s.act} style={{ flexShrink: 0 }}>{s.cta}</button>}
        </div>
      ))}
    </div>
  );
}

function Dashboard({ token, merchant, onLogout }) {
  const [dark, setDark] = useTheme();
  const [view, setView] = useState('orders');
  const [adminTab, setAdminTab] = useState(() => ['billing', 'enquiries'].includes(store.get('yv_admin_tab')) ? store.get('yv_admin_tab') : 'features');
  const [cmd, setCmd] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);   // the ☰ menu on phones
  const menuBtn = useRef(null);
  const closeMenu = useCallback(() => { setMenuOpen(false); menuBtn.current?.focus(); }, []);
  const goTo = (v) => { setView(v); setMenuOpen(false); };
  // Ctrl K on Windows, ⌘K on a Mac: Quick actions, from the keyboard
  const isMac = useMemo(() => { try { return /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent); } catch { return false; } }, []);

  // The dashboard lives at yanvio.com/. A logged-in shop that opens yanvio.com/pricing
  // sees its dashboard, so the address is tidied to match (a #billing from Stripe stays).
  useEffect(() => {
    try { if (window.location.pathname !== '/') window.history.replaceState(null, '', '/' + window.location.search + window.location.hash); } catch {}
  }, []);

  const [convos, setConvos] = useState([]);
  const [orders, setOrders] = useState([]);
  const [totals, setTotals] = useState(null); // every order, not only the latest 100
  const [products, setProducts] = useState([]);
  const [me, setMe] = useState(null);
  const [pay, setPay] = useState(null);
  const [loading, setLoading] = useState(true);
  const [offline, setOffline] = useState(false);
  const [toast, setToast] = useState(null);
  const [newOrder, setNewOrder] = useState(false); // Orders → New order (NewOrder.jsx)
  const [waBusy, setWaBusy] = useState(null);      // the phone order being sent again
  const [setupHidden, setSetupHidden] = useState(() => store.get('yv_setup_hidden') === '1');

  const [oFilter, setOFilter] = useState('all');
  const [oQuery, setOQuery] = useState('');
  const [cFilter, setCFilter] = useState('all');
  const [openId, setOpenId] = useState(null);
  const [chat, setChat] = useState([]);
  const [reply, setReply] = useState('');
  const [sending, setSending] = useState(false);

  const [pForm, setPForm] = useState({ name: '', unit: '', price: '', stock: '', section: '', description: '', tags: [] });
  const [secEdit, setSecEdit] = useState(null); // renaming a section: { from, to, busy, err }
  const [vFor, setVFor] = useState(null);
  const [vForm, setVForm] = useState({ name: '', unit: '', price: '', stock: '' });
  // ✏️ Edit: the item open for editing, its form, and how saving went
  const [editId, setEditId] = useState(null);
  const [eForm, setEForm] = useState(null);
  const [eBusy, setEBusy] = useState(false);
  const [eErr, setEErr] = useState('');
  const [shopVat, setShopVat] = useState(null); // the shop's VAT, for each product's VAT choice
  const [imgFor, setImgFor] = useState(null);
  const [imgBusy, setImgBusy] = useState(null);
  const fileRef = useRef(null);

  const [payForm, setPayForm] = useState({ secret_key: '', webhook_secret: '' });
  const [payMsg, setPayMsg] = useState('');
  const [payBusy, setPayBusy] = useState(false);

  const endRef = useRef(null);
  const openRef = useRef(null);
  useEffect(() => { openRef.current = openId; }, [openId]);

  const authFetch = useCallback(async (url, opts = {}) => {
    const r = await fetch(url, { ...opts, headers: { ...(opts.headers || {}), Authorization: `Bearer ${token}` } });
    if (r.status === 401) { onLogout(); throw new Error('unauthorized'); }
    // 402: no active Yanvio plan, so nothing can be changed (Billing.jsx says why)
    if (r.status === 402) { try { window.dispatchEvent(new Event('yanvio:readonly')); } catch {} }
    return r;
  }, [token, onLogout]);
  const billing = useBilling(API, authFetch, setView);

  /* loaders */
  const loadConvos = useCallback(async () => {
    try {
      const r = await authFetch(`${API}/api/orders`);
      if (!r.ok) throw new Error();
      setConvos(await r.json()); setOffline(false);
    } catch (e) { if (e.message !== 'unauthorized') setOffline(true); }
    finally { setLoading(false); }
  }, [authFetch]);
  const loadOrders = useCallback(async () => {
    try { const r = await authFetch(`${API}/api/orders/real`); if (r.ok) setOrders(await r.json()); } catch {}
    try {
      const r = await authFetch(`${API}/api/orders/summary`);
      const j = r.ok ? await r.json() : null;
      if (j && typeof j.orders === 'number' && typeof j.taken === 'number') setTotals(j);
    } catch {}
  }, [authFetch]);
  const loadProducts = useCallback(async () => {
    try { const r = await authFetch(`${API}/api/products`); if (r.ok) setProducts(await r.json()); } catch {}
  }, [authFetch]);
  const loadShopVat = useCallback(async () => {
    try { const r = await authFetch(`${API}/api/order-rules`); if (r.ok) setShopVat(await r.json()); } catch {}
  }, [authFetch]);
  useEffect(() => { if (view === 'products') { loadShopVat(); loadProducts(); } }, [view, loadShopVat, loadProducts]);
  const loadPay = useCallback(async () => {
    try { const r = await authFetch(`${API}/api/payment-account`); if (r.ok) setPay(await r.json()); } catch {}
  }, [authFetch]);
  const loadMe = useCallback(async () => {
    try { const r = await authFetch(`${API}/api/me`); if (r.ok) setMe(await r.json()); } catch {}
  }, [authFetch]);
  // A shop that hasn't finished setting up starts on Settings, which is its setup page.
  const setupRouted = useRef(false);
  useEffect(() => {
    if (me && me.setup_completed === false && !setupRouted.current) { setupRouted.current = true; setView('settings'); }
  }, [me]);

  useEffect(() => {
    loadConvos(); loadOrders(); loadProducts(); loadPay(); loadMe();
    // products too: orders take counted items off, cancelling puts them back
    const t = setInterval(() => { loadConvos(); loadOrders(); loadProducts(); }, 15000);
    // features switched on or off on the Admin page show up without a reload
    const t2 = setInterval(loadMe, 120000);
    return () => { clearInterval(t); clearInterval(t2); };
  }, [loadConvos, loadOrders, loadProducts, loadPay, loadMe]);

  /* live */
  useEffect(() => {
    const s = io(API, { auth: { token } });
    s.on('message:new', (m) => {
      loadConvos();
      if (m.customer_id === openRef.current) {
        setChat(prev => {
          if (m.direction === 'outbound') {
            const rev = [...prev].reverse().findIndex(x => String(x.id).startsWith('tmp-') && x.message_text === m.message_text);
            if (rev !== -1) { const idx = prev.length - 1 - rev; const c = [...prev]; c[idx] = m; return c; }
          }
          return [...prev, m];
        });
      }
    });
    s.on('order:new', (o) => {
      loadConvos(); loadOrders(); loadProducts();
      if (o.source === 'phone') return; // placed from this dashboard: no need to announce it
      setToast({ kind: 'new', no: o.order_no, total: o.total_amount });
      setTimeout(() => setToast(null), 6000);
    });
    // a phone order reached WhatsApp, or didn't
    s.on('order:wa', () => loadOrders());
    // a customer tapped Chat with us
    s.on('chat:wanted', (c) => {
      loadConvos();
      setToast({ kind: 'chat', name: c.name, customer_id: c.customer_id });
      setTimeout(() => setToast(null), 9000);
    });
    s.on('order:paid', (o) => {
      loadOrders();
      setToast({ kind: 'paid', no: o.order_no, total: o.total_amount });
      setTimeout(() => setToast(null), 6000);
    });
    s.on('order:status', () => loadConvos());
    s.on('order:real_status', () => { loadOrders(); loadProducts(); });
    s.on('connect_error', () => { /* the 15s poll covers it */ });
    return () => s.disconnect();
  }, [token, loadConvos, loadOrders, loadProducts]);

  useEffect(() => {
    if (!openId) return;
    authFetch(`${API}/api/chat/${openId}`).then(r => r.json()).then(setChat).catch(() => setChat([]));
  }, [openId, authFetch]);
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [chat.length, openId]);

  /* ⌘K */
  useEffect(() => {
    const h = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setCmd(c => !c); }
      if (e.key === 'Escape') { setCmd(false); setMenuOpen(false); }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);

  /* actions */
  // Order changes. If the server refuses one (say, an unpaid order), the
  // card goes back to how it was and its reason is shown.
  const orderChange = async (id, url, init, patch, undo) => {
    setOrders(p => p.map(o => o.id === id ? { ...o, ...patch } : o));
    try {
      const r = await authFetch(url, init);
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'That didn’t go through. Please try again.');
    } catch (e) {
      if (e.message === 'unauthorized') return;
      setOrders(p => p.map(o => o.id === id ? { ...o, ...undo } : o));
      window.alert(e instanceof TypeError ? 'Couldn’t reach Yanvio. Check your connection and try again.' : e.message);
    }
  };
  const setStatus = (id, status, cur) => orderChange(id, `${API}/api/orders/real/${id}/status`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status }),
  }, { status }, { status: cur });
  const advance = async (id, cur) => {
    const next = NEXT_LIFE[cur]; if (!next) return;
    await setStatus(id, next, cur);
  };
  const markPaid = async (o) => {
    if (!window.confirm(`Mark order ${o.order_no} as paid?\n\nOnly do this once the money has reached you, for example by bank transfer, in cash, or a payment you can see in Stripe. The customer will be told their payment was received.`)) return;
    await orderChange(o.id, `${API}/api/orders/real/${o.id}/paid`, { method: 'POST' }, { payment_status: 'paid' }, { payment_status: o.payment_status });
  };
  // A phone order that hasn't reached the customer: try again now.
  const sendWa = async (o) => {
    setWaBusy(o.id);
    try {
      const r = await authFetch(`${API}/api/phone-orders/${o.id}/send`, { method: 'POST' });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) window.alert(d.error || 'It wasn’t sent. Please try again.');
      else if (d.wa_status) setOrders(p => p.map(x => x.id === o.id ? { ...x, wa_status: d.wa_status, wa_error: d.wa_error } : x));
      if (r.ok && !d.success) window.alert(d.wa_status === 'waiting' ? `Not sent yet. ${d.wa_error || ''}` : `Not sent: ${d.wa_error || 'WhatsApp didn’t take it.'}`);
    } catch (e) {
      if (e.message !== 'unauthorized') window.alert('Couldn’t reach Yanvio. Check your connection and try again.');
    } finally { setWaBusy(null); }
  };
  const cancelOrder = async (o) => {
    if (!window.confirm(`Cancel order ${o.order_no}?\n\nThe customer will be told on WhatsApp${o.pay_online ? ', and their Pay button will stop working' : ''}.`)) return;
    await setStatus(o.id, 'cancelled', o.status);
  };

  const triage = async (id, cur, e) => {
    e.stopPropagation();
    const next = NEXT_TRIAGE[cur];
    setConvos(p => p.map(c => c.id === id ? { ...c, status: next } : c));
    try {
      const r = await authFetch(`${API}/api/orders/${id}/status`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: next }),
      });
      if (!r.ok) throw new Error();
    } catch (e2) { if (e2.message !== 'unauthorized') setConvos(p => p.map(c => c.id === id ? { ...c, status: cur } : c)); }
  };

  const send = async () => {
    if (!reply.trim() || !openId || sending) return;
    const text = reply; setReply(''); setSending(true);
    setChat(p => [...p, { id: `tmp-${Date.now()}`, direction: 'outbound', message_text: text, timestamp: new Date().toISOString() }]);
    try {
      const r = await authFetch(`${API}/api/chat/send`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ customerId: openId, text }),
      });
      if (!r.ok) {
        const d = await r.json().catch(() => ({}));
        setChat(p => [...p, { id: `e-${Date.now()}`, direction: 'system', message_text: d.details || 'Not sent — WhatsApp only allows free replies within 24 hours of the customer\u2019s last message.' }]);
      }
    } catch (e) {
      if (e.message !== 'unauthorized') setChat(p => [...p, { id: `e-${Date.now()}`, direction: 'system', message_text: 'Not sent — connection lost.' }]);
    } finally { setSending(false); }
  };

  // "In stock" left empty = not counted
  const withStock = (body, stock) => (stockOn && stock !== '' ? { ...body, stock_qty: Number(stock) } : body);
  // The new menu's fields (migrate_v16): only when there's something in them
  const withMenu = (body, f) => {
    if (!menuOn) return body;
    const out = { ...body };
    if (f.section.trim()) out.section = f.section.trim();
    if (f.description.trim()) out.description = f.description.trim();
    if (f.tags.length) out.tags = f.tags;
    return out;
  };
  const addProduct = async () => {
    if (!pForm.name.trim() || !pForm.price) return;
    try {
      const r = await authFetch(`${API}/api/products`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(withMenu(withStock({ name: pForm.name, unit: pForm.unit || 'pc', price: Number(pForm.price) }, pForm.stock), pForm)),
      });
      // the section stays, for the next item of the same section
      if (r.ok) { setPForm(f => ({ name: '', unit: '', price: '', stock: '', section: f.section, description: '', tags: [] })); loadProducts(); }
    } catch {}
  };
  const addVariant = async (pid) => {
    if (!vForm.name.trim() || !vForm.price) return;
    try {
      const r = await authFetch(`${API}/api/products`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(withStock({ parent_id: pid, name: vForm.name, unit: vForm.unit || 'pc', price: Number(vForm.price) }, vForm.stock)),
      });
      if (r.ok) { setVForm({ name: '', unit: '', price: '', stock: '' }); setVFor(null); loadProducts(); }
    } catch {}
  };
  // ✏️ Edit. A product with options has just its name here; each option
  // has its own unit, price and count.
  const startEdit = (p, group) => {
    const f = {
      name: p.name, unit: p.unit || '', price: Number(p.price || 0).toFixed(2),
      stock: isCounted(p) ? String(p.stock_qty) : '', warn: p.low_stock_at === null || p.low_stock_at === undefined ? '' : String(p.low_stock_at),
      section: p.section || '', description: p.description || '', tags: Array.isArray(p.tags) ? [...p.tags] : [],
    };
    setEErr(''); setEditId(p.id); setEForm({ ...f, group, top: !p.parent_id, orig: f });
  };
  const saveEdit = async () => {
    const f = eForm; if (!f || eBusy) return;
    const name = f.name.trim();
    if (!name) { setEErr('Please type a name.'); return; }
    const price = Number(f.price);
    if (!f.group && (f.price.trim() === '' || !Number.isFinite(price) || price < 0)) { setEErr('Please type a price, such as 4.50.'); return; }
    // Only what was changed is sent. A count that wasn't touched isn't
    // written back, so it can't undo an order that came in meanwhile.
    const body = {};
    if (name !== f.orig.name) body.name = name;
    if (!f.group) {
      if ((f.unit.trim() || 'pc') !== (f.orig.unit || 'pc')) body.unit = f.unit.trim() || 'pc';
      if (price.toFixed(2) !== f.orig.price) body.price = price;
      if (stockOn && f.stock !== f.orig.stock) body.stock_qty = f.stock === '' ? null : Number(f.stock);
      if (stockOn && f.warn !== f.orig.warn) body.low_stock_at = f.warn === '' ? null : Number(f.warn);
    }
    if (menuOn) {
      if (f.top && f.section.trim() !== f.orig.section) body.section = f.section.trim();
      if (f.description.trim() !== f.orig.description) body.description = f.description.trim();
      if (f.tags.join(',') !== f.orig.tags.join(',')) body.tags = f.tags;
    }
    if (!Object.keys(body).length) { setEditId(null); return; }
    setEErr(''); setEBusy(true);
    try {
      const r = await authFetch(`${API}/api/products/${editId}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { setEErr(d.error || 'That wasn’t saved. Please try again.'); return; }
      setEditId(null); loadProducts();
    } catch (e) {
      if (e.message !== 'unauthorized') setEErr('Cannot reach Yanvio right now. Please try again.');
    } finally { setEBusy(false); }
  };
  const patchProduct = async (id, body) => {
    try {
      await authFetch(`${API}/api/products/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      loadProducts();
    } catch {}
  };
  const delProduct = async (id) => {
    try { await authFetch(`${API}/api/products/${id}`, { method: 'DELETE' }); loadProducts(); } catch {}
  };
  // The arrows: the whole new order in one go (an older server, without
  // /reorder, gets the two items swapped as before).
  const reorder = async (ids, fallback) => {
    try {
      const r = await authFetch(`${API}/api/products/reorder`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids }) });
      if (r.status === 404 && fallback) { fallback(); return; }
      loadProducts();
    } catch {}
  };
  // list: what the arrows move within; all: everything in that list's order
  const move = (list, i, d, all = list) => {
    const a = list[i], b = list[i + d]; if (!a || !b) return;
    const ids = all.map(x => x.id);
    const ia = ids.indexOf(a.id), ib = ids.indexOf(b.id);
    ids[ia] = b.id; ids[ib] = a.id;
    reorder(ids, () => { patchProduct(a.id, { sort_order: b.sort_order }); patchProduct(b.id, { sort_order: a.sort_order }); });
  };
  const renameSection = async () => {
    const e = secEdit; if (!e || e.busy) return;
    const to = e.to.trim();
    if (to === e.from) { setSecEdit(null); return; }
    setSecEdit({ ...e, busy: true, err: '' });
    try {
      const r = await authFetch(`${API}/api/menu-sections`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ from: e.from, to }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { setSecEdit({ ...e, busy: false, err: d.error || 'That wasn’t saved. Please try again.' }); return; }
      setSecEdit(null); loadProducts();
    } catch (x) {
      if (x.message !== 'unauthorized') setSecEdit({ ...e, busy: false, err: 'Cannot reach Yanvio right now. Please try again.' });
    }
  };

  const CLOUD = import.meta.env.VITE_CLOUDINARY_CLOUD;
  const PRESET = import.meta.env.VITE_CLOUDINARY_PRESET;
  const photosOn = Boolean(CLOUD && PRESET);
  const pickPhoto = (id) => { if (!photosOn) return; setImgFor(id); fileRef.current?.click(); };
  const onPhoto = async (e) => {
    const f = e.target.files?.[0]; e.target.value = '';
    const id = imgFor; setImgFor(null);
    if (!f || !id) return;
    setImgBusy(id);
    try {
      const fd = new FormData(); fd.append('file', f); fd.append('upload_preset', PRESET);
      const r = await fetch(`https://api.cloudinary.com/v1_1/${CLOUD}/image/upload`, { method: 'POST', body: fd });
      const d = await r.json();
      if (d.secure_url) await patchProduct(id, { image_url: d.secure_url });
    } catch {} finally { setImgBusy(null); }
  };

  const savePay = async () => {
    setPayMsg(''); setPayBusy(true);
    try {
      const r = await authFetch(`${API}/api/payment-account`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payForm),
      });
      const d = await r.json();
      if (!r.ok) setPayMsg(d.error || 'Those keys were not accepted.');
      else { setPayForm({ secret_key: '', webhook_secret: '' }); loadPay(); }
    } catch { setPayMsg('Cannot reach Yanvio right now.'); }
    finally { setPayBusy(false); }
  };
  const dropPay = async () => {
    try { await authFetch(`${API}/api/payment-account`, { method: 'DELETE' }); loadPay(); } catch {}
  };

  /* derived */
  // Counting needs the server's migrate_v15; until then the list has no stock.
  // (A shop with no products yet is offered it: an older server just ignores it.)
  const stockOn = products.length === 0 || 'stock_qty' in products[0];
  // Sections, descriptions and marks need migrate_v16 (same idea).
  const menuOn = products.length === 0 || 'section' in products[0];
  // Everything a customer can buy, named as WhatsApp names it, and those
  // listed in WhatsApp that are running low or out.
  const sellables = useMemo(() => {
    const out = [];
    for (const t of products.filter(p => !p.parent_id)) {
      const ks = products.filter(p => p.parent_id === t.id);
      if (ks.length) ks.forEach(k => out.push({ p: k, label: `${t.name} — ${k.name}`, listed: Boolean(t.active && k.active) }));
      else out.push({ p: t, label: t.name, listed: Boolean(t.active) });
    }
    return out;
  }, [products]);
  const stockAlerts = sellables.filter(x => x.listed && ['low', 'out'].includes(stockState(x.p)));
  const paidToday = orders.filter(o => o.payment_status === 'paid' && today(o.created_at))
    .reduce((s, o) => s + Number(o.total_amount || 0), 0);
  const nToday = orders.filter(o => today(o.created_at)).length;
  const queue = orders.filter(o => (o.status === 'received' || o.status === 'processing') && !awaitingPay(o)).length;
  const allTime = orders.reduce((s, o) => s + (o.payment_status === 'paid' ? Number(o.total_amount || 0) : 0), 0);
  const money = useCountUp(paidToday);

  const oCounts = { all: orders.length };
  Object.keys(LIFE).forEach(k => { oCounts[k] = orders.filter(o => stage(o) === k).length; });
  const q = oQuery.trim().toLowerCase();
  const visOrders = orders
    .filter(o => oFilter === 'all' || stage(o) === oFilter)
    .filter(o => !q || (o.order_no || '').toLowerCase().includes(q) || (o.customer_name || '').toLowerCase().includes(q) || String(o.whatsapp_id || '').includes(q) || (o.delivery_address || '').toLowerCase().includes(q));

  const cCounts = { all: convos.length };
  Object.keys(TRIAGE).forEach(k => { cCounts[k] = convos.filter(c => c.status === k).length; });
  const visConvos = convos.filter(c => cFilter === 'all' || c.status === cFilter);

  const open = convos.find(c => c.id === openId) || null;
  const biz = me?.merchant?.business_name || merchant?.business_name || 'Your business';
  const channel = me?.channel || null;

  // Disappears for good once a real order has come through — at that
  // point the dashboard speaks for itself.
  const setupDone = products.length > 0 && Boolean(pay?.connected) && orders.length > 0;
  const showSetup = !loading && !setupHidden && !setupDone;

  // Yanvio's own Admin page, for the shops in ADMIN_MERCHANT_IDS only
  // Insights, for shops it's switched on for (Admin → Features)
  const shopNav = me?.features?.insights
    ? [...NAV.slice(0, 3), { id: 'insights', label: 'Insights', icon: InsightsIcon }, ...NAV.slice(3)] : NAV;
  const nav = me?.is_admin ? [...shopNav, { id: 'admin', label: 'Admin', icon: AdminIcon }] : shopNav;
  // phones: five tabs at most; Admin stays in the ☰ menu
  const tabs = nav.length > 5 ? nav.filter(n => n.id !== 'admin') : nav;
  // Insights switched off while it's open: back to Orders
  useEffect(() => { if (view === 'insights' && me && !me.features?.insights) setView('orders'); }, [view, me]);
  const cmdActions = [
    ...nav.map(n => ({ label: `Go to ${n.label}`, icon: n.icon, run: () => setView(n.id) })),
    { label: dark ? 'Switch to light theme' : 'Switch to dark theme', icon: dark ? Sun : Moon, run: () => setDark(!dark) },
    { label: 'Show orders needing action', icon: Clock, run: () => { setView('orders'); setOFilter('received'); } },
    { label: 'Show all orders', icon: Receipt, run: () => { setView('orders'); setOFilter('all'); setOQuery(''); } },
    ...(me?.features?.phone_orders !== false ? [{ label: 'New order (taken by phone)', icon: Phone, run: () => { setView('orders'); setNewOrder(true); } }] : []),
    { label: 'Log out', icon: LogOut, run: onLogout },
  ];

  return (
    <div className="shell">
      <input ref={fileRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={onPhoto} />
      <Palette open={cmd} close={() => setCmd(false)} actions={cmdActions} />

      <aside className="rail">
        <button className="brand" onClick={() => setView('orders')} title="Go to Orders"
          style={{ background: 'none', border: 0, cursor: 'pointer', font: 'inherit', color: 'inherit', textAlign: 'left' }}>
          <Mark size={32} radius={9} />
          <span className="dsp" style={{ fontSize: 16, lineHeight: 1.1 }}>Yanvio</span>
        </button>
        <nav style={{ display: 'grid', gap: 2 }}>
          {nav.map(n => (
            <button key={n.id} className={`navbtn${view === n.id ? ' on' : ''}`} onClick={() => setView(n.id)}>
              <n.icon size={17} />{n.label}
              {n.id === 'orders' && queue > 0 && <span className="navcount mono">{queue}</span>}
              {n.id === 'products' && stockAlerts.length > 0 && <span className="navcount mono" title="Items running low or out of stock">{stockAlerts.length}</span>}
            </button>
          ))}
        </nav>
        <div style={{ marginTop: 'auto', display: 'grid', gap: 6 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '9px 11px', fontSize: 12.5, color: 'var(--muted)' }}>
            <span style={{ width: 7, height: 7, borderRadius: '50%', background: offline ? 'var(--ember)' : 'var(--moss)' }} />
            {offline ? 'Reconnecting…' : 'Live'}
          </div>
          <button className="navbtn" onClick={onLogout}><LogOut size={17} />Log out</button>
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <div className="dsp toptitle" style={{ fontSize: 17 }}>{nav.find(n => n.id === view)?.label}</div>
          <div style={{ marginLeft: 'auto', display: 'flex', gap: 8, alignItems: 'center', minWidth: 0 }}>
            {/* computers and tablets: your shop, with Settings, Dark mode and Log out */}
            <AccountMenu biz={biz} phone={me?.merchant?.login_phone} logo={me?.logo_url} dark={dark} setDark={setDark}
              onSettings={() => setView('settings')} onQuick={() => setCmd(true)} onLogout={onLogout} isMac={isMac} />
            {/* phones: the menu, with every page and Log out */}
            <button ref={menuBtn} className="iconbtn menubtn" onClick={() => setMenuOpen(true)}
              aria-label="Open the menu" aria-expanded={menuOpen} aria-controls="yv-menu">
              <Menu size={21} />
              {queue > 0 && <span className="menudot" aria-hidden="true" />}
            </button>
          </div>
        </header>

        <div className="page">
          <BillingBanner billing={billing} go={setView} api={API} authFetch={authFetch} />
          {/* ═══ ORDERS ═══ */}
          {view === 'orders' && (
            <>
              {showSetup && (
                <SetupGuide
                  products={products} pay={pay} orders={orders} channel={channel} me={me}
                  go={setView}
                  onDismiss={() => { store.set('yv_setup_hidden', '1'); setSetupHidden(true); }}
                />
              )}
              <div className="kpis">
                <div className="kpi hero lift">
                  <div className="lab">Taken today</div>
                  <div className="val dsp mono">{gbp(money)}</div>
                  <div className="sub"><TrendingUp size={13} color="var(--moss)" />{nToday} order{nToday === 1 ? '' : 's'} today</div>
                </div>
                <div className="kpi lift" style={{ animationDelay: '.05s' }}>
                  <div className="lab">Needs action</div>
                  <div className="val dsp mono" style={{ color: queue ? 'var(--ember)' : 'var(--ink)' }}>{queue}</div>
                  <div className="sub">to prepare or fulfil</div>
                </div>
                <div className="kpi lift" style={{ animationDelay: '.1s' }}>
                  <div className="lab">All orders</div>
                  <div className="val dsp mono">{(totals ? totals.orders : orders.length).toLocaleString('en-GB')}</div>
                  <div className="sub">since you started</div>
                </div>
                <div className="kpi lift" style={{ animationDelay: '.15s' }}>
                  <div className="lab">Total taken</div>
                  <div className="val dsp mono">{gbp0(totals ? totals.taken : allTime)}</div>
                  <div className="sub">paid orders</div>
                </div>
              </div>

              <div style={{ display: 'flex', gap: 8, marginBottom: 16, flexWrap: 'wrap', alignItems: 'center' }}>
                {['all', 'awaiting', 'received', 'processing', 'fulfilled', 'closed', 'cancelled']
                  .filter(f => !['awaiting', 'cancelled'].includes(f) || oCounts[f] > 0 || oFilter === f).map(f => (
                  <button key={f} className={`chip${oFilter === f ? ' on' : ''}`} onClick={() => setOFilter(f)}>
                    {f === 'all' ? 'All' : LIFE[f].label}
                    <span className="mono" style={{ opacity: .65, fontSize: 11 }}>{oCounts[f]}</span>
                  </button>
                ))}
                <div style={{ position: 'relative', marginLeft: 'auto', minWidth: 210, flex: '0 1 250px' }}>
                  <Search size={15} style={{ position: 'absolute', left: 12, top: 11, color: 'var(--faint)' }} />
                  <input className="inp" value={oQuery} onChange={e => setOQuery(e.target.value)}
                    placeholder="Search orders or customers" style={{ padding: '9px 12px 9px 34px', fontSize: 13.5, borderRadius: 20 }} />
                </div>
                {me?.features?.phone_orders !== false && (
                  <button className="btn" onClick={() => setNewOrder(true)} title="An order taken by phone"
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 6, borderRadius: 20, padding: '9px 15px', fontSize: 13.5 }}>
                    <Plus size={15} />New order
                  </button>
                )}
              </div>

              {loading && <div className="dockets">{[0, 1].map(i => <div key={i} className="skel" style={{ height: 210 }} />)}</div>}

              {!loading && orders.length === 0 && (
                <div className="card empty">
                  <Inbox size={26} style={{ opacity: .4 }} /><br /><br />
                  <b style={{ color: 'var(--ink)' }}>No orders yet.</b><br />
                  {channel
                    ? <>Share <b className="mono">{channel.display_number}</b> with your customers — dockets appear here the moment an order is paid.</>
                    : <>Dockets appear here the moment a customer pays.</>}
                </div>
              )}
              {!loading && orders.length > 0 && visOrders.length === 0 && (
                <div className="card empty">
                  Nothing matches that filter.
                  <button className="chip" style={{ marginLeft: 10 }} onClick={() => { setOFilter('all'); setOQuery(''); }}>Clear filters</button>
                </div>
              )}

              <div className="dockets">
                {visOrders.map((o, i) => (
                  <div key={o.id} className="lift" style={{ animationDelay: `${Math.min(i, 8) * 40}ms` }}>
                    <Docket o={o} onAdvance={advance} onPaid={markPaid} onCancel={cancelOrder} onSendWa={sendWa} waBusy={waBusy} />
                  </div>
                ))}
              </div>
            </>
          )}

          {/* ═══ MESSAGES ═══ */}
          {view === 'chats' && (
            <>
              <div style={{ display: 'flex', gap: 8, marginBottom: 16, flexWrap: 'wrap' }}>
                {['all', 'pending', 'processing', 'fulfilled'].map(f => (
                  <button key={f} className={`chip${cFilter === f ? ' on' : ''}`} onClick={() => setCFilter(f)}>
                    {f === 'all' ? 'All' : TRIAGE[f].label}
                    <span className="mono" style={{ opacity: .65, fontSize: 11 }}>{cCounts[f]}</span>
                  </button>
                ))}
              </div>
              {loading && <div style={{ display: 'grid', gap: 9 }}>{[0, 1, 2].map(i => <div key={i} className="skel" style={{ height: 68 }} />)}</div>}
              {!loading && visConvos.length === 0 && (
                <div className="card empty">
                  {convos.length === 0 ? 'Conversations appear here as customers message you.' : 'Nothing matches that filter.'}
                </div>
              )}
              <div style={{ display: 'grid', gap: 9 }}>
                {visConvos.map((c, i) => {
                  const t = TRIAGE[c.status] || TRIAGE.pending;
                  return (
                    <div key={c.id} className="card lift" onClick={() => setOpenId(c.id)}
                      style={{ animationDelay: `${Math.min(i, 8) * 30}ms`, padding: '13px 15px', display: 'flex', alignItems: 'center', gap: 13, cursor: 'pointer' }}>
                      <div style={{ width: 40, height: 40, borderRadius: 11, background: 'var(--indigo-soft)', color: 'var(--indigo)', display: 'grid', placeItems: 'center', fontWeight: 700, flexShrink: 0 }}>
                        {(c.name || '?').charAt(0).toUpperCase()}
                      </div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                          <b className="convo-name" style={{ fontSize: 14.5 }}>{c.name || 'Unknown'}</b>
                          {c.wants_chat_at && (
                            <span className="tag" title="Tapped Chat with us on WhatsApp: the bot is staying quiet so you can reply"
                              style={{ background: 'var(--indigo-soft)', color: 'var(--indigo)', flexShrink: 0, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                              <MessagesSquare size={11} />Wants to chat
                            </span>
                          )}
                          <span className="mono" style={{ marginLeft: 'auto', fontSize: 11.5, color: 'var(--faint)', whiteSpace: 'nowrap', flexShrink: 0 }}>{ago(c.latest_time)}</span>
                        </div>
                        <div style={{ fontSize: 13, color: 'var(--muted)', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {c.latest_message || 'No messages yet'}
                        </div>
                      </div>
                      <button className="tag" onClick={(e) => triage(c.id, c.status, e)}
                        style={{ background: t.bg, color: t.c, border: 'none', cursor: 'pointer', flexShrink: 0 }}>{t.label}</button>
                      <ChevronRight className="convo-chev" size={16} color="var(--faint)" style={{ flexShrink: 0 }} />
                    </div>
                  );
                })}
              </div>
            </>
          )}

          {/* ═══ PRODUCTS ═══ */}
          {view === 'products' && (() => {
            const tops = products.filter(p => !p.parent_id);
            const kids = (id) => products.filter(p => p.parent_id === id);
            const Thumb = ({ p, s }) => p.image_url
              ? <img className="pthumb" src={p.image_url} alt="" style={{ width: s, height: s }} />
              : <div className="pthumb ph" style={{ width: s, height: s }}><Tags size={Math.round(s * .34)} /></div>;
            const Cam = ({ p }) => (
              <button className="iconbtn" onClick={() => pickPhoto(p.id)} disabled={!photosOn || imgBusy === p.id}
                title={photosOn ? (p.image_url ? 'Change photo' : 'Add photo') : 'Photo uploads are not configured'}>
                {imgBusy === p.id ? <Loader size={14} className="spin" /> : <ImagePlus size={15} />}
              </button>
            );

            // what the customer actually sees, 9 rows per page
            const entries = [];
            const inStock = (x) => stockState(x) !== 'out'; // sold out = not in WhatsApp
            tops.filter(t => t.active).forEach(t => {
              const ks = kids(t.id).filter(k => k.active);
              if (ks.length) ks.filter(inStock).forEach(k => entries.push({ sec: t.name, name: k.name, price: k.price, unit: k.unit }));
              else if (inStock(t)) entries.push({ sec: 'Menu', name: t.name, price: t.price, unit: t.unit });
            });
            // the count under an item's price, red when it's low or out
            const StockLine = ({ p }) => {
              const st = stockState(p);
              if (!st) return null;
              if (st === 'out') return <div className="pstock out"><AlertTriangle size={13} /><span>Out of stock · hidden from WhatsApp</span></div>;
              if (st === 'low') return <div className="pstock low"><AlertTriangle size={13} /><span>Only {p.stock_qty} left · running low</span></div>;
              return <div className="pstock"><span>{p.stock_qty.toLocaleString('en-GB')} in stock</span></div>;
            };
            const EditBtn = ({ p, group }) => (
              <button className="iconbtn" onClick={() => (editId === p.id ? setEditId(null) : startEdit(p, group))}
                title="Edit" aria-label={`Edit ${p.name}`} aria-expanded={editId === p.id}>
                <Pencil size={14} />
              </button>
            );
            const setE = (k) => (e) => setEForm(f => ({ ...f, [k]: k === 'stock' || k === 'warn' ? digits(e.target.value)
              : k === 'price' ? e.target.value.replace(/[^\d.]/g, '') : e.target.value }));
            const editPanel = (opt) => eForm && (
              <div className={`pedit${opt ? ' opt' : ''}`} onKeyDown={e => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') saveEdit(); if (e.key === 'Escape') setEditId(null); }}>
                <div className="pedit-row">
                  <label style={{ flex: '2 1 190px' }}>{opt ? 'Option name' : 'Name'}
                    <input className="inp" autoFocus maxLength={120} value={eForm.name} onChange={setE('name')} />
                    <span className="mono" style={{ fontSize: 11, fontWeight: 400, color: eForm.name.length > 24 ? 'var(--ember)' : 'var(--faint)' }}>
                      {eForm.name.length}/24 shown in WhatsApp
                    </span>
                  </label>
                  {!eForm.group && <>
                    <label style={{ flex: '1 1 120px' }}>Unit<input className="inp" maxLength={30} value={eForm.unit} onChange={setE('unit')} placeholder="pc" /></label>
                    <label style={{ flex: '0 1 100px' }}>Price £<input className="inp mono" inputMode="decimal" value={eForm.price} onChange={setE('price')} /></label>
                    {stockOn && <>
                      <label style={{ flex: '0 1 110px' }}>In stock<input className="inp mono" inputMode="numeric" value={eForm.stock} onChange={setE('stock')} placeholder="Not counted" /></label>
                      <label style={{ flex: '0 1 110px' }}>Warn me at<input className="inp mono" inputMode="numeric" value={eForm.warn} onChange={setE('warn')} placeholder={String(LOW_STOCK_DEFAULT)} /></label>
                    </>}
                  </>}
                </div>
                {menuOn && (
                  <div className="pedit-row" style={{ marginTop: 10 }}>
                    {eForm.top && (
                      <label style={{ flex: '1 1 170px' }}>Section
                        <input className="inp" maxLength={40} value={eForm.section} onChange={setE('section')} list="yv-sections" placeholder="e.g. Starters" />
                        <span className="mono" style={{ fontSize: 11, fontWeight: 400, color: eForm.section.length > 24 ? 'var(--ember)' : 'var(--faint)' }}>
                          {eForm.section.length}/24 shown in WhatsApp
                        </span>
                      </label>
                    )}
                    <label style={{ flex: '3 1 260px' }}>Description
                      <input className="inp" maxLength={160} value={eForm.description} onChange={setE('description')}
                        placeholder={opt ? 'Leave empty to use the product’s' : 'e.g. Crisp pastry, spiced potato & peas'} />
                      <span className="mono" style={{ fontSize: 11, fontWeight: 400, color: eForm.description.length > 90 ? 'var(--amber)' : 'var(--faint)' }}>
                        {eForm.description.length}/160 · the first 60 or so show on the board
                      </span>
                    </label>
                    <div style={{ flex: '1 1 100%', display: 'grid', gap: 5 }}>
                      <span style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--muted)' }}>Marks{opt ? ' (leave all off to use the product’s)' : ''}</span>
                      <MarkChips value={eForm.tags} onChange={(tags) => setEForm(f => ({ ...f, tags }))} />
                    </div>
                  </div>
                )}
                {!eForm.group && stockOn && (
                  <div className="pedit-note">
                    Type how many you have, and each order takes them off; cancelling an order puts them back.
                    At {eForm.warn === '' ? LOW_STOCK_DEFAULT : eForm.warn} or fewer it shows here in red. At 0 customers can’t order it until you add more.
                    Leave “In stock” empty to stop counting.
                  </div>
                )}
                {eForm.group && <div className="pedit-note">Each option has its own price and stock: use ✏️ on the option.{menuOn ? ' The section, description and marks here are for all of them.' : ''}</div>}
                {eErr && <div className="pedit-err" role="alert">{eErr}</div>}
                <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
                  <button className="btn" style={{ padding: '8px 16px', fontSize: 13 }} onClick={saveEdit} disabled={eBusy}>{eBusy ? 'Saving…' : 'Save'}</button>
                  <button className="chip" onClick={() => setEditId(null)}>Cancel</button>
                </div>
              </div>
            );
            // The list by section (new menu), in the order customers see
            // them: each section where its first item is, "no section" last.
            const named = menuOn && tops.some(t => (t.section || '').trim());
            const groups = [];
            if (named) {
              const by = new Map();
              for (const t of tops) {
                const raw = (t.section || '').trim(), key = raw.toLowerCase();
                if (!by.has(key)) { const g = { key, name: raw, items: [] }; by.set(key, g); groups.push(g); }
                by.get(key).items.push(t);
              }
              const none = groups.findIndex(g => g.key === '');
              if (none >= 0) groups.push(groups.splice(none, 1)[0]);
            } else groups.push({ key: '', name: '', items: tops });
            const flat = groups.flatMap(g => g.items);
            const namedCount = groups.filter(g => g.key !== '').length;
            const moveGroup = (gi, d) => {
              const a = groups[gi], b = groups[gi + d];
              if (!a || !b || !a.key || !b.key) return;
              const gs = [...groups]; gs[gi] = b; gs[gi + d] = a;
              reorder(gs.flatMap(g => g.items).map(x => x.id), null);
            };
            const sectionNames = [...new Set([...groups.filter(g => g.name).map(g => g.name), ...SECTION_IDEAS])];
            // anything that changes what customers see redraws the preview
            const pvVersion = products.map(x => [x.id, x.parent_id, x.name, x.unit, x.price, x.active, x.image_url, x.stock_qty, x.low_stock_at,
              x.sort_order, x.section, x.description, (x.tags || []).join(',')].join('|')).join(';');
            const page1 = entries.slice(0, 9);
            const pages = Math.max(1, Math.ceil(entries.length / 9));
            const secs = [];
            page1.forEach(e => {
              const last = secs[secs.length - 1];
              if (!last || last.title !== e.sec) secs.push({ title: e.sec, rows: [] });
              secs[secs.length - 1].rows.push(e);
            });

            return (
              <div className="studio">
                <style>{MENU_CSS}</style>
                <datalist id="yv-sections">{sectionNames.map(n => <option key={n} value={n} />)}</datalist>
                <div>
                  {stockAlerts.length > 0 && (() => {
                    const out = stockAlerts.filter(x => stockState(x.p) === 'out'), low = stockAlerts.filter(x => stockState(x.p) === 'low');
                    const few = (list, f) => list.slice(0, 4).map(f).join(', ') + (list.length > 4 ? ` and ${list.length - 4} more` : '');
                    return (
                      <div className="stockwarn lift" role="status">
                        <AlertTriangle size={17} style={{ flexShrink: 0, marginTop: 2 }} />
                        <div>
                          {low.length > 0 && <div><b>Running low:</b> {few(low, x => `${x.label} (${x.p.stock_qty} left)`)}</div>}
                          {out.length > 0 && <div><b>Out of stock:</b> {few(out, x => x.label)}. Customers can’t order {out.length === 1 ? 'it' : 'them'} until you add more.</div>}
                        </div>
                      </div>
                    );
                  })()}
                  <div className="card lift" style={{ padding: 18, marginBottom: 14 }}>
                    <div className="dsp" style={{ fontSize: 15, marginBottom: 12 }}>Add an item</div>
                    <div style={{ display: 'flex', gap: 9, flexWrap: 'wrap' }}>
                      <div style={{ flex: '2 1 200px' }}>
                        <input className="inp" value={pForm.name} onChange={e => setPForm(f => ({ ...f, name: e.target.value }))} placeholder="Item name" />
                        <div className="mono" style={{ fontSize: 11, marginTop: 4, color: pForm.name.length > 24 ? 'var(--ember)' : 'var(--faint)' }}>
                          {pForm.name.length}/24 shown in WhatsApp
                        </div>
                      </div>
                      <input className="inp" style={{ flex: '1 1 130px', width: 'auto', alignSelf: 'flex-start' }} value={pForm.unit}
                        onChange={e => setPForm(f => ({ ...f, unit: e.target.value }))} placeholder="Unit (box of 50)" />
                      <input className="inp mono" style={{ flex: '0 1 110px', width: 'auto', alignSelf: 'flex-start' }} inputMode="decimal" value={pForm.price}
                        onChange={e => setPForm(f => ({ ...f, price: e.target.value.replace(/[^\d.]/g, '') }))} placeholder="£ 0.00" />
                      {stockOn && (
                        <input className="inp mono" style={{ flex: '0 1 120px', width: 'auto', alignSelf: 'flex-start' }} inputMode="numeric" value={pForm.stock}
                          onChange={e => setPForm(f => ({ ...f, stock: digits(e.target.value) }))} placeholder="In stock" title="How many you have. Leave empty if you don’t count it." aria-label="In stock (optional)" />
                      )}
                      {!menuOn && <button className="btn" style={{ alignSelf: 'flex-start' }} onClick={addProduct}>Add</button>}
                    </div>
                    {menuOn && (
                      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 9, marginTop: 10 }}>
                        <div style={{ display: 'flex', gap: 9, flexWrap: 'wrap' }}>
                          <input className="inp" style={{ flex: '1 1 160px', width: 'auto', minWidth: 0 }} maxLength={40} value={pForm.section} list="yv-sections"
                            onChange={e => setPForm(f => ({ ...f, section: e.target.value }))} placeholder="Section (e.g. Starters)" aria-label="Section (optional)" />
                          <input className="inp" style={{ flex: '3 1 260px', width: 'auto', minWidth: 0 }} maxLength={160} value={pForm.description}
                            onChange={e => setPForm(f => ({ ...f, description: e.target.value }))} placeholder="A short description (optional)" aria-label="Description (optional)" />
                        </div>
                        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' }}>
                          <MarkChips value={pForm.tags} onChange={(tags) => setPForm(f => ({ ...f, tags }))} />
                          <button className="btn" style={{ marginLeft: 'auto' }} onClick={addProduct}>Add</button>
                        </div>
                      </div>
                    )}
                  </div>

                  {tops.length === 0 && (
                    <div className="card empty">
                      <Tags size={26} style={{ opacity: .4 }} /><br /><br />
                      <b style={{ color: 'var(--ink)' }}>Your price list is empty.</b><br />
                      Add your first item above — it appears in WhatsApp straight away.
                    </div>
                  )}

                  <div style={{ display: 'grid', gap: 12 }}>
                    {groups.map((g, gi) => [
                      named && (
                        <div className="psec" key={`sec-${g.key}`}>
                          {secEdit && secEdit.from === g.name && g.name ? (
                            <div className="psec-edit">
                              <input className="inp" autoFocus maxLength={40} value={secEdit.to} aria-label="Section name"
                                onChange={e => setSecEdit(x => ({ ...x, to: e.target.value }))}
                                onKeyDown={e => { if (e.key === 'Enter') renameSection(); if (e.key === 'Escape') setSecEdit(null); }} />
                              <button className="btn" style={{ padding: '7px 14px', fontSize: 13 }} onClick={renameSection} disabled={secEdit.busy}>{secEdit.busy ? 'Saving…' : 'Rename'}</button>
                              <button className="chip" onClick={() => setSecEdit(null)}>Cancel</button>
                              {secEdit.err && <span className="pedit-err" role="alert" style={{ marginTop: 0 }}>{secEdit.err}</span>}
                            </div>
                          ) : (<>
                            <h3>{g.name || 'No section'}</h3>
                            <span className="n">{g.items.length} item{g.items.length === 1 ? '' : 's'}{!g.name ? ' · shown as “Other”' : ''}</span>
                            <div className="acts">
                              {g.name && (
                                <button className="iconbtn" title="Rename this section" aria-label={`Rename the section ${g.name}`}
                                  onClick={() => setSecEdit({ from: g.name, to: g.name, busy: false, err: '' })}><Pencil size={13} /></button>
                              )}
                              {g.name && <>
                                <button className="iconbtn" title="Move this section up" aria-label={`Move ${g.name} up`} disabled={gi === 0} onClick={() => moveGroup(gi, -1)}><ArrowUp size={13} /></button>
                                <button className="iconbtn" title="Move this section down" aria-label={`Move ${g.name} down`} disabled={gi >= namedCount - 1} onClick={() => moveGroup(gi, 1)}><ArrowDown size={13} /></button>
                              </>}
                            </div>
                          </>)}
                        </div>
                      ),
                      ...g.items.map((p, ti) => {
                      const ks = kids(p.id);
                      const list = g.items;
                      return (
                        <div key={p.id} className="pcard lift" style={{ animationDelay: `${Math.min(ti, 8) * 25}ms`, opacity: p.active ? 1 : .55 }}>
                          <div className="prow">
                            <div style={{ display: 'grid', gap: 1 }}>
                              <button className="iconbtn" style={{ width: 24, height: 19, border: 'none' }} onClick={() => move(list, ti, -1, flat)} disabled={ti === 0} aria-label={`Move ${p.name} up`}><ArrowUp size={13} /></button>
                              <button className="iconbtn" style={{ width: 24, height: 19, border: 'none' }} onClick={() => move(list, ti, 1, flat)} disabled={ti === list.length - 1} aria-label={`Move ${p.name} down`}><ArrowDown size={13} /></button>
                            </div>
                            <Thumb p={p} s={64} />
                            <div className="pinfo">
                              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                                <span className="pname dsp">{p.name}</span>
                                {ks.length > 0 && <span className="badge-grp">{ks.length} OPTIONS</span>}
                              </div>
                              {menuOn && p.description && <div className="pdesc">{p.description}</div>}
                              {menuOn && <MarkBadges tags={p.tags} />}
                              {ks.length
                                ? <div className="pmeta" style={{ marginTop: 4 }}>Customers pick one option</div>
                                : <><div className="pprice mono">{gbp(p.price)}</div><div className="pmeta">per {p.unit}</div><StockLine p={p} /></>}
                            </div>
                            <div className="pacts">
                              <EditBtn p={p} group={ks.length > 0} />
                              {shopVat?.vat_available && shopVat.vat_rate !== null && shopVat.vat_rate !== undefined && 'vat_rate' in p && (
                                <select className="chip" aria-label={`VAT on ${p.name}`} title="VAT on this product and its options"
                                  value={p.vat_rate === null ? '' : String(p.vat_rate)}
                                  onChange={e => patchProduct(p.id, { vat_rate: e.target.value === '' ? null : Number(e.target.value) })}
                                  style={{ cursor: 'pointer', paddingRight: 6 }}>
                                  <option value="">VAT {Number(shopVat.vat_rate)}% (shop)</option>
                                  {[0, 5, 20].filter(r => r !== Number(shopVat.vat_rate) || p.vat_rate === r).map(r => (
                                    <option key={r} value={String(r)}>VAT {r}%</option>
                                  ))}
                                </select>
                              )}
                              <Cam p={p} />
                              <button className="chip" onClick={() => patchProduct(p.id, { active: p.active ? 0 : 1 })}>
                                {p.active ? 'Listed' : 'Hidden'}
                              </button>
                              <button className="iconbtn" style={{ color: 'var(--ember)' }}
                                onClick={() => { if (ks.length && !window.confirm(`Delete "${p.name}" and its ${ks.length} options?`)) return; delProduct(p.id); }}>
                                <Trash2 size={15} />
                              </button>
                            </div>
                          </div>
                          {editId === p.id && editPanel(false)}

                          {ks.map((k, ki) => (<div key={k.id}>
                            <div className="vrow" style={{ opacity: k.active ? 1 : .5 }}>
                              <div style={{ display: 'grid', gap: 1 }}>
                                <button className="iconbtn" style={{ width: 21, height: 16, border: 'none' }} onClick={() => move(ks, ki, -1)} disabled={ki === 0} aria-label={`Move ${k.name} up`}><ArrowUp size={11} /></button>
                                <button className="iconbtn" style={{ width: 21, height: 16, border: 'none' }} onClick={() => move(ks, ki, 1)} disabled={ki === ks.length - 1} aria-label={`Move ${k.name} down`}><ArrowDown size={11} /></button>
                              </div>
                              <Thumb p={k} s={40} />
                              <div className="pinfo">
                                <div style={{ fontSize: 14, fontWeight: 600, overflowWrap: 'anywhere' }}>{k.name}</div>
                                <div className="mono" style={{ fontSize: 12.5, color: 'var(--muted)' }}>{gbp(k.price)} · {k.unit}</div>
                                {menuOn && k.description && <div className="pdesc">{k.description}</div>}
                                {menuOn && <MarkBadges tags={k.tags} />}
                                <StockLine p={k} />
                              </div>
                              <div className="pacts">
                                <EditBtn p={k} group={false} />
                                <Cam p={k} />
                                <button className="chip" style={{ fontSize: 11.5, padding: '4px 10px' }} onClick={() => patchProduct(k.id, { active: k.active ? 0 : 1 })}>
                                  {k.active ? 'Listed' : 'Hidden'}
                                </button>
                                <button className="iconbtn" style={{ color: 'var(--ember)', width: 29, height: 29 }} onClick={() => delProduct(k.id)}><Trash2 size={13} /></button>
                              </div>
                            </div>
                            {editId === k.id && editPanel(true)}
                          </div>))}

                          <div className="pfoot">
                            {vFor === p.id ? (
                              <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap', alignItems: 'flex-start' }}>
                                <input className="inp" autoFocus style={{ flex: '2 1 140px', width: 'auto', padding: '8px 11px', fontSize: 13 }} value={vForm.name}
                                  onChange={e => setVForm(f => ({ ...f, name: e.target.value }))} placeholder="Option (e.g. Large)" />
                                <input className="inp" style={{ flex: '1 1 95px', width: 'auto', padding: '8px 11px', fontSize: 13 }} value={vForm.unit}
                                  onChange={e => setVForm(f => ({ ...f, unit: e.target.value }))} placeholder="Unit" />
                                <input className="inp mono" style={{ flex: '0 1 85px', width: 'auto', padding: '8px 11px', fontSize: 13 }} inputMode="decimal" value={vForm.price}
                                  onChange={e => setVForm(f => ({ ...f, price: e.target.value.replace(/[^\d.]/g, '') }))} placeholder="£" />
                                {stockOn && (
                                  <input className="inp mono" style={{ flex: '0 1 95px', width: 'auto', padding: '8px 11px', fontSize: 13 }} inputMode="numeric" value={vForm.stock}
                                    onChange={e => setVForm(f => ({ ...f, stock: digits(e.target.value) }))} placeholder="In stock" aria-label="In stock (optional)" />
                                )}
                                <button className="btn" style={{ padding: '8px 14px', fontSize: 13 }} onClick={() => addVariant(p.id)}>Add</button>
                                <button className="chip" onClick={() => { setVFor(null); setVForm({ name: '', unit: '', price: '', stock: '' }); }}>Cancel</button>
                              </div>
                            ) : (
                              <button className="chip" style={{ borderStyle: 'dashed', color: 'var(--indigo)' }}
                                onClick={() => { setVFor(p.id); setVForm({ name: '', unit: '', price: '', stock: '' }); }}>
                                <Plus size={13} /> Add an option
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })])}
                  </div>
                </div>

                {/* live customer preview: the menu board (new menu), or the list as before */}
                {(() => { const oldPreview = (
                <div className="wapv lift">
                  <div className="bar">
                    <MessagesSquare size={15} />
                    <div>
                      <div style={{ fontWeight: 600 }}>{biz}</div>
                      <div style={{ fontSize: 11, opacity: .75 }}>What your customers see</div>
                    </div>
                  </div>
                  <div className="body">
                    {entries.length === 0 ? (
                      <div className="wamsg" style={{ textAlign: 'center', opacity: .8 }}>
                        Nothing listed yet — add an item and it appears here.
                      </div>
                    ) : (
                      <div className="wamsg">
                        <div className="wahdr">Our Products 🛒{pages > 1 ? ` (1/${pages})` : ''}</div>
                        <div className="wabody">Tap <b>View products</b> below, choose what you need, and we’ll ask how many.</div>
                        <div style={{ marginTop: 10 }}>
                          {secs.map(s => (
                            <div key={s.title}>
                              <div className="wasec">{s.title.slice(0, 24)}</div>
                              {s.rows.map((r, i) => (
                                <div className="warow" key={i}>
                                  <span>{r.name.slice(0, 24)}<small>{gbp(r.price)} · {r.unit}</small></span>
                                </div>
                              ))}
                            </div>
                          ))}
                          {pages > 1 && (
                            <div className="warow"><span>➡️ More items<small>Page 2 of {pages}</small></span></div>
                          )}
                        </div>
                        <div className="wabtn">☰ View products</div>
                      </div>
                    )}
                  </div>
                  <div className="pvnote">
                    Names longer than 24 characters are cut off by WhatsApp. Hidden and sold-out items, and empty groups, never appear.
                  </div>
                </div>
                );
                return menuOn ? <MenuPreview api={API} authFetch={authFetch} biz={biz} version={pvVersion} fallback={oldPreview} /> : oldPreview; })()}
              </div>
            );
          })()}

          {/* ═══ ADMIN: Yanvio's own page (ADMIN_MERCHANT_IDS only) ═══ */}
          {view === 'admin' && me?.is_admin && (
            <div style={{ display: 'grid', gap: 16 }}>
              <div className="yv-tabs" role="tablist" aria-label="Admin" style={{ justifySelf: 'start' }}>
                {[['features', 'Feature switches'], ['billing', 'Billing'], ['enquiries', 'Enquiries']].map(([k, l]) => (
                  <button key={k} role="tab" className="yv-tab" aria-selected={adminTab === k} onClick={() => { setAdminTab(k); store.set('yv_admin_tab', k); }}>{l}</button>
                ))}
              </div>
              {adminTab === 'billing' ? <AdminPage api={API} authFetch={authFetch} />
                : adminTab === 'enquiries' ? <Suspense fallback={<Waiting />}><Enquiries api={API} authFetch={authFetch} /></Suspense>
                : <Suspense fallback={<Waiting />}><FeaturesAdmin api={API} authFetch={authFetch} /></Suspense>}
            </div>
          )}

          {/* ═══ INSIGHTS: what sells, when, and who (switched on per shop) ═══ */}
          {view === 'insights' && me?.features?.insights && (
            <Suspense fallback={<Waiting />}><Insights api={API} authFetch={authFetch} features={me.features} openChat={(id) => setOpenId(id)} /></Suspense>
          )}

          {/* ═══ SETTINGS: the shop's setup page ═══ */}
          {view === 'settings' && (
            <div style={{ maxWidth: 760, display: 'grid', gap: 15 }}>
              {/* Your Yanvio plan: first when it needs doing, otherwise after the setup */}
              <PlanCard billing={billing} api={API} authFetch={authFetch} place="top" />
              <ShopSetup api={API} authFetch={authFetch} me={me} isNew={me?.setup_completed === false}
                onMe={loadMe} onPay={loadPay} go={setView} />
              <PlanCard billing={billing} api={API} authFetch={authFetch} place="after" />

              <div className="card lift" style={{ padding: 20 }}>
                <div className="dsp" style={{ fontSize: 16, display: 'flex', alignItems: 'center', gap: 8 }}><Store size={17} />Your WhatsApp number</div>
                <p style={{ fontSize: 13.5, color: 'var(--muted)', margin: '7px 0 14px', lineHeight: 1.55 }}>
                  Customers order by messaging this number. Your price list, basket and payment links all run on it.
                </p>
                {channel ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 11, background: 'var(--moss-soft)', borderRadius: 11, padding: '12px 15px' }}>
                    <span style={{ width: 8, height: 8, borderRadius: '50%', background: 'var(--moss)' }} />
                    <b className="mono" style={{ fontSize: 15 }}>{channel.display_number}</b>
                    <span style={{ marginLeft: 'auto', fontSize: 12.5, fontWeight: 700, color: 'var(--moss)' }}>Connected</span>
                  </div>
                ) : (
                  <div style={{ background: 'var(--line-soft)', borderRadius: 11, padding: '12px 15px', fontSize: 13.5, color: 'var(--muted)' }}>
                    No number connected yet. The Yanvio team sets this up with you during onboarding.
                  </div>
                )}
              </div>

              <div className="card lift" style={{ padding: 20, animationDelay: '.1s' }}>
                <div className="dsp" style={{ fontSize: 16 }}>Appearance</div>
                <div style={{ display: 'flex', gap: 9, marginTop: 13, flexWrap: 'wrap' }}>
                  <button className={`chip${!dark ? ' on' : ''}`} onClick={() => setDark(false)}><Sun size={14} />Light</button>
                  <button className={`chip${dark ? ' on' : ''}`} onClick={() => setDark(true)}><Moon size={14} />Dark</button>
                </div>
              </div>

              <div className="card lift" style={{ padding: 20, animationDelay: '.15s' }}>
                <div className="dsp" style={{ fontSize: 16 }}>Your account</div>
                <p style={{ fontSize: 13.5, color: 'var(--muted)', margin: '7px 0 14px', lineHeight: 1.55 }}>
                  {me?.merchant?.login_phone
                    ? <>You log in with <b className="mono" style={{ color: 'var(--ink)', whiteSpace: 'nowrap' }}>{phoneShow(me.merchant.login_phone)}</b>, by a code sent to WhatsApp.</>
                    : <>You log in with your WhatsApp number, by a code sent to WhatsApp.</>}
                </p>
                <button className="chip" onClick={onLogout}><LogOut size={14} />Log out</button>
              </div>
            </div>
          )}
        </div>
      </div>

      <ReadOnlyNotice go={setView} />

      {/* mobile tabs */}
      <nav className="tabbar">
        {tabs.map(n => (
          <button key={n.id} className={`tabbtn${view === n.id ? ' on' : ''}`} onClick={() => setView(n.id)}>
            <n.icon size={19} />{n.label}
            {((n.id === 'orders' && queue > 0) || (n.id === 'products' && stockAlerts.length > 0)) && (
              <span className="mono" style={{ position: 'absolute', top: 2, right: '50%', marginRight: -20, background: 'var(--ember)', color: '#fff', fontSize: 9, fontWeight: 700, padding: '1px 5px', borderRadius: 8 }}>{n.id === 'orders' ? queue : stockAlerts.length}</span>
            )}
          </button>
        ))}
      </nav>

      {/* the ☰ menu on phones: every page, the theme, and Log out */}
      {menuOpen && (
        <div className="drawer" onClick={closeMenu}>
          <div className="scrim" />
          <nav id="yv-menu" className="pane mnav" role="dialog" aria-modal="true" aria-label="Menu" onClick={e => e.stopPropagation()}>
            <div className="mnav-head">
              <Mark size={32} radius={9} />
              <div style={{ minWidth: 0, flex: 1 }}>
                <div className="dsp" style={{ fontSize: 16, lineHeight: 1.15 }}>Yanvio</div>
                <div className="mnav-biz">{biz}</div>
              </div>
              <button className="iconbtn" onClick={closeMenu} aria-label="Close the menu" autoFocus><X size={18} /></button>
            </div>
            <div className="mnav-list">
              {nav.map(n => (
                <button key={n.id} className={`navbtn${view === n.id ? ' on' : ''}`} onClick={() => goTo(n.id)}
                  aria-current={view === n.id ? 'page' : undefined}>
                  <n.icon size={18} />{n.label}
                  {n.id === 'orders' && queue > 0 && <span className="navcount mono">{queue}</span>}
                  {n.id === 'products' && stockAlerts.length > 0 && <span className="navcount mono" title="Items running low or out of stock">{stockAlerts.length}</span>}
                </button>
              ))}
            </div>
            <div className="mnav-foot">
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button className={`chip${!dark ? ' on' : ''}`} onClick={() => setDark(false)}><Sun size={14} />Light</button>
                <button className={`chip${dark ? ' on' : ''}`} onClick={() => setDark(true)}><Moon size={14} />Dark</button>
              </div>
              <div className="mnav-live">
                <span style={{ width: 7, height: 7, borderRadius: '50%', background: offline ? 'var(--ember)' : 'var(--moss)' }} />
                {offline ? 'Reconnecting…' : 'Live'}
              </div>
              <button className="navbtn mnav-out" onClick={onLogout}><LogOut size={18} />Log out</button>
            </div>
          </nav>
        </div>
      )}

      {/* toast */}
      {toast && toast.kind !== 'chat' && (
        <div className="card pop toast">
          <div style={{ width: 34, height: 34, borderRadius: 10, background: toast.kind === 'paid' ? 'var(--moss-soft)' : 'var(--indigo-soft)', color: toast.kind === 'paid' ? 'var(--moss)' : 'var(--indigo)', display: 'grid', placeItems: 'center' }}>
            {toast.kind === 'paid' ? <CheckCircle2 size={17} /> : <Receipt size={17} />}
          </div>
          <div>
            <div className="dsp" style={{ fontSize: 14 }}>{toast.kind === 'paid' ? 'Payment received' : 'New order'}</div>
            <div className="mono" style={{ fontSize: 12.5, color: 'var(--muted)' }}>{toast.no} · {gbp(toast.total)}</div>
          </div>
        </div>
      )}
      {toast?.kind === 'chat' && (
        <button className="card pop toast" style={{ border: '1px solid var(--line)', cursor: 'pointer', textAlign: 'left', font: 'inherit', color: 'inherit' }}
          onClick={() => { setToast(null); setView('chats'); setOpenId(toast.customer_id); }}>
          <div style={{ width: 34, height: 34, borderRadius: 10, background: 'var(--indigo-soft)', color: 'var(--indigo)', display: 'grid', placeItems: 'center' }}>
            <MessagesSquare size={17} />
          </div>
          <div>
            <div className="dsp" style={{ fontSize: 14 }}>{toast.name || 'A customer'} wants to chat</div>
            <div style={{ fontSize: 12.5, color: 'var(--muted)' }}>Tap to open the chat. The bot stays quiet so you can reply.</div>
          </div>
        </button>
      )}

      {/* Orders → New order (an order taken by phone) */}
      {newOrder && (
        <Suspense fallback={null}>
          <NewOrder api={API} authFetch={authFetch} products={products}
            onClose={() => setNewOrder(false)} onPlaced={() => { loadOrders(); loadProducts(); loadConvos(); }} />
        </Suspense>
      )}

      {/* chat drawer */}
      {open && (
        <div className="drawer" onClick={() => setOpenId(null)}>
          <div className="scrim" />
          <div className="pane" onClick={e => e.stopPropagation()}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '13px 16px', borderBottom: '1px solid var(--line)', background: 'var(--card)' }}>
              <button className="iconbtn" onClick={() => setOpenId(null)}><X size={17} /></button>
              <div>
                <b style={{ fontSize: 14.5 }}>{open.name || 'Unknown'}</b>
                <div className="mono" style={{ fontSize: 12, color: 'var(--faint)', display: 'flex', alignItems: 'center', gap: 5 }}>
                  <Phone size={10} />+{open.whatsapp_id}
                </div>
              </div>
            </div>
            <div style={{ flex: 1, overflowY: 'auto', padding: 16, display: 'flex', flexDirection: 'column', gap: 8 }}>
              {chat.map(m => (
                <div key={m.id} className={`bub ${m.direction === 'outbound' ? 'out' : m.direction === 'system' ? 'sys' : 'in'}`}>
                  {m.message_text}
                </div>
              ))}
              <div ref={endRef} />
            </div>
            <div style={{ padding: '11px 13px calc(11px + env(safe-area-inset-bottom))', borderTop: '1px solid var(--line)', background: 'var(--card)', display: 'flex', gap: 9 }}>
              <input className="inp" value={reply} onChange={e => setReply(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && send()} placeholder="Write a reply…" style={{ borderRadius: 22 }} />
              <button className="btn" onClick={send} disabled={sending} style={{ width: 44, padding: 0, borderRadius: '50%', display: 'grid', placeItems: 'center', flexShrink: 0 }}>
                <Send size={16} />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
