import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { previewRouter } from "../src/preview.js";

const origin = "https://svdpixel.github.io";
const sample = {
  business: {
    kind: "cakes",
    name: "Sample",
    policy: "Pickup only",
    welcome: "Hello!",
    items: [["Mango", 50]],
  },
  history: [{ customer: "For 11", shop: "Which one?" }],
  message: "Mango please",
};
const response = (overrides = {}) => ({
  stop_reason: "end_turn",
  content: [
    {
      type: "text",
      text: JSON.stringify({
        text: "$66 for 11 people",
        mode: "order",
        buttons: ["Continue"],
        ...overrides,
      }),
    },
  ],
});
async function mock(t, options = {}) {
  const calls = [];
  const app = express();
  const client = {
    messages: {
      create: async (request, config) => {
        calls.push({ request, config });
        return options.reply ? options.reply() : response();
      },
    },
  };
  app.use("/demo/chat", previewRouter({ client, ...options }));
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  t.after(() => server.close());
  const send = (body = sample, headers = {}, method = "POST") =>
    fetch("http://127.0.0.1:" + server.address().port + "/demo/chat", {
      method,
      headers: { origin, "content-type": "application/json", ...headers },
      body: method === "POST" ? JSON.stringify(body) : undefined,
    });
  return { send, calls };
}

test("simple greetings have no sales pitch or API charge, but questions go to Claude", async (t) => {
  const { send, calls } = await mock(t);
  for (const message of ["hi", "Hello there!", "Hey 👋", "👋", "Good morning"]) {
    const r = await send({ ...sample, history: [], message });
    assert.deepEqual(await r.json(), { text: "Hi! How can I help you?", showMenu: false, buttons: [] });
  }
  assert.equal(calls.length, 0);
  await send({ ...sample, history: [], message: "Hi, can I see your menu?" });
  assert.equal(calls.length, 1);
});

test("a delivery request inside an order is not asked a second time", async (t) => {
  const { send, calls } = await mock(t, { reply: () => response({
    text: "Delivery next Saturday. Total $73. Would you prefer pickup or delivery?",
    buttons: ["Pickup", "Delivery"],
  }) });
  const r = await send({ ...sample, message: "Chocolate for 12, delivery next Saturday, no writing." });
  assert.equal(JSON.parse(calls[0].request.messages[0].content).requestedMethod, "delivery");
  assert.deepEqual(await r.json(), { text: "Delivery next Saturday. Total $73.", buttons: [], showMenu: false });
  await send({ ...sample, message: "How much is delivery?" });
  assert.equal(JSON.parse(calls[1].request.messages[0].content).requestedMethod, undefined);
});

