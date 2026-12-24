# SVD Pixel Instagram assistant

An AI assistant that answers DMs to SVD Pixel's Instagram 24/7 in Georgian, Russian and English. Claude writes the replies. It quotes the chatbot and portfolio website prices. It hands demos, custom quotes and unknown details over to you.

It uses only Meta's official Instagram API (the "Unified Login" setup that new Meta apps get), so it can only reply to people who wrote first, within 24 hours. It never starts a conversation.

## What you need

- SVD Pixel's Instagram as a professional account (Business or Creator)
- A Meta developer account (developers.facebook.com) and a business portfolio (business.facebook.com). Both are free, and your own account doesn't need business verification.
- An Anthropic API key from console.anthropic.com
- Your Railway account
- Optional: a Telegram bot for alerts (see the end)

Below, **YOUR-DOMAIN** means the address Railway gives the bot in step 1.

## 1. Put the code on GitHub and Railway

1. Create a new **private** GitHub repository and push this folder. `.gitignore` keeps `node_modules` and `.env` out.

   ```
   git init
   git add .
   git commit -m "Instagram assistant"
   git branch -M main
   git remote add origin https://github.com/<your-github-name>/<repo-name>.git
   git push -u origin main
   ```

2. Railway → **New Project** → **Deploy from GitHub repo** → pick the repository. Railway runs `npm start`.
3. Service → **Settings** → **Networking** → **Generate Domain**. Copy the address; that's YOUR-DOMAIN.
4. **Variables**: add
   - `ANTHROPIC_API_KEY`: your Anthropic key
   - `IG_VERIFY_TOKEN`: any long random string you make up
   - `CONTACT_EMAIL`: the email to show on the privacy page (optional)
5. Attach a **Volume** to the service, mounted at `/data`, and add the variable `DATA_DIR=/data`. It keeps paused chats through restarts.
6. Open `https://YOUR-DOMAIN/`. You should see "SVD Pixel Instagram assistant is running.", followed by the version Railway deployed (the start of the commit id).

## 2. Instagram settings

1. If SVD Pixel's Instagram isn't a professional account yet, switch it in the Instagram app's settings (Account type and tools).
2. In the Instagram app, turn on **Allow access to messages**: Settings → Messages and story replies → Message controls → Connected tools. Menu names vary a little between app versions.

## 3. Meta app

1. At business.facebook.com, create a business portfolio if you don't have one.
2. At developers.facebook.com → **My Apps** → **Create app**. Pick the use case **Manage messaging & content on Instagram**, and connect the app to your business portfolio.
3. In the app: **Use cases** → **Manage messaging & content on Instagram** → **Customize** → **API setup with Unified login**.
4. **Configure your app** → **Create new configuration** → **Use this configuration**. Redirect URL: `https://YOUR-DOMAIN/` → **Save**. The bot doesn't use the login button for your own account, but Meta asks for a redirect URL. The configuration preview shows whether the token expires.
5. **Generate access tokens** → **Add account** → invite SVD Pixel's Instagram as an **Instagram Tester**. Accept it on Instagram's **website**: Settings → Website permissions → Apps and websites → Tester Invites. Back in the dashboard: **Generate token**, log in, and copy the token. It's shown only once.
6. **App settings** → **Basic**: copy the **App ID** and the **App secret**.
7. Railway → Variables: add `IG_ACCESS_TOKEN` (the token), `META_APP_ID` and `META_APP_SECRET`.
8. Back in **API setup with Unified login** → **Configure webhooks**: Callback URL `https://YOUR-DOMAIN/webhooks/instagram`, Verify token = your `IG_VERIFY_TOKEN` → **Verify and save**. Then subscribe to the **messages** field.
9. Railway → **Deployments** → **Restart**, so the bot switches on notifications for your account. The logs should show:
   - `[instagram] connected to @your_account (…)`
   - `[instagram] DM notifications switched on for this account`
   - `[instagram] access token valid…`

## 4. Go Live

Meta sends messages from people without a role on the app only once the app is Live.

1. **App settings** → **Basic**: Privacy Policy URL `https://YOUR-DOMAIN/privacy`; Data deletion instructions URL `https://YOUR-DOMAIN/privacy#delete`; an app icon (1024×1024); a category. Read the privacy page first; it describes what this bot does with messages.
2. Publish the app (switch it to **Live**).
3. If Meta asks for business verification at this step, stop and tell Claude: then your own account goes through SendPulse too.

Meta's developer policies also ask messaging apps for a Facebook Page with contact details, so check that SVD Pixel's Page shows them.

## 5. Test

1. From a personal Instagram account that has **no role** on the app, DM SVD Pixel. The bot answers within a few seconds; the logs show `message received` and `replied`.
2. In that chat, reply by hand from SVD Pixel's Instagram. The logs should show `bot paused in this chat for 12 h (someone replied by hand)`. If they don't, Meta isn't telling the bot about your hand-typed replies: tell Claude before you rely on it.
3. Ask what the chatbot costs. Expect a one-time $99 setup fee plus $20 per month in USD, with no handoff. A custom online store quote still goes to you.

## Day to day

