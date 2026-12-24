// Tests with a fake Claude and a fake Meta/Telegram API: no network calls, no real keys. Run: npm test
import { test, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createApp } from "../src/app.js";
import { parseReply } from "../src/assistant.js";
import { createClaude } from "../src/claude.js";
import { loadConfig } from "../src/config.js";
import { splitText } from "../src/instagram.js";
import { systemPrompt, svdPixel } from "../src/profile.js";
import { automaticReason } from "../src/automatic.js";
import { declineReason } from "../src/decline.js";
import { demoReply, unsolicitedCall } from "../src/demo.js";
import { messageRef } from "../src/events.js";

const SECRET = "test-app-secret";
const GRAPH = "https://graph.facebook.com/v27.0";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const settle = () => wait(150); // debounce (40 ms) + handling
const servers = [];
after(() => servers.forEach((s) => s.close()));

async function makeBot(env = {}, { accounts = [{ id: "IGACC", username: "svdpixel_test" }], tokenExpiresAt = 0 } = {}) {
  const config = loadConfig({
    ANTHROPIC_API_KEY: "test-key", IG_ACCESS_TOKEN: "test-token", META_APP_SECRET: SECRET, META_APP_ID: "123",
    IG_VERIFY_TOKEN: "verify-me", DEBOUNCE_MS: "40", TELEGRAM_BOT_TOKEN: "tg-token", TELEGRAM_CHAT_ID: "42", ...env,
  });
  const calls = [], requests = [], logs = [];
  let reply = "Hi! Yes, we build websites.", delay = 0, onSend = null, mid = 0;

  async function ai(args) {
    calls.push(args);
    if (delay) await wait(delay);
    const r = typeof reply === "function" ? reply(args) : reply;
    if (r instanceof Error) throw r;
    return typeof r === "object" ? r : { text: r, refused: false };
  }

  async function fetchImpl(url, opts = {}) {
    url = String(url);
    requests.push({ url, method: opts.method || "GET", headers: opts.headers || {}, body: opts.body ? JSON.parse(opts.body) : null });
    const json = (status, data) => ({ ok: status < 400, status, json: async () => data });
    if (url.startsWith("https://api.telegram.org/")) return json(200, { ok: true });
    if (url.includes("/me/assigned_instagram_accounts")) return json(200, { data: accounts });
    if (url.includes("/subscribed_apps")) return json(200, { success: true });
    if (url.includes("/debug_token")) return json(200, { data: { is_valid: true, expires_at: tokenExpiresAt } });
    if (url.endsWith("/messages")) {
      if (onSend) await onSend(JSON.parse(opts.body));
      return json(200, { recipient_id: "x", message_id: `bot-mid-${++mid}` });
    }
    if (url.includes("fields=name,username")) return json(200, { username: "tester" });
    return json(404, { error: { message: "unexpected test URL" } });
  }

  const log = { log: (...a) => logs.push(a.join(" ")), warn: (...a) => logs.push(a.join(" ")), error: (...a) => logs.push(a.join(" ")) };
  const bot = createApp({ config, ai, fetchImpl, log });
  const server = bot.app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  servers.push(server);
  const base = `http://127.0.0.1:${server.address().port}`;
  const event = (account, sender, recipient, message) => ({
    object: "instagram",
    entry: [{ id: account, time: Date.now(), messaging: [{ sender: { id: sender }, recipient: { id: recipient }, timestamp: Date.now(), message }] }],
  });

  const t = {
    calls, requests, logs, base, start: bot.start,
    set reply(v) { reply = v; }, set delay(v) { delay = v; }, set onSend(v) { onSend = v; },
    sends: () => requests.filter((r) => r.url.endsWith("/messages")),
    telegrams: () => requests.filter((r) => r.url.startsWith("https://api.telegram.org/")),
    paused: (customer) => logs.some((l) => l.includes(`${customer}: bot paused`)),
    async post(body, secret = SECRET) {
      const raw = JSON.stringify(body);
      const headers = { "content-type": "application/json" };
      if (secret) headers["x-hub-signature-256"] = "sha256=" + crypto.createHmac("sha256", secret).update(raw).digest("hex");
      return (await fetch(`${base}/webhooks/instagram`, { method: "POST", headers, body: raw })).status;
    },
    dm: (customer, mid, text, extra = {}, account = "IGACC") => t.post(event(account, customer, account, { mid, text, ...extra })),
    echo: (customer, mid, text) => t.post(event("IGACC", "IGACC", customer, { mid, text, is_echo: true })),
  };
  return t;
}

const bot = await makeBot({ CONTACT_EMAIL: "hello@example.com" });

