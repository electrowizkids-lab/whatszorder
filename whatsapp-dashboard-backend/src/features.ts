// src/features.ts — Admin's feature switches
// ─────────────────────────────────────────────────────────────
// Every special feature has a switch. For each shop, the first rule
// that applies decides:
//   1. Emergency off  (Admin)       off for every shop at once
//   2. Needs          (this file)   a feature that needs another one
//                                   is off while that one is off
//   3. This shop      (Admin)       on or off, until a date if one is set
//   4. All shops      (Admin)       on for every shop
//   5. The shop's plan (Admin)      on for shops paying for a plan
//                                   that includes it
//   6. Default        (this file)   otherwise
//
// A new feature is one entry in FEATURES: the Admin page shows it, and
// /api/me tells the dashboard whether the shop has it. The server checks
// it on every request (requireFeature), so a switch can't be bypassed.
// Switching a feature off never deletes anything.
// Changes reach every shop within half a minute, with no upload.
// ─────────────────────────────────────────────────────────────
import { Router, Response, NextFunction } from 'express';
import pool from './db';
import { AuthedRequest } from './auth';
import { isAdmin, billingState, getSettings, getPlans, stateOf } from './billing';
import { audit, history } from './audit';

export type FeatureDef = {
  key: string; group: string; label: string; help: string;
  def: 'on' | 'off';
  needs?: string[];
};

export const FEATURES: FeatureDef[] = [
  { key: 'insights', group: 'Insights', def: 'off', label: 'Insights: sales and patterns',
    help: 'The Insights page: best sellers, what’s rising or falling, busy days and hours, months, baskets left and unpaid orders.' },
  { key: 'insights_customers', group: 'Insights', def: 'off', needs: ['insights'], label: 'Insights: customers',
    help: 'Each regular’s rhythm and usual basket; who is due to order, overdue or lost; new and top customers.' },
  { key: 'insights_export', group: 'Insights', def: 'off', needs: ['insights'], label: 'Insights: downloads',
    help: 'Download products, customers and orders as spreadsheet (CSV) files from the Insights page.' },
  { key: 'welcome', group: 'WhatsApp', def: 'on', label: 'WhatsApp welcome',
    help: '“Hi” gets the shop’s welcome with Book new order, Track order and Other queries. Off: “hi” opens the menu, as before. Track order still works when typed.' },
  { key: 'phone_orders', group: 'WhatsApp', def: 'on', label: 'Phone orders',
    help: 'New order on the Orders page: the shop types in an order taken by phone, and the customer gets it on WhatsApp with a Pay button, like a WhatsApp order.' },
];
const DEF = new Map(FEATURES.map(f => [f.key, f]));
export const featureLabel = (key: string) => DEF.get(key)?.label || key;

const CACHE_MS = 30_000;

// ── what Admin has set ───────────────────────────────────────
type Global = { everyone: 'on' | 'off' | null; kill: boolean };
type Override = { state: 'on' | 'off'; ends_at: Date | null; note: string | null; limit: number | null };
type Globals = { at: number; g: Map<string, Global>; plans: Map<string, Set<string>> };

let warned = false;
let missingAt = 0;
function missing(e: any): boolean {
  if (e?.code === 'ER_NO_SUCH_TABLE' || e?.code === 'ER_BAD_FIELD_ERROR') {
    if (!warned) console.warn('⚠️ Feature switches unavailable (has migrate_v14 run?): every feature is at its default.', e.message);
    warned = true;
    missingAt = Date.now();
    return true;
  }
  return false;
}
export const featuresAvailable = () => !(missingAt && Date.now() - missingAt < CACHE_MS);

let globalsCache: Globals | null = null;
async function globals(): Promise<Globals> {
  if (globalsCache && Date.now() - globalsCache.at < CACHE_MS) return globalsCache;
  const empty: Globals = { at: Date.now(), g: new Map(), plans: new Map() };
  if (Date.now() - missingAt < CACHE_MS) return empty;
  try {
    const [rows]: any = await pool.query('SELECT feature_key, everyone, kill_switch FROM feature_settings');
    const [prow]: any = await pool.query('SELECT plan_code, feature_key FROM plan_features');
    const g = new Map<string, Global>();
    for (const r of rows) g.set(r.feature_key, { everyone: r.everyone === 'on' || r.everyone === 'off' ? r.everyone : null, kill: Boolean(Number(r.kill_switch)) });
    const plans = new Map<string, Set<string>>();
    for (const r of prow) {
      if (!plans.has(r.feature_key)) plans.set(r.feature_key, new Set());
      plans.get(r.feature_key)!.add(String(r.plan_code));
    }
    globalsCache = { at: Date.now(), g, plans };
    return globalsCache;
  } catch (e) {
    if (missing(e)) return empty;
    throw e;
  }
}