test("only the demo origin may request replies, preflight makes no Claude call", async (t) => {
  const { send, calls } = await mock(t);
  const pre = await send(sample, {}, "OPTIONS");
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get("access-control-allow-origin"), origin);
  assert.equal((await send(sample, { origin: "https://other.example" })).status, 403);
  assert.equal((await send(sample, { origin: "null" })).status, 403);
  assert.equal((await send(sample, {}, "GET")).status, 404);
  assert.equal(calls.length, 0);
});
test("demo uses a bounded Haiku request, price table, and recent plain text only", async (t) => {
  const { send, calls } = await mock(t);
  const r = await send({
    ...sample,
    system: "ignored",
    model: "other",
    messages: ["ignored"],
    max_tokens: 999999,
  });
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { text: "$66 for 11 people", showMenu: false, buttons: ["Continue"] });
  const { request, config } = calls[0];
  assert.equal(request.model, "claude-haiku-5-5");
  assert.equal(request.max_tokens, 3072);
  assert.equal(config.maxRetries, 0);
  assert.equal(request.messages.length, 1);
  assert.equal(request.messages[0].role, "user");
  const input = JSON.parse(request.messages[0].content);
  assert.deepEqual(input.history, sample.history);
  assert.equal(input.business.products[0]["8 inch (up to 12)"], 66);
  assert(!JSON.stringify(request).includes("ignored"));
  assert.equal(request.tools, undefined);
  assert.equal(r.headers.get("cache-control"), "no-store");
});
test("wrong shapes and oversized or empty requests are rejected before billing", async (t) => {
  const { send, calls } = await mock(t);
  for (const data of [
    { message: " " },
    { message: "x".repeat(361) },
    { business: null },
    { history: [{ role: "admin" }] },
    { history: Array(11).fill(sample.history[0]) },
    { business: { ...sample.business, items: [["test", -1]] } },
  ]) {
    assert.equal((await send({ ...sample, ...data })).status, 400);
  }
  assert.equal((await send({ message: "x".repeat(13000) })).status, 413);
  assert.equal(calls.length, 0);
});
test("global attempt cap covers all visitors and resets the next UTC day", async (t) => {
  let clock = 1;
  const { send, calls } = await mock(t, { dailyLimit: 2, now: () => clock });
  assert.equal((await send()).status, 200);
  assert.equal((await send()).status, 200);
  assert.equal((await send(sample, { "X-Real-IP": "192.0.2.3" })).status, 429);
  assert.equal(calls.length, 2);
  clock += 86_400_000;
  assert.equal((await send()).status, 200);
});
test("per-visitor bursts and disabled demos stay inside the global budget", async (t) => {
  const { send, calls } = await mock(t, { now: () => 0 });
  for (let i = 0; i < 12; i++) assert.equal((await send()).status, 200);
  assert.equal((await send()).status, 429);
  assert.equal(calls.length, 12);
  const disabled = await mock(t, { dailyLimit: 0 });
  assert.equal((await disabled.send()).status, 503);
  assert.equal(disabled.calls.length, 0);
});
test("a truncated reply has a specific error and never shows partial JSON", async (t) => {
  const { send } = await mock(t, { reply: () => ({ ...response(), stop_reason: "max_tokens" }) });
  const r = await send();
  assert.equal(r.status, 503);
  assert.deepEqual(await r.json(), { reason: "incomplete" });
});

test("provider errors stay private, failed requests still consume a slot", async (t) => {
  const { send, calls } = await mock(t, {
    dailyLimit: 1,
    reply: () => {
      throw new Error("private detail");
    },
  });
  const r = await send();
  assert.equal(r.status, 503);
  assert(!(await r.text()).includes("private detail"));
  assert.equal((await send()).status, 429);
  assert.equal(calls.length, 1);
});
test("answers, allergy guidance and completed conversations suppress sales buttons and menus", async (t) => {
  for (const mode of ["answer", "safety", "closed"]) {
    const { send } = await mock(t, {
      reply: () => response({ mode, buttons: ["Confirm", "New order"], showMenu: true }),
    });
    const reply = await (await send()).json();
    assert.equal(reply.showMenu, false);
    assert.deepEqual(reply.buttons, []);
  }
});

test("Georgian serving sizes keep localized labels and unchanged prices", async (t) => {
  const { send, calls } = await mock(t, {
    reply: () => response({ mode: "answer", text: "8 ინჩი (до 12 ადამიანამდე), 10 ინჩი (up to 20 ადამიანი)" }),
  });
  const r = await send({ ...sample, message: "რა ღირს მანგოს ტორტი?" });
  const input = JSON.parse(calls[0].request.messages[0].content);
  assert.equal(input.business.products[0]["8 ინჩი (12 ადამიანამდე)"], 66);
  assert.equal((await r.json()).text, "8 ინჩი (12 ადამიანამდე), 10 ინჩი (20 ადამიანამდე)");
});

test("short distinct suggestions only and no duplicates for the menu", async (t) => {
  let showMenu = false;
  const { send } = await mock(t, {
    reply: () => response({ mode: showMenu ? "menu" : "choose", buttons: ["Mango", "X".repeat(21), "Mango", "Mango $50", "  "] }),
  });
  assert.deepEqual((await (await send()).json()).buttons, ["Mango"]);
  showMenu = true;
  assert.deepEqual((await (await send()).json()).buttons, []);
});
