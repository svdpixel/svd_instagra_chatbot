// Instagram DMs through Meta's official Instagram API with Unified Login (graph.facebook.com), the setup new
// Meta apps get since late 2026. Meta allows replies only to people who wrote first, within 24 hours.
//
// - connect(): finds the Instagram account the access token covers and switches on DM notifications for it.
// - router(assistant): the webhook Meta calls (GET to verify the URL, POST for each message). It checks Meta's
//   signature, skips repeats (Meta retries for up to 36 hours) and tells the assistant what happened.
// - Echoes: Meta also reports every message the account sends. The bot recognises its own (by message ID, or
//   by text when the echo arrives before the send call returns); any other echo means a person wrote by hand.
// - sendText(): splits long replies (Instagram allows 1000 bytes per message; a Georgian letter takes 3).

import express from "express";
import crypto from "node:crypto";
import { messageRef, record } from "./events.js";

const MAX_TEXT_BYTES = 1000;
const ECHO_WINDOW_MS = 5 * 60e3;

// Splits a reply into Instagram-sized messages, breaking at a line, sentence or word where possible.
export function splitText(text, maxBytes = MAX_TEXT_BYTES) {
  const parts = [];
  let rest = text.trim();
  while (Buffer.byteLength(rest) > maxBytes) {
    let cut = 0, bytes = 0;
    for (const ch of rest) {
      const b = Buffer.byteLength(ch);
      if (bytes + b > maxBytes) break;
      bytes += b;
      cut += ch.length;
    }
    const head = rest.slice(0, cut);
    let end = Math.max(head.lastIndexOf("\n"), head.lastIndexOf(". "), head.lastIndexOf("! "), head.lastIndexOf("? "));
    if (end < cut / 2) end = head.lastIndexOf(" ");
    if (end < cut / 2) end = cut - 1;
    parts.push(rest.slice(0, end + 1).trim());
    rest = rest.slice(end + 1).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}

function remember(set, value, max = 5000) {
  set.add(value);
  if (set.size > max) set.delete(set.values().next().value);
}

export function createInstagram({ meta, fetchImpl = globalThis.fetch, log = console }) {
  const api = `https://graph.facebook.com/${meta.graphVersion}`;
  const ready = Boolean(meta.accessToken && meta.appSecret && meta.verifyToken);
  let accountId = meta.accountId; // the SVD Pixel account; found by connect() unless IG_ACCOUNT_ID is set
  const seenMids = new Set(); // message ids already handled
  const botMids = new Set(); // ids of messages the bot sent
  const botTexts = new Map(); // customer id -> [{ text, at }] the bot just sent

  async function graph(method, pathAndQuery, body) {
    const res = await fetchImpl(`${api}${pathAndQuery}`, {
      method,
      headers: { Authorization: `Bearer ${meta.accessToken}`, ...(body && { "Content-Type": "application/json" }) },
      body: body && JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.error) {
      const err = data.error;
      throw new Error(err?.message ? `${err.message}${err.code ? ` (#${err.code})` : ""}` : `HTTP ${res.status}`);
    }
    return data;
  }

  async function connect() {
    try {
      const { data: accounts = [] } = await graph("GET", "/me/assigned_instagram_accounts?fields=id,username");
      const list = accounts.map((a) => `@${a.username} (${a.id})`).join(", ");
      const match = accountId ? accounts.find((a) => a.id === accountId) : accounts.length === 1 ? accounts[0] : null;
      if (!match) {
        if (accountId) log.error(`[instagram] IG_ACCOUNT_ID ${accountId} is not one of the token's accounts: ${list || "none"}`);
        else if (accounts.length) log.error(`[instagram] the token covers several accounts (${list}): set IG_ACCOUNT_ID to the one to answer`);
        else log.error("[instagram] the token covers no Instagram account: generate it again in the App Dashboard");
        return false;
      }
      accountId = match.id;
      log.log(`[instagram] connected to @${match.username} (${match.id})`);
    } catch (e) {
      log.error(`[instagram] could not read the Instagram account: ${e.message}`);
      return false;
    }
    try {
      await graph("POST", `/${accountId}/subscribed_apps?subscribed_fields=messages`);
      log.log("[instagram] DM notifications switched on for this account");
    } catch (e) {
      log.error(`[instagram] could not switch on DM notifications: ${e.message}. Set up the webhook in the App Dashboard, then restart.`);
    }
    return true;
  }

  // Asks Meta whether the token still works and when it expires. Needs META_APP_ID; returns null if it can't tell.
  async function checkToken() {
    if (!meta.appId) return null;
    try {
      const appToken = encodeURIComponent(`${meta.appId}|${meta.appSecret}`);
      const res = await fetchImpl(`${api}/debug_token?input_token=${encodeURIComponent(meta.accessToken)}&access_token=${appToken}`);
      const { data } = await res.json();
      if (!data) throw new Error(`HTTP ${res.status}`);
      if (!data.is_valid) {
        log.error("[instagram] the access token doesn't work any more: generate a new one in the App Dashboard");
        return { valid: false };
      }
      const expires = data.expires_at ? new Date(data.expires_at * 1000) : null;
      log.log(`[instagram] access token valid${expires ? `, expires ${expires.toISOString().slice(0, 10)}` : ", doesn't expire"}`);
      return { valid: true, expires };
    } catch (e) {
      log.warn(`[instagram] could not check the access token: ${e.message}`);
      return null;
    }
  }

  function router(assistant) {
    const r = express.Router();

    // Meta checks the callback URL once, when the webhook is set up in the App Dashboard.
    r.get("/", (req, res) => {
      if (req.query["hub.mode"] === "subscribe" && meta.verifyToken && req.query["hub.verify_token"] === meta.verifyToken) {
        log.log("[instagram] webhook verified by Meta");
        return res.status(200).type("text/plain").send(String(req.query["hub.challenge"] ?? ""));
      }
      res.sendStatus(403);
    });

    r.post("/", express.raw({ type: () => true, limit: "1mb" }), (req, res) => {
      if (!validSignature(req)) {
        log.warn("[instagram] rejected a request with a missing or wrong signature (check META_APP_SECRET)");
        return res.sendStatus(401);
      }
      res.sendStatus(200); // tell Meta at once; the reply is sent afterwards
      let body;
      try {
        body = JSON.parse(req.body.toString("utf8"));
      } catch {
        return;
      }
      if (body.object !== "instagram") return;
      for (const entry of body.entry || []) {
        const account = String(entry.id);
        if (accountId && account !== accountId) continue; // another account on the same Meta app
        accountId ||= account;
        for (const event of entry.messaging || []) {
          try {
            handleEvent(account, event, assistant);
          } catch (e) {
            log.error(`[instagram] could not handle an event: ${e.message}`);
          }
        }
      }
    });

    return r;
  }

  function validSignature(req) {
    const m = /^sha256=([0-9a-f]{64})$/i.exec(req.get("x-hub-signature-256") || "");
    if (!m || !Buffer.isBuffer(req.body) || !meta.appSecret) return false;
    const expected = crypto.createHmac("sha256", meta.appSecret).update(req.body).digest();
    return crypto.timingSafeEqual(expected, Buffer.from(m[1], "hex"));
  }

  function handleEvent(account, event, assistant) {
    const msg = event.message;
    if (!msg?.mid || seenMids.has(msg.mid)) return; // reactions and read receipts have no message; repeats are skipped
    remember(seenMids, msg.mid);

    if (msg.is_echo) {
      const customer = String(event.recipient?.id || "");
      if (!customer) return;
      if (isBotEcho(customer, msg)) record(log, customer, "bot_echo", messageRef(msg.mid), "already_sent");
      else assistant.humanMessage(customer, msg.text || "", messageRef(msg.mid));
      return;
    }

    const customer = String(event.sender?.id || "");
    if (!customer || customer === account || msg.is_deleted || msg.is_unsupported) return;
    const text = (msg.text || "").trim();
    if (!text) return assistant.customerActivity(customer, messageRef(msg.mid));
    log.log(`[instagram] ${customer}: message received`);
    assistant.customerMessage(customer, text, messageRef(msg.mid));
  }

  function isBotEcho(customer, msg) {
    if (botMids.has(msg.mid)) return true;
    const list = botTexts.get(customer) || [];
    const text = (msg.text || "").trim();
    const i = list.findIndex((t) => t.text === text && Date.now() - t.at < ECHO_WINDOW_MS);
    if (i < 0) return false;
    list.splice(i, 1);
    return true;
  }

  async function sendText(customer, text) {
    if (!accountId) throw new Error("the Instagram account isn't known yet (see the startup log)");
    const sentRefs = [];
    for (const part of splitText(text)) {
      // Remember it before sending: the echo can arrive before the send call returns.
      const recent = (botTexts.get(customer) || []).filter((t) => Date.now() - t.at < ECHO_WINDOW_MS);
      botTexts.set(customer, [...recent, { text: part, at: Date.now() }]);
      const data = await graph("POST", `/${accountId}/messages`, { recipient: { id: customer }, message: { text: part } });
      if (data.message_id) {
        remember(botMids, data.message_id);
        sentRefs.push(messageRef(data.message_id));
      }
    }
    return sentRefs;
  }

  // "@username" for alerts, so the chat is easy to find in Instagram.
  async function displayName(customer) {
    try {
      const data = await graph("GET", `/${customer}?fields=name,username`);
      if (data.username) return `@${data.username}`;
      if (data.name) return data.name;
    } catch {}
    return `user ${customer}`;
  }

  return { ready, connect, checkToken, router, sendText, displayName };
}
