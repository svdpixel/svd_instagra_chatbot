# SVD Pixel Instagram assistant

An AI assistant (Claude) that answers DMs to SVD Pixel's own Instagram account. SVD Pixel is Nika's digital agency in Tbilisi, Georgia, which sells this kind of assistant to small businesses. Setup steps for Nika are in README.md.

## Layout

- `src/assistant.js`: the brain, independent of the channel (history, waiting for quick messages, messages it leaves unanswered with [SKIP], hand-over, pauses, daily cap, alerts)
- `src/instagram.js`: Meta's Instagram API with Unified Login (graph.facebook.com): webhook, signature check, echoes, sending, account discovery
- `src/claude.js`: the Claude request (Anthropic SDK)
- `src/profile.js`: what the assistant knows about SVD Pixel and how it talks
- `src/app.js` wires these together; `src/server.js` starts it; `src/privacy.js` is the privacy page Meta requires
- `test/bot.test.js`: run `npm test` after every change (fake Claude and fake Meta API, no network)

Later, clients will go through SendPulse: add a SendPulse channel next to `instagram.js` that reuses `assistant.js`.

## Rules

- Only Meta's official APIs. No unofficial Instagram libraries, scraping or browser automation. The bot only replies to people who wrote first; it never starts a conversation.
- Never invent facts in `src/profile.js` or in replies: no prices, clients, results or reviews that Nika hasn't given. The price stays empty until Nika sets it.
- Secrets live only in environment variables (Railway Variables, or `.env`, which is git-ignored). Never print or commit them. Keep the bot's own settings off the `CLAUDE_*` names, which Claude Code sets for its own use.
- Don't change the privacy page's claims without changing the code they describe (what is stored, for how long, who processes it).