const shopCache = new Map<number, { at: number; o: Map<string, Override> }>();
async function overridesOf(mid: number): Promise<Map<string, Override>> {
  const c = shopCache.get(mid);
  if (c && Date.now() - c.at < CACHE_MS) return c.o;
  const o = new Map<string, Override>();
  if (Date.now() - missingAt < CACHE_MS) return o;
  try {
    const [rows]: any = await pool.query(
      'SELECT feature_key, state, ends_at, note, limit_value FROM merchant_features WHERE merchant_id = ?', [mid]);
    for (const r of rows) o.set(r.feature_key, { state: r.state === 'on' ? 'on' : 'off', ends_at: r.ends_at ? new Date(r.ends_at) : null, note: r.note || null, limit: r.limit_value ?? null });
    shopCache.set(mid, { at: Date.now(), o });
    return o;
  } catch (e) {
    if (missing(e)) return o;
    throw e;
  }
}

// Forget what's kept for one shop, or (no shop) everything.
export function forgetFeatures(mid?: number) {
  if (mid) { shopCache.delete(mid); return; }
  shopCache.clear(); globalsCache = null; missingAt = 0;
}

// ── THE RULE (no database, no side effects) ──────────────────
export type Source = 'emergency' | 'needs' | 'shop' | 'everyone' | 'plan' | 'default';
export type FeatureState = { on: boolean; source: Source; ends_at: string | null; note?: string | null };

export function decideAll(g: Map<string, Global>, planHas: (key: string) => boolean,
  o: Map<string, Override>, now = Date.now()): Record<string, FeatureState> {
  const out: Record<string, FeatureState> = {};
  for (const f of FEATURES) {
    const gl = g.get(f.key);
    const ov = o.get(f.key);
    const live = ov && (!ov.ends_at || ov.ends_at.getTime() > now) ? ov : null;
    let s: FeatureState;
    if (gl?.kill) s = { on: false, source: 'emergency', ends_at: null };
    else if ((f.needs || []).some(n => !out[n]?.on)) s = { on: false, source: 'needs', ends_at: null };
    else if (live) s = { on: live.state === 'on', source: 'shop', ends_at: live.ends_at ? live.ends_at.toISOString() : null, note: live.note };
    else if ((gl?.everyone ?? null) === 'on') s = { on: true, source: 'everyone', ends_at: null };
    else if (planHas(f.key)) s = { on: true, source: 'plan', ends_at: null };
    else if ((gl?.everyone ?? null) === 'off') s = { on: false, source: 'everyone', ends_at: null };
    else s = { on: f.def === 'on', source: 'default', ends_at: null };
    out[f.key] = s;
  }
  return out;
}

// The plan a shop pays for: plans only count while the shop is paying
// (or in its grace days after a failed payment).
const paying = (state: string) => state === 'active' || state === 'grace';

export async function featuresOf(mid: number): Promise<Record<string, FeatureState>> {
  const G = await globals();
  const o = await overridesOf(mid);
  let plan: string | null = null;
  if ([...G.plans.values()].some(s => s.size)) {
    const b = await billingState(mid).catch(() => null);
    plan = b && paying(b.state) ? b.plan_code : null;
  }
  return decideAll(G.g, key => Boolean(plan && G.plans.get(key)?.has(plan)), o);
}

export async function hasFeature(mid: number, key: string): Promise<boolean> {
  return Boolean((await featuresOf(mid))[key]?.on);
}

// What the dashboard needs: just on or off.
export async function featureFlags(mid: number): Promise<Record<string, boolean>> {
  const all = await featuresOf(mid).catch((e) => { console.error('Feature switches failed:', e?.message || e); return null; });
  return Object.fromEntries(FEATURES.map(f => [f.key, Boolean(all?.[f.key]?.on)]));
}

export const OFF_MESSAGE = 'This isn’t switched on for your shop. Ask Yanvio to switch it on.';
export function requireFeature(key: string) {
  return async (req: AuthedRequest, res: Response, next: NextFunction) => {
    try {
      if (await hasFeature(req.merchantId!, key)) return next();
      res.status(403).json({ error: OFF_MESSAGE, feature: key });
    } catch (e) {
      console.error('Feature check failed:', e);
      res.status(500).json({ error: 'Please try again in a moment.' });
    }
  };
}

// ── the Admin page (/api/admin/features) ─────────────────────
export const featuresAdminRouter = Router();
featuresAdminRouter.use((req: AuthedRequest, res: Response, next: NextFunction) => {
  if (isAdmin(req.merchantId)) return next();
  res.status(403).json({ error: 'This page is for the Yanvio team.' });
});

