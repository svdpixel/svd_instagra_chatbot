// The assistant's brain, separate from the channel. A channel (Instagram now, SendPulse later) reports what
// happens and passes in send(customer, text).
// - It waits a few seconds, so several quick messages get one answer. If they write again while a reply is being
//   written, that reply is dropped and the next one answers everything (after MAX_REDRAFTS drops it sends anyway).
// - Declines end the exchange silently. Claude can also skip indirect refusals, receipts and typo fixes.
//   The chat stays open for a new customer request.
// - It stays out of a chat for HUMAN_PAUSE_HOURS when a person replies by hand after the customer wrote, or after
//   it hands the chat over. A hand-typed first message (outreach) doesn't pause it, unless PAUSE_AFTER_OUTREACH=true:
//   the customer's reply then gets an answer, with that first message as context.
// - It caps replies per customer per day, and alerts Nika (Telegram) on hand-overs, errors and the cap.
// Conversation history is kept in memory for 3 days; paused chats and "last wrote" times go to the store.

import { systemPrompt, conversationNotes } from "./profile.js";
import { automaticReason } from "./automatic.js";
import { declineReason } from "./decline.js";
import { demoReply, unsolicitedCall } from "./demo.js";
import { record } from "./events.js";

const MAX_HISTORY = 20; // messages kept per conversation
const HOUR = 3600e3;
const DAY = 24 * HOUR;
const HANDOFF = /\[\s*HANDOFF\s*\]/i;
const HANDOFF_ALL = /\[\s*HANDOFF\s*\]/gi;
const SKIP = /\[\s*SKIP\s*\]/i;
const MAX_REDRAFTS = 3; // replies dropped in a row because the customer kept writing; the next one is sent

// The Claude request for one conversation. Also used by scripts/try.js, so a local test sends what the bot sends.
export function buildRequest(profile, history) {
  // What Nika typed by hand goes into the notes; the messages are the customer's and the bot's turns.
  const handwritten = history.filter((m) => m.role === "human").map((m) => m.content);
  const messages = history.filter((m) => m.role !== "human").map(({ role, content }) => ({ role, content }));
  while (messages.length && messages[0].role !== "user") messages.shift(); // the customer must speak first
  return { system: systemPrompt(profile), notes: conversationNotes({ handwritten }), messages };
}

