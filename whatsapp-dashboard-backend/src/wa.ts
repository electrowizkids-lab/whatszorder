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

async function post(channel: Channel, payload: any, version = 'v21.0'): Promise<string | null> {
  try {
    const resp = await axios.post(
      `https://graph.facebook.com/${version}/${channel.phone_number_id}/messages`,
      { messaging_product: 'whatsapp', recipient_type: 'individual', ...payload },
      { headers: { Authorization: `Bearer ${tokenFor(channel)}`, 'Content-Type': 'application/json' } }
    );
    return resp.data?.messages?.[0]?.id || null; // wamid
  } catch (e: any) {
    // One readable, token-free line in the logs instead of a full
    // axios dump (which would leak the Bearer token into log files).
    const detail = e.response?.data?.error?.message || e.message;
    const x: any = new Error(`WhatsApp send failed: ${detail}`);
    x.code = e.response?.data?.error?.code; // e.g. 131042: no payment method (templates.ts says it in words)
    throw x;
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

// A picture for a header or a card: a public HTTPS link WhatsApp's
// servers download at send time (JPEG or PNG, under 5 MB), or the id of
// an image already uploaded to WhatsApp.
export type MediaRef = { link: string } | { id: string };

// ── Interactive REPLY BUTTONS (max 3, title ≤ 20 chars) ─────
// Optional header: a line of text, or a picture shown above the text.
export function sendButtons(
  channel: Channel, to: string, body: string,
  buttons: { id: string; title: string }[],
  opts: { header?: string | MediaRef; footer?: string } = {}
) {
  const header = typeof opts.header === 'string'
    ? { type: 'text', text: opts.header.slice(0, 60) }
    : opts.header ? { type: 'image', image: opts.header } : undefined;
  return post(channel, {
    to,
    type: 'interactive',
    interactive: {
      type: 'button',
      ...(header ? { header } : {}),
      body: { text: body.slice(0, 1024) },
      ...(opts.footer ? { footer: { text: opts.footer.slice(0, 60) } } : {}),
      action: {
        buttons: buttons.slice(0, 3).map(b => ({
          type: 'reply',
          reply: { id: b.id, title: b.title.slice(0, 20) },
        })),
      },
    },
  });
}

// ── Interactive CAROUSEL (swipeable photo cards) ────────────
// 2 to 10 cards. Each has a picture, up to 160 characters of text with
// at most 2 line breaks, and the same quick-reply buttons as every other
// card (titles ≤ 20 chars). The message itself is body text only: no
// header, footer or buttons of its own. Meta's own example marks each
// card "type": "cta_url" even when its buttons are quick replies, and
// is written against API v23.0, so carousels are sent on that version.
const CAROUSEL_API = 'v23.0';

export type CarouselCard = { image: MediaRef; text: string; buttons: { id: string; title: string }[] };

function cardText(text: string) {
  const lines = text.split('\n');
  const kept = lines.length > 3 ? [...lines.slice(0, 2), lines.slice(2).join(' ')] : lines;
  const joined = kept.join('\n');
  return joined.length > 160 ? joined.slice(0, 159) + '…' : joined;
}

export async function sendCarousel(channel: Channel, to: string, body: string, cards: CarouselCard[]) {
  if (cards.length < 2 || cards.length > 10) throw new Error(`a carousel needs 2 to 10 cards, not ${cards.length}`);
  const n = cards[0].buttons.length;
  if (n < 1 || cards.some(c => c.buttons.length !== n)) throw new Error('every carousel card needs the same number of buttons');
  return post(channel, {
    to,
    type: 'interactive',
    interactive: {
      type: 'carousel',
      body: { text: body.slice(0, 1024) },
      action: {
        cards: cards.map((c, i) => ({
          card_index: i,
          type: 'cta_url',
          header: { type: 'image', image: c.image },
          body: { text: cardText(c.text) },
          action: {
            buttons: c.buttons.map(b => ({
              type: 'quick_reply',
              quick_reply: { id: b.id.slice(0, 256), title: b.title.slice(0, 20) },
            })),
          },
        })),
      },
    },
  }, CAROUSEL_API);
}

// ── Interactive CTA URL (one button that opens a web page) ──
// "Pay £21.78" as a real button instead of a long link in the text.
export function sendCtaUrl(
  channel: Channel, to: string,
  opts: { header?: string; body: string; footer?: string; buttonText: string; url: string }
) {
  return post(channel, {
    to,
    type: 'interactive',
    interactive: {
      type: 'cta_url',
      ...(opts.header ? { header: { type: 'text', text: opts.header.slice(0, 60) } } : {}),
      body: { text: opts.body.slice(0, 1024) },
      ...(opts.footer ? { footer: { text: opts.footer.slice(0, 60) } } : {}),
      action: {
        name: 'cta_url',
        parameters: { display_text: opts.buttonText.slice(0, 20), url: opts.url },
      },
    },
  });
}

// ── TEMPLATE (an approved message, for outside the 24-hour window) ──
// WhatsApp only lets a business start a conversation, or write after 24
// hours of silence, with a template it has approved. Body values fill
// {{1}}, {{2}}… in order; urlSuffix fills the {{1}} at the end of the
// template's URL button. templates.ts makes the values safe to send.
export function sendTemplate(
  channel: Channel, to: string,
  opts: { name: string; language: string; body: string[]; urlSuffix?: string }
) {
  return post(channel, {
    to,
    type: 'template',
    template: {
      name: opts.name,
      language: { code: opts.language },
      components: [
        { type: 'body', parameters: opts.body.map(text => ({ type: 'text', text })) },
        ...(opts.urlSuffix
          ? [{ type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: opts.urlSuffix }] }]
          : []),
      ],
    },
  });
}

// ── The shop's WhatsApp account itself (its message templates) ──
// With the shop's own token, like every message. Errors come back as one
// readable line, never with the token in them.
export async function wabaRequest(channel: Channel, method: 'get' | 'post', path: string, data?: any): Promise<any> {
  const url = `https://graph.facebook.com/v21.0/${path}`;
  const headers = { Authorization: `Bearer ${tokenFor(channel)}` };
  try {
    const r = method === 'get'
      ? await axios.get(url, { params: data, headers })
      : await axios.post(url, data, { headers: { ...headers, 'Content-Type': 'application/json' } });
    return r.data;
  } catch (e: any) {
    const err = e.response?.data?.error;
    const x: any = new Error(err?.error_user_msg || err?.message || e.message);
    x.code = err?.code;
    x.subcode = err?.error_subcode;
    throw x;
  }
}