test("startup finds the Instagram account, switches on DM notifications and checks the token", async () => {
  await bot.start();
  for (const line of ["connected to @svdpixel_test (IGACC)", "DM notifications switched on", "access token valid, doesn't expire", "replies are written by claude-opus-5-5 (effort low)"]) {
    assert.ok(bot.logs.some((l) => l.includes(line)), `missing log line: ${line}`);
  }
  const sub = bot.requests.find((r) => r.url.includes("/subscribed_apps"));
  assert.equal(sub.url, `${GRAPH}/IGACC/subscribed_apps?subscribed_fields=messages`);
  assert.equal(sub.method, "POST");
  assert.equal(sub.headers.Authorization, "Bearer test-token");
  assert.ok(bot.requests.find((r) => r.url.includes("/debug_token")).url.includes(`access_token=${encodeURIComponent(`123|${SECRET}`)}`));
});

test("the home page and the privacy page respond; the home page shows the version Railway deployed", async () => {
  assert.equal(await (await fetch(`${bot.base}/`)).text(), "SVD Pixel Instagram assistant is running.");
  const page = await (await fetch(`${bot.base}/privacy`)).text();
  for (const part of [/Privacy policy/, /Anthropic \(Claude\)/, /id="delete"/, /hello@example\.com/]) assert.match(page, part);
  const deployed = await makeBot({ RAILWAY_GIT_COMMIT_SHA: "0123456789abcdef" });
  assert.equal(await (await fetch(`${deployed.base}/`)).text(), "SVD Pixel Instagram assistant is running. Version 0123456.");
});

test("webhook verification echoes Meta's challenge and rejects a wrong token", async () => {
  const ok = await fetch(`${bot.base}/webhooks/instagram?hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=12345`);
  assert.equal(ok.status, 200);
  assert.equal(await ok.text(), "12345");
  assert.equal((await fetch(`${bot.base}/webhooks/instagram?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=1`)).status, 403);
});

test("a webhook without a signature or with a wrong one is rejected", async () => {
  assert.equal(await bot.post({ object: "instagram", entry: [] }, null), 401);
  assert.equal(await bot.post({ object: "instagram", entry: [] }, "wrong-secret"), 401);
  assert.equal(await bot.post({ object: "instagram", entry: [] }), 200);
});

test("a DM gets one reply through the Send API, with no extra notes in a new chat", async () => {
  assert.equal(await bot.dm("C1", "m1", "Hello, how does this work?"), 200);
  await settle();
  assert.equal(bot.calls.length, 1);
  assert.match(bot.calls[0].system, /direct messages on the Instagram account of SVD Pixel/);
  assert.equal(bot.calls[0].notes, "");
  assert.deepEqual(bot.calls[0].messages, [{ role: "user", content: "Hello, how does this work?" }]);
  const send = bot.sends().at(-1);
  assert.equal(send.url, `${GRAPH}/IGACC/messages`);
  assert.equal(send.headers.Authorization, "Bearer test-token");
  assert.deepEqual(send.body, { recipient: { id: "C1" }, message: { text: "Hi! Yes, we build websites." } });
});

test("Meta's retry of the same message is ignored", async () => {
  await bot.dm("C1", "m1", "Hello, how does this work?");
  await settle();
  assert.equal(bot.calls.length, 1);
});

test("later replies: same cacheable instructions, no notes, history included", async () => {
  bot.reply = "It answers your DMs 24/7.";
  await bot.dm("C1", "m2", "And what does it do?");
  await settle();
  const call = bot.calls.at(-1);
  assert.equal(call.system, bot.calls[0].system);
  assert.equal(call.notes, "");
  assert.deepEqual(call.messages.map((m) => m.role), ["user", "assistant", "user"]);
});

test("several quick messages get one answer", async () => {
  const before = bot.calls.length;
  await bot.dm("C2", "m3", "hi");
  await bot.dm("C2", "m4", "I have a car rental");
  await bot.dm("C2", "m5", "in Batumi");
  await settle();
  assert.equal(bot.calls.length, before + 1);
  assert.deepEqual(bot.calls.at(-1).messages.map((m) => m.content), ["hi", "I have a car rental", "in Batumi"]);
});

test("the bot's own echo, even one arriving before the send call returns, doesn't pause it", async () => {
  bot.reply = "Sure, happy to help!";
  bot.onSend = async (body) => { await bot.echo(body.recipient.id, `echo-${Date.now()}`, body.message.text); };
  await bot.dm("C3", "m6", "hey");
  await settle();
  bot.onSend = null;
  assert.ok(!bot.paused("C3"), "paused on its own echo");
  const before = bot.calls.length;
  await bot.dm("C3", "m7", "another question");
  await settle();
  assert.equal(bot.calls.length, before + 1);
});

