// src/templates.ts — the WhatsApp messages for orders taken by phone
// ─────────────────────────────────────────────────────────────
// WhatsApp lets a shop write freely to a customer only within 24 hours of
// the customer's last message. After that, or to someone who has never
// messaged the shop, only a "template" WhatsApp has approved can go.
// Yanvio adds three to a shop's own WhatsApp account the first time it
// opens New order on the Orders page:
//
//   yanvio_order_pay      the order, with a Pay now button
//   yanvio_order_placed   the order, for shops that don't take cards
//   yanvio_order_update   paid, fulfilled or cancelled
//
// All Utility, in British English. WhatsApp reviews each one, usually in
// minutes. Until then a phone order waits, and goes by itself once
// approved (phoneOrders.ts checks every few minutes). The shop's WhatsApp
// account pays for each template sent outside the 24 hours (the UK
// utility rate, about 1.6p).
//
// wa_templates (migrate_v18) remembers what WhatsApp last said about each.
// ─────────────────────────────────────────────────────────────
import pool from './db';
import { Channel, wabaRequest } from './wa';
import { publicBase } from './cards';

export const TEMPLATE_LANG = 'en_GB';
export type Kind = 'pay' | 'placed' | 'update';
export const KINDS: Kind[] = ['pay', 'placed', 'update'];
export const TEMPLATE_NAMES: Record<Kind, string> = {
  pay: 'yanvio_order_pay',
  placed: 'yanvio_order_placed',
  update: 'yanvio_order_update',
};

// No value at the very start or end, never two side by side, and plenty
// of fixed words around them: WhatsApp's rules for templates.
const ORDER_TOP = 'Hello {{1}}, thank you for your order with {{2}} by phone.\n\nOrder number: {{3}}\nItems: {{4}}\nDeliver to: {{5}}\n';
export const TEMPLATE_BODIES: Record<Kind, string> = {
  pay: ORDER_TOP + 'Total to pay: {{6}}\n\nPlease tap Pay now to pay securely by card. Your order is confirmed as soon as your payment goes through.',
  placed: ORDER_TOP + 'Total: {{6}}\n\nWe will keep you posted as your order is prepared. Reply to this message if anything needs to change.',
  update: 'Hello {{1}}, here is an update on your order {{2}} with {{3}}: {{4}}\n\nReply to this message if you have any questions.',
};
const ORDER_EXAMPLE = ['Sam', 'Seven Spices', 'WZ22-MD3X9K2A', '2 × Samosa (£7.00), 1 × Mango Lassi (£3.50)', '12 High Street, Bristol BS1 4DJ', '£13.00'];
const EXAMPLES: Record<Kind, string[]> = {
  pay: ORDER_EXAMPLE,
  placed: ORDER_EXAMPLE,
  update: ['Sam', 'WZ22-MD3X9K2A', 'Seven Spices', 'your order has been fulfilled. Thank you for shopping with us!'],
};
const PAY_PATH = '/pay/';
const PAY_EXAMPLE = 'Xy7Qp2Lm9Rt4Vb8Nc1Sd6F';

// What Yanvio asks WhatsApp to create. null: the Pay template needs this
// server's public https address for its button.
export function templateDefinition(kind: Kind): any | null {
  const components: any[] = [{ type: 'BODY', text: TEMPLATE_BODIES[kind], example: { body_text: [EXAMPLES[kind]] } }];
  if (kind === 'pay') {
    const base = publicBase();
    if (!base) return null;
    components.push({ type: 'BUTTONS', buttons: [{ type: 'URL', text: 'Pay now', url: `${base}${PAY_PATH}{{1}}`, example: [PAY_EXAMPLE] }] });
  }
  return { name: TEMPLATE_NAMES[kind], language: TEMPLATE_LANG, category: 'UTILITY', components };
}

// A value WhatsApp accepts in a template: one line, no tabs, never four
// spaces in a row, never empty, and not too long.
export function param(v: any, max = 200): string {
  let t = String(v ?? '').replace(/[\r\n\t]+/g, ' ').replace(/ {4,}/g, '   ').replace(/\s+/g, ' ').trim();
  if (t.length > max) t = t.slice(0, max - 1).trimEnd() + '…';
  return t || '-';
}

