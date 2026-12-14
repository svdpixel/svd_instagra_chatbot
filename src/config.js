// All settings come from environment variables: Railway → Variables, or a local .env file (npm run dev).
// .env.example lists them all.

const EFFORTS = ["low", "medium", "high", "xhigh", "max"];

const number = (value, fallback) =>
  value !== undefined && value !== "" && Number.isFinite(Number(value)) ? Number(value) : fallback;

export function loadConfig(env = process.env) {
  return {
    port: number(env.PORT, 3000),
    anthropicApiKey: env.ANTHROPIC_API_KEY || "",
    // BOT_ names on purpose: Claude Code sets its own CLAUDE_* variables, which a local run would pick up.
    claude: {
      model: env.BOT_MODEL || "claude-opus-5-5",
      effort: EFFORTS.includes(env.BOT_EFFORT) ? env.BOT_EFFORT : "low",
    },
    meta: {
      appId: env.META_APP_ID || "",
      appSecret: env.META_APP_SECRET || "",
      accessToken: env.IG_ACCESS_TOKEN || "",
      verifyToken: env.IG_VERIFY_TOKEN || "",
      accountId: env.IG_ACCOUNT_ID || "",
      graphVersion: env.META_GRAPH_VERSION || "v27.0",
    },
    bot: {
      enabled: env.BOT_ENABLED !== "false",
      humanPauseHours: number(env.HUMAN_PAUSE_HOURS, 12),
      maxRepliesPerDay: number(env.MAX_REPLIES_PER_DAY, 40),
      pauseAfterOutreach: env.PAUSE_AFTER_OUTREACH === "true",
      debounceMs: number(env.DEBOUNCE_MS, 4000),
    },
    dataDir: env.DATA_DIR || "",
    telegram: { token: env.TELEGRAM_BOT_TOKEN || "", chatId: env.TELEGRAM_CHAT_ID || "" },
    contactEmail: env.CONTACT_EMAIL || "",
    // The commit Railway deployed (Railway sets RAILWAY_GIT_COMMIT_SHA), shown on the home page.
    version: (env.RAILWAY_GIT_COMMIT_SHA || "").slice(0, 7),
  };
}
