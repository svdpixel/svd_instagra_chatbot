// Optional local demo. Runs without starting the Instagram assistant or webhook.
import path from "node:path";
import express from "express";
import Anthropic from "@anthropic-ai/sdk";
import { previewRouter } from "../src/preview.js";

const app = express();
const port = 43857;
const origin = "http://127.0.0.1:" + port;
const root = path.resolve(process.argv[2] ?? "../../chat-demo");
const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
app.disable("x-powered-by");
app.use(
  "/demo/chat",
  previewRouter({ client, origin, dailyLimit: Number(process.env.DEMO_DAILY_LIMIT ?? 60) }),
);
for (const file of ["index.html", "style.css", "app.js", "session.js", "catalog.js", "chat.js", "dm.js"]) {
  app.get(file === "index.html" ? ["/", "/index.html"] : "/" + file, (req, res) =>
    res.sendFile(file, { root, cacheControl: false }),
  );
}
app.listen(port, "127.0.0.1", () => console.log("Local demo ready at " + origin + "/"));
