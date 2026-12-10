// src/server.ts — Phase 2: Socket.IO real-time + ordering bot
// ─────────────────────────────────────────────────────────────
// New in this version:
//  1. Socket.IO — JWT-authenticated sockets, one room per
//     merchant. Events: message:new, order:new, order:status.
//  2. Webhook now handles type 'interactive' (list picks &
//     button taps) and hands every message to the bot first.
//  3. The old blanket auto-ack is retired. The bot replies when
//     it's an ordering interaction; other texts get one neutral
//     hint ("reply *menu* to order") and reach the dashboard.
// ─────────────────────────────────────────────────────────────
import express, { Request, Response } from 'express';
import http from 'http';
import { Server as SocketServer } from 'socket.io';
import cors from 'cors';
import dotenv from 'dotenv';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import Stripe from 'stripe';
import pool, { testDbConnection } from './db';
import { authRouter, requireAuth, AuthedRequest } from './auth';
import { channelByPhoneNumberId, channelByMerchantId, sendText, sendCtaUrl, Channel, platformNumberDigits } from './wa';
import { handleIncomingMessage, pauseBot, sendFallbackFor, keepFallback, boardInputFor, boardMessage } from './bot';
import { boardRoute, drawBoard, boardProblem, drawingProblem } from './board';
import { parseTags, tagsText, SECTION_MAX, DESCRIPTION_MAX, notMigrated as v16Missing, shopLook, loadMenu, looksLikeFood } from './menu';
import { MENU_COLOURS, colourFromLogo, colourFromName } from './logoColour';
import { contactSubmit, contactAdminRouter, contactStartup } from './contact';
import { receiptRoute, ensureReceiptToken, receiptUrl, vatLinesOf, vatNumberFrom, formatVatNumber, addressFrom } from './receipt';
import { cardRoute, drawnCardsProblem, logoPng } from './cards';
import { handlePartnerAdded, handleAccountUpdateOther, onboardingConfigProblems } from './onboarding';
import { verifyStripeEvent, webhookSecretForOrder, saveStripeAccount, getStripeAccount } from './stripe';
import { billingWebhook, publicPlans, billingGuard, billingRouter, adminRouter, isAdmin, botGate, billingStartup } from './billing';
import { featuresAdminRouter, featureFlags } from './features';
import { insightsRouter, orderTotals } from './insights';
import { releaseOrderStock, STOCK_MAX } from './stock';
import { welcomeRouter } from './welcome';
import {
  phoneOrdersRouter, payRoute, initPhoneOrders, orderMessageFailed, deliverWaitingFor, sendUpdateTemplate, phoneOrdersStartup,
} from './phoneOrders';

dotenv.config();

const app = express();
const server = http.createServer(app);
const PORT = process.env.PORT || 3000;
const VERIFY_TOKEN = process.env.WHATSAPP_VERIFY_TOKEN;
const APP_SECRET = process.env.META_APP_SECRET;
const JWT_SECRET = process.env.JWT_SECRET || 'dev-secret-change-me';

app.use(cors({ origin: process.env.CORS_ORIGIN || '*' }));
app.use(express.json({ verify: (req: any, _res, buf) => { req.rawBody = buf; } }));

// ─────────────────────────────────────────────────────────────
// SOCKET.IO — real-time channel to each merchant's dashboard
// ─────────────────────────────────────────────────────────────
const io = new SocketServer(server, {
  cors: { origin: process.env.CORS_ORIGIN || '*' },
});

io.use((socket, next) => {
  if (process.env.DISABLE_AUTH === 'true') {
    socket.data.merchantId = 1;
    return next();
  }
  const token = socket.handshake.auth?.token;
  if (!token) return next(new Error('unauthorized'));
  try {
    const payload = jwt.verify(token, JWT_SECRET) as { merchantId: number };
    socket.data.merchantId = payload.merchantId;
    next();
  } catch {
    next(new Error('unauthorized'));
  }
});

io.on('connection', (socket) => {
  const merchantId = socket.data.merchantId;
  socket.join(`merchant:${merchantId}`);
  console.log(`🔌 Dashboard connected (merchant ${merchantId})`);
  socket.on('disconnect', () => console.log(`🔌 Dashboard disconnected (merchant ${merchantId})`));
});

const emitToMerchant = (merchantId: number, event: string, payload: any) =>
  io.to(`merchant:${merchantId}`).emit(event, payload);

// ─────────────────────────────────────────────────────────────
// HELPERS
// ─────────────────────────────────────────────────────────────
function verifyMetaSignature(req: any): boolean {
  if (!APP_SECRET) return true; // dev — checks off until secret configured
  const signature = req.headers['x-hub-signature-256'] as string | undefined;
  if (!signature || !req.rawBody) return false;
  const expected = 'sha256=' + crypto.createHmac('sha256', APP_SECRET).update(req.rawBody).digest('hex');
  try { return crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected)); }
  catch { return false; }
}

// Save a chat message and push it live to the dashboard.
async function saveMessage(
  merchantId: number, customerId: number,
  direction: 'inbound' | 'outbound', text: string, wamid: string | null
): Promise<boolean> {
  try {
    const [result]: any = await pool.query(
      'INSERT INTO chat_messages (merchant_id, customer_id, direction, message_text, whatsapp_msg_id) VALUES (?, ?, ?, ?, ?)',
      [merchantId, customerId, direction, text, wamid]
    );
    emitToMerchant(merchantId, 'message:new', {
      id: result.insertId, customer_id: customerId, direction,
      message_text: text, timestamp: new Date().toISOString(),
    });
    return true;
  } catch (e: any) {
    if (e.code === 'ER_DUP_ENTRY') {
      console.log(`⚠️ Duplicate message ignored (${wamid})`);
      return false;
    }
    throw e;
  }
}

// Phone orders (phoneOrders.ts) tell the dashboard and keep the chat the same way.
initPhoneOrders({ emit: emitToMerchant, saveMessage });

// The customer tapped Chat with us (bot.ts) and the shop has now replied,
// so the dashboard stops showing "Wants to chat". Needs migrate_v18.
async function chatAnswered(customerId: number) {
  try {
    await pool.query('UPDATE conversation_state SET human_requested_at = NULL WHERE customer_id = ? AND human_requested_at IS NOT NULL', [customerId]);
  } catch { /* no migrate_v18 */ }
}

// A human-readable line for non-text messages (shown in chat history)
function displayText(message: any): string {
  if (message.type === 'text') return message.text?.body || '';
  if (message.type === 'interactive') {
    const i = message.interactive;
    if (i?.type === 'list_reply') return `🛒 Selected: ${i.list_reply?.title || ''}`;
    if (i?.type === 'button_reply') return `👉 ${i.button_reply?.title || ''}`;
    if (i?.type === 'nfm_reply') {
      // Flow submission — summarise how many items were picked
      try {
        const r = JSON.parse(i.nfm_reply?.response_json || '{}');
        const items = r.items ?? r.selected ?? [];
        const n = Array.isArray(items) ? items.length : (items ? 1 : 0);
        return `📝 Order form submitted — ${n} item${n === 1 ? '' : 's'} selected`;
      } catch {
        return '📝 Order form submitted';
      }
    }
    return '[interactive message]';
  }
  if (message.type === 'button') return `👉 ${message.button?.text || ''}`;
  if (message.type === 'location') {
    const l = message.location || {};
    const place = [l.name, l.address].filter(Boolean).join(', ');
    return `📍 Location${place ? `: ${place}` : ''} · https://maps.google.com/?q=${l.latitude},${l.longitude}`;
  }
  return `[${message.type} message]`;
}

// ─────────────────────────────────────────────────────────────
// 1. ANTI-SLEEP / HEALTH
// ─────────────────────────────────────────────────────────────
app.get('/ping', (_req: Request, res: Response) => {
  res.status(200).send('Pong! Server is awake.');
});

// ─────────────────────────────────────────────────────────────
// PRODUCT CARD PICTURES
// WhatsApp downloads the menu card for a product without a photo from
// here, the moment the menu is sent. Signed links only (see cards.ts).
// ─────────────────────────────────────────────────────────────
app.get('/card/:sig/:file', cardRoute);
// The menu board picture (board.ts), the same way: signed links only.
app.get('/board/:sig/:file', boardRoute);
app.get('/receipt/:token', receiptRoute);
// An order's Pay button (phone orders, Track order): its Stripe page,
// made afresh if the last one expired (phoneOrders.ts). No login: the
// receipt key is the key.
app.get('/pay/:token', payRoute);

// ─────────────────────────────────────────────────────────────
// EMBEDDED SIGNUP RETURN PAGE
// Where Meta sends the shop owner once they've finished signing up.
// The actual work happens on the account_update webhook; this route
// exists to land them somewhere friendly — and, on the first live
// onboarding, to record exactly what Meta puts in the URL. Read that
// row in onboarding_events before assuming anything about the shape.
// ─────────────────────────────────────────────────────────────
app.get('/onboarding/callback', async (req: Request, res: Response) => {
  const q = req.query || {};
  console.log('🔗 Onboarding callback:', JSON.stringify(q));
  try {
    await pool.query(
      'INSERT INTO onboarding_events (event, status, raw_json) VALUES (?, ?, ?)',
      ['SIGNUP_REDIRECT', q.error ? 'error' : 'ok', JSON.stringify(q).slice(0, 60000)]
    );
  } catch { /* landing them somewhere matters more than the audit row */ }

  const site = process.env.FRONTEND_URL || 'https://yanvio.com';
  res.redirect(302, `${site}/#${q.error ? 'connect-failed' : 'connected'}`);
});