- **Take over a chat:** reply in the Instagram app. The bot stays quiet in that chat for 12 hours (`HUMAN_PAUSE_HOURS`).
- **Outreach:** when you write first to someone by hand, the bot answers their reply, with your message as context. Set `PAUSE_AFTER_OUTREACH=true` if you'd rather answer those yourself.
- **Automatic replies.** Rules in `src/automatic.js` catch common receipts and away notices before sending anything to Claude. They also run in the local leads sync. The model can still skip unusual away notices and typo corrections. New messages are checked independently, so a real reply after a receipt gets through.
- **Declined offers.** The bot stays silent from the first refusal, including polite thanks or goodbyes that close the exchange. Common refusals cancel pending drafts before sending. Claude handles indirect wording. A new customer question can still get an answer. Declines still count as customer replies in the leads dashboard.
- **Quick messages:** several messages sent close together get one answer, also when one arrives while the bot is writing its reply.
- **Stop it everywhere:** set `BOT_ENABLED=false` on Railway.
- **How it talks:** as the studio ("we"), in short, plain messages with almost no emoji. It doesn't introduce itself, and it names you only to people who already know your name. If someone asks whether they're talking to a bot, it says it's SVD Pixel's AI assistant.
- **Demos.** When a customer requests a demo or accepts an offer to see one, the bot asks for a little time to prepare it, says we'll send it in this chat and hands over to you. This includes chatbots and example sites. You prepare and send the demo. Common short acceptances after a clear offer and simple demo requests are handled locally. Claude handles other wording and mixed questions.
- **Calls.** The bot should only discuss scheduling if a customer explicitly asks for a call with us. If a draft contains a recognizable call invitation or booking link and the customer hasn't mentioned a call, the bot withholds it and hands the chat over to you.
- **Change what it says** (price, booking link, website, facts, tone): edit `src/profile.js`, try it with `npm run try` (below), then push to GitHub; Railway redeploys, and the home page then shows the new version. Until a price is filled in there, it never names one.
- **Limits:** at most 40 replies to one person per day (`MAX_REPLIES_PER_DAY`). Photos and voice messages are left for you.
- **Model:** `BOT_MODEL` (default `claude-opus-5-5`, which writes the most natural Georgian and Russian) and `BOT_EFFORT` (default `low`, quick replies). With Opus 5.5 ($4 / $20 per million input/output tokens), test conversations cost about 2 cents for the first reply in a chat, and about half a cent for each reply that comes within 5 minutes of another, which reuses the cached instructions. `claude-haiku-5-5` costs about 40 times less ($0.10 / $0.50).

## Reviewing a conversation

Filter Railway logs by customer ID. Each JSON event includes a UTC time, action, reason and a short message reference. Follow the same reference from an inbound message to a reply, skip, redraft or handoff. A reply lists the references of its sent messages so you can match them to Instagram echoes. A manual outbound event means the bot did not recognize the message as one of its own. The bot keeps that matching history in memory, so a restart can affect attribution.

The event log contains no message bodies. To read the original messages use the Instagram inbox. A receipt marked `receipt_en` was skipped before the model ran. A `model_skip` means the model chose silence. Neither consumes a reply from the customer's daily limit.

## Try changes on your computer

`npm run try` tests the bot's replies with real Claude before you push, without Instagram. It reads `ANTHROPIC_API_KEY` from `.env` (copy `.env.example` to `.env`). Each reply costs between half a cent and 2 cents.

- `npm run try`: chat with the bot in the terminal. `/new` starts a new chat, `/nika <text>` adds a message as if you had typed it by hand, `/quit` exits.
- `npm run try -- scenarios` runs sample conversations in Georgian, Russian and English. It checks language, style, pricing, handoffs and which messages get an answer. It tests the model directly, including refusals that the live bot can also filter before calling Claude. Read the replies too, as the checks cannot judge tone.

To add your own test conversations, edit the list at the top of `scripts/try.js`.

## Telegram alerts (optional)

Alerts when a chat needs you, when the bot can't answer, or when the token is about to expire.

1. In Telegram, message @BotFather, send `/newbot`, and copy the token: `TELEGRAM_BOT_TOKEN`.
2. Send your new bot any message, open `https://api.telegram.org/bot<token>/getUpdates` and copy `chat.id`: `TELEGRAM_CHAT_ID`.

## When something doesn't work

| What you see in the logs | What to do |
|---|---|
| `missing settings: …` | Add those variables on Railway |
| `(#200) The account owner has disabled access to Instagram Direct Messaging…` | Turn on **Allow access to messages** (step 2) |
| `(#10) Access is denied because the instagram account type is not business or creator` | Switch the Instagram account to professional, then generate a new token |
| ``(#10) App is missing the `instagram_manage_messages` permission…`` | Check the configuration includes it, then generate a new token |
| `the token covers several accounts` | Set `IG_ACCOUNT_ID` to the right one (the log lists them) |
| `could not switch on DM notifications` | Set up the webhook (step 3.8), then restart |
| `rejected a request with a missing or wrong signature` | `META_APP_SECRET` must be the App secret from App settings → Basic |
| No messages arrive | Is the app Live? Is **messages** subscribed? Is **Allow access to messages** on? Are you testing from an account other than SVD Pixel's own? |

## For developers

- `npm install`, then `npm test` (fake Claude and fake Meta API, no network) and `npm run dev` (reads `.env`).
- `src/assistant.js` is the brain and doesn't depend on the channel; `src/instagram.js` is the Meta channel; `src/claude.js` writes the replies. A SendPulse channel for clients can sit next to `instagram.js` and reuse the brain.
