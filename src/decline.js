// A refusal is a real customer response for outreach tracking. Keep this separate
// from the automatic receipts shared with the leads dashboard.
const refusals = [
  /^(?:not now|not for (?:me|us)|no need|no interest|maybe (?:later|another time)|(?:i|we)(?:'ll| will) pass)$/,
  /^(?:(?:i'm|i am|we're|we are) )?(?:all set|not interested(?: in (?:this|that|it|a demo))?)$/,
  /^(?:(?:i'm|i am|we're|we are) )?not looking for (?:an? )?(?:ai assistant |chatbot |website )?demos?$/,
  /^(?:(?:i'm|i am|we're|we are) )?not looking for (?:an? )?(?:chatbots?|websites?|sites?|ai assistants?)$/,
  /^(?:i'm|i am|we're|we are) solid$/,
  /^(?:(?:i|we) )?(?:don't|do not) (?:need|want) (?:it|this|that|one|a demo|a website|a chatbot)$/,
  /^(?:please )?(?:stop (?:messaging|contacting|writing to) (?:me|us)|(?:do not|don't) (?:message|contact) (?:me|us)(?: again)?|remove me from your list|unsubscribe)$/,
  /^(?:(?:мне|нам|меня|нас) )?(?:это )?(?:пока |сейчас )?(?:не ?интересно|не интересует|не нужно|не надо|не ?актуально)$/,
  /^(?:ჯერ |ახლა |ამ ეტაპზე )?არ (?:მაინტერესებს|გვაინტერესებს|მჭირდება|გვჭირდება|მინდა|გვინდა)$/,
  /^ar (?:mainteresebs|gvainteresebs|mchirdeba|gvchirdeba|minda|gvinda)$/,
];

const closing = /^(?:ok(?:ay)?|thanks?(?: a lot)?|thank you|you too|take care|(?:good)?bye(?: for now)?|good night|have a (?:nice|good|great) (?:day|evening)|спасибо|до свидания|хорошего дня|გმადლობთ|მადლობა|ნახვამდის|madloba)$/;

export function declineReason(text, previous) {
  const normalized = text.normalize("NFKC").toLowerCase().replace(/[’‘]/g, "'")
    .replace(/[^\p{L}\p{N}'?]+/gu, " ").trim();
  // Only match whole replies. The model handles mixed requests, indirect declines
  // and a bare "no" that could answer a factual question.
  if (normalized.includes("?")) return null;
  const core = normalized
    .replace(/^(?:hi|hey|hello|здравствуйте|გამარჯობა) /, "")
    .replace(/^(?:(?:thanks|thank you)(?: for (?:reaching out|the offer))?|i appreciate the offer|спасибо|მადლობა|გმადლობთ|madloba) (?:but |но |მაგრამ )?/, "")
    .replace(/ (?:thanks|thank you|thx|ty|спасибо|მადლობა|გმადლობთ|madloba)(?: for (?:reaching out|the offer))?$/, "")
    .replace(/ (?:right now|at the moment|for now|at this time)$/, "");
  if (previous?.declined && (!normalized || closing.test(core))) return "after_decline";
  if (/^(?:no|nope|nah|нет|არა|ara)$/.test(core)) {
    if (core === normalized && (previous?.role === "assistant" || previous?.role === "human")) {
      const offer = /would you like|want (?:me|us) to|interested in|показать|хотите|გაჩვენოთ|გსურთ/i;
      if (!offer.test(previous.content)) return null;
    }
    return "decline";
  }
  return refusals.some((pattern) => pattern.test(core)) ? "decline" : null;
}