test("a person replying by hand after the customer wrote pauses the bot in that chat", async () => {
  await bot.echo("C1", "human-1", "Hi, Nika here, I'll call you");
  assert.ok(bot.paused("C1"));
  const before = bot.calls.length;
  await bot.dm("C1", "m8", "ok thanks");
  await settle();
  assert.equal(bot.calls.length, before);
});

test("a hand-typed outreach message doesn't pause it; the reply is answered with it as context", async () => {
  await bot.echo("C4", "human-2", "Hi! I'm Nika from SVD Pixel. Want a 2-minute demo with your prices?");
  assert.ok(!bot.paused("C4"));
  bot.reply = "Great! Which business is it for?";
  await bot.dm("C4", "m9", "Yes, tell me more");
  await settle();
  const call = bot.calls.at(-1);
  assert.match(call.notes, /wrote to this person by hand[\s\S]*Want a 2-minute demo/);
  assert.deepEqual(call.messages, [{ role: "user", content: "Yes, tell me more" }]);
  assert.deepEqual(bot.sends().at(-1).body.recipient, { id: "C4" });
});

test("a short acceptance after a shop demo offer sends one DM, alerts the owner and pauses", async () => {
  const b = await makeBot();
  b.reply = "When can we schedule a call?";
  await b.echo("shop", "intro", "We build DM assistants for stores.\n\nCan I show you how it would work for your shop?");
  await b.dm("shop", "accept", "Sure!");
  await settle();
  assert.equal(b.calls.length, 0);
  assert.equal(b.sends().length, 1);
  assert.equal(b.sends()[0].body.message.text, "Sure, give us a little time to prepare a demo for your shop and we'll send it here.");
  assert.equal(b.telegrams().length, 1);
  assert.ok(b.paused("shop"));
  assert.ok(b.logs.some((line) => line.includes('"event":"handoff"') && line.includes('"reason":"demo"')));
  await b.dm("shop", "thanks", "Thanks!");
  await settle();
  assert.equal(b.sends().length, 1);
  assert.equal(b.calls.length, 0);
});

test("demo requests and acceptances use the customer's language", () => {
  const answer = (offer, content) => demoReply([{ role: "human", content: offer }, { role: "user", content }]);
  assert.match(answer("Would you be interested in seeing an example?", "Yes please"), /send it here/);
  assert.match(answer("Want me to show you an example?", "yes please, show me"), /send it here/);
  assert.match(answer("If interested, I will show you what it might look like.", "Please do"), /send it here/);
  assert.match(answer("Показать вам демо чат-бота?", "Да, пожалуйста!"), /пришлём его сюда/);
  assert.match(answer("გაჩვენოთ ჩატბოტის დემო?", "კი"), /აქვე გამოგიგზავნით/);
  assert.match(demoReply([{ role: "user", content: "Can I see a website demo?" }]), /send it here/);
  assert.match(demoReply([{ role: "user", content: "Хочу посмотреть демо чат-бота" }]), /пришлём его сюда/);
  assert.match(demoReply([{ role: "user", content: "დემო მაჩვენეთ" }]), /აქვე გამოგიგზავნით/);
});

test("a short reply needs a matching offer and a mixed request goes to the model", () => {
  const offer = { role: "human", content: "Can I show you how it works?" };
  const yes = { role: "user", content: "sure" };
  assert.equal(demoReply([yes]), null);
  assert.equal(demoReply([{ role: "human", content: "Want a demo? Do you have a website?" }, yes]), null);
  assert.equal(demoReply([{ role: "human", content: "Want me to show you an example of our past work?" }, yes]), null);
  assert.equal(demoReply([{ role: "human", content: "Can I show you how it works on a call?" }, yes]), null);
  for (const content of ["No thanks", "How much?", "Sure, can we call?", "Could I see your past work?"]) {
    assert.equal(demoReply([offer, { role: "user", content }]), null);
  }
  assert.equal(demoReply([offer, { role: "user", content: "Can we do a video call?" }, yes]), null);
});