// ─────────────────────────────────────────────────────────────
// COEXISTENCE — the shop owner's own replies
// In Coexistence the merchant keeps answering from the WhatsApp
// Business app on their phone, on the same number the bot is on.
// Meta echoes those messages to us. Two things follow: we record
// the reply so the dashboard shows the whole conversation rather
// than half of it, and we park the bot so it stops interrupting.
// ─────────────────────────────────────────────────────────────
async function handleMessageEcho(value: any) {
  const phoneNumberId = value?.metadata?.phone_number_id;
  const channel = phoneNumberId ? await channelByPhoneNumberId(phoneNumberId) : null;
  if (!channel) {
    console.warn(`⚠️ Echo for unknown phone_number_id ${phoneNumberId} — ignored`);
    return;
  }
  const merchantId = channel.merchant_id;

  // Shape not yet confirmed against a live payload — accept either key.
  const raw = value?.message_echoes ?? value?.messages ?? [];
  const echoes = Array.isArray(raw) ? raw : [raw];

  for (const echo of echoes) {
    const customerPhone = echo?.to;
    if (!customerPhone) continue;

    const [rows]: any = await pool.query(
      'SELECT id FROM customers WHERE merchant_id = ? AND whatsapp_id = ?',
      [merchantId, customerPhone]
    );
    let customerId: number;
    if (rows.length) {
      customerId = rows[0].id;
    } else {
      const [ins]: any = await pool.query(
        'INSERT INTO customers (merchant_id, whatsapp_id, name) VALUES (?, ?, ?)',
        [merchantId, customerPhone, 'Unknown Customer']
      );
      customerId = ins.insertId;
    }

    await saveMessage(merchantId, customerId, 'outbound', displayText(echo), echo?.id || null);
    await pauseBot(customerId);
    await chatAnswered(customerId);
    console.log(`🤫 [merchant ${merchantId}] shop owner replied to ${customerPhone} — bot paused for this chat`);
  }
}

// ─────────────────────────────────────────────────────────────
// 2. WHATSAPP WEBHOOK VERIFICATION (GET)
// ─────────────────────────────────────────────────────────────
app.get('/webhook', (req: Request, res: Response) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];
  if (mode === 'subscribe' && token === VERIFY_TOKEN) {
    console.log('✅ Webhook Verified by Meta');
    res.status(200).send(challenge);
  } else {
    res.sendStatus(403);
  }
});

// ─────────────────────────────────────────────────────────────
// 3. WHATSAPP LIVE MESSAGES (POST) — multi-tenant + bot
// ─────────────────────────────────────────────────────────────
app.post('/webhook', async (req: Request, res: Response) => {
  if (!verifyMetaSignature(req)) {
    console.warn('🚫 Webhook signature check failed — payload rejected');
    return res.sendStatus(401);
  }
  res.status(200).send('EVENT_RECEIVED');

  const body = req.body;
  try {
    if (body.object !== 'whatsapp_business_account') return;
    const change = body.entry?.[0]?.changes?.[0];
    const field: string = change?.field || '';
    const changeValue = change?.value;

    // ── EMBEDDED SIGNUP: a merchant just connected ──
    if (field === 'account_update') {
      if (changeValue?.event === 'PARTNER_ADDED') await handlePartnerAdded(changeValue);
      else await handleAccountUpdateOther(changeValue);
      return;
    }

    // ── COEXISTENCE: the shop owner replied from their own phone ──
    if (field === 'smb_message_echoes') {
      await handleMessageEcho(changeValue);
      return;
    }

    // Contact + history sync. Captured but not yet processed — these
    // only arrive in the 24 hours after a Coexistence onboarding.
    if (field === 'history' || field === 'smb_app_state_sync') {
      console.log(`📚 ${field} received — logged, not yet processed`);
      try {
        await pool.query(
          'INSERT INTO onboarding_events (event, status, raw_json) VALUES (?, ?, ?)',
          [field, 'logged', JSON.stringify(changeValue).slice(0, 60000)]
        );
      } catch { /* non-critical */ }
      return;
    }

    // ── DELIVERY STATUS CALLBACKS ──
    // Meta reports sent / delivered / read / failed here. A failed
    // status carries the real reason a message never arrived, so we
    // log it rather than discarding it.
    const status = changeValue?.statuses?.[0];
    if (status) {
      const line = `📡 Status: ${status.status} · wamid=${status.id} · to=${status.recipient_id}`;
      if (status.status === 'failed') {
        const err = status.errors?.[0];
        console.error(`❌ DELIVERY FAILED · to=${status.recipient_id}`, {
          code: err?.code,
          title: err?.title,
          message: err?.message,
          details: err?.error_data?.details,
          href: err?.href,
        });
        // Menu cards, a product photo or the Pay button that couldn't be
        // delivered get their plain version sent instead.
        await sendFallbackFor(String(status.id || ''), [err?.code, err?.title].filter(Boolean).join(' ') || 'no reason given');
        // A phone order's message: the docket says it didn't arrive, and why.
        await orderMessageFailed(String(status.id || ''), err?.code, err?.message || err?.title || '');
      } else {
        console.log(line);
      }
      return;
    }

    const message = changeValue?.messages?.[0];
    if (!message) return; // nothing actionable in this payload

    // Route to the owning merchant
    const phoneNumberId = changeValue?.metadata?.phone_number_id;
    const channel = phoneNumberId ? await channelByPhoneNumberId(phoneNumberId) : null;
    if (!channel) {
      console.warn(`⚠️ Message for unknown phone_number_id ${phoneNumberId} — ignored`);
      return;
    }
    const merchantId = channel.merchant_id;

    // The bot understands text + interactive; other types are chat-only
    const customerPhone = message.from;

    // Yanvio's own login codes arrive on merchants' numbers too: a merchant
    // logs in with his business number. That isn't a customer or a chat, so
    // stop here before anything is saved. His WhatsApp app still shows it.
    if (customerPhone === await platformNumberDigits()) {
      console.log(`🔑 [merchant ${merchantId}] login code from Yanvio's own number, not saved as a chat`);
      return;
    }
    const contact = changeValue.contacts?.[0];
    const customerName = contact?.profile?.name || 'Unknown Customer';
    const inboundText = displayText(message);
    const whatsappMsgId = message.id;

    console.log(`\n📥 [merchant ${merchantId}] ${customerName} (${customerPhone}): "${inboundText}"`);

    // Find or create the customer (per merchant), keep name fresh
    const [customerRows]: any = await pool.query(
      'SELECT id, name FROM customers WHERE merchant_id = ? AND whatsapp_id = ?',
      [merchantId, customerPhone]
    );
    let customerId: number;
    if (customerRows.length === 0) {
      const [insertResult]: any = await pool.query(
        'INSERT INTO customers (merchant_id, whatsapp_id, name) VALUES (?, ?, ?)',
        [merchantId, customerPhone, customerName]
      );
      customerId = insertResult.insertId;
      console.log(`👤 New customer for merchant ${merchantId} (ID: ${customerId})`);
    } else {
      customerId = customerRows[0].id;
      if (customerName !== 'Unknown Customer' && customerRows[0].name !== customerName) {
        await pool.query('UPDATE customers SET name = ? WHERE id = ?', [customerName, customerId]);
      }
    }

    // Save inbound (duplicates from Meta retries are dropped here)
    const isNew = await saveMessage(merchantId, customerId, 'inbound', inboundText, whatsappMsgId);
    if (!isNew) return;

    // Two cases where the bot must say nothing at all. The message is
    // already saved above, so the merchant still sees it on the dashboard.
    //  1. The sender is itself a number connected to Yanvio (for example our
    //     own login code arriving on a merchant's number). Two bots answering
    //     each other would loop forever.
    //  2. The merchant has no products yet. A shop that connected five minutes
    //     ago must not have a bot greeting its real customers with an empty menu.
    const [ownNumbers]: any = await pool.query('SELECT display_number FROM merchant_channels');
    const fromOwnNumber = ownNumbers.some(
      (r: any) => String(r.display_number || '').replace(/\D/g, '') === String(customerPhone)
    );
    const [prodCount]: any = await pool.query(
      'SELECT COUNT(*) AS n FROM products WHERE merchant_id = ? AND active = 1', [merchantId]
    );
    if (fromOwnNumber || Number(prodCount[0].n) === 0) {
      console.log(`🤐 [merchant ${merchantId}] bot silent (${fromOwnNumber ? 'sender is a Yanvio number' : 'no products yet'})`);
      return;
    }
    if (!isNew) return;

    // ── NO ACTIVE YANVIO PLAN: the bot says nothing (billing.ts) ──
    // The message is saved above, and it reaches the shop's WhatsApp
    // Business app as always. An optional reply, set on the Admin page.
    const gate = await botGate(merchantId, customerPhone);
    if (!gate.ok) {
      if (gate.reply) {
        try {
          const wamid = await sendText(channel, customerPhone, gate.reply);
          await saveMessage(merchantId, customerId, 'outbound', gate.reply, wamid);
        } catch (replyError: any) {
          console.error('❌ Paused reply failed:', replyError.response?.data?.error?.message || replyError.message);
        }
      }
      return;
    }

    // ── THE BOT TAKES A LOOK ──
    const handled = await handleIncomingMessage({
      channel, merchantId, customerId, customerPhone, customerName, message,
      emit: (event, payload) => emitToMerchant(merchantId, event, payload),
      logOutbound: async (text, wamid) => { await saveMessage(merchantId, customerId, 'outbound', text, wamid); },
    });

    // Not an ordering interaction ➜ one neutral hint, then it's
    // the merchant's conversation on the dashboard.
    if (!handled && message.type === 'text') {
      try {
        const hint = 'Thanks for your message! 🙏 Reply *menu* anytime to browse products and place an order. Our team will get back to you shortly.';
        const wamid = await sendText(channel, customerPhone, hint);
        await saveMessage(merchantId, customerId, 'outbound', hint, wamid);
      } catch (ackError: any) {
        console.error('❌ Hint reply failed:', ackError.response?.data?.error?.message || ackError.message);
      }
    }

    // A phone order still to send to this customer goes now: they've just
    // opened their 24 hours (phoneOrders.ts).
    try {
      await deliverWaitingFor(merchantId, customerId);
    } catch (e: any) {
      console.error('❌ Waiting phone orders not sent:', e.message);
    }
  } catch (error) {
    console.error('❌ Error processing webhook payload:', error);
  }
});

