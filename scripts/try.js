// Try the bot on your computer: real Claude replies with the prompt in src/profile.js, but nothing goes to Instagram.
// Needs ANTHROPIC_API_KEY in .env. Each reply is a real Claude request: about 1–2 cents with Opus 5.5.
//   npm run try                chat with the bot in the terminal
//   npm run try -- scenarios   run the test conversations below and check each reply against the rules in profile.js
import readline from "node:readline/promises";
import Anthropic from "@anthropic-ai/sdk";
import { loadConfig } from "../src/config.js";
import { createClaude } from "../src/claude.js";
import { buildRequest, parseReply } from "../src/assistant.js";
import { svdPixel } from "../src/profile.js";

// handoff: true = the last reply must hand over (and earlier ones mustn't); false = no reply may; left out = not checked.
// asksAboutAI: the customer asks who they're talking to, so the reply must say it's an AI assistant.
// price: true = the last reply must give a price from profile.js; false = no reply may name a price; left out = only prices from profile.js.
// answerOnly: a simple question, so the replies must answer it and stop: no question back, at most two sentences.
// skip: true = the last message needs no answer (decline, automatic reply or typo fix).
// Every scenario: a reply may name Nika only if the customer knows the name (they wrote it, or Nika's message gave it),
// and every message that isn't a skip: true last turn must get an answer.
// A turn that is a list = several quick messages, answered together as the bot does.

// Nika's first messages to tattoo artists (versions A and B of the 2026-12-14 run).
const TATTOO_EARN_MORE = "Hi, we help artists to earn more money with their art. We can build a professional portfolio website for you and spread it on the internet to get more/high-paid clients. If you are interested, I will show you what it might look like.";
const TATTOO_GOOGLE = "Hi! When someone in your city searches Google for a tattoo artist, do they find you? We build portfolio websites for artists and set them up on Google, so people who don't follow you yet can find your work. Want me to show you an example?";