// Claude's text -> the message to send, whether to hand the chat over, and whether to leave it unanswered.
export function parseReply(raw) {
  const handoff = HANDOFF.test(raw);
  const skip = SKIP.test(raw);
  // Instagram shows Markdown symbols as they are, so drop any the model adds.
  const text = skip ? "" : raw.replace(HANDOFF_ALL, "").replace(/\*\*|__/g, "").replace(/^#+\s*/gm, "").trim();
  return { text, handoff, skip };
}

// ai({ system, notes, messages }) writes a reply and returns { text, refused } (see claude.js).
export function createAssistant({ ai, settings, profile, store, send, alert = async () => {}, log = console }) {
  const state = store.data;
  state.paused ??= {}; // customer id -> paused until (ms)
  state.lastCustomerAt ??= {}; // customer id -> when they last wrote (ms)
  const conversations = new Map(); // customer id -> { messages: [{ role, content }], lastActive }
  const timers = new Map(), busy = new Set(), rerun = new Set();
  const replyCount = new Map(); // customer id -> { day, n }
  const redrafts = new Map(); // customer id -> replies dropped in a row because they kept writing
  setInterval(sweep, HOUR).unref?.();

  // ---- What the channel reports ----

  function customerMessage(customer, text, ref) {
    const reason = automaticReason(text);
    if (reason) {
      // Do not pause the chat, reset a real customer's timer, or put boilerplate into model history.
      record(log, customer, "skip", ref, reason);
      return;
    }
    record(log, customer, "inbound", ref, "text");
    noteCustomer(customer);
    const convo = conversation(customer);
    const previous = convo.messages.at(-1);
    const decline = declineReason(text, previous);
    convo.messages.push({ role: "user", content: text.slice(0, 2000), ref, declined: Boolean(decline) });
    trim(convo);
    if (decline) {
      // A refusal supersedes earlier questions, even in a burst of quick messages.
      clearTimeout(timers.get(customer));
      timers.delete(customer);
      rerun.delete(customer);
      redrafts.delete(customer);
      record(log, customer, "skip", ref, decline);
      return;
    }
    if (timers.has(customer) && previous?.role === "user") {
      record(log, customer, "merged", previous.ref, "quick_messages", { nextRef: ref });
    }
    schedule(customer);
  }

  // A photo, voice message, sticker…: left for a person, but it still counts as the customer writing.
  function customerActivity(customer, ref) {
    record(log, customer, "skip", ref, "non_text");
    noteCustomer(customer);
  }

  // Someone at SVD Pixel wrote to the customer by hand.
  function humanMessage(customer, text, ref) {
    record(log, customer, "manual_outbound", ref, wroteRecently(customer) ? "takeover" : "outreach");
    const convo = conversation(customer);
    convo.messages.push({ role: "human", content: text || "(sent an attachment)" });
    trim(convo);
    if (wroteRecently(customer)) pause(customer, "someone replied by hand");
    else if (settings.pauseAfterOutreach) pause(customer, "message sent by hand");
    else log.log(`[bot] ${customer}: message sent by hand before they wrote; the bot will answer their reply`);
  }

  // ---- Replying ----

  function schedule(customer) {
    clearTimeout(timers.get(customer));
    timers.set(customer, setTimeout(() => {
      timers.delete(customer);
      respond(customer);
    }, settings.debounceMs));
  }

  async function respond(customer) {
    if (busy.has(customer)) {
      rerun.add(customer);
      return;
    }
    busy.add(customer);
    let ref;
    try {
      const convo = conversation(customer);
      const answering = convo.messages.at(-1);
      if (answering?.role !== "user") return; // nothing new to answer
      ref = answering.ref;
      const blocked = !settings.enabled ? "disabled" : isPaused(customer) ? "paused" : !underDailyCap(customer) ? "daily_cap" : null;
      if (blocked) return record(log, customer, "skip", ref, blocked);

      const { text, handoff, skip, reason } = await generate(convo);
      if (isPaused(customer)) return record(log, customer, "skip", ref, "manual_takeover");
      // Never send a stale draft after a decline, even at the redraft limit.
      if (convo.messages.at(-1)?.declined) return record(log, customer, "skip", ref, "superseded_by_decline");
      if (convo.messages.at(-1) !== answering && (redrafts.get(customer) || 0) < MAX_REDRAFTS) {
        // They wrote again while it was being written: drop it, so that one reply answers everything.
        redrafts.set(customer, (redrafts.get(customer) || 0) + 1);
        rerun.add(customer);
        record(log, customer, "redraft", ref, "new_message");
        log.log(`[bot] ${customer}: they wrote again while the reply was being written; one reply will answer all of it`);
        return;
      }
      redrafts.delete(customer);
      if (reason === "refusal") log.warn(`[bot] ${customer}: Claude declined to answer; handing the chat over`);
      if (!text && !handoff) record(log, customer, "skip", ref, skip ? "model_skip" : "empty_response");
      if (skip && !handoff) log.log(`[bot] ${customer}: no reply needed`);

      if (text) {
        const sentRefs = await send(customer, text);
        record(log, customer, "bot_reply", ref, handoff ? "before_handoff" : "answer", { sentRefs });
        // Right after the message it answers. Messages that came while it was being sent (or after MAX_REDRAFTS
        // drops) come after it and get their own reply.
        const at = convo.messages.indexOf(answering);
        convo.messages.splice(at < 0 ? convo.messages.length : at + 1, 0, { role: "assistant", content: text });
        trim(convo);
        log.log(`[bot] ${customer}: replied${handoff ? " and handed over" : ""}`);
        if (countReply(customer) === settings.maxRepliesPerDay) {
          log.warn(`[bot] ${customer}: reached ${settings.maxRepliesPerDay} replies today; not replying until tomorrow`);
          await alert(customer, `The bot reached ${settings.maxRepliesPerDay} replies today with {who} and stopped answering them until tomorrow.`);
        }
      }
      if (handoff) {
        record(log, customer, "handoff", ref, reason);
        pause(customer, "handed over");
        const lastUser = [...convo.messages].reverse().find((m) => m.role === "user");
        await alert(customer,
          `{who} needs you.\n` +
          `Their last message: "${(lastUser?.content || "").slice(0, 300)}"\n` +
          `Reply in the Instagram app. The bot stays quiet in this chat for ${settings.humanPauseHours} h.`
        );
      }
    } catch (e) {
      record(log, customer, "error", ref, "reply_failed", { status: Number(e.status) || undefined });
      log.error(`[bot] ${customer}: could not reply`);
      await alert(customer, `The bot couldn't answer {who} (${e.message}). Reply in the Instagram app.`);
    } finally {
      busy.delete(customer);
      if (rerun.delete(customer)) schedule(customer);
    }
  }

  async function generate(convo) {
    const demo = demoReply(convo.messages);
    if (demo) return { text: demo, handoff: true, reason: "demo" };
    const { text, refused } = await ai(buildRequest(profile, convo.messages));
    if (refused) return { text: "", handoff: true, reason: "refusal" };
    const reply = parseReply(text);
    if (unsolicitedCall(reply.text, convo.messages, profile.bookingLink)) {
      return { text: "", handoff: true, reason: "unsolicited_call" };
    }
    return { ...reply, reason: "model_handoff" };
  }

  // ---- Bookkeeping ----

  function conversation(customer) {
    let convo = conversations.get(customer);
    if (!convo) conversations.set(customer, (convo = { messages: [] }));
    convo.lastActive = Date.now();
    return convo;
  }

  function trim(convo) {
    if (convo.messages.length > MAX_HISTORY) convo.messages.splice(0, convo.messages.length - MAX_HISTORY);
  }

  function noteCustomer(customer) {
    state.lastCustomerAt[customer] = Date.now();
    store.save();
  }

  function pause(customer, why) {
    state.paused[customer] = Date.now() + settings.humanPauseHours * HOUR;
    store.save();
    log.log(`[bot] ${customer}: bot paused in this chat for ${settings.humanPauseHours} h (${why})`);
  }

  const isPaused = (customer) => (state.paused[customer] || 0) > Date.now();
  const wroteRecently = (customer) => (state.lastCustomerAt[customer] || 0) > Date.now() - 7 * DAY;
  const today = () => new Date().toISOString().slice(0, 10);

  function underDailyCap(customer) {
    const r = replyCount.get(customer);
    return !r || r.day !== today() || r.n < settings.maxRepliesPerDay;
  }

  function countReply(customer) {
    const r = replyCount.get(customer);
    const n = r && r.day === today() ? r.n + 1 : 1;
    replyCount.set(customer, { day: today(), n });
    return n;
  }

  function sweep() {
    const now = Date.now();
    for (const [c, convo] of conversations) if (now - convo.lastActive > 3 * DAY) conversations.delete(c);
    for (const [c, until] of Object.entries(state.paused)) if (until < now) delete state.paused[c];
    for (const [c, at] of Object.entries(state.lastCustomerAt)) if (now - at > 7 * DAY) delete state.lastCustomerAt[c];
    for (const [c, r] of replyCount) if (r.day !== today()) replyCount.delete(c);
    for (const c of redrafts.keys()) if (!conversations.has(c)) redrafts.delete(c);
    store.save();
  }

  return { customerMessage, customerActivity, humanMessage, isPaused, pause };
}
