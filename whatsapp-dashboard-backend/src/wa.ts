// src/wa.ts — WhatsApp Cloud API send helpers + channel lookups
// Used by both server.ts (manual sends) and bot.ts (ordering flow).
import axios from 'axios';
import pool from './db';
import { decrypt } from './secure';

export type Channel = {
  id: number;
  merchant_id: number;
  phone_number_id: string;
  access_token: string | null;
  display_number: string | null;
  waba_id?: string | null;  // the WhatsApp account this number belongs to
};

// Which merchant owns this WhatsApp number? (multi-tenant routing)
export async function channelByPhoneNumberId(phoneNumberId: string): Promise<Channel | null> {
  const [rows]: any = await pool.query(
    'SELECT * FROM merchant_channels WHERE phone_number_id = ? AND status = ? LIMIT 1',
    [phoneNumberId, 'active']
  );
  return rows.length ? rows[0] : null;
}

export async function channelByMerchantId(merchantId: number): Promise<Channel | null> {
  const [rows]: any = await pool.query(
    'SELECT * FROM merchant_channels WHERE merchant_id = ? AND status = ? LIMIT 1',
    [merchantId, 'active']
  );
  return rows.length ? rows[0] : null;
}

// ── Two facts about Yanvio's own WhatsApp account ───────────
// Asked from Meta with the platform token and kept in memory. A failed
// lookup returns null (callers then behave exactly as before) and is
// tried again after 10 minutes.
const LOOKUP_RETRY_MS = 10 * 60 * 1000;
const lookups = new Map<string, { value: string | null; at: number }>();

async function remembered(what: string, key: string, ask: () => Promise<string | null>): Promise<string | null> {
  const hit = lookups.get(key);
  if (hit && (hit.value !== null || Date.now() - hit.at < LOOKUP_RETRY_MS)) return hit.value;
  let value: string | null = null;
  try {
    value = await ask();
  } catch (e: any) {
    console.warn(`⚠️  Couldn't ask Meta for ${what}: ${e.response?.data?.error?.message || e.message}`);
  }
  lookups.set(key, { value, at: Date.now() });
  return value;
}

function askMeta(id: string, fields: string) {
  return axios.get(`https://graph.facebook.com/v21.0/${id}`, {
    params: { fields },
    headers: { Authorization: `Bearer ${process.env.META_ACCESS_TOKEN || ''}` },
  });
}

// The number Yanvio's login codes are sent from (auth.ts uses
// PLATFORM_PHONE_ID, or META_PHONE_ID during the pilot), as bare digits.
export function platformNumberDigits(): Promise<string | null> {
  const id = process.env.PLATFORM_PHONE_ID || process.env.META_PHONE_ID;
  if (!id) return Promise.resolve(null);
  return remembered("Yanvio's own number", `number:${id}`, async () => {
    const r = await askMeta(id, 'display_phone_number');
    return String(r.data?.display_phone_number || '').replace(/\D/g, '') || null;
  });
}

// Which WhatsApp account owns an order form (Flow)? Meta only sends a
// form from numbers in the account it was built in. Any other number
// gets error #131009.
export function flowOwnerWaba(flowId: string): Promise<string | null> {
  return remembered(`the owner of order form ${flowId}`, `flow:${flowId}`, async () => {
    const r = await askMeta(flowId, 'whatsapp_business_account{id}');
    const owner = r.data?.whatsapp_business_account?.id ? String(r.data.whatsapp_business_account.id) : null;
    if (owner) console.log(`🧩 Order form ${flowId} belongs to WhatsApp account ${owner}. Only numbers in that account will send it`);
    return owner;
  });
}

// Merchants onboarded through Embedded Signup have their own business
// token, stored encrypted (iv.tag.cipher). Merchants added by hand have
// NULL and fall back to the platform token in .env.
function tokenFor(channel: Channel): string {
  const stored = channel.access_token;
  if (!stored) return process.env.META_ACCESS_TOKEN || '';
  try {
    return decrypt(stored);
  } catch {
    return stored;   // a plain token stored before encryption existed
  }
}

