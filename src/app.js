// Puts the pieces together: the Instagram channel, the assistant's brain, alerts and the web pages.
import express from "express";
import { createAssistant } from "./assistant.js";
import { createInstagram } from "./instagram.js";
import { createStore } from "./store.js";
import { createTelegram } from "./telegram.js";
import { privacyPage } from "./privacy.js";
import { svdPixel } from "./profile.js";

const DAY = 24 * 3600e3;

export function createApp({ config, ai, fetchImpl = globalThis.fetch, log = console, profile = svdPixel }) {
  const store = createStore({ dataDir: config.dataDir, log });
  const telegram = createTelegram({ ...config.telegram, fetchImpl, log });
  const instagram = createInstagram({ meta: config.meta, fetchImpl, log });

  // Telegram alert about one customer; "{who}" becomes their @username.
  async function alert(customer, text) {
    if (!telegram.enabled) return;
    await telegram.notify(`Instagram bot: ${text.replace("{who}", await instagram.displayName(customer))}`);
  }

  const assistant = createAssistant({ ai, settings: config.bot, profile, store, send: instagram.sendText, alert, log });

  const app = express();
  app.disable("x-powered-by");
  const home = `SVD Pixel Instagram assistant is running.${config.version ? ` Version ${config.version}.` : ""}`;
  app.get("/", (req, res) => res.type("text/plain").send(home));
  app.get("/privacy", (req, res) => res.type("html").send(privacyPage({ contactEmail: config.contactEmail })));
  app.use("/webhooks/instagram", instagram.router(assistant));

  // Startup checks, written to the log so setup problems are easy to spot on Railway.
  async function start() {
    const missing = [
      !config.anthropicApiKey && "ANTHROPIC_API_KEY",
      !config.meta.accessToken && "IG_ACCESS_TOKEN",
      !config.meta.appSecret && "META_APP_SECRET",
      !config.meta.verifyToken && "IG_VERIFY_TOKEN",
    ].filter(Boolean);
    if (missing.length) log.warn(`[bot] missing settings: ${missing.join(", ")} (see README.md)`);
    log.log(`[bot] replies are written by ${config.claude.model} (effort ${config.claude.effort})`);
    if (!config.bot.enabled) log.warn("[bot] BOT_ENABLED=false: messages are received but not answered");
    if (!store.persistent) log.warn("[bot] DATA_DIR not set: paused chats are forgotten on restart");
    if (!instagram.ready) return;
    await instagram.connect();
    await checkToken();
    setInterval(checkToken, DAY).unref?.();
  }

  async function checkToken() {
    const token = await instagram.checkToken();
    if (!token) return;
    const renew = "Generate a new one in the Meta App Dashboard and update IG_ACCESS_TOKEN on Railway.";
    if (!token.valid) await telegram.notify(`Instagram bot: the access token stopped working. ${renew}`);
    else if (token.expires && token.expires - Date.now() < 14 * DAY) {
      await telegram.notify(`Instagram bot: the access token expires on ${token.expires.toISOString().slice(0, 10)}. ${renew}`);
    }
  }

  return { app, start, instagram, assistant, store };
}
