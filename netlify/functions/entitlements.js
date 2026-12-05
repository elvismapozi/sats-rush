// Sats Family — read a player's verified entitlements.
// GET ?playerId=... -> { entitlements: { rush:{starter,vipUntil}, merge:{...}, block:{...} } }
"use strict";

const { getStore } = require("@netlify/blobs");

const PLAYER_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
const GAMES = ["rush", "merge", "block"];

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Content-Type": "application/json",
  "Cache-Control": "no-store"
};

function reply(statusCode, obj) {
  return { statusCode, headers: CORS, body: JSON.stringify(obj) };
}

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") return { statusCode: 204, headers: CORS, body: "" };
  if (event.httpMethod !== "GET") return reply(405, { error: "GET only" });

  const playerId = (event.queryStringParameters || {}).playerId || "";
  if (!PLAYER_ID_RE.test(playerId)) return reply(400, { error: "Invalid playerId" });

  const entitlements = {};
  GAMES.forEach((g) => { entitlements[g] = { starter: false, vipUntil: null }; });

  const store = getStore("entitlements");
  let listing;
  try {
    listing = await store.list({ prefix: `${playerId}:` });
  } catch (e) {
    return reply(500, { error: "Entitlement store unavailable" });
  }

  const blobs = (listing && listing.blobs) || [];
  for (const blob of blobs) {
    const parts = String(blob.key).split(":");
    if (parts.length !== 3) continue;
    const [, game, pack] = parts;
    if (!entitlements[game]) continue;
    let rec = null;
    try { rec = await store.get(blob.key, { type: "json" }); } catch (e) { rec = null; }
    if (!rec) continue;
    if (pack === "starter") entitlements[game].starter = true;
    if (pack === "vip" && typeof rec.vipUntil === "number") entitlements[game].vipUntil = rec.vipUntil;
  }

  return reply(200, { entitlements });
};