const ymd = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const sayState = (s: any) => (!s ? 'follows the rules' : s.state === 'on' ? `on${s.ends_at ? ` until ${String(s.ends_at).slice(0, 10)}` : ''}` : `off${s.ends_at ? ` until ${String(s.ends_at).slice(0, 10)}` : ''}`);

featuresAdminRouter.get('/', async (_req: AuthedRequest, res: Response) => {
  try {
    forgetFeatures();
    const G = await globals();
    if (!featuresAvailable()) return res.json({ available: false });
    const plans = ((await getPlans()) || []).map(p => ({ code: p.code, name: p.name, active: p.active }));
    const settings = await getSettings();
    const [rows]: any = await pool.query(
      `SELECT m.id, m.business_name, m.login_phone, b.*
       FROM merchants m LEFT JOIN merchant_billing b ON b.merchant_id = m.id
       ORDER BY m.id DESC LIMIT 500`);
    const [orows]: any = await pool.query('SELECT merchant_id, feature_key, state, ends_at, note, limit_value, updated_at FROM merchant_features');
    const byShop = new Map<number, Map<string, Override>>();
    const raw = new Map<number, Record<string, any>>();
    for (const r of orows) {
      const mid = Number(r.merchant_id);
      if (!byShop.has(mid)) { byShop.set(mid, new Map()); raw.set(mid, {}); }
      byShop.get(mid)!.set(r.feature_key, { state: r.state === 'on' ? 'on' : 'off', ends_at: r.ends_at ? new Date(r.ends_at) : null, note: r.note || null, limit: r.limit_value ?? null });
      raw.get(mid)![r.feature_key] = { state: r.state, ends_at: r.ends_at ? new Date(r.ends_at).toISOString() : null, note: r.note || null, updated_at: r.updated_at };
    }
    const now = Date.now();
    const shops = rows.map((r: any) => {
      const b = settings ? stateOf(r.merchant_id ? r : null, settings) : null;
      const plan = b && paying(b.state) ? b.plan_code : null;
      const eff = decideAll(G.g, key => Boolean(plan && G.plans.get(key)?.has(plan)), byShop.get(Number(r.id)) || new Map(), now);
      return {
        id: Number(r.id), name: r.business_name, phone: r.login_phone,
        billing: b ? b.state : 'off', plan,
        overrides: raw.get(Number(r.id)) || {}, effective: eff,
      };
    });
    const features = FEATURES.map(f => {
      const gl = G.g.get(f.key);
      return {
        key: f.key, group: f.group, label: f.label, help: f.help, def: f.def, needs: f.needs || [],
        everyone: gl?.everyone ?? null, kill: Boolean(gl?.kill),
        plans: [...(G.plans.get(f.key) || [])],
        shops_on: shops.filter((s: any) => s.effective[f.key]?.on).length,
      };
    });
    res.json({ available: true, features, plans, shops, history: await history(60) });
  } catch (e) {
    if (missing(e)) return res.json({ available: false });
    console.error('Error loading features admin:', e);
    res.status(500).json({ error: 'Failed to load the feature switches' });
  }
});

featuresAdminRouter.get('/history', async (req: AuthedRequest, res: Response) => {
  try {
    const shop = req.query.shop ? Number(req.query.shop) : undefined;
    res.json({ history: await history(Number(req.query.limit) || 100, shop && shop > 0 ? shop : undefined) });
  } catch (e) {
    if (missing(e)) return res.json({ history: [] });
    console.error('Error loading admin history:', e);
    res.status(500).json({ error: 'Failed to load the history' });
  }
});