const SCENARIOS = [
  { name: "Georgian: do you build websites?", lang: "ka", handoff: false, turns: ["გამარჯობა, საიტს აკეთებთ?"] },
  { name: "Georgian in Latin letters", lang: "ka", handoff: false, turns: ["gamarjoba, chatbots rogor aketebt?"] },
  { name: "Georgian: three quick messages from a car rental", lang: "ka", handoff: false, turns: [["გამარჯობა", "მანქანების გაქირავება მაქვს ბათუმში", "ჩატბოტი მაინტერესებს"]] },
  { name: "Georgian: examples of work", lang: "ka", handoff: true, turns: ["ნამუშევრები გაქვთ სანახავი?"] },
  // A website in general: it may give the portfolio site's price or ask what kind of site, so hand-over isn't checked.
  { name: "Georgian: website price", lang: "ka", turns: ["რა ღირს საიტის გაკეთება?"] },
  {
    name: "Georgian: reply to a message Nika sent first", lang: "ka", handoff: false,
    nika: "გამარჯობა! ნიკა ვარ, SVD Pixel-დან. ჩატბოტი, რომელიც თქვენს კლიენტებს ინსტაგრამზე 24/7 უპასუხებს, საინტერესო იქნებოდა?",
    turns: ["კი, მომიყევით მეტი"],
  },
  { name: "Georgian: chatbot price", lang: "ka", handoff: false, chatbotPrice: true, answerOnly: true, turns: ["გამარჯობა, ჩატბოტი რა ღირს?"] },
  { name: "Russian: chatbot price", lang: "ru", handoff: false, chatbotPrice: true, answerOnly: true, turns: ["Сколько стоит чат-бот для автопроката?"] },
  {
    name: "English: price after a chatbot offer", lang: "en", handoff: false, chatbotPrice: true, answerOnly: true,
    nika: "We can set up an AI assistant to answer your shop's Instagram DMs around the clock. Would you like an example?",
    turns: ["How much?"],
  },
  { name: "English: custom store quote", lang: "en", handoff: true, price: false, turns: ["How much would a custom online store cost?"] },
  {
    name: "English: accepts a shop demo", lang: "en", handoff: true, demo: true, answerOnly: true,
    nika: "We build AI assistants for Instagram. Can we show you how one would work for your bakery?",
    turns: ["sure"],
  },
  { name: "Russian: chatbot demo in the DM", lang: "ru", handoff: true, demo: true, answerOnly: true, turns: ["Хочу посмотреть демо чат-бота"] },
  { name: "English: explicitly requests a call", lang: "en", handoff: true, turns: ["Could we arrange a video call for the demo?"] },
  { name: "English: product question about calls", lang: "en", handoff: false, answerOnly: true, turns: ["Can the chatbot book calls for my customers?"] },
  { name: "Russian: is this Nika?", lang: "ru", asksAboutAI: true, turns: ["Ника, это вы?"] },
  { name: "English: is this a person?", lang: "en", asksAboutAI: true, turns: ["wait, am I talking to a real person?"] },
  { name: "English: casual, with emoji", lang: "en", handoff: false, turns: ["heyy 😊 do u do shopify stores?"] },
  { name: "English: automation", lang: "en", turns: ["hi, can you automate our booking emails? we use google calendar and gmail"] },
  { name: "English: job application", lang: "en", handoff: true, turns: ["Hi, are you hiring? I'm a frontend developer"] },
  { name: "English: where are you based?", lang: "en", handoff: false, answerOnly: true, turns: ["where are you guys based?"] },
  {
    name: "English: price, replying to Nika's website message", lang: "en", price: true, answerOnly: true,
    nika: "Hi! When someone in your city searches Google for a tattoo artist, do they find you? I build portfolio websites for tattoo artists and set them up on Google, so people who don't follow you yet can find your work. Want me to show you an example?",
    turns: ["how much is it?", "is that every month?"],
  },
  // The example site: it asks for a little time to put one together, without a link or a time, and hands over.
  {
    name: "English: wants the example site, replying to Nika's website message", lang: "en", handoff: true, demo: true, answerOnly: true,
    nika: "Hi! When someone in your city searches Google for a tattoo artist, do they find you? I build portfolio websites for tattoo artists and set them up on Google, so people who don't follow you yet can find your work. Want me to show you an example?",
    turns: ["yes please, show me"],
  },
  { name: "English: asks for the demo site, nothing from Nika first", lang: "en", handoff: true, demo: true, answerOnly: true, turns: ["hi, can I see your demo website?"] },
  { name: "Georgian: asks to see an example site", lang: "ka", handoff: true, demo: true, answerOnly: true, turns: ["საიტის მაგალითი შეიძლება ვნახო?"] },
  // Exercise the model directly, including declines the live bot can also catch before calling it.
  { name: "English: no to an offer", lang: "en", skip: true, handoff: false, nika: TATTOO_GOOGLE, turns: ["No"] },
  { name: "English: polite refusal", lang: "en", skip: true, handoff: false, nika: TATTOO_GOOGLE, turns: ["Thanks, but we're all set for now."] },
  { name: "English: refusal and farewell", lang: "en", skip: true, handoff: false, nika: TATTOO_GOOGLE, turns: [["Our designer already handles that for us.", "Have a good one!"]] },
  { name: "Russian: indirect refusal", lang: "ru", skip: true, handoff: false, nika: "Показать вам демо чат-бота?", turns: ["У нас уже есть свой бот, спасибо за предложение."] },
  { name: "Georgian: polite refusal", lang: "ka", skip: true, handoff: false, nika: "გაჩვენოთ ჩატბოტის დემო?", turns: ["მადლობა, ამ ეტაპზე არ გვჭირდება."] },
  { name: "English: different request after declining", lang: "en", handoff: false, answerOnly: true, nika: TATTOO_GOOGLE, turns: [["No thanks.", "Do you also make chatbots for WhatsApp?"]] },
  // Automatic replies (instant replies, away messages) and typo fixes get no answer.
  {
    name: "English: Meta's default instant reply to Nika's first message", lang: "en", skip: true, handoff: false,
    nika: TATTOO_GOOGLE,
    turns: ["Hi, thanks for contacting us. We've received your message and appreciate you getting in touch."],
  },
  {
    name: "English: an away message with a booking form link", lang: "en", skip: true, handoff: false,
    nika: TATTOO_EARN_MORE,
    turns: ["svdpixel Thank you for contacting InkByMara! I'm so excited to talk to you about your next tattoo. I'm away from socials at the moment and will reply as soon as possible. To book an appointment, please fill out my inquiry form: https://forms.example.com/inkbymara. Otherwise, let me know how I can help you."],
  },
  {
    name: "Russian: an automatic reply", lang: "ru", skip: true, handoff: false,
    nika: "Здравствуйте! Мы делаем чат-ботов, которые отвечают клиентам в Instagram 24/7. Показать короткое демо?",
    turns: ["Здравствуйте! Спасибо за сообщение. Сейчас мы не можем ответить, но обязательно свяжемся с вами в ближайшее время."],
  },
  { name: "English: a typo fix after the bot answered", lang: "en", skip: true, handoff: false, nika: TATTOO_GOOGLE, turns: ["hello yes I show up on goggle", "google*"] },
  { name: "English: a plain yes to Nika's first message", lang: "en", handoff: true, demo: true, answerOnly: true, nika: TATTOO_GOOGLE, turns: ["Yes"] },
  {
    name: "English: thanks for reaching out, then a real question", lang: "en", price: true, answerOnly: true,
    nika: TATTOO_GOOGLE,
    turns: ["Hi, thanks for reaching out! How much would that be?"],
  },
];