// The template as the customer reads it, for the chat on the dashboard.
export function renderTemplate(kind: Kind, values: string[], urlSuffix?: string): string {
  const text = TEMPLATE_BODIES[kind].replace(/\{\{(\d+)\}\}/g, (_m, n) => values[Number(n) - 1] ?? '');
  const base = publicBase();
  return kind === 'pay' && urlSuffix && base ? `${text}\n\n[Pay now] ${base}${PAY_PATH}${urlSuffix}` : text;
}

// ── what WhatsApp says about them ───────────────────────────
export type TemplateState = { status: string; reason: string | null; category: string | null; checked_at: string | null };
export type TemplateStates = Record<Kind, TemplateState | null>;

const empty = (): TemplateStates => ({ pay: null, placed: null, update: null });

// From the database, as last checked. null when migrate_v18 hasn't run.
export async function savedStates(waba: string): Promise<TemplateStates | null> {
  try {
    const [rows]: any = await pool.query('SELECT name, status, reason, category, checked_at FROM wa_templates WHERE waba_id = ? AND language = ?',
      [waba, TEMPLATE_LANG]);
    const out = empty();
    for (const k of KINDS) {
      const r = rows.find((x: any) => x.name === TEMPLATE_NAMES[k]);
      if (r) out[k] = { status: r.status, reason: r.reason || null, category: r.category || null, checked_at: r.checked_at ? new Date(r.checked_at).toISOString() : null };
    }
    return out;
  } catch (e: any) {
    if (e?.code === 'ER_NO_SUCH_TABLE' || e?.code === 'ER_BAD_FIELD_ERROR') return null;
    throw e;
  }
}

async function remember(waba: string, kind: Kind, t: { status: string; category?: string | null; id?: string | null; reason?: string | null; url?: string | null }) {
  await pool.query(
    `INSERT INTO wa_templates (waba_id, name, language, status, category, meta_id, reason, url, checked_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, NOW())
     ON DUPLICATE KEY UPDATE status = VALUES(status), category = VALUES(category), meta_id = COALESCE(VALUES(meta_id), meta_id),
       reason = VALUES(reason), url = COALESCE(VALUES(url), url), checked_at = NOW()`,
    [waba, TEMPLATE_NAMES[kind], TEMPLATE_LANG, String(t.status || 'PENDING').toUpperCase().slice(0, 20), t.category || null,
     t.id ? String(t.id) : null, t.reason ? String(t.reason).slice(0, 255) : null, t.url ? String(t.url).slice(0, 255) : null]);
}

// The rejection reason WhatsApp gives, worth showing (NONE isn't).
const reasonOf = (t: any) => (t?.rejected_reason && t.rejected_reason !== 'NONE' ? String(t.rejected_reason) : null);
const urlOf = (t: any) => (t?.components || []).find((c: any) => c.type === 'BUTTONS')?.buttons?.find((b: any) => b.type === 'URL')?.url || null;

// Ask WhatsApp about the three, and (create) add any that are missing.
// At most every few minutes per account unless forced; two at once share
// one check. Returns the states and, if WhatsApp couldn't be asked, why.
const CHECK_MS = 5 * 60 * 1000;
const lastCheck = new Map<string, number>();
const running = new Map<string, Promise<{ states: TemplateStates | null; problem: string | null }>>();