// ─────────────────────────────────────────────────────────────
// ORDER HELPERS — telling the customer, switching off a Pay button
// ─────────────────────────────────────────────────────────────
// One WhatsApp message to an order's customer, logged in their chat.
async function notifyCustomer(merchantId: number, customerId: number, phone: string, text: string, what: string) {
  const channel = await channelByMerchantId(merchantId);
  if (!channel) return;
  try {
    const wamid = await sendText(channel, phone, text);
    await saveMessage(merchantId, customerId, 'outbound', text, wamid);
  } catch (e: any) {
    console.error(`❌ ${what} message failed:`, e.message);
  }
}

// "Payment received", with a 🧾 View receipt button that opens the order's
// receipt page (receipt.ts). If the button can't be sent, or the
// customer's WhatsApp can't show it, the link goes as plain text instead.
// Without migrate_v11, or a public address for this server, it's the
// message on its own, as before.
async function sendPaidMessage(merchantId: number, customerId: number, phone: string, orderId: number, text: string, what: string) {
  const channel = await channelByMerchantId(merchantId);
  if (!channel) return;
  const token = await ensureReceiptToken(orderId);
  const url = token ? receiptUrl(token) : null;
  try {
    if (!url) {
      const wamid = await sendText(channel, phone, text);
      await saveMessage(merchantId, customerId, 'outbound', text, wamid);
      return;
    }
    const asText = `${text}\n\n🧾 Your receipt: ${url}`;
    let wamid: string | null = null;
    try {
      wamid = await sendCtaUrl(channel, phone, { body: text, buttonText: '🧾 View receipt', url });
      keepFallback(wamid, `[merchant ${merchantId}] The receipt button`, async () => {
        await saveMessage(merchantId, customerId, 'outbound', asText, await sendText(channel, phone, asText));
      });
    } catch (e: any) {
      console.error('❌ Receipt button failed, sending the link as text:', e.message);
      wamid = await sendText(channel, phone, asText);
    }
    await saveMessage(merchantId, customerId, 'outbound', asText, wamid);
  } catch (e: any) {
    console.error(`❌ ${what} message failed:`, e.message);
  }
}

// Stop an order's Pay button working: the order was cancelled, or it was
// paid some other way, so a second payment mustn't be possible. Best
// effort: a session that's already paid or expired is simply left alone.
async function closeCheckout(merchantId: number, sessionId: string | null) {
  if (!sessionId || !String(sessionId).startsWith('cs_')) return;
  try {
    const acct = await getStripeAccount(merchantId);
    const secret = acct?.secret_key || process.env.STRIPE_SECRET_KEY;
    if (!secret) return;
    await new Stripe(secret).checkout.sessions.expire(sessionId);
    console.log(`🔒 [merchant ${merchantId}] Pay button switched off for an order`);
  } catch (e: any) {
    console.log(`ℹ️ [merchant ${merchantId}] Pay button left as it was: ${e?.message || e}`);
  }
}

// ─────────────────────────────────────────────────────────────
// 4. STRIPE WEBHOOK — flips orders to PAID
// Each merchant creates a webhook in their own Stripe dashboard
// pointing here, and pastes the signing secret into Settings.
// ─────────────────────────────────────────────────────────────
app.post('/webhook/stripe', async (req: Request, res: Response) => {
  const signature = req.headers['stripe-signature'] as string | undefined;
  const rawBody = (req as any).rawBody as Buffer | undefined;

  // The body is UNTRUSTED here — used only to find which merchant
  // this belongs to, so we can verify with their signing secret.
  const orderId = Number(req.body?.data?.object?.metadata?.order_id || 0);
  if (!orderId) {
    console.log(`🔔 Stripe event ignored (no order_id): ${req.body?.type || 'unknown'}`);
    return res.status(200).json({ ok: true });
  }

  const lookup = await webhookSecretForOrder(orderId);
  if (!lookup) {
    console.warn(`⚠️ Stripe event for unknown order ${orderId}`);
    return res.status(200).json({ ok: true });
  }

  const event = verifyStripeEvent(rawBody, signature, lookup.secret);
  if (!event) return res.sendStatus(400);   // nothing is trusted until here

  res.status(200).json({ received: true });
  console.log(`🔔 Stripe webhook: ${event.type}`);

  try {
    if (event.type !== 'checkout.session.completed') return;
    const session: any = event.data.object;
    if (session.payment_status !== 'paid') return;

    const [rows]: any = await pool.query(
      `SELECT o.id, o.order_no, o.merchant_id, o.customer_id, o.total_amount, o.payment_status,
              o.status, c.whatsapp_id
       FROM orders o JOIN customers c ON c.id = o.customer_id
       WHERE o.id = ? LIMIT 1`,
      [orderId]
    );
    if (!rows.length) return;
    const order = rows[0];

    // Only one "paid" ever counts: a Stripe retry, or the shop tapping
    // Mark as paid at the same moment, finds nothing left to change.
    const [upd]: any = await pool.query(
      "UPDATE orders SET payment_status = 'paid' WHERE id = ? AND payment_status <> 'paid'", [order.id]
    );
    if (!upd.affectedRows) return;
    await pool.query(
      'INSERT INTO payments (order_id, gateway, gateway_payment_id, amount, status, raw_json) VALUES (?, ?, ?, ?, ?, ?)',
      [order.id, 'stripe', session.payment_intent || session.id, Number(order.total_amount), 'paid', JSON.stringify(event)]
    );

    emitToMerchant(order.merchant_id, 'order:paid', {
      id: order.id, order_no: order.order_no, total_amount: order.total_amount,
    });

    // Paid after the shop cancelled it (the Pay button couldn't be switched
    // off in time): the money is in, so record it, and say a refund is due.
    if (order.status === 'cancelled') {
      console.warn(`⚠️ [merchant ${order.merchant_id}] PAYMENT received for CANCELLED order ${order.order_no}: refund it in Stripe`);
      if (!(await sendUpdateTemplate(order.merchant_id, order.customer_id, order.whatsapp_id, order.order_no,
        'we have received your payment, but this order had already been cancelled. The shop will refund you.'))) {
        await notifyCustomer(order.merchant_id, order.customer_id, order.whatsapp_id,
          `We’ve received your payment for order *${order.order_no}*, but this order had already been cancelled. The shop will refund you.`,
          'Paid-after-cancel');
      }
      return;
    }

    const txt = `\u2705 Payment received for order *${order.order_no}*. Your order is confirmed \u2014 we\u2019ll keep you posted as it\u2019s prepared. Thank you!`;
    if (!(await sendUpdateTemplate(order.merchant_id, order.customer_id, order.whatsapp_id, order.order_no,
      'we have received your payment, thank you. Your order is confirmed and we will keep you posted as it is prepared.'))) {
      await sendPaidMessage(order.merchant_id, order.customer_id, order.whatsapp_id, order.id, txt, 'Paid-notification');
    }
    console.log(`💰 [merchant ${order.merchant_id}] PAYMENT received for ${order.order_no}`);
  } catch (e) {
    console.error('❌ Stripe webhook error:', e);
  }
});

// ─────────────────────────────────────────────────────────────
// YANVIO SUBSCRIPTIONS (billing.ts): Stripe tells Yanvio about each
// shop's plan, and the website shows the plans on sale. Both public.
// ─────────────────────────────────────────────────────────────
app.post('/webhook/billing', billingWebhook);
app.get('/public/plans', publicPlans);
// The website's Contact page (contact.ts): kept, then emailed to the team.
app.post('/public/contact', contactSubmit);

// ─────────────────────────────────────────────────────────────
// AUTH (public) + PROTECTION for everything below
// ─────────────────────────────────────────────────────────────
app.use('/api/auth', authRouter);
app.use('/api', requireAuth);
// A shop without an active Yanvio plan can look but not change anything;
// its own plan and Yanvio's Admin page stay open.
app.use('/api', billingGuard);
app.use('/api/billing', billingRouter);
app.use('/api/admin/features', featuresAdminRouter);
app.use('/api/admin/enquiries', contactAdminRouter);
app.use('/api/admin', adminRouter);
// Insights (insights.ts): each part only for shops it's switched on for
app.use('/api/insights', insightsRouter);
// Settings → WhatsApp welcome (welcome.ts), and orders taken by phone
// (phoneOrders.ts)
app.use('/api/welcome', welcomeRouter);
app.use('/api/phone-orders', phoneOrdersRouter);

// ─────────────────────────────────────────────────────────────
// FRONTEND API — merchant-scoped
// ─────────────────────────────────────────────────────────────
// Who am I + which WhatsApp number is mine (drives header & Settings)
app.get('/api/me', async (req: AuthedRequest, res: Response) => {
  try {
    const [m]: any = await pool.query(
      'SELECT id, business_name, login_phone FROM merchants WHERE id = ?', [req.merchantId]
    );
    const channel = await channelByMerchantId(req.merchantId!);
    res.json({
      merchant: m[0] || null,
      channel: channel ? { display_number: channel.display_number, status: 'active' } : null,
      ...(await shopProfile(req.merchantId!)),
      is_admin: isAdmin(req.merchantId),
      features: await featureFlags(req.merchantId!),
    });
  } catch (e) {
    console.error('Error fetching profile:', e);
    res.status(500).json({ error: 'Failed to fetch profile' });
  }
});

// ─────────────────────────────────────────────────────────────
// SHOP PROFILE: the logo, and whether the shop has finished setting up
// (migrate_v12). A new shop lands on the setup page after logging in
// until it presses "Save and finish". On a database without these
// columns every shop counts as set up, and there's no logo.
// ─────────────────────────────────────────────────────────────
async function shopProfile(merchantId: number) {
  try {
    const [r]: any = await pool.query('SELECT logo_url, setup_completed_at FROM merchants WHERE id = ?', [merchantId]);
    return { logo_url: r[0]?.logo_url || null, setup_completed: Boolean(r[0]?.setup_completed_at), profile_available: true };
  } catch {
    return { logo_url: null, setup_completed: true, profile_available: false };
  }
}