test("a stray invitation in a model draft is withheld and handed to the owner", async () => {
  const b = await makeBot();
  b.reply = "What's a good time for a short call?";
  await b.echo("store", "offer", "Would you be interested in seeing an example?");
  await b.dm("store", "interested", "That sounds interesting. Tell me more.");
  await settle();
  assert.equal(b.calls.length, 1);
  assert.equal(b.sends().length, 0);
  assert.equal(b.telegrams().length, 1);
  assert.ok(b.paused("store"));
  assert.ok(b.logs.some((line) => line.includes('"reason":"unsolicited_call"')));
  const history = [{ role: "user", content: "Can the bot manage our calendar?" }];
  assert.equal(unsolicitedCall("Yes, it can book calls for customers.", history), false);
  assert.equal(unsolicitedCall("It can schedule a call for a customer.", history), false);
  assert.equal(unsolicitedCall("Can we book a quick call?", history), true);
  assert.equal(unsolicitedCall("Choose a time at https://cal.example/test", history, "https://cal.example/test"), true);
});

test("an explicit request for a call in a second DM takes precedence over 'sure'", async () => {
  const b = await makeBot();
  b.reply = "What time works for you? We'll confirm here. [HANDOFF]";
  await b.echo("cafe", "offer", "Can I show you how it works?");
  await b.dm("cafe", "yes", "sure");
  await b.dm("cafe", "call", "Can we do it over a call?");
  await settle();
  assert.equal(b.calls.length, 1);
  assert.deepEqual(b.calls[0].messages.map((m) => m.content), ["sure", "Can we do it over a call?"]);
  assert.equal(b.sends().length, 1);
  assert.equal(b.sends()[0].body.message.text, "What time works for you? We'll confirm here.");
  assert.ok(b.paused("cafe"));
});

test("[HANDOFF] and Markdown are stripped; the chat is paused and Telegram gets an alert", async () => {
  bot.reply = "**Nika** will reply here soon. [HANDOFF]";
  const tgBefore = bot.telegrams().length;
  await bot.dm("C5", "m10", "How much does it cost?");
  await settle();
  assert.equal(bot.sends().at(-1).body.message.text, "Nika will reply here soon.");
  const tg = bot.telegrams().slice(tgBefore);
  assert.equal(tg.length, 1);
  assert.match(tg[0].body.text, /^Instagram bot: @tester needs you/);
  assert.match(tg[0].body.text, /How much does it cost\?/);
  assert.equal(tg[0].body.chat_id, "42");
  const before = bot.calls.length;
  await bot.dm("C5", "m11", "hello?");
  await settle();
  assert.equal(bot.calls.length, before);
});

test("if Claude declines, nothing is sent and the chat goes to Nika", async () => {
  bot.reply = { text: "", refused: true };
  const sendsBefore = bot.sends().length, tgBefore = bot.telegrams().length;
  await bot.dm("C6", "m12", "something odd");
  await settle();
  assert.equal(bot.sends().length, sendsBefore);
  assert.ok(bot.paused("C6"));
  assert.match(bot.telegrams().slice(tgBefore)[0]?.body.text || "(no alert)", /@tester needs you/);
});

test("photos and other attachments get no reply but count as the customer writing", async () => {
  const before = bot.calls.length;
  await bot.dm("C7", "m13", undefined, { attachments: [{ type: "image", payload: { url: "https://example.com/x.jpg" } }] });
  await settle();
  assert.equal(bot.calls.length, before);
  await bot.echo("C7", "human-3", "Nice photo!");
  assert.ok(bot.paused("C7"));
});

test("a message arriving while a reply is being written: that reply is dropped, and one reply answers both", async () => {
  bot.reply = (args) => `answer to: ${args.messages.map((m) => m.content).join(" + ")}`;
  bot.delay = 200;
  const before = bot.calls.length, sendsBefore = bot.sends().length;
  await bot.dm("C8", "m14", "first");
  await wait(90); // the reply to "first" is being written
  await bot.dm("C8", "m15", "second");
  await wait(700);
  bot.delay = 0;
  assert.equal(bot.calls.length, before + 2);
  assert.deepEqual(bot.calls.at(-1).messages.map((m) => `${m.role}: ${m.content}`), ["user: first", "user: second"]);
  assert.deepEqual(bot.sends().slice(sendsBefore).map((s) => s.body.message.text), ["answer to: first + second"]);
  assert.ok(bot.logs.some((l) => l.includes("C8: they wrote again while the reply was being written")));
});

test("someone who keeps writing still gets an answer: after 3 dropped replies the next one is sent", async () => {
  let n = 0;
  bot.reply = async () => {
    n++;
    if (n <= 4) await bot.dm("C16", `k-${n + 1}`, `part ${n + 1}`); // they write again while each reply is being written
    return { text: `reply ${n}`, refused: false };
  };
  const sendsBefore = bot.sends().length;
  await bot.dm("C16", "k-1", "part 1");
  await wait(800);
  assert.equal(n, 5);
  assert.equal(bot.logs.filter((l) => l.includes("C16: they wrote again")).length, 3);
  assert.deepEqual(bot.sends().slice(sendsBefore).map((s) => s.body.message.text), ["reply 4", "reply 5"]);
});