export function syncTemplates(channel: Channel, opts: { create?: boolean; force?: boolean } = {}) {
  const waba = String(channel.waba_id || '');
  if (!waba) return Promise.resolve({ states: null, problem: 'This WhatsApp number has no WhatsApp Business account on record, so Yanvio can’t add the order messages to it.' });
  const busy = running.get(waba);
  if (busy) return busy;
  const job = (async () => {
    const saved = await savedStates(waba);
    if (!saved) return { states: null, problem: 'The database needs migrate_v18.' };
    const fresh = Date.now() - (lastCheck.get(waba) || 0) < CHECK_MS;
    const missing = KINDS.some(k => !saved[k]);
    if (!opts.force && fresh && !(opts.create && missing)) return { states: saved, problem: null };
    let problem: string | null = null;
    for (const kind of KINDS) {
      try {
        const got = await wabaRequest(channel, 'get', `${waba}/message_templates`, {
          name: TEMPLATE_NAMES[kind], fields: 'name,status,language,category,rejected_reason,id,components', limit: 50,
        });
        const t = (got?.data || []).find((x: any) => x.name === TEMPLATE_NAMES[kind] && x.language === TEMPLATE_LANG);
        if (t) {
          await remember(waba, kind, { status: t.status, category: t.category, id: t.id, reason: reasonOf(t), url: urlOf(t) });
          continue;
        }
        if (!opts.create) {
          if (saved[kind]) await remember(waba, kind, { status: 'MISSING', reason: 'Not on the WhatsApp account any more' });
          continue;
        }
        const def = templateDefinition(kind);
        if (!def) {
          await remember(waba, kind, { status: 'NOT_MADE', reason: 'This server has no public https address for the Pay now button' });
          continue;
        }
        const made = await wabaRequest(channel, 'post', `${waba}/message_templates`, def);
        await remember(waba, kind, { status: made?.status || 'PENDING', category: made?.category || 'UTILITY', id: made?.id, url: kind === 'pay' ? def.components[1].buttons[0].url : null });
        console.log(`📝 [merchant ${channel.merchant_id}] WhatsApp message "${TEMPLATE_NAMES[kind]}" sent to WhatsApp for approval (${made?.status || 'PENDING'})`);
      } catch (e: any) {
        problem = e.message || 'WhatsApp didn’t answer.';
        console.error(`❌ [merchant ${channel.merchant_id}] WhatsApp message "${TEMPLATE_NAMES[kind]}" couldn’t be checked or added: ${problem}`);
      }
    }
    lastCheck.set(waba, Date.now());
    return { states: await savedStates(waba), problem };
  })().finally(() => running.delete(waba));
  running.set(waba, job);
  return job;
}

// Approved, so it can be sent?
export async function approved(channel: Channel, kind: Kind): Promise<boolean> {
  if (!channel.waba_id) return false;
  const s = await savedStates(String(channel.waba_id));
  return s?.[kind]?.status === 'APPROVED';
}

// In plain words, for the shop, from what WhatsApp said.
export function stateText(s: TemplateState | null): string {
  if (!s) return 'Not added yet';
  switch (s.status) {
    case 'APPROVED': return 'Approved';
    case 'PENDING': case 'IN_APPEAL': return 'Waiting for WhatsApp to approve it (usually a few minutes)';
    case 'REJECTED': return `WhatsApp didn’t approve it${s.reason ? ` (${s.reason})` : ''}`;
    case 'PAUSED': case 'DISABLED': return `WhatsApp has ${s.status.toLowerCase()} it`;
    case 'MISSING': return 'Not on your WhatsApp account any more';
    case 'NOT_MADE': return s.reason || 'Not added';
    default: return s.status.charAt(0) + s.status.slice(1).toLowerCase().replace(/_/g, ' ');
  }
}

// ── the 24 hours ─────────────────────────────────────────────
// Free-form messages can go until 24 hours after the customer's last
// message. 15 minutes are kept in hand, for a message that takes a moment.
export async function windowOpen(customerId: number): Promise<boolean> {
  const [r]: any = await pool.query(
    "SELECT 1 FROM chat_messages WHERE customer_id = ? AND direction = 'inbound' AND `timestamp` > NOW() - INTERVAL 1425 MINUTE LIMIT 1",
    [customerId]);
  return r.length > 0;
}

// WhatsApp's error codes, in words a shop owner can act on.
export function plainWaError(code: any, message: string): string {
  switch (Number(code)) {
    case 131042: return 'WhatsApp needs a payment method on your WhatsApp account to send this. Add one in Meta Business Suite → WhatsApp → Billing.';
    case 131026: return 'This number can’t get WhatsApp messages (it may not be on WhatsApp).';
    case 131047: return 'The customer’s 24 hours have passed.';
    case 132001: return 'WhatsApp hasn’t approved the order message yet.';
    case 132015: case 132016: return 'WhatsApp has paused or switched off the order message.';
    case 131056: return 'Too many messages to this customer just now. Try again in a minute.';
    case 133010: return 'Your WhatsApp number isn’t registered with WhatsApp.';
    case 131031: return 'Your WhatsApp account has been locked by WhatsApp.';
    default: return String(message || 'WhatsApp didn’t send it.').replace(/^WhatsApp send failed:\s*/, '').slice(0, 250);
  }
}
