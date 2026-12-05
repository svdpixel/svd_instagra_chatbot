// Writes the assistant's replies with Claude (Anthropic Messages API, @anthropic-ai/sdk).
// - The fixed instructions are cached between requests; the per-chat notes come after them.
// - Effort "low" keeps chat replies quick; thinking can't be turned off on current models.
// - On models that support it, a refused message is re-run on a fallback model by the API ("fallbacks").

const FALLBACK_MODELS = new Set(["claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5", "claude-fable-5-1", "claude-fable-5-2"]);

export function createClaude({ client, model, effort }) {
  const useFallbacks = FALLBACK_MODELS.has(model);

  // Returns { text, refused }. API errors are thrown; the SDK already retries rate limits and server errors twice.
  return async function reply({ system, notes, messages }) {
    const request = {
      model,
      max_tokens: 16000, // a ceiling, not a target: the instructions keep replies to 1–3 sentences
      system: [
        { type: "text", text: system, cache_control: { type: "ephemeral" } },
        ...(notes ? [{ type: "text", text: notes }] : []),
      ],
      messages,
      output_config: { effort },
    };
    const response = useFallbacks
      ? await client.beta.messages.create({ ...request, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" })
      : await client.messages.create(request);

    if (response.stop_reason === "refusal") return { text: "", refused: true };
    const text = response.content
      .filter((block) => block.type === "text")
      .map((block) => block.text)
      .join("")
      .trim();
    return { text, refused: false };
  };
}