async function post(channel: Channel, payload: any): Promise<string | null> {
  try {
    const resp = await axios.post(
      `https://graph.facebook.com/v21.0/${channel.phone_number_id}/messages`,
      { messaging_product: 'whatsapp', recipient_type: 'individual', ...payload },
      { headers: { Authorization: `Bearer ${tokenFor(channel)}`, 'Content-Type': 'application/json' } }
    );
    return resp.data?.messages?.[0]?.id || null; // wamid
  } catch (e: any) {
    // One readable, token-free line in the logs instead of a full
    // axios dump (which would leak the Bearer token into log files).
    const detail = e.response?.data?.error?.message || e.message;
    throw new Error(`WhatsApp send failed: ${detail}`);
  }
}

// ── Plain text ───────────────────────────────────────────────
export function sendText(channel: Channel, to: string, text: string) {
  return post(channel, { to, type: 'text', text: { preview_url: false, body: text } });
}

// ── Interactive LIST with SECTIONS (grouped catalog) ────────
// WhatsApp limits: ≤10 sections, ≤10 rows TOTAL, titles ≤24 chars,
// row descriptions ≤72 chars. Callers enforce the 10-row total.
export type ListSection = {
  title: string;
  rows: { id: string; title: string; description?: string }[];
};

export function sendList(
  channel: Channel, to: string,
  opts: { header: string; body: string; buttonLabel: string; footer?: string; sections: ListSection[] }
) {
  return post(channel, {
    to,
    type: 'interactive',
    interactive: {
      type: 'list',
      header: { type: 'text', text: opts.header.slice(0, 60) },
      body: { text: opts.body.slice(0, 1024) },
      footer: { text: (opts.footer || 'Tap an item to add it').slice(0, 60) },
      action: {
        button: opts.buttonLabel.slice(0, 20),
        sections: opts.sections.slice(0, 10).map(s => ({
          title: s.title.slice(0, 24),
          rows: s.rows.map(r => ({
            id: r.id,
            title: r.title.slice(0, 24),
            description: (r.description || '').slice(0, 72),
          })),
        })),
      },
    },
  });
}

// ── FLOW message (multi-select form) ────────────────────────
// Sent as an interactive CTA inside an open 24-hour window, so no
// template approval is needed. The product list is injected at
// send time via flow_action_payload.data, which means ONE published
// Flow serves every merchant with their own catalogue.
export type FlowRow = { id: string; title: string; description?: string };

export function sendFlow(
  channel: Channel, to: string,
  opts: {
    flowId: string;
    flowToken: string;
    header: string;
    body: string;
    footer?: string;
    cta: string;
    screen: string;
    data: Record<string, any>;
    draft?: boolean;
  }
) {
  return post(channel, {
    to,
    type: 'interactive',
    interactive: {
      type: 'flow',
      header: { type: 'text', text: opts.header.slice(0, 60) },
      body: { text: opts.body.slice(0, 1024) },
      footer: { text: (opts.footer || 'Tap to choose').slice(0, 60) },
      action: {
        name: 'flow',
        parameters: {
          flow_message_version: '3',
          flow_token: opts.flowToken,
          flow_id: opts.flowId,
          flow_cta: opts.cta.slice(0, 20),
          ...(opts.draft ? { mode: 'draft' } : {}),
          flow_action: 'navigate',
          flow_action_payload: {
            screen: opts.screen,
            data: opts.data,
          },
        },
      },
    },
  });
}

// ── IMAGE message (product photo with caption) ──────────────
// `link` must be a public HTTPS URL WhatsApp's servers can fetch.
export function sendImage(
  channel: Channel, to: string,
  opts: { link: string; caption?: string }
) {
  return post(channel, {
    to,
    type: 'image',
    image: { link: opts.link, caption: (opts.caption || '').slice(0, 1024) },
  });
}

// ── Interactive REPLY BUTTONS (max 3, title ≤ 20 chars) ─────
export function sendButtons(
  channel: Channel, to: string, body: string,
  buttons: { id: string; title: string }[]
) {
  return post(channel, {
    to,
    type: 'interactive',
    interactive: {
      type: 'button',
      body: { text: body.slice(0, 1024) },
      action: {
        buttons: buttons.slice(0, 3).map(b => ({
          type: 'reply',
          reply: { id: b.id, title: b.title.slice(0, 20) },
        })),
      },
    },
  });
}
