// Starts the server. Railway runs "npm start"; locally: npm run dev (reads .env).
import Anthropic from "@anthropic-ai/sdk";
import { loadConfig } from "./config.js";
import { createApp } from "./app.js";
import { createClaude } from "./claude.js";
import { previewRouter } from "./preview.js";

const config = loadConfig();
// Without a key the server still starts, so the webhook can be set up; replies fail until the key is set.
const client = new Anthropic({ apiKey: config.anthropicApiKey || "not-set" });
const ai = createClaude({ client, ...config.claude });
const { app, start } = createApp({ config, ai });
app.use("/demo/chat", previewRouter({
  client: config.anthropicApiKey ? client : null,
  dailyLimit: Number(process.env.DEMO_DAILY_LIMIT ?? 60),
}));

app.listen(config.port, "0.0.0.0", () => {
  console.log(`[bot] listening on port ${config.port}`);
  start().catch((e) => console.error(`[bot] startup check failed: ${e.message}`));
});