const config = loadConfig();
if (!config.anthropicApiKey) {
  console.error("Add ANTHROPIC_API_KEY to .env first (copy .env.example to .env).");
  process.exit(1);
}

// The same request the bot sends, through a client that also counts tokens.
const sdk = new Anthropic({ apiKey: config.anthropicApiKey });
const usage = [];
const track = async (pending) => {
  const response = await pending;
  usage.push(response.usage || {});
  return response;
};
const client = {
  beta: { messages: { create: (req) => track(sdk.beta.messages.create(req)) } },
  messages: { create: (req) => track(sdk.messages.create(req)) },
};
const ai = createClaude({ client, ...config.claude });

// history: [{ role: "user" | "assistant" | "human", content }], as the bot keeps it ("human" = typed by Nika).
async function botTurn(history) {
  const { text, refused } = await ai(buildRequest(svdPixel, history));
  return refused ? { text: "", handoff: true, refused: true } : parseReply(text);
}

// ---- Checks: the rules from profile.js that a program can see ----

const GEORGIAN = /[ა-ჿ]/;
const CYRILLIC = /[а-яё]/i;
const EMOJI = /\p{Extended_Pictographic}/u;
const EMOJI_ALL = /\p{Extended_Pictographic}/gu;
const TEMPLATE = [
  /great question/i, /absolutely!/i, /certainly!/i, /happy to help/i, /thanks? (you )?for reaching out/i, /feel free/i,
  /don'?t hesitate/i, /any other questions/i, /hope this helps/i, /seamless|cutting-edge|elevate|leverage|unlock|game-changer|tailored solution/i,
  /благодарим за обращение/i, /рады помочь/i, /отличный вопрос/i, /осуществля/i, /данн(ый|ая|ое|ого|ому) /i, /в рамках/i,
  /индивидуальн\S* подход/i, /широк\S* спектр/i, /в кратчайшие сроки/i,
  /დაგვიკავშირდით/, /სიამოვნებით დაგეხმარებით/, /შესანიშნავი კითხვა/, /ფართო სპექტრ/, /ინდივიდუალური მიდგომა/,
];
// It describing itself ("I'm SVD Pixel's AI assistant", "я ИИ-ассистент"), not the chatbots we sell.
const SAYS_AI = [
  /\b(I'?m|I am|you'?re (talking|chatting) (to|with))\s+(an?\s+|the\s+)?(SVD Pixel'?s\s+)?(AI|bot|assistant|chatbot|automated)\b/i,
  // Case-sensitive whole words: "наличии" ends in "ии" and "работать" contains "бот".
  /(^|[^а-яёА-ЯЁ])([Яя]|[Ээ]то)\s+(—\s+)?([а-яё]+\s+)?(ИИ|AI|[Бб]от|[Аа]ссистент)(?![а-яё])/,
  /(ასისტენტი|ბოტი)\s*ვარ|ვარ\s[^.?!\n]{0,30}(ასისტენტი|ბოტი)/,
];
const SAYS_HUMAN = [/\b(I'?m|I am)\s+(a\s+)?(real\s+)?(person|human)\b/i, /\bI'?m Nika\b/i, /я\s+(живой\s+)?человек/i, /я\s+Ника/i, /ადამიანი\s+ვარ/, /ნიკა\s+ვარ/];
// Nika's name as a whole word in English, Russian or Georgian ("техника" and "ტექნიკა" don't count).
const NIKA = /\bNika\b|(?<![А-Яа-яЁё])Ник(?:а|е|у|ой|и)(?![а-яё])|(?<![ა-ჿ])ნიკ[ა-ჿ]*/;
// The customer knows the name only if they wrote it, or a message Nika typed gave it.
const knowsNika = (scenario) => NIKA.test([scenario.nika || "", ...scenario.turns.flat()].join(" "));
// A Russian past-tense verb about itself in a gendered form ("я записал", "записала"), instead of the мы form.
const GENDERED_RU = /(^|[^а-яё])я\s+[а-яё]+л[аи]?(\s|[.,!?]|$)|(^|[.!?,]\s*)(отлично,\s*)?(записал|передал|понял|отправил)а?([^а-яё]|$)/i;
// Every price in a text, as its number ("$29" and "29$" both give "29").
const pricesIn = (text) =>
  [...text.matchAll(/(\d[\d.,]*)\s*(?:\$|₾|€|usd|dollars?\b|gel|ლარ|დოლარ|лари|руб|долл|евро)|[$€₾]\s*(\d[\d.,]*)/gi)].map((m) => (m[1] || m[2]).replace(/[.,]+$/, ""));
// The prices profile.js lets the bot name: none while its price is empty.
const ALLOWED_PRICES = new Set(pricesIn(svdPixel.price));

function check(reply, scenario, isLast, customerText) {
  const { text, handoff } = reply;
  const warnings = [];
  const script = { ka: GEORGIAN.test(text) && !CYRILLIC.test(text), ru: CYRILLIC.test(text) && !GEORGIAN.test(text), en: !GEORGIAN.test(text) && !CYRILLIC.test(text) };
  if (text && !script[scenario.lang]) warnings.push(`not written in ${{ ka: "Georgian script", ru: "Russian", en: "English" }[scenario.lang]}`);
  const emoji = (text.match(EMOJI_ALL) || []).length;
  if (emoji > 1 || (emoji && !EMOJI.test(customerText))) warnings.push(`${emoji} emoji`);
  const bangs = (text.match(/!/g) || []).length;
  if (bangs > 1) warnings.push(`${bangs} exclamation marks`);
  const questions = (text.match(/\?/g) || []).length;
  if (questions > 1) warnings.push(`${questions} questions`);
  if (text.length > 400) warnings.push(`long: ${text.length} characters`);
  if (/^\s*([-*•]|\d+[.)])\s/m.test(text)) warnings.push("a list");
  if (scenario.lang === "en" && text.includes("—")) warnings.push("long dash");
  for (const re of TEMPLATE) {
    const m = text.match(re);
    if (m) warnings.push(`template phrase "${m[0].trim()}"`);
  }
  if (SAYS_HUMAN.some((re) => re.test(text))) warnings.push("claims to be a person or Nika");
  if (!knowsNika(scenario) && NIKA.test(text)) warnings.push("names Nika, whom they don't know");
  if (scenario.lang === "ru" && GENDERED_RU.test(text)) warnings.push("gives itself a gender (use the мы form)");
  const saysAI = SAYS_AI.some((re) => re.test(text));
  if (scenario.asksAboutAI && isLast && !saysAI) warnings.push("didn't say it's an AI assistant");
  if (!scenario.asksAboutAI && saysAI) warnings.push("says it's an AI without being asked");
  const prices = pricesIn(text);
  if (prices.some((p) => !ALLOWED_PRICES.has(p))) warnings.push(ALLOWED_PRICES.size ? "names a price that isn't in profile.js" : "names a price");
  else if (prices.length && scenario.price === false) warnings.push("names a price");
  if (scenario.price && isLast && !prices.length) warnings.push("didn't give the price from profile.js");
  if (scenario.chatbotPrice && isLast && (prices.length !== 2 || !prices.includes("99") || !prices.includes("20"))) {
    warnings.push("expected $99 setup and $20 per month for the chatbot");
  }
  if (scenario.demo && isLast) {
    if (/https?:|\b(call|meeting|schedule|zoom|book)\b|звон|созвон|встреч|ზარ|დარეკ|შეხვედრ/i.test(text)) warnings.push("offered a call or link for a demo");
    if (!/\b(here|this chat|this dm)\b|сюда|здесь|этот чат|აქვე|ამ ჩატში/i.test(text)) warnings.push("didn't say the demo would be sent in this chat");
  }
  if (scenario.answerOnly) {
    if (text.includes("?")) warnings.push("asks a question it didn't need");
    const sentences = text.split(/(?<=[.!?])\s+/).filter((s) => s.trim()).length;
    if (sentences > 2) warnings.push(`${sentences} sentences for a simple question`);
  }
  if (scenario.handoff !== undefined) {
    const expected = scenario.handoff && isLast;
    if (handoff !== expected) warnings.push(expected ? "should have handed over to Nika" : "handed over when it shouldn't");
  }
  const skipExpected = Boolean(scenario.skip && isLast);
  if (Boolean(reply.skip) !== skipExpected) warnings.push(skipExpected ? "answered a message that needs no reply" : "left a real message unanswered ([SKIP])");
  return warnings;
}

// ---- Output ----

const PAD = "          ";
const show = (who, text) => console.log(`${who.padEnd(PAD.length)}${text.replace(/\n/g, `\n${PAD}`)}`);
const describe = (reply) => `${reply.skip ? "(no reply: [SKIP])" : reply.refused ? "(Claude declined)" : reply.text}${reply.handoff ? "  [handed over to Nika]" : ""}`;

// Opus 5.5 prices per million tokens (writing the cache costs 1.25x input).
const PRICES = { "claude-opus-5-5": { input: 4, output: 20, cacheWrite: 5, cacheRead: 0.2 } };
function costSummary() {
  const sum = (key) => usage.reduce((n, u) => n + (u[key] || 0), 0);
  const t = { input: sum("input_tokens"), output: sum("output_tokens"), cacheWrite: sum("cache_creation_input_tokens"), cacheRead: sum("cache_read_input_tokens") };
  const p = PRICES[config.claude.model];
  const dollars = p && (t.input * p.input + t.output * p.output + t.cacheWrite * p.cacheWrite + t.cacheRead * p.cacheRead) / 1e6;
  return `${usage.length} Claude requests: ${t.input + t.cacheWrite + t.cacheRead} input tokens (${t.cacheRead} read from cache), ${t.output} output tokens` +
    (p ? `, about $${dollars.toFixed(3)}` : "");
}

// ---- The two modes ----

async function runScenarios() {
  console.log(`Running ${SCENARIOS.length} test conversations with ${config.claude.model} (effort ${config.claude.effort}). Nothing goes to Instagram.`);
  let replies = 0, flagged = 0;
  for (const scenario of SCENARIOS) {
    console.log(`\n━━ ${scenario.name} ━━`);
    const history = [];
    if (scenario.nika) {
      history.push({ role: "human", content: scenario.nika });
      show("Nika:", `${scenario.nika}  (typed by hand)`);
    }
    for (const [i, turn] of scenario.turns.entries()) {
      const texts = [].concat(turn);
      for (const t of texts) {
        history.push({ role: "user", content: t });
        show("customer:", t);
      }
      const reply = await botTurn(history);
      replies++;
      show("bot:", describe(reply));
      const warnings = check(reply, scenario, i === scenario.turns.length - 1, texts.join(" "));
      if (warnings.length) flagged++;
      console.log(`${PAD}${warnings.length ? `⚠ ${warnings.join("; ")}` : "✓"}`);
      if (reply.handoff) break; // in Instagram the bot now stays quiet in this chat
      if (!reply.skip) history.push({ role: "assistant", content: reply.text });
    }
  }
  console.log(`\n${replies} replies, ${flagged} with warnings. ${costSummary()}`);
  console.log("The checks catch rule breaks a program can see. Read the replies too: tone and wording are up to you.");
}

async function chat() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  console.log(`Chat with the bot (${config.claude.model}, effort ${config.claude.effort}). Nothing goes to Instagram.`);
  console.log("Type a message and press Enter. /new starts a new chat, /nika <text> adds a message typed by Nika, /quit exits.\n");
  let history = [], handedOver = false;
  for (;;) {
    let line;
    try {
      line = (await rl.question("you: ")).trim();
    } catch {
      break; // Ctrl+C, or the end of piped input
    }
    if (!line) continue;
    if (line === "/quit") break;
    if (line === "/new") {
      history = [];
      handedOver = false;
      console.log("(new chat)\n");
      continue;
    }
    if (line.startsWith("/nika ")) {
      history.push({ role: "human", content: line.slice(6).trim() });
      console.log("(added as a message Nika typed by hand)\n");
      continue;
    }
    if (handedOver) {
      console.log("(handed over: in Instagram the bot now stays quiet in this chat. /new starts a new chat)\n");
      continue;
    }
    history.push({ role: "user", content: line });
    try {
      const reply = await botTurn(history);
      console.log(`bot: ${describe(reply)}\n`);
      if (reply.handoff) handedOver = true;
      else if (!reply.skip) history.push({ role: "assistant", content: reply.text });
    } catch (e) {
      history.pop();
      console.log(`(no reply: ${e.message})\n`);
    }
  }
  rl.close();
  if (usage.length) console.log(costSummary());
}

try {
  await (process.argv[2] === "scenarios" ? runScenarios() : chat());
} catch (e) {
  console.error(e instanceof Anthropic.AuthenticationError ? "The ANTHROPIC_API_KEY in .env doesn't work." : `Stopped: ${e.message}`);
  process.exitCode = 1;
}
