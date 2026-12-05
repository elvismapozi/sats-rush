// Sats Family — NOWPayments IPN (Instant Payment Notification) receiver.
// Verifies the HMAC-SHA512 signature, and on payment_status "finished"
// stores the entitlement in Netlify Blobs ("entitlements" store).
// Secret: NOWPAYMENTS_IPN_SECRET (Netlify env var). Never hardcode keys.
"use strict";

const crypto = require("crypto");
const { getStore } = require("@netlify/blobs");

const VIP_MS = 30 * 24 * 60 * 60 * 1000;
const GAMES = { rush: true, merge: true, block: true };
const PACKS = { starter: true, vip: true };
const PLAYER_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

// Recursively sort object keys alphabetically (NOWPayments signature scheme).
function sortObject(obj) {
  if (Array.isArray(obj)) return obj.map(sortObject);
  if (obj && typeof obj === "object") {
    const out = {};
    Object.keys(obj).sort().forEach((k) => { out[k] = sortObject(obj[k]); });
    return out;
  }
  return obj;
}

function verifySignature(bodyObj, signature, secret) {
  if (!signature || !secret) return false;
  const expected = crypto
    .createHmac("sha512", secret)
    .update(JSON.stringify(sortObject(bodyObj)))
    .digest("hex");
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(String(signature), "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function parseOrderId(orderId) {
  if (typeof orderId !== "string") return null;
  const parts = orderId.split(":");
  if (parts.length !== 3) return null;
  const [playerId, game, pack] = parts;
  if (!PLAYER_ID_RE.test(playerId)) return null;
  if (!GAMES[game] || !PACKS[pack]) return null;
  return { playerId, game, pack };
}

// New VIP end time: extend from current end if still active, else from now.
function computeVipUntil(existingVipUntil, now) {
  const base = (typeof existingVipUntil === "number" && existingVipUntil > now) ? existingVipUntil : now;
  return base + VIP_MS;
}

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") return { statusCode: 405, body: "POST only" };

  let body;
  try {
    body = JSON.parse(event.body || "{}");
  } catch (e) {
    return { statusCode: 400, body: "Invalid JSON" };
  }

  const sig = event.headers["x-nowpayments-sig"] || event.headers["X-Nowpayments-Sig"];
  if (!verifySignature(body, sig, process.env.NOWPAYMENTS_IPN_SECRET)) {
    return { statusCode: 401, body: "Invalid signature" };
  }

  // Only completed payments grant entitlements. Acknowledge everything else.
  if (body.payment_status !== "finished") {
    return { statusCode: 200, body: JSON.stringify({ ok: true, ignored: body.payment_status || null }) };
  }

  const parsed = parseOrderId(body.order_id);
  if (!parsed) return { statusCode: 200, body: JSON.stringify({ ok: true, ignored: "unknown order_id" }) };

  const { playerId, game, pack } = parsed;
  const key = `${playerId}:${game}:${pack}`;
  const paymentId = body.payment_id != null ? String(body.payment_id) : null;

  const store = getStore("entitlements");
  let existing = null;
  try { existing = await store.get(key, { type: "json" }); } catch (e) { existing = null; }

  // Idempotency: NOWPayments may re-send the same IPN. Never double-extend VIP.
  if (existing && paymentId && String(existing.paymentId) === paymentId) {
    return { statusCode: 200, body: JSON.stringify({ ok: true, duplicate: true }) };
  }

  const now = Date.now();
  const record = {
    paidAt: now,
    paymentId,
    priceAmount: typeof body.price_amount === "number" ? body.price_amount : null
  };
  if (pack === "vip") {
    record.vipUntil = computeVipUntil(existing && existing.vipUntil, now);
  }
  await store.setJSON(key, record);

  return { statusCode: 200, body: JSON.stringify({ ok: true }) };
};

// Exported for local logic tests only.
exports._test = { sortObject, verifySignature, parseOrderId, computeVipUntil };
