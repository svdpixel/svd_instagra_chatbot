// Optional alerts to Nika's Telegram (hand-overs, errors, an expiring token).
// Off unless TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID are set.

export function createTelegram({ token, chatId, fetchImpl = globalThis.fetch, log = console }) {
  const enabled = Boolean(token && chatId);

  async function notify(text) {
    if (!enabled) return;
    try {
      const res = await fetchImpl(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: chatId, text }),
      });
      if (!res.ok) log.warn(`[telegram] alert failed (${res.status})`);
    } catch (e) {
      log.warn(`[telegram] alert failed: ${e.message}`);
    }
  }

  return { enabled, notify };
}