test("automatic reply rules catch receipts and away notices while preserving customer requests", () => {
  for (const text of [
    "Hi, thanks for contacting us. We've received your message and appreciate you getting in touch.",
    "svdpixel Thank you for contacting Example. I am away from socials at the moment and will reply to your message as soon as possible. Book at https://example.org/?id=1",
    "Thanks for your message! We’re away at the moment and will get back to you as soon as possible.",
    "Thank you for your message. We’ll respond shortly.",
    "Auto reply: How can we help you today?",
    "Спасибо, что написали! Мы ответим в ближайшее время.",
    "გამარჯობა! მადლობა, რომ დაგვიკავშირდით. მალე გიპასუხებთ.",
    "Auto-reply: Back Monday",
  ]) assert.ok(automaticReason(text), text);
  for (const text of [
    "Yes show me", "Thanks for getting in touch!", "I appreciate the offer but I’m solid, thank you for reaching out.",
    "I'm away right now, please send the demo", "Thanks for contacting us. We received your message. How much?",
    "Thanks for contacting us! I'm currently away but please send me the demo.",
    "I got your message", "Спасибо, что написали! Сколько стоит?", "მადლობა! რა ღირს?",
  ]) assert.equal(automaticReason(text), null, text);
});

test("rules skip before AI, leave later messages alone and log decisions without message text", async () => {
  const b = await makeBot();
  const receipt = "Thanks for contacting our studio! We've received your message.";
  await b.echo("C99", "original", "Would you like a demo?");
  await b.dm("C99", "receipt", receipt);
  await settle();
  assert.equal(b.calls.length + b.sends().length + b.telegrams().length, 0);
  assert.equal(b.paused("C99"), false);
  b.reply = "A person will reply. [HANDOFF]";
  await b.dm("C99", "real", "Please send a private example");
  await b.dm("C99", "again", receipt);
  await settle();
  assert.deepEqual(b.calls[0].messages, [{ role: "user", content: "Please send a private example" }]);
  assert.equal(b.sends().length, 1);
  const events = b.logs.filter((s) => s.startsWith("{")).map((s) => JSON.parse(s));
  assert.deepEqual(events.map((e) => e.event), ["manual_outbound", "skip", "inbound", "skip", "bot_reply", "handoff"]);
  assert.equal(events[1].reason, "receipt_en");
  assert.equal(events[4].ref, messageRef("real"));
  assert.equal(events[4].sentRefs[0], messageRef("bot-mid-1"));
  assert.ok(events.every((e) => e.customer === "C99" && Date.parse(e.at)));
  assert.doesNotMatch(b.logs.join(" "), /private example|A person will reply|contacting our studio|Would you like a demo/);
});

test("standalone declines are distinct from receipts, questions and factual answers", () => {
  for (const text of [
    "No", "NO, thanks! 🙏", "No thank you.", "Not interested", "I'm all set for now.",
    "Thank you, but we're not looking for a demo at the moment.", "Thanks, we're not looking for AI assistant demos right now.",
    "I appreciate the offer but I'm solid, thanks for reaching out.", "Please don't contact us again.",
    "Нет, спасибо!", "Спасибо, нас не интересует.", "Нам это не нужно.", "არა, მადლობა!", "არ გვაინტერესებს", "ara madloba",
  ]) {
    assert.equal(declineReason(text), "decline", text);
    assert.equal(automaticReason(text), null, text);
  }
  for (const text of [
    "No thanks, how much is a website?", "No thanks to the demo, please send your pricing",
    "I'm not interested in a site but I want a chatbot", "No problem", "Thanks!", "I have no website",
    "Нет, покажите пример", "არა, რა ღირს?", "არა, საიტი მინდა", "No, I meant a shop.",
  ]) assert.equal(declineReason(text), null, text);
  assert.equal(declineReason("No", { role: "assistant", content: "Do you have a website?" }), null);
  assert.equal(declineReason("No", { role: "assistant", content: "Would you like an example?" }), "decline");
  assert.equal(declineReason("Thanks, take care!", { declined: true }), "after_decline");
  assert.equal(declineReason("Thanks, can you do Shopify?", { declined: true }), null);
});

