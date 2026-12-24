// Handle unambiguous demo requests locally. Leave mixed requests, bursts of
// messages and replies to unrelated questions to the model with the full chat.
const replies = {
  en: "Sure, give us a little time to prepare a demo for you and we'll send it here.",
  shop: "Sure, give us a little time to prepare a demo for your shop and we'll send it here.",
  ru: "Дайте нам немного времени, мы подготовим для вас демо и пришлём его сюда.",
  ka: "ცოტა დრო მოგვეცით, დემოს მოვამზადებთ და აქვე გამოგიგზავნით.",
};

function offeredDemo(message) {
  if (message?.role !== "human" && message?.role !== "assistant") return false;
  // A previous offer doesn't turn a later factual question into a demo offer.
  const last = message.content.toLowerCase().split(/[.!?\n]+/).map((s) => s.trim()).filter(Boolean).at(-1) || "";
  const show = /^(?:can i|can we|want me to|want us to|i (?:can|will)) show you /;
  if (show.test(last)) {
    const what = last.replace(show, "");
    return /^how (?:it|this|that|one) (?:would work|works)(?: for your [\w-]+)?$/.test(what)
      || /^(?:what it (?:might|would) look like|an example|a demo)$/.test(what);
  }
  return /^(?:would you (?:like|be interested in seeing)|want) (?:a(?: short)? demo|an example)$/.test(last)
    || /^(?:if you are interested|if interested),? i will show you what it might look like$/.test(last)
    || /^(?:показать вам|хотите (?:увидеть|посмотреть)) (?:демо|пример)(?: чат-бота| сайта)?$/.test(last)
    || /^(?:(?:ჩატბოტის )?დემო გაჩვენოთ|გაჩვენოთ (?:ჩატბოტის )?დემო)$/.test(last);
}

export function demoReply(history) {
  const current = history.at(-1);
  const previous = history.at(-2);
  if (current?.role !== "user" || previous?.role === "user") return null;
  const text = current.content.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}?]+/gu, " ").trim();
  if (/^(?:please )?(?:can i see|show me|send me) (?:a|the|your) (?:chatbot |website |site )?demo(?: please)?\??$/.test(text)) return replies.en;
  if (/^(?:хочу посмотреть|покажите|пришлите) демо(?: чат бота| сайта)?$/.test(text)) return replies.ru;
  if (/^(?:ჩატბოტის |საიტის )?დემო (?:მაჩვენეთ|გამომიგზავნეთ)$/.test(text)) return replies.ka;
  if (!offeredDemo(previous)) return null;
  if (/^(?:(?:yes|sure|yeah|yep|ok|okay)(?: please)?(?: show me)?|please do|show me|please send it)$/.test(text)) {
    return /\byour shop\b/i.test(previous.content) ? replies.shop : replies.en;
  }
  if (/^(?:да|конечно|давайте)(?: пожалуйста| покажите)?$/.test(text)) return replies.ru;
  if (/^(?:კი|დიახ|კარგი|ki|diakh)(?: მაჩვენეთ)?$/.test(text)) return replies.ka;
  return null;
}

// The model decides intent for mixed requests. Catch a scheduling invitation
// that slipped through even though the customer never brought up a call.
export function unsolicitedCall(text, history, bookingLink) {
  const invitation = (bookingLink && text.includes(bookingLink))
    || /\b(?:for|on|over|let['’]s|we can|can we|would you like|you can) (?:to )?(?:schedule |book |arrange |have )?a (?:quick |short |video |phone )*call\b/i.test(text)
    || /\b(?:can|could|shall) (?:we|i) call you\b|\b(?:good time|free|available) to (?:talk|call)\b/i.test(text)
    || /^(?:schedule|book|arrange) a (?:quick |short |video |phone )*call\b/i.test(text)
    || /созвониться|удобно (?:вам )?позвонить|для звонка|დაგირეკოთ|დაგირეკავთ|ზარისთვის/i.test(text);
  if (!invitation) return false;
  for (let i = history.length - 1; i >= 0 && history[i].role === "user"; i--) {
    if (/\b(?:call|phone|zoom|meet|meeting|video chat|ring me)\b|звон|телефон|ზარ|დარეკ|დამირეკ|დაგირეკ|damirek/i.test(history[i].content)) return false;
  }
  return true;
}
