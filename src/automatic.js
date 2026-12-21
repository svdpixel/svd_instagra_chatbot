// Shared with the Instagram outreach sync. Time alone never proves a reply was automated.
// Keep these reasons stable so the decision log can be searched by rule.
const rules = [
  ["receipt_en", /(?:thanks|thank you) for (?:contacting|messaging|reaching out to|getting in touch with) .{0,100}?(?:we|i)(?:'ve| have)? (?:received|got) your (?:message|inquiry|enquiry|dm)\b/],
  ["receipt_en", /(?:we|i)(?:'ve| have)? received your (?:message|inquiry|enquiry|dm)\b.{0,110}(?:appreciate you getting in touch|(?:respond|reply|get back to you) (?:soon|shortly|as soon as|within))/],
  ["away_en", /(?:i'm|i am|we're|we are) (?:currently )?(?:away|out of (?:the )?office|unavailable|offline|closed)\b.{0,140}(?:(?:respond|reply|get back to you|be in touch) (?:to your message )?(?:soon|shortly|when|as soon as|within|once|during|asap)|business hours)/],
  ["away_en", /(?:thanks|thank you) for (?:your message|contacting|messaging|reaching out).{0,170}(?:we|i|our team)(?:'ll| will) (?:get back to you|respond|reply|be in touch) (?:to your message )?(?:soon|shortly|as soon as|within|during|asap)/],
  ["away_en", /(?:thanks|thank you) for (?:your message|contacting|messaging|reaching out).{0,115}(?:i'm|i am|we're|we are) (?:currently )?(?:away|out of (?:the )?office|unavailable|offline|closed)\b/],
  ["receipt_ru", /(?:спасибо|благодарим),? (?:за (?:ваше )?(?:обращение|сообщение)|что (?:написали|обратились)).{0,180}(?:сообщение получено|мы получили|ответим|свяжемся с вами|в ближайшее время)/],
  ["receipt_ka", /(?:მადლობა|გმადლობთ).{0,100}(?:მოგვწერეთ|დაგვიკავშირდით|შეტყობინებისთვის|მომართვისთვის).{0,180}(?:გიპასუხებთ|დაგიკავშირდებით|მივიღეთ|მიღებულია)/],
  ["explicit_auto", /^(?:auto(?:matic|mated)?[ -]?(?:reply|response|message)|out of office|автоответ(?:чик)?|автоматическое сообщение|ავტომატური პასუხი)(?:$|[.!:\s-])/],
];

function normalize(value) {
  return String(value || "").normalize("NFKC").toLowerCase().replace(/[‘’]/g, "'")
    .replace(/[\u200b-\u200d\ufeff]/g, "").replace(/https?:\/\/\S+/g, " ").replace(/\s+/g, " ").trim();
}

export function automaticReason(value) {
  const text = normalize(value);
  // A person can quote a receipt or add a real question. Leave mixed messages to the assistant.
  const withoutGreeting = text.replace(/how (?:can|may) (?:i|we) (?:help|assist) you( today)?\?/g, "");
  if (/\?|(?:^|\W)(?:how much|i'm interested|i am interested|show me|no thanks|not interested|your offer|send (?:me |us )?(?:the |a )?(?:demo|example|link))\b|сколько стоит|რა ღირს/.test(withoutGreeting)) return null;
  return rules.find(([, pattern]) => pattern.test(text))?.[0] || null;
}

// The dashboard has no model to review ambiguous receipts. Flag them for a human
// rather than silently treating them as conversions. Do not suppress them in live DMs.
export function needsReview(value) {
  const text = normalize(value);
  return !text || /(?:thanks|thank you) for (?:contacting|messaging)|received your (?:message|inquiry)|away (?:from|right now)|out of (?:the )?office|automated (?:reply|message)|автоответ|сообщение получено|ავტომატური პასუხი/.test(text)
    || /^(hi[!,. ]+)?(thanks|thank you) for (your message|reaching out|getting in touch)[!. ]*$/.test(text);
}