test("a refusal and closing messages get zero replies, then a new request gets a normal answer", async () => {
  const b = await makeBot({ MAX_REPLIES_PER_DAY: "1" });
  await b.echo("shop", "offer", "Would you like a demo?");
  await b.dm("shop", "decline", "No, thanks.");
  await settle();
  await b.dm("shop", "close", "Take care!");
  await settle();
  assert.equal(b.calls.length + b.sends().length + b.telegrams().length, 0);
  assert.equal(b.paused("shop"), false);
  const events = b.logs.filter((s) => s.startsWith("{")).map((s) => JSON.parse(s));
  assert.deepEqual(events.filter((e) => e.event === "skip").map((e) => e.reason), ["decline", "after_decline"]);
  assert.doesNotMatch(b.logs.join(" "), /No, thanks|Take care/);
  b.reply = "Yes, it works on WhatsApp.";
  await b.dm("shop", "new", "Does it work on WhatsApp?");
  await settle();
  assert.equal(b.calls.length, 1);
  assert.equal(b.sends().length, 1);
  assert.equal(b.sends()[0].body.message.text, "Yes, it works on WhatsApp.");
});

test("a decline cancels pending or in-flight replies, including a draft with a handoff", async () => {
  const b = await makeBot();
  await b.dm("pending", "first", "Tell me more");
  await b.dm("pending", "cancel", "Not interested");
  await settle();
  assert.equal(b.calls.length, 0);
  b.reply = async () => {
    await b.dm("draft", "decline", "No thank you!");
    return { text: "We'll reply here. [HANDOFF]", refused: false };
  };
  await b.dm("draft", "question", "How much for a chatbot?");
  await wait(240);
  assert.equal(b.calls.length, 1);
  assert.equal(b.sends().length + b.telegrams().length, 0);
  assert.equal(b.paused("draft"), false);
  assert.ok(b.logs.some((s) => s.includes("superseded_by_decline")));
});

test("indirect declines can be skipped by the model without handoff", async () => {
  const b = await makeBot();
  b.reply = "[SKIP]";
  await b.dm("studio", "indirect", "Our designer has it covered, cheers.");
  await settle();
  assert.match(b.calls[0].system, /declines the offer.*\[SKIP\]/);
  assert.equal(b.sends().length + b.telegrams().length, 0);
  assert.equal(b.paused("studio"), false);
});

test("[SKIP] is a fallback for unusual away messages the rules do not catch", async () => {
  await bot.echo("C17", "human-5", "Hi! Want me to show you an example of a portfolio site?");
  bot.reply = "[SKIP]";
  const sendsBefore = bot.sends().length, tgBefore = bot.telegrams().length;
  await bot.dm("C17", "s-1", "The studio is on a retreat. Back on Monday!");
  await settle();
  assert.equal(bot.sends().length, sendsBefore);
  assert.equal(bot.telegrams().length, tgBefore);
  assert.ok(!bot.paused("C17"));
  assert.ok(bot.logs.some((l) => l.includes("C17: no reply needed")));
  bot.reply = "Sure, give us a little time to put it together, and we'll send it here.";
  await bot.dm("C17", "s-2", "yes show me");
  await settle();
  assert.deepEqual(bot.calls.at(-1).messages.map((m) => m.content), ["The studio is on a retreat. Back on Monday!", "yes show me"]);
  assert.deepEqual(bot.sends().slice(sendsBefore).map((s) => s.body.message.text), ["Sure, give us a little time to put it together, and we'll send it here."]);
});

test("parseReply: [SKIP] means no message; [HANDOFF] and Markdown are taken out of the text", () => {
  assert.deepEqual(parseReply("[SKIP]"), { text: "", handoff: false, skip: true });
  assert.deepEqual(parseReply(" [ skip ] "), { text: "", handoff: false, skip: true });
  assert.deepEqual(parseReply("**Sure**, we'll send it here. [HANDOFF]"), { text: "Sure, we'll send it here.", handoff: true, skip: false });
});