// Logos are uploaded to Cloudinary by the dashboard, like product photos;
// only such an address is accepted (the server fetches it to draw cards).
const LOGO_URL = /^https:\/\/res\.cloudinary\.com\/[A-Za-z0-9_-]+\/image\/upload\/[^?#\s]+$/;

app.get('/api/shop-profile', async (req: AuthedRequest, res: Response) => {
  const [m]: any = await pool.query('SELECT business_name FROM merchants WHERE id = ?', [req.merchantId]);
  res.json({ business_name: m[0]?.business_name || null, ...(await shopProfile(req.merchantId!)) });
});

app.put('/api/shop-profile', async (req: AuthedRequest, res: Response) => {
  if (!req.body || !('logo_url' in req.body)) return res.status(400).json({ error: 'Nothing to update' });
  const raw = req.body.logo_url;
  const logo = raw === null || raw === '' ? null : String(raw).trim();
  if (logo !== null && (logo.length > 500 || !LOGO_URL.test(logo))) {
    return res.status(400).json({ error: 'Upload the logo from the dashboard.' });
  }
  try {
    await pool.query('UPDATE merchants SET logo_url = ? WHERE id = ?', [logo, req.merchantId]);
  } catch (e: any) {
    console.error('⚠️ Logo not saved (has migrate_v12 run?):', e.message);
    return res.status(409).json({ error: 'Logos aren’t switched on yet (the database needs migrate_v12).' });
  }
  console.log(`🖼️ [merchant ${req.merchantId}] logo ${logo ? 'saved' : 'removed'}`);
  res.json({ success: true, logo_url: logo });
});

app.post('/api/setup/complete', async (req: AuthedRequest, res: Response) => {
  try {
    await pool.query('UPDATE merchants SET setup_completed_at = COALESCE(setup_completed_at, NOW()) WHERE id = ?', [req.merchantId]);
  } catch (e: any) {
    console.error('⚠️ Setup not marked complete (has migrate_v12 run?):', e.message);
    return res.status(409).json({ error: 'The database needs migrate_v12.' });
  }
  console.log(`🎉 [merchant ${req.merchantId}] finished setting up the shop`);
  res.json({ success: true, setup_completed: true });
});

app.get('/api/customers', async (req: AuthedRequest, res: Response) => {
  try {
    const [customers]: any = await pool.query(
      'SELECT id, name, whatsapp_id, status, created_at FROM customers WHERE merchant_id = ? ORDER BY created_at DESC',
      [req.merchantId]
    );
    res.json(customers);
  } catch (error) {
    console.error('Error fetching customers:', error);
    res.status(500).json({ error: 'Failed to fetch customers' });
  }
});

app.get('/api/chat/:customerId', async (req: AuthedRequest, res: Response) => {
  try {
    const [messages]: any = await pool.query(
      `SELECT cm.id, cm.direction, cm.message_text, cm.timestamp
       FROM chat_messages cm
       JOIN customers c ON c.id = cm.customer_id
       WHERE cm.customer_id = ? AND c.merchant_id = ?
       ORDER BY cm.timestamp ASC`,
      [req.params.customerId, req.merchantId]
    );
    res.json(messages);
  } catch (error) {
    console.error('Error fetching chat:', error);
    res.status(500).json({ error: 'Failed to fetch chat history' });
  }
});

// Conversation board (customers + latest message)
app.get('/api/orders', async (req: AuthedRequest, res: Response) => {
  try {
    const [rows]: any = await pool.query(`
      SELECT
        c.id, c.name, c.whatsapp_id, c.status, c.created_at,
        lm.message_text AS latest_message,
        lm.timestamp    AS latest_time
      FROM customers c
      LEFT JOIN (
        SELECT cm.customer_id, cm.message_text, cm.timestamp
        FROM chat_messages cm
        INNER JOIN (
          -- the last message saved, by id: several can share the latest
          -- second (a message and the bot's reply), which listed the
          -- customer more than once
          SELECT customer_id, MAX(id) AS mx
          FROM chat_messages GROUP BY customer_id
        ) latest ON cm.id = latest.mx
      ) lm ON lm.customer_id = c.id
      WHERE c.merchant_id = ?
      ORDER BY lm.timestamp DESC
    `, [req.merchantId]);
    // Customers who tapped Chat with us in the last day and haven't had a
    // reply yet (migrate_v18).
    try {
      const [w]: any = await pool.query(
        `SELECT cs.customer_id, cs.human_requested_at FROM conversation_state cs JOIN customers c ON c.id = cs.customer_id
         WHERE c.merchant_id = ? AND cs.human_requested_at > NOW() - INTERVAL 1 DAY`, [req.merchantId]);
      const asked = new Map(w.map((x: any) => [x.customer_id, x.human_requested_at]));
      for (const r of rows) r.wants_chat_at = asked.get(r.id) || null;
    } catch { /* not migrated yet */ }
    res.json(rows);
  } catch (error) {
    console.error('Error fetching orders:', error);
    res.status(500).json({ error: 'Failed to fetch orders' });
  }
});

// All-time totals for the Orders page: every order, not only the latest
// 100 that /api/orders/real returns.
app.get('/api/orders/summary', async (req: AuthedRequest, res: Response) => {
  try {
    res.json(await orderTotals(req.merchantId!));
  } catch (error) {
    console.error('Error fetching order totals:', error);
    res.status(500).json({ error: 'Failed to fetch order totals' });
  }
});

// REAL orders (created by the bot) — with their items and delivery address
let addressWarned = false;
app.get('/api/orders/real', async (req: AuthedRequest, res: Response) => {
  try {
    const [orders]: any = await pool.query(
      `SELECT o.id, o.order_no, o.total_amount, o.delivery_fee, o.status, o.payment_status,
              o.payment_ref, o.created_at, c.name AS customer_name, c.whatsapp_id
       FROM orders o JOIN customers c ON c.id = o.customer_id
       WHERE o.merchant_id = ?
       ORDER BY o.created_at DESC LIMIT 100`,
      [req.merchantId]
    );
    const [items]: any = orders.length
      ? await pool.query(
          `SELECT order_id, name_snap, qty, unit_price, line_total
           FROM order_items WHERE order_id IN (?)`,
          [orders.map((o: any) => o.id)]
        )
      : [[]];
    const byOrder: Record<number, any[]> = {};
    for (const it of items) (byOrder[it.order_id] ||= []).push(it);

    // Delivery addresses come in a query of their own, so the order list
    // still loads on a database that hasn't had migrate_v9 yet.
    const where: Record<number, any> = {};
    if (orders.length) {
      try {
        const [addr]: any = await pool.query(
          'SELECT id, delivery_address, delivery_pin FROM orders WHERE id IN (?)',
          [orders.map((o: any) => o.id)]
        );
        for (const a of addr) where[a.id] = a;
      } catch (e: any) {
        // Once is enough: the dashboard asks for this list every 15 seconds.
        if (!addressWarned) console.error('⚠️ Delivery addresses unavailable (has migrate_v9 run?):', e.message);
        addressWarned = true;
      }
    }
    // VAT the same way (migrate_v10); orders from before VAT simply have none.
    const vatBy: Record<number, any> = {};
    if (orders.length) {
      try {
        const [v]: any = await pool.query(
          'SELECT id, vat_rate, vat_amount, vat_included FROM orders WHERE id IN (?)',
          [orders.map((o: any) => o.id)]
        );
        for (const x of v) vatBy[x.id] = x;
      } catch { /* not migrated yet */ }
    }
    // VAT by rate and the receipt link (migrate_v11). A paid order from
    // before then gets its receipt key the first time it's listed.
    const extra: Record<number, any> = {};
    if (orders.length) {
      try {
        const [x]: any = await pool.query(
          'SELECT id, vat_breakdown, receipt_token FROM orders WHERE id IN (?)',
          [orders.map((o: any) => o.id)]
        );
        for (const e of x) extra[e.id] = e;
        for (const o of orders) {
          if (o.payment_status === 'paid' && extra[o.id] && !extra[o.id].receipt_token) {
            extra[o.id].receipt_token = await ensureReceiptToken(o.id);
          }
        }
      } catch { /* not migrated yet */ }
    }
    // Taken by phone, and whether WhatsApp has it yet (migrate_v18).
    const phoneBy: Record<number, any> = {};
    if (orders.length) {
      try {
        const [x]: any = await pool.query(
          'SELECT id, source, wa_status, wa_error FROM orders WHERE id IN (?)',
          [orders.map((o: any) => o.id)]
        );
        for (const e of x) phoneBy[e.id] = e;
      } catch { /* not migrated yet */ }
    }
    const sum = (its: any[]) => its.reduce((s, it) => s + Number(it.line_total), 0);
    res.json(orders.map(({ payment_ref, ...o }: any) => ({
      ...o,
      pay_online: Boolean(payment_ref), // the customer was sent a Pay button
      delivery_address: where[o.id]?.delivery_address || null,
      delivery_pin: where[o.id]?.delivery_pin || null,
      vat_rate: vatBy[o.id]?.vat_rate === null || vatBy[o.id]?.vat_rate === undefined ? null : Number(vatBy[o.id].vat_rate),
      vat_amount: Number(vatBy[o.id]?.vat_amount || 0),
      vat_included: vatBy[o.id]?.vat_included === null || vatBy[o.id]?.vat_included === undefined ? null : Number(vatBy[o.id].vat_included) === 1,
      vat_lines: vatLinesOf({ ...o, ...vatBy[o.id], ...extra[o.id] }, sum(byOrder[o.id] || [])),
      receipt_url: extra[o.id]?.receipt_token ? receiptUrl(extra[o.id].receipt_token, req) : null,
      source: phoneBy[o.id]?.source || null,
      wa_status: phoneBy[o.id]?.wa_status || null,
      wa_error: phoneBy[o.id]?.wa_error || null,
      items: byOrder[o.id] || [],
    })));
  } catch (error) {
    console.error('Error fetching real orders:', error);
    res.status(500).json({ error: 'Failed to fetch orders' });
  }
});

// REAL order lifecycle: received ➜ processing ➜ fulfilled ➜ closed
// Marking 'fulfilled' also notifies the customer on WhatsApp.
// Paid first: an order that was sent a Pay button can't be prepared,
// fulfilled or closed until it's paid, or the shop marks it paid.
// (Shops without online payment take money their own way, so their
// orders aren't held.) An unpaid order can be cancelled instead.
app.patch('/api/orders/real/:id/status', async (req: AuthedRequest, res: Response) => {
  const { status } = req.body;
  const allowed = ['received', 'processing', 'fulfilled', 'closed', 'cancelled'];
  if (!allowed.includes(status)) return res.status(400).json({ error: 'Invalid status' });
  try {
    const [rows]: any = await pool.query(
      `SELECT o.id, o.order_no, o.customer_id, o.status, o.payment_status, o.payment_ref, c.whatsapp_id
       FROM orders o JOIN customers c ON c.id = o.customer_id
       WHERE o.id = ? AND o.merchant_id = ?`,
      [req.params.id, req.merchantId]
    );
    if (!rows.length) return res.status(404).json({ error: 'Not found' });
    const order = rows[0];

    const unpaidOnline = Boolean(order.payment_ref) && order.payment_status !== 'paid';
    if (unpaidOnline && ['processing', 'fulfilled', 'closed'].includes(status)) {
      return res.status(409).json({
        error: `Order ${order.order_no} hasn’t been paid yet. It can be prepared once the customer pays, or after you tap Mark as paid.`,
      });
    }
    if (status === 'cancelled') {
      if (order.status === 'cancelled') return res.json({ success: true, status });
      if (!['received', 'processing'].includes(order.status)) {
        return res.status(409).json({ error: `Order ${order.order_no} is already ${order.status}, so it can’t be cancelled.` });
      }
    }

    await pool.query('UPDATE orders SET status = ? WHERE id = ?', [status, order.id]);
    // A cancelled order's items go back on the shop's stock counts (once).
    const restocked = status === 'cancelled' ? await releaseOrderStock(order.id) : 0;
    if (restocked) console.log(`📦 [merchant ${req.merchantId}] ${restocked} item${restocked === 1 ? '' : 's'} back in stock from ${order.order_no}`);
    emitToMerchant(req.merchantId!, 'order:real_status', { id: order.id, status });

    if (status === 'fulfilled' && !(await sendUpdateTemplate(req.merchantId!, order.customer_id, order.whatsapp_id, order.order_no,
      'your order has been fulfilled. Thank you for shopping with us!'))) {
      const channel = await channelByMerchantId(req.merchantId!);
      if (channel) {
        const txt = `📦 Update: your order *${order.order_no}* has been fulfilled. Thank you for shopping with us! 🙏`;
        try {
          const wamid = await sendText(channel, order.whatsapp_id, txt);
          await saveMessage(req.merchantId!, order.customer_id, 'outbound', txt, wamid);
        } catch (e: any) {
          console.error('❌ Fulfilled-notification failed:', e.message);
        }
      }
    }
    if (status === 'cancelled') {
      const paid = order.payment_status === 'paid';
      if (!paid) await closeCheckout(req.merchantId!, order.payment_ref);
      if (!(await sendUpdateTemplate(req.merchantId!, order.customer_id, order.whatsapp_id, order.order_no,
        'the shop has cancelled this order.' + (paid ? ' As you have already paid, the shop will refund you.' : '')))) {
        await notifyCustomer(req.merchantId!, order.customer_id, order.whatsapp_id,
          `❌ Your order *${order.order_no}* has been cancelled by the shop.` +
          (paid ? ' As you’ve already paid, the shop will refund you.' : '') +
          ' Reply *menu* any time to order again.',
          'Cancellation');
      }
    }
    console.log(`🔄 [merchant ${req.merchantId}] order ${order.order_no} → ${status}`);
    res.json({ success: true, status });
  } catch (error) {
    console.error('Error updating order status:', error);
    res.status(500).json({ error: 'Failed to update status' });
  }
});

// The shop says it's been paid: a bank transfer, cash, or a Stripe payment
// whose notification never reached us. Unlocks the order, switches off its
// Pay button so it can't be paid twice, and tells the customer.
app.post('/api/orders/real/:id/paid', async (req: AuthedRequest, res: Response) => {
  try {
    const [rows]: any = await pool.query(
      `SELECT o.id, o.order_no, o.customer_id, o.status, o.payment_status, o.payment_ref, o.total_amount, c.whatsapp_id
       FROM orders o JOIN customers c ON c.id = o.customer_id
       WHERE o.id = ? AND o.merchant_id = ?`,
      [req.params.id, req.merchantId]
    );
    if (!rows.length) return res.status(404).json({ error: 'Not found' });
    const order = rows[0];
    if (order.status === 'cancelled') {
      return res.status(409).json({ error: `Order ${order.order_no} was cancelled, so it can’t be marked as paid.` });
    }

    const [upd]: any = await pool.query(
      "UPDATE orders SET payment_status = 'paid' WHERE id = ? AND payment_status <> 'paid'", [order.id]
    );
    if (!upd.affectedRows) return res.json({ success: true, already: true });

    try {
      await pool.query(
        'INSERT INTO payments (order_id, gateway, gateway_payment_id, amount, status, raw_json) VALUES (?, ?, ?, ?, ?, ?)',
        [order.id, 'manual', `manual-${order.id}-${Date.now()}`, Number(order.total_amount), 'paid',
         JSON.stringify({ marked_paid_by: 'shop', at: new Date().toISOString() })]
      );
    } catch (e: any) {
      console.error('⚠️ Payment record not saved (the order is marked paid anyway):', e.message);
    }
    await closeCheckout(req.merchantId!, order.payment_ref);
    emitToMerchant(req.merchantId!, 'order:paid', { id: order.id, order_no: order.order_no, total_amount: order.total_amount });
    if (!(await sendUpdateTemplate(req.merchantId!, order.customer_id, order.whatsapp_id, order.order_no,
      order.payment_ref
        ? 'we have received your payment, thank you. Your order is confirmed and we will keep you posted as it is prepared.'
        : 'we have received your payment, thank you.'))) {
      await sendPaidMessage(req.merchantId!, order.customer_id, order.whatsapp_id, order.id,
        order.payment_ref
          ? `✅ Payment received for order *${order.order_no}*. Your order is confirmed — we’ll keep you posted as it’s prepared. Thank you!`
          : `✅ Payment received for order *${order.order_no}*. Thank you!`,
        'Paid');
    }
    console.log(`💰 [merchant ${req.merchantId}] ${order.order_no} marked as PAID by the shop`);
    res.json({ success: true });
  } catch (e) {
    console.error('Error marking order paid:', e);
    res.status(500).json({ error: 'Failed to mark the order as paid' });
  }
});

// Status on the conversation board (customers.status)
app.patch('/api/orders/:id/status', async (req: AuthedRequest, res: Response) => {
  const { status } = req.body;
  const allowed = ['pending', 'processing', 'fulfilled'];
  if (!allowed.includes(status)) return res.status(400).json({ error: 'Invalid status' });
  try {
    const [result]: any = await pool.query(
      'UPDATE customers SET status = ? WHERE id = ? AND merchant_id = ?',
      [status, req.params.id, req.merchantId]
    );
    if (result.affectedRows === 0) return res.status(404).json({ error: 'Not found' });
    emitToMerchant(req.merchantId!, 'order:status', { id: Number(req.params.id), status });
    res.json({ success: true, status });
  } catch (error) {
    console.error('Error updating status:', error);
    res.status(500).json({ error: 'Failed to update status' });
  }
});

// ─────────────────────────────────────────────────────────────
// PRODUCTS — the merchant's self-serve catalog (feeds the bot)
// ─────────────────────────────────────────────────────────────
app.get('/api/products', async (req: AuthedRequest, res: Response) => {
  try {
    const [rows]: any = await pool.query(
      'SELECT id, parent_id, name, unit, price, image_url, active, sort_order FROM products WHERE merchant_id = ? ORDER BY sort_order, id',
      [req.merchantId]
    );
    // Each product's own VAT rate (null = the shop's rate), in a query of
    // its own: before migrate_v11 the list loads without it, and the
    // dashboard doesn't offer the choice.
    try {
      const [v]: any = await pool.query('SELECT id, vat_rate FROM products WHERE merchant_id = ?', [req.merchantId]);
      const rate: Record<number, number | null> = {};
      for (const x of v) rate[x.id] = x.vat_rate === null ? null : Number(x.vat_rate);
      for (const r of rows) r.vat_rate = rate[r.id] ?? null;
    } catch { /* not migrated yet */ }
    // Stock counts the same way (migrate_v15): before it the list loads
    // without them, and the dashboard doesn't offer counting.
    try {
      const [st]: any = await pool.query('SELECT id, stock_qty, low_stock_at FROM products WHERE merchant_id = ?', [req.merchantId]);
      const by: Record<number, any> = {};
      for (const x of st) by[x.id] = x;
      const num = (v: any) => (v === null || v === undefined ? null : Number(v));
      for (const r of rows) {
        r.stock_qty = num(by[r.id]?.stock_qty);
        r.low_stock_at = num(by[r.id]?.low_stock_at);
      }
    } catch { /* not migrated yet */ }
    // The new menu's section, description and marks too (migrate_v16):
    // before it the list loads without them, and the dashboard doesn't
    // offer them.
    try {
      const [mv]: any = await pool.query('SELECT id, section, description, tags FROM products WHERE merchant_id = ?', [req.merchantId]);
      const by: Record<number, any> = {};
      for (const x of mv) by[x.id] = x;
      for (const r of rows) {
        r.section = by[r.id]?.section || null;
        r.description = by[r.id]?.description || null;
        r.tags = parseTags(by[r.id]?.tags);
      }
    } catch { /* not migrated yet */ }
    res.json(rows);
  } catch (e) {
    console.error('Error fetching products:', e);
    res.status(500).json({ error: 'Failed to fetch products' });
  }
});

// Stock as typed on the Products page: '' or null = not counted (or, for
// the warning level, the usual 5); otherwise a whole number, 0 or more.
// undefined = not a whole number of that kind.
function stockNumber(v: any): number | null | undefined {
  if (v === null || v === '') return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 && n <= STOCK_MAX ? n : undefined;
}

// The new menu's fields as typed on the Products page (migrate_v16):
// only those sent; '' clears one. error says what's wrong with them.
function menuFields(body: any): { sets: Record<string, string | null>; error?: string } {
  const sets: Record<string, string | null> = {};
  const line = (v: any) => String(v ?? '').replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
  if (body && 'section' in body) {
    const s = line(body.section);
    if (s.length > SECTION_MAX) return { sets, error: `A section name can be up to ${SECTION_MAX} characters.` };
    sets.section = s || null;
  }
  if (body && 'description' in body) {
    const d = line(body.description);
    if (d.length > DESCRIPTION_MAX) return { sets, error: `A description can be up to ${DESCRIPTION_MAX} characters.` };
    sets.description = d || null;
  }
  if (body && 'tags' in body) {
    sets.tags = tagsText(parseTags(Array.isArray(body.tags) ? body.tags.join(',') : body.tags));
  }
  return { sets };
}

app.post('/api/products', async (req: AuthedRequest, res: Response) => {
  const { name, unit, price, parent_id, image_url } = req.body;
  if (!name?.trim() || price === undefined || isNaN(Number(price))) {
    return res.status(400).json({ error: 'Name and a numeric price are required.' });
  }
  const stock = req.body?.stock_qty === undefined ? null : stockNumber(req.body.stock_qty);
  if (stock === undefined) return res.status(400).json({ error: 'Stock must be a whole number, 0 or more, or left empty.' });
  const extra = menuFields(req.body);
  if (extra.error) return res.status(400).json({ error: extra.error });
  try {
    // A sub-product must belong to one of this merchant's top-level items.
    let parentId: number | null = null;
    if (parent_id) {
      const [par]: any = await pool.query(
        'SELECT id FROM products WHERE id = ? AND merchant_id = ? AND parent_id IS NULL',
        [parent_id, req.merchantId]
      );
      if (!par.length) return res.status(400).json({ error: 'Invalid parent product.' });
      parentId = par[0].id;
    }
    // Sort within the sibling group (top-level or inside the parent).
    const [mx]: any = await pool.query(
      'SELECT COALESCE(MAX(sort_order), 0) AS mx FROM products WHERE merchant_id = ? AND ((? IS NULL AND parent_id IS NULL) OR parent_id = ?)',
      [req.merchantId, parentId, parentId]
    );
    const [result]: any = await pool.query(
      'INSERT INTO products (merchant_id, parent_id, name, unit, price, image_url, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [req.merchantId, parentId, name.trim().slice(0, 120), (unit || 'pc').trim().slice(0, 30), Number(price), image_url || null, mx[0].mx + 1]
    );
    let stockSaved = stock === null;
    if (stock !== null) {
      try {
        await pool.query('UPDATE products SET stock_qty = ? WHERE id = ?', [stock, result.insertId]);
        stockSaved = true;
      } catch (e: any) {
        console.error('⚠️ Stock not saved (has migrate_v15 run?):', e.message);
      }
    }
    // section, description and marks (an option takes its product's section)
    if (parentId) delete extra.sets.section;
    const keys = Object.keys(extra.sets).filter(k => extra.sets[k] !== null);
    let menuSaved = keys.length === 0;
    if (keys.length) {
      try {
        await pool.query(`UPDATE products SET ${keys.map(k => `${k} = ?`).join(', ')} WHERE id = ?`, [...keys.map(k => extra.sets[k]), result.insertId]);
        menuSaved = true;
      } catch (e: any) {
        console.error('⚠️ Section, description and marks not saved (has migrate_v16 run?):', e.message);
      }
    }
    res.json({ success: true, id: result.insertId, stock_saved: stockSaved, menu_saved: menuSaved });
  } catch (e) {
    console.error('Error adding product:', e);
    res.status(500).json({ error: 'Failed to add product' });
  }
});

app.patch('/api/products/:id', async (req: AuthedRequest, res: Response) => {
  const allowed = ['name', 'unit', 'price', 'active', 'sort_order', 'image_url'];
  const sets: string[] = [];
  const vals: any[] = [];
  const body = { ...(req.body || {}) };
  // Typed in on the Products page (✏️ Edit), so checked as on Add.
  if (body.name !== undefined) {
    body.name = String(body.name ?? '').trim().slice(0, 120);
    if (!body.name) return res.status(400).json({ error: 'The name can’t be empty.' });
  }
  if (body.unit !== undefined) body.unit = String(body.unit ?? '').trim().slice(0, 30) || 'pc';
  if (body.price !== undefined) {
    const p = Number(body.price);
    if (body.price === null || body.price === '' || !Number.isFinite(p) || p < 0 || p > 100000) {
      return res.status(400).json({ error: 'The price must be a number, such as 4.50.' });
    }
    body.price = Math.round(p * 100) / 100;
  }
  for (const f of allowed) {
    if (body[f] !== undefined) { sets.push(`${f} = ?`); vals.push(body[f]); }
  }
  // Stock (migrate_v15): stock_qty empty = not counted; low_stock_at empty = 5.
  const stockSets: string[] = [];
  const stockVals: any[] = [];
  for (const f of ['stock_qty', 'low_stock_at']) {
    if (!(f in body)) continue;
    const n = stockNumber(body[f]);
    if (n === undefined) {
      return res.status(400).json({ error: f === 'stock_qty'
        ? 'Stock must be a whole number, 0 or more, or left empty to stop counting.'
        : 'The warning level must be a whole number, 0 or more, or left empty for 5.' });
    }
    stockSets.push(`${f} = ?`);
    stockVals.push(n);
  }
  // VAT: null = the shop's rate, else one of the UK rates (migrate_v11).
  const vatGiven = req.body && 'vat_rate' in req.body;
  const vatRaw = vatGiven ? req.body.vat_rate : undefined;
  const vat = vatRaw === null || vatRaw === '' ? null : Number(vatRaw);
  if (vatGiven && vat !== null && !VAT_RATES.includes(vat)) {
    return res.status(400).json({ error: 'VAT can be 0%, 5% or 20% (the UK rates), or the shop’s rate.' });
  }
  const extra = menuFields(body);
  if (extra.error) return res.status(400).json({ error: extra.error });
  const menuKeys = Object.keys(extra.sets);
  if (!sets.length && !vatGiven && !stockSets.length && !menuKeys.length) return res.status(400).json({ error: 'Nothing to update' });
  try {
    // The new menu's fields first: before migrate_v16 they can't be saved,
    // and then nothing is.
    if (menuKeys.length) {
      try {
        const [r]: any = await pool.query(
          `UPDATE products SET ${menuKeys.map(k => `${k} = ?`).join(', ')} WHERE id = ? AND merchant_id = ?`,
          [...menuKeys.map(k => extra.sets[k]), req.params.id, req.merchantId]
        );
        if (r.affectedRows === 0) return res.status(404).json({ error: 'Not found' });
      } catch (e: any) {
        if (!v16Missing(e)) throw e;
        console.error('⚠️ Section, description and marks not saved (has migrate_v16 run?):', e.message);
        return res.status(409).json({ error: 'Sections, descriptions and marks aren’t switched on yet (the database needs migrate_v16).' });
      }
    }
    // Stock first: before migrate_v15 it can't be saved, and then nothing is.
    if (stockSets.length) {
      try {
        const [r]: any = await pool.query(
          `UPDATE products SET ${stockSets.join(', ')} WHERE id = ? AND merchant_id = ?`, [...stockVals, req.params.id, req.merchantId]
        );
        if (r.affectedRows === 0) return res.status(404).json({ error: 'Not found' });
      } catch (e: any) {
        if (e.code !== 'ER_BAD_FIELD_ERROR') throw e;
        console.error('⚠️ Stock not saved (has migrate_v15 run?):', e.message);
        return res.status(409).json({ error: 'Stock counts aren’t switched on yet (the database needs migrate_v15).' });
      }
      if ('stock_qty' in body) {
        const n = stockNumber(body.stock_qty);
        console.log(`📦 [merchant ${req.merchantId}] product ${req.params.id} stock: ${n === null ? 'not counted' : n}`);
      }
    }
    if (sets.length) {
      const [result]: any = await pool.query(
        `UPDATE products SET ${sets.join(', ')} WHERE id = ? AND merchant_id = ?`, [...vals, req.params.id, req.merchantId]
      );
      if (result.affectedRows === 0) return res.status(404).json({ error: 'Not found' });
    }
    if (vatGiven) {
      const [own]: any = await pool.query('SELECT id FROM products WHERE id = ? AND merchant_id = ?', [req.params.id, req.merchantId]);
      if (!own.length) return res.status(404).json({ error: 'Not found' });
      try {
        await pool.query('UPDATE products SET vat_rate = ? WHERE id = ? AND merchant_id = ?', [vat, req.params.id, req.merchantId]);
      } catch (e: any) {
        console.error('⚠️ VAT per product not saved (has migrate_v11 run?):', e.message);
        return res.status(409).json({ error: 'VAT per product isn’t switched on yet (the database needs migrate_v11).' });
      }
      console.log(`🧾 [merchant ${req.merchantId}] product ${req.params.id} VAT: ${vat === null ? 'the shop’s rate' : `${vat}%`}`);
    }
    res.json({ success: true });
  } catch (e) {
    console.error('Error updating product:', e);
    res.status(500).json({ error: 'Failed to update product' });
  }
});

app.delete('/api/products/:id', async (req: AuthedRequest, res: Response) => {
  try {
    const [result]: any = await pool.query(
      'DELETE FROM products WHERE id = ? AND merchant_id = ?', [req.params.id, req.merchantId]
    );
    if (result.affectedRows === 0) return res.status(404).json({ error: 'Not found' });
    res.json({ success: true });
  } catch (e) {
    console.error('Error deleting product:', e);
    res.status(500).json({ error: 'Failed to delete product' });
  }
});

// Products in a new order (the arrows on the Products page): the ids of
// a shop's products, or of one product's options, top to bottom. One
// statement, so the list is never half reordered.
app.post('/api/products/reorder', async (req: AuthedRequest, res: Response) => {
  const raw = Array.isArray(req.body?.ids) ? req.body.ids : [];
  const ids: number[] = raw.map(Number).filter((n: number) => Number.isInteger(n) && n > 0);
  if (!ids.length || ids.length !== raw.length || ids.length > 2000 || new Set(ids).size !== ids.length) {
    return res.status(400).json({ error: 'Nothing to reorder.' });
  }
  try {
    const [own]: any = await pool.query('SELECT id, parent_id FROM products WHERE merchant_id = ? AND id IN (?)', [req.merchantId, ids]);
    if (own.length !== ids.length) return res.status(404).json({ error: 'Not found' });
    if (new Set(own.map((r: any) => r.parent_id ?? 0)).size !== 1) return res.status(400).json({ error: 'Products and options are ordered separately.' });
    await pool.query(
      `UPDATE products SET sort_order = CASE id ${ids.map(() => 'WHEN ? THEN ?').join(' ')} END WHERE merchant_id = ? AND id IN (?)`,
      [...ids.flatMap((id, i) => [id, i + 1]), req.merchantId, ids]
    );
    res.json({ success: true });
  } catch (e) {
    console.error('Error reordering products:', e);
    res.status(500).json({ error: 'Failed to reorder' });
  }
});

// Renaming a section renames it on all its products ('' takes them out
// of any section).
app.patch('/api/menu-sections', async (req: AuthedRequest, res: Response) => {
  const line = (v: any) => String(v ?? '').replace(/\s+/g, ' ').trim();
  const from = line(req.body?.from), to = line(req.body?.to);
  if (!from) return res.status(400).json({ error: 'Which section?' });
  if (to.length > SECTION_MAX) return res.status(400).json({ error: `A section name can be up to ${SECTION_MAX} characters.` });
  try {
    const [r]: any = await pool.query(
      'UPDATE products SET section = ? WHERE merchant_id = ? AND parent_id IS NULL AND LOWER(section) = LOWER(?)', [to || null, req.merchantId, from]);
    console.log(`🗂️ [merchant ${req.merchantId}] section renamed (${r.affectedRows} product${r.affectedRows === 1 ? '' : 's'})`);
    res.json({ success: true, changed: r.affectedRows });
  } catch (e: any) {
    if (v16Missing(e)) return res.status(409).json({ error: 'Sections aren’t switched on yet (the database needs migrate_v16).' });
    console.error('Error renaming a section:', e);
    res.status(500).json({ error: 'Failed to rename the section' });
  }
});

// ─────────────────────────────────────────────────────────────
// THE MENU BOARD — its look, and a preview for the Products page
// The colour is one of a few deep colours chosen to stay readable (or
// none: picked from the logo); "sells food" decides "Our menu" and the
// allergy note (none: worked out from the products).
// ─────────────────────────────────────────────────────────────
app.get('/api/menu-settings', async (req: AuthedRequest, res: Response) => {
  try {
    let available = true;
    try { await pool.query('SELECT menu_colour, sells_food FROM merchants WHERE id = ?', [req.merchantId]); }
    catch (e: any) { if (v16Missing(e)) available = false; else throw e; }
    const look = await shopLook(req.merchantId!);
    const menu = await loadMenu(req.merchantId!, look.ownNumbers);
    const logo = look.logo ? await logoPng(look.logo) : null;
    const fromLogo = colourFromLogo(logo);
    res.json({
      available,
      menu_colour: look.colour,
      sells_food: look.food,
      auto_colour: fromLogo || colourFromName(look.name),
      auto_from: fromLogo ? 'logo' : 'name',
      food_guess: looksLikeFood(menu),
      colours: MENU_COLOURS.map(c => ({ name: c.name, hex: c.hex })),
      sections: menu.named ? menu.sections.map(s => s.name) : [],
    });
  } catch (e) {
    console.error('Error loading the menu settings:', e);
    res.status(500).json({ error: 'Failed to load the menu settings' });
  }
});

app.put('/api/menu-settings', async (req: AuthedRequest, res: Response) => {
  const body = req.body || {};
  const sets: string[] = [], vals: any[] = [];
  if ('menu_colour' in body) {
    const c = body.menu_colour === null || body.menu_colour === '' ? null : String(body.menu_colour).toUpperCase();
    if (c !== null && !MENU_COLOURS.some(x => x.hex === c)) return res.status(400).json({ error: 'Choose one of the menu colours, or Automatic.' });
    sets.push('menu_colour = ?'); vals.push(c);
  }
  if ('sells_food' in body) {
    const v = body.sells_food;
    sets.push('sells_food = ?'); vals.push(v === null || v === '' ? null : (v === true || v === 1 || v === '1') ? 1 : 0);
  }
  if (!sets.length) return res.status(400).json({ error: 'Nothing to update' });
  try {
    await pool.query(`UPDATE merchants SET ${sets.join(', ')} WHERE id = ?`, [...vals, req.merchantId]);
  } catch (e: any) {
    if (v16Missing(e)) return res.status(409).json({ error: 'The menu board isn’t switched on yet (the database needs migrate_v16).' });
    console.error('Error saving the menu settings:', e);
    return res.status(500).json({ error: 'Failed to save' });
  }
  console.log(`🪧 [merchant ${req.merchantId}] menu board look saved`);
  res.json({ success: true });
});

// The shop's board as customers will see it now (no caching: it changes
// with every edit).
app.get('/api/menu-board.png', async (req: AuthedRequest, res: Response) => {
  const problem = drawingProblem();
  if (problem) return res.status(503).json({ error: 'The menu board can’t be drawn on this server.', detail: problem });
  try {
    const input = await boardInputFor(req.merchantId!);
    if (!input) return res.status(404).json({ error: 'Add an item to see your menu board.' });
    const { png } = await drawBoard(input);
    res.set({ 'Content-Type': 'image/png', 'Cache-Control': 'no-store' });
    res.send(png);
  } catch (e: any) {
    console.error('❌ Menu board preview failed:', e.message);
    res.status(500).json({ error: 'The menu board couldn’t be drawn.' });
  }
});

// …and the message it comes in: the words and the buttons under it.
app.get('/api/menu-preview', async (req: AuthedRequest, res: Response) => {
  try {
    const m = await boardMessage(req.merchantId!, null);
    res.json({
      available: m.menu.v16,
      board: !boardProblem(),
      body: m.body(true),
      footer: m.footer,
      buttons: m.buttons.map(b => b.title),
      sections: m.menu.sections.map(s => ({ name: s.name, items: s.items.filter(i => !i.soldOut).length })),
      popular: m.menu.popular.map(i => i.name),
      food: m.food,
    });
  } catch (e) {
    console.error('Error loading the menu preview:', e);
    res.status(500).json({ error: 'Failed to load the preview' });
  }
});

// ─────────────────────────────────────────────────────────────
// ORDER RULES — minimum order + delivery charge (per merchant)
// 0 or blank switches a rule off. The bot reads these on every
// basket, so a change applies to the very next customer.
// ─────────────────────────────────────────────────────────────
const RULE_MAX = 10000; // £ — anything bigger is a typo

// '' / null → null (rule off); a sensible amount → pounds to the
// penny; anything else → NaN, which the route turns into a 400.
function poundsOrNull(v: any): number | null {
  if (v === null || v === undefined || String(v).trim() === '') return null;
  const n = Number(String(v).replace(/[£,\s]/g, ''));
  if (!Number.isFinite(n) || n < 0 || n > RULE_MAX) return NaN;
  return Math.round(n * 100) / 100;
}

function rulesJson(r: any) {
  return {
    min_order_value: Number(r?.min_order_value) || 0,
    delivery_fee: Number(r?.delivery_fee) || 0,
    free_delivery_over: Number(r?.free_delivery_over) > 0 ? Number(r.free_delivery_over) : null,
  };
}

// VAT: one of the UK rates, or null for "not VAT registered" (the
// default). prices_include_vat says whether product prices already
// include it (shops selling to the public) or it's added at checkout.
const VAT_RATES = [0, 5, 20];
function vatJson(r: any) {
  const rate = r?.vat_rate === null || r?.vat_rate === undefined ? null : Number(r.vat_rate);
  return {
    vat_rate: rate !== null && VAT_RATES.includes(rate) ? rate : null,
    prices_include_vat: Number(r?.prices_include_vat ?? 1) !== 0,
    vat_available: true,
  };
}
// From a Settings save: null when VAT wasn't sent (leave it as it is),
// 'bad' when the rate isn't a UK one.
function vatFrom(body: any): { vat_rate: number | null; prices_include_vat: boolean } | null | 'bad' {
  if (!body || !('vat_rate' in body)) return null;
  const raw = body.vat_rate;
  const rate = raw === null || raw === '' ? null : Number(raw);
  if (rate !== null && !VAT_RATES.includes(rate)) return 'bad';
  return { vat_rate: rate, prices_include_vat: body.prices_include_vat !== false && body.prices_include_vat !== 0 };
}
// The shop's details for receipts: its VAT number and address.
function receiptJson(r: any) {
  return {
    vat_number: r?.vat_number || null,
    vat_number_display: formatVatNumber(r?.vat_number),
    business_address: r?.business_address || null,
    receipts_available: true,
  };
}

app.get('/api/order-rules', async (req: AuthedRequest, res: Response) => {
  try {
    const [rows]: any = await pool.query(
      'SELECT min_order_value, delivery_fee, free_delivery_over FROM merchants WHERE id = ?',
      [req.merchantId]
    );
    const out: any = rulesJson(rows[0]);
    // Its own query: before migrate_v10 the rest still loads, without VAT.
    try {
      const [v]: any = await pool.query('SELECT vat_rate, prices_include_vat FROM merchants WHERE id = ?', [req.merchantId]);
      Object.assign(out, vatJson(v[0]));
    } catch {
      out.vat_available = false;
    }
    // What the receipts show about the shop (migrate_v11), the same way.
    try {
      const [m]: any = await pool.query('SELECT vat_number, business_address FROM merchants WHERE id = ?', [req.merchantId]);
      Object.assign(out, receiptJson(m[0]));
    } catch {
      out.receipts_available = false;
    }
    res.json(out);
  } catch (e: any) {
    console.error('Error fetching order rules:', e.message);
    res.status(500).json({ error: 'Failed to fetch order rules' });
  }
});

app.put('/api/order-rules', async (req: AuthedRequest, res: Response) => {
  const min = poundsOrNull(req.body?.min_order_value);
  const fee = poundsOrNull(req.body?.delivery_fee);
  const free = poundsOrNull(req.body?.free_delivery_over);
  if ([min, fee, free].some(v => Number.isNaN(v))) {
    return res.status(400).json({ error: `Please use amounts between £0 and £${RULE_MAX.toLocaleString('en-GB')}.` });
  }
  const vat = vatFrom(req.body);
  if (vat === 'bad') {
    return res.status(400).json({ error: 'VAT can be 0%, 5% or 20% (the UK rates), or not VAT registered.' });
  }
  const vatNo = req.body && 'vat_number' in req.body ? vatNumberFrom(req.body.vat_number) : undefined;
  if (vatNo === 'bad') {
    return res.status(400).json({ error: 'That isn’t a UK VAT number. It’s GB followed by 9 digits, like GB 123 4567 89.' });
  }
  const address = req.body && 'business_address' in req.body ? addressFrom(req.body.business_address) : undefined;
  if (address === 'bad') {
    return res.status(400).json({ error: 'Please keep the address under 300 characters.' });
  }
  try {
    await pool.query(
      'UPDATE merchants SET min_order_value = ?, delivery_fee = ?, free_delivery_over = ? WHERE id = ?',
      [min || 0, fee || 0, free || null, req.merchantId]
    );
    if (vat) {
      await pool.query('UPDATE merchants SET vat_rate = ?, prices_include_vat = ? WHERE id = ?',
        [vat.vat_rate, vat.prices_include_vat ? 1 : 0, req.merchantId]);
      console.log(`🧾 [merchant ${req.merchantId}] VAT: ` + (vat.vat_rate === null ? 'not VAT registered'
        : `${vat.vat_rate}%, ${vat.prices_include_vat ? 'included in prices' : 'added at checkout'}`));
    }
    // The receipt details, each only when sent (older dashboards don't).
    const shopSets: string[] = [], shopVals: any[] = [];
    if (vatNo !== undefined) { shopSets.push('vat_number = ?'); shopVals.push(vatNo); }
    if (address !== undefined) { shopSets.push('business_address = ?'); shopVals.push(address); }
    if (shopSets.length) {
      await pool.query(`UPDATE merchants SET ${shopSets.join(', ')} WHERE id = ?`, [...shopVals, req.merchantId]);
      console.log(`🧾 [merchant ${req.merchantId}] receipts: ` + [
        vatNo !== undefined ? (vatNo ? `VAT no. ${formatVatNumber(vatNo)}` : 'no VAT number') : '',
        address !== undefined ? (address ? 'address saved' : 'no address') : '',
      ].filter(Boolean).join(', '));
    }
    const saved = rulesJson({ min_order_value: min, delivery_fee: fee, free_delivery_over: free });
    const freeTxt = saved.free_delivery_over ? `, free over £${saved.free_delivery_over.toFixed(2)}` : '';
    console.log(`\ud83e\uddfe [merchant ${req.merchantId}] order rules: minimum £${saved.min_order_value.toFixed(2)}, delivery £${saved.delivery_fee.toFixed(2)}${freeTxt}`);
    res.json({
      success: true, ...saved, ...(vat ? vatJson(vat) : {}),
      ...(vatNo !== undefined ? { vat_number: vatNo, vat_number_display: formatVatNumber(vatNo) } : {}),
      ...(address !== undefined ? { business_address: address } : {}),
    });
  } catch (e: any) {
    console.error('Error saving order rules:', e.message);
    res.status(500).json({ error: 'Failed to save order rules' });
  }
});

// ─────────────────────────────────────────────────────────────
// PAYMENT ACCOUNT — merchant connects their own Stripe (Model B)
// ─────────────────────────────────────────────────────────────
app.get('/api/payment-account', async (req: AuthedRequest, res: Response) => {
  try {
    const acct = await getStripeAccount(req.merchantId!);
    if (!acct) return res.json({ connected: false });
    res.json({
      connected: true,
      gateway: 'stripe',
      account_id: acct.key_id,
      has_webhook: Boolean(acct.webhook_secret),
    });
  } catch (e) {
    console.error('Error fetching payment account:', e);
    res.status(500).json({ error: 'Failed to fetch payment account' });
  }
});

app.post('/api/payment-account', async (req: AuthedRequest, res: Response) => {
  const { secret_key, webhook_secret } = req.body;
  if (!secret_key?.trim()) {
    return res.status(400).json({ error: 'Your Stripe secret key is required.' });
  }
  try {
    const result = await saveStripeAccount(req.merchantId!, secret_key.trim(), (webhook_secret || '').trim());
    if (!result.ok) return res.status(400).json({ error: result.error });
    console.log(`💳 [merchant ${req.merchantId}] Stripe account connected (${result.account_id})`);
    res.json({ success: true, account_id: result.account_id });
  } catch (e: any) {
    console.error('Error saving payment account:', e.message);
    res.status(500).json({ error: e.message.includes('TOKEN_ENC_KEY') ? e.message : 'Failed to save payment account' });
  }
});

app.delete('/api/payment-account', async (req: AuthedRequest, res: Response) => {
  try {
    await pool.query(
      'DELETE FROM merchant_payment_accounts WHERE merchant_id = ? AND gateway = ?',
      [req.merchantId, 'stripe']
    );
    res.json({ success: true });
  } catch (e) {
    console.error('Error removing payment account:', e);
    res.status(500).json({ error: 'Failed to remove payment account' });
  }
});

// Manual send from the dashboard — Meta first, save on success

app.post('/api/chat/send', async (req: AuthedRequest, res: Response) => {
  const { customerId, text } = req.body;
  if (!text?.trim()) return res.status(400).json({ error: 'Empty message' });
  try {
    const [customerRows]: any = await pool.query(
      'SELECT whatsapp_id FROM customers WHERE id = ? AND merchant_id = ?',
      [customerId, req.merchantId]
    );
    if (customerRows.length === 0) return res.status(404).json({ error: 'Customer not found.' });

    const channel = await channelByMerchantId(req.merchantId!);
    if (!channel) return res.status(400).json({ error: 'No active WhatsApp channel for this merchant.' });

    const wamid = await sendText(channel as Channel, customerRows[0].whatsapp_id, text);
    await saveMessage(req.merchantId!, customerId, 'outbound', text, wamid);
    await chatAnswered(Number(customerId));

    res.json({ success: true, message: 'Message sent.' });
  } catch (error: any) {
    const errorDetail = error.response?.data?.error?.message || error.message;
    console.error('❌ Send failed:', errorDetail);
    res.status(500).json({ error: 'Failed to send message', details: errorDetail });
  }
});

// ─────────────────────────────────────────────────────────────
server.listen(PORT, async () => {
  console.log(`🚀 Server + Socket.IO running on port ${PORT}`);
  if (!APP_SECRET) console.warn('⚠️  META_APP_SECRET not set — webhook signature checks are OFF (fine for local dev).');
  const onboardingGaps = onboardingConfigProblems();
  if (onboardingGaps.length) {
    console.warn(`⚠️  Embedded Signup not ready — missing ${onboardingGaps.join(', ')}. Merchants who sign up will not be connected.`);
  } else {
    console.log('🚪 Embedded Signup ready (v2) — waiting for PARTNER_APP_INSTALLED');
  }
  if (process.env.DISABLE_AUTH === 'true') console.warn('⚠️  DISABLE_AUTH=true — never use in production.');
  const cardsGap = drawnCardsProblem();
  if (cardsGap) console.warn(`⚠️  Product cards for items without a photo are off: ${cardsGap}. Those shops get the list menu.`);
  else console.log('🎨 Product cards ready: items without a photo get a drawn card');
  if (process.env.MENU_CARDS === 'off') console.warn('⚠️  MENU_CARDS=off: every shop gets the list menu, not the photo cards.');
  const boardGap = boardProblem();
  if (boardGap) console.warn(`⚠️  Menu board picture is off: ${boardGap}. "Hi" gets the menu in words.`);
  else console.log('🪧 Menu board ready: "hi" gets a picture of the whole menu (once migrate_v16 has run)');
  if (process.env.MENU_BOARD === 'off') console.warn('⚠️  MENU_BOARD=off: customers get the menu cards as before, not the board.');
  await testDbConnection();
  await billingStartup();
  contactStartup();
  phoneOrdersStartup();
});