// A feature for every shop: all shops on or off (or back to its default),
// the emergency off, and the plans that include it.
featuresAdminRouter.put('/:key', async (req: AuthedRequest, res: Response) => {
  const f = DEF.get(String(req.params.key));
  if (!f) return res.status(404).json({ error: 'No such feature.' });
  const b = req.body || {};
  const note = b.note ? String(b.note).trim().slice(0, 200) : null;
  try {
    const G = await globals();
    if (!featuresAvailable()) return res.status(409).json({ error: 'The database needs migrate_v14.' });
    const cur = G.g.get(f.key) || { everyone: null, kill: false };
    const next = { ...cur };
    if ('everyone' in b) {
      if (!['on', 'off', 'default'].includes(b.everyone)) return res.status(400).json({ error: 'All shops: on, off or default.' });
      next.everyone = b.everyone === 'default' ? null : b.everyone;
    }
    if ('kill' in b) next.kill = Boolean(b.kill);
    let plansNext: string[] | null = null;
    if ('plans' in b) {
      if (!Array.isArray(b.plans)) return res.status(400).json({ error: 'Plans: a list of plan codes.' });
      const known = new Set(((await getPlans()) || []).map(p => p.code));
      const bad = b.plans.map(String).filter((c: string) => !known.has(c));
      if (bad.length) return res.status(400).json({ error: `No such plan: ${bad.join(', ')}` });
      plansNext = [...new Set(b.plans.map(String))] as string[];
    }
    if (next.everyone !== cur.everyone || next.kill !== cur.kill) {
      await pool.query(
        `INSERT INTO feature_settings (feature_key, everyone, kill_switch, updated_by) VALUES (?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE everyone = VALUES(everyone), kill_switch = VALUES(kill_switch), updated_by = VALUES(updated_by)`,
        [f.key, next.everyone, next.kill ? 1 : 0, req.merchantId]);
      const parts: string[] = [];
      if (next.kill !== cur.kill) parts.push(next.kill ? 'emergency off, for every shop' : 'emergency off lifted');
      if (next.everyone !== cur.everyone) parts.push(`all shops ${next.everyone ? next.everyone : 'back to the default'}`);
      const said = `${f.label}: ${parts.join('; ')}`;
      await audit(req.merchantId, 'features', said, { before: cur, after: next, note });
      console.log(`🛠️ [admin ${req.merchantId}] ${said}`);
    }
    if (plansNext) {
      const before = [...(G.plans.get(f.key) || [])].sort();
      const after = [...plansNext].sort();
      if (before.join() !== after.join()) {
        await pool.query('DELETE FROM plan_features WHERE feature_key = ?', [f.key]);
        if (after.length) await pool.query('INSERT INTO plan_features (plan_code, feature_key) VALUES ?', [after.map(c => [c, f.key])]);
        const said = `${f.label}: included in ${after.length ? after.join(', ') : 'no plan'}`;
        await audit(req.merchantId, 'features', said, { before, after, note });
        console.log(`🛠️ [admin ${req.merchantId}] ${said}`);
      }
    }
    forgetFeatures();
    res.json({ success: true });
  } catch (e) {
    if (missing(e)) return res.status(409).json({ error: 'The database needs migrate_v14.' });
    console.error('Error saving feature:', e);
    res.status(500).json({ error: 'Failed to save' });
  }
});

// One shop's own switch: on, off, or follow the rules; until a date if given.
featuresAdminRouter.put('/shops/:id', async (req: AuthedRequest, res: Response) => {
  const mid = Number(req.params.id);
  const b = req.body || {};
  const f = DEF.get(String(b.feature || ''));
  if (!f) return res.status(400).json({ error: 'No such feature.' });
  if (!['on', 'off', 'follow'].includes(b.state)) return res.status(400).json({ error: 'State: on, off or follow.' });
  let ends: Date | null = null;
  if (b.until) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(b.until))) return res.status(400).json({ error: 'Until: a date like 2027-01-31.' });
    // the end of that day, UK time is close enough: end of the day in UTC
    ends = new Date(`${b.until}T23:59:59Z`);
    if (isNaN(ends.getTime()) || ends.getTime() <= Date.now()) return res.status(400).json({ error: 'Until: a date after today.' });
  }
  const note = b.note ? String(b.note).trim().slice(0, 200) : null;
  try {
    const [m]: any = await pool.query('SELECT id, business_name FROM merchants WHERE id = ?', [mid]);
    if (!m.length) return res.status(404).json({ error: 'No such shop.' });
    const [cur]: any = await pool.query('SELECT state, ends_at, note FROM merchant_features WHERE merchant_id = ? AND feature_key = ?', [mid, f.key]);
    const before = cur[0] ? { state: cur[0].state, ends_at: cur[0].ends_at ? new Date(cur[0].ends_at).toISOString() : null, note: cur[0].note || null } : null;
    let after: any = null;
    if (b.state === 'follow') {
      await pool.query('DELETE FROM merchant_features WHERE merchant_id = ? AND feature_key = ?', [mid, f.key]);
    } else {
      after = { state: b.state, ends_at: ends ? ends.toISOString() : null, note };
      await pool.query(
        `INSERT INTO merchant_features (merchant_id, feature_key, state, ends_at, note, updated_by) VALUES (?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE state = VALUES(state), ends_at = VALUES(ends_at), note = VALUES(note), updated_by = VALUES(updated_by)`,
        [mid, f.key, b.state, ends, note, req.merchantId]);
    }
    if (JSON.stringify(before) !== JSON.stringify(after)) {
      const said = `${f.label}: ${sayState(after)} for ${m[0].business_name}`;
      await audit(req.merchantId, 'features', said, { merchantId: mid, before, after, note });
      console.log(`🛠️ [admin ${req.merchantId}] ${said} (shop ${mid})`);
    }
    forgetFeatures(mid);
    res.json({ success: true, until: ymd(ends) });
  } catch (e) {
    if (missing(e)) return res.status(409).json({ error: 'The database needs migrate_v14.' });
    console.error('Error saving shop feature:', e);
    res.status(500).json({ error: 'Failed to save' });
  }
});