test("an API error sends a Telegram alert and nothing to Instagram", async () => {
  bot.reply = new Error("Claude is overloaded");
  const sendsBefore = bot.sends().length, tgBefore = bot.telegrams().length;
  await bot.dm("C9", "m16", "hi");
  await settle();
  assert.equal(bot.sends().length, sendsBefore);
  assert.match(bot.telegrams().slice(tgBefore)[0]?.body.text || "(no alert)", /couldn't answer @tester \(Claude is overloaded\)/);
});

test("messages to another Instagram account on the same Meta app are ignored", async () => {
  bot.reply = "hi";
  const before = bot.calls.length;
  await bot.dm("C10", "m17", "hello", {}, "OTHER-ACCOUNT");
  await settle();
  assert.equal(bot.calls.length, before);
});

test("replies per person per day are capped, with one alert", async () => {
  const b = await makeBot({ MAX_REPLIES_PER_DAY: "2" });
  await b.start();
  b.reply = "ok";
  for (let i = 0; i < 4; i++) {
    await b.dm("C11", `cap-${i}`, `message ${i}`);
    await wait(120);
  }
  assert.equal(b.sends().length, 2);
  assert.equal(b.telegrams().filter((x) => /reached 2 replies today/.test(x.body.text)).length, 1);
});

test("BOT_ENABLED=false: receives messages but never replies", async () => {
  const b = await makeBot({ BOT_ENABLED: "false" });
  await b.start();
  await b.dm("C12", "off-1", "hi");
  await wait(120);
  assert.equal(b.calls.length + b.sends().length, 0);
});

test("PAUSE_AFTER_OUTREACH=true: a hand-typed first message pauses the bot in that chat", async () => {
  const b = await makeBot({ PAUSE_AFTER_OUTREACH: "true" });
  await b.start();
  await b.echo("C13", "human-4", "Hi! I'm Nika from SVD Pixel.");
  assert.ok(b.paused("C13"));
  await b.dm("C13", "po-1", "Hi Nika");
  await wait(120);
  assert.equal(b.calls.length, 0);
});

test("missing settings: listed at startup, and webhooks are rejected", async () => {
  const b = await makeBot({ IG_ACCESS_TOKEN: "", META_APP_SECRET: "", IG_VERIFY_TOKEN: "", ANTHROPIC_API_KEY: "" });
  await b.start();
  assert.ok(b.logs.some((l) => l.includes("missing settings: ANTHROPIC_API_KEY, IG_ACCESS_TOKEN, META_APP_SECRET, IG_VERIFY_TOKEN")));
  assert.equal(await b.dm("C14", "x-1", "hi"), 401);
});

test("a token covering several accounts asks for IG_ACCOUNT_ID", async () => {
  const two = [{ id: "A1", username: "one" }, { id: "A2", username: "two" }];
  const b = await makeBot({}, { accounts: two });
  await b.start();
  assert.ok(b.logs.some((l) => l.includes("set IG_ACCOUNT_ID")));
  const c = await makeBot({ IG_ACCOUNT_ID: "A2" }, { accounts: two });
  await c.start();
  assert.ok(c.logs.some((l) => l.includes("connected to @two (A2)")));
});

test("a token that expires within 14 days triggers a Telegram alert", async () => {
  const soon = Math.floor(Date.now() / 1000) + 5 * 86400;
  const b = await makeBot({}, { tokenExpiresAt: soon });
  await b.start();
  assert.ok(b.telegrams().some((x) => /access token expires on \d{4}-\d{2}-\d{2}/.test(x.body.text)));
});

test("with DATA_DIR a paused chat stays paused after a restart", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "svd-bot-"));
  try {
    const b1 = await makeBot({ DATA_DIR: dir });
    await b1.start();
    b1.reply = "Nika will reply soon. [HANDOFF]";
    await b1.dm("C15", "p-1", "price?");
    await wait(1300); // the state file is written one second after a change
    const saved = JSON.parse(fs.readFileSync(path.join(dir, "state.json"), "utf8"));
    assert.ok(saved.paused.C15 > Date.now(), "pause not saved");
    const b2 = await makeBot({ DATA_DIR: dir });
    await b2.start();
    await b2.dm("C15", "p-2", "hello again");
    await wait(150);
    assert.equal(b2.calls.length, 0, "replied in a paused chat after a restart");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("long Georgian replies are split into messages of at most 1000 bytes, at sentence ends", () => {
  const text = "გამარჯობა, ჩვენი ასისტენტი 24/7 პასუხობს თქვენს კლიენტებს. ".repeat(30);
  const parts = splitText(text);
  assert.ok(parts.length > 1);
  for (const p of parts) assert.ok(Buffer.byteLength(p) <= 1000, `a part has ${Buffer.byteLength(p)} bytes`);
  assert.ok(parts.every((p) => p.endsWith(".")), "should break after a sentence");
  assert.equal(parts.join(" "), text.trim());
  assert.deepEqual(splitText("short"), ["short"]);
  const noSpaces = "ა".repeat(800); // 2400 bytes, no break points
  assert.ok(splitText(noSpaces).every((p) => Buffer.byteLength(p) <= 1000));
  assert.equal(splitText(noSpaces).join(""), noSpaces);
});

test("Claude request: cached instructions, notes, low effort, fallbacks on Opus, text only from text blocks", async () => {
  const seen = [];
  const response = { stop_reason: "end_turn", content: [{ type: "thinking", thinking: "" }, { type: "text", text: "Hello " }, { type: "text", text: "there" }] };
  const client = {
    beta: { messages: { create: async (req) => (seen.push({ beta: true, req }), response) } },
    messages: { create: async (req) => (seen.push({ beta: false, req }), response) },
  };
  const opus = createClaude({ client, model: "claude-opus-5-5", effort: "low" });
  assert.deepEqual(await opus({ system: "SYSTEM", notes: "NOTES", messages: [{ role: "user", content: "hi" }] }), { text: "Hello there", refused: false });
  const { beta, req } = seen[0];
  assert.equal(beta, true);
  assert.equal(req.model, "claude-opus-5-5");
  assert.deepEqual(req.betas, ["server-side-fallback-2026-07-01"]);
  assert.equal(req.fallbacks, "default");
  assert.deepEqual(req.system, [{ type: "text", text: "SYSTEM", cache_control: { type: "ephemeral" } }, { type: "text", text: "NOTES" }]);
  assert.deepEqual(req.output_config, { effort: "low" });
  assert.deepEqual(req.messages, [{ role: "user", content: "hi" }]);
  for (const key of ["temperature", "top_p", "top_k", "thinking"]) assert.equal(key in req, false, `${key} must not be sent`);

  const haiku = createClaude({ client, model: "claude-haiku-5-5", effort: "low" });
  await haiku({ system: "SYSTEM", notes: "", messages: [{ role: "user", content: "hi" }] });
  assert.equal(seen[1].beta, false);
  assert.equal("fallbacks" in seen[1].req, false);
  assert.equal(seen[1].req.system.length, 1);

  response.stop_reason = "refusal";
  assert.deepEqual(await opus({ system: "S", notes: "", messages: [{ role: "user", content: "x" }] }), { text: "", refused: true });
});

test("the chatbot quote includes setup and monthly fees, separately from website pricing", () => {
  const prompt = systemPrompt(svdPixel);
  assert.match(prompt, /AI chatbot .*?\$99 one-time setup plus \$20 per month/);
  assert.match(prompt, /Portfolio website .*?\$29, paid once.*?\$29 plus \$14 a month/);
  assert.doesNotMatch(prompt, /ჩატბოტი რა ღირს\?\s*Reply: [^\n]*\[HANDOFF\]/);
  assert.doesNotMatch(systemPrompt({ ...svdPixel, price: "" }), /\$(99|20|29|14)\b/);
});

test("instructions: no price, booking link or website until Nika sets them; it says it's an AI only when asked", () => {
  const plain = systemPrompt({ price: "", bookingLink: "", website: "", email: "hi@example.com" });
  assert.match(plain, /Never name, estimate or hint at a price/);
  assert.match(plain, /accepts a demo of any service.*send it here.*\[HANDOFF\]/);
  assert.match(plain, /Only if the customer explicitly asks for a call with us.*ask what time works/);
  assert.doesNotMatch(plain, /a good time for a short call|ask for their business name/);
  assert.match(plain, /Contact: email hi@example\.com\./);
  assert.match(plain, /Bring up that you're an AI only when they ask/);
  assert.match(plain, /an automatic reply from their account[\s\S]*fixes a typo/, "the [SKIP] rule is missing");
  assert.match(plain, /write only the tag \[SKIP\]/);
  assert.doesNotMatch(plain, /Contact: website/);
  const filled = systemPrompt({ price: "From $20 a month.", bookingLink: "https://cal.example/demo", website: "svdpixel.com", email: "" });
  assert.match(filled, /Price: From \$20 a month\. For anything beyond that/);
  assert.match(filled, /Only if the customer explicitly asks for a call with us.*send this link: https:\/\/cal\.example\/demo/);
  assert.match(filled, /Contact: website svdpixel\.com\./);
  assert.doesNotMatch(filled, /you don't know them/);
  assert.equal(systemPrompt(svdPixel), systemPrompt(svdPixel), "the instructions must not change between calls, or caching breaks");
});

test("settings: BOT_MODEL and BOT_EFFORT are used; Claude Code's own CLAUDE_EFFORT is ignored", () => {
  assert.deepEqual(loadConfig({ CLAUDE_EFFORT: "max" }).claude, { model: "claude-opus-5-5", effort: "low" });
  assert.deepEqual(loadConfig({ BOT_MODEL: "claude-haiku-5-5", BOT_EFFORT: "medium" }).claude, { model: "claude-haiku-5-5", effort: "medium" });
  assert.equal(loadConfig({ BOT_EFFORT: "turbo" }).claude.effort, "low");
});
