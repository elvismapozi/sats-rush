// Sats Family — create a NOWPayments invoice for one premium pack.
// POST JSON { playerId, game, pack } -> { invoice_url }
// Secrets: NOWPAYMENTS_API_KEY (Netlify env var). Never hardcode keys.
"use strict";

const PRICES = { starter: 0.99, vip: 4.99 };
const GAME_NAMES = { rush: "Sats Rush", merge: "Merge Mania", block: "Block Rush" };
const GAME_PAGES = { rush: "game.html", merge: "merge-mania.html", block: "block-rush.html" };
const PACK_NAMES = { starter: "Starter Pack", vip: "VIP (30 days)" };
const SITE = "https://satsrush.netlify.app";
const PLAYER_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Content-Type": "application/json"
};

function reply(statusCode, obj) {
  return { statusCode, headers: CORS, body: JSON.stringify(obj) };
}

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") return { statusCode: 204, headers: CORS, body: "" };
  if (event.httpMethod !== "POST") return reply(405, { error: "POST only" });

  let body;
  try {
    body = JSON.parse(event.body || "{}");
  } catch (e) {
    return reply(400, { error: "Invalid JSON body" });
  }

  const playerId = typeof body.playerId === "string" ? body.playerId.trim() : "";
  const game = body.game;
  const pack = body.pack;

  if (!PLAYER_ID_RE.test(playerId)) return reply(400, { error: "Invalid playerId" });
  if (!Object.prototype.hasOwnProperty.call(GAME_NAMES, game)) return reply(400, { error: "Invalid game" });
  if (!Object.prototype.hasOwnProperty.call(PRICES, pack)) return reply(400, { error: "Invalid pack" });

  const apiKey = process.env.NOWPAYMENTS_API_KEY;
  if (!apiKey) return reply(500, { error: "Payments not configured" });

  const page = GAME_PAGES[game];
  const payload = {
    price_amount: PRICES[pack],
    price_currency: "usd",
    order_id: `${playerId}:${game}:${pack}`,
    order_description: `${GAME_NAMES[game]} ${PACK_NAMES[pack]}`,
    ipn_callback_url: `${SITE}/.netlify/functions/ipn`,
    success_url: `${SITE}/${page}?paid=${pack}`,
    cancel_url: `${SITE}/${page}`
  };

  let res;
  try {
    res = await fetch("https://api.nowpayments.io/v1/invoice", {
      method: "POST",
      headers: { "x-api-key": apiKey, "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
  } catch (e) {
    return reply(502, { error: "Payment provider unreachable" });
  }

  let data = null;
  try { data = await res.json(); } catch (e) { /* non-JSON response */ }
  if (!res.ok || !data || !data.invoice_url) {
    return reply(502, { error: "Could not create invoice" });
  }
  return reply(200, { invoice_url: data.invoice_url });
};
