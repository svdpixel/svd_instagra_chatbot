// The privacy page Meta asks for before an app can go Live: https://<your-domain>/privacy
// Its "Deleting your data" part is at /privacy#delete. Read it through before you publish the app.

const escape = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

export function privacyPage({ contactEmail = "" } = {}) {
  const contact = contactEmail
    ? `email <a href="mailto:${escape(contactEmail)}">${escape(contactEmail)}</a> or send a direct message to our Instagram account`
    : "send a direct message to our Instagram account";

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Privacy policy: SVD Pixel Instagram assistant</title>
<style>body{font-family:system-ui,sans-serif;max-width:42rem;margin:2rem auto;padding:0 1rem;line-height:1.55;color:#222}h1{font-size:1.5rem}h2{font-size:1.1rem;margin-top:1.6rem}</style>
</head>
<body>
<h1>Privacy policy: SVD Pixel Instagram assistant</h1>
<p>SVD Pixel is a digital agency in Tbilisi, Georgia. This page explains what happens to your data when you send a direct message (DM) to SVD Pixel's Instagram account, where an AI assistant answers on our behalf.</p>

<h2>What we receive</h2>
<p>The text of the messages you send us, when you sent them, and the ID Instagram gives your account for our business. When a person at SVD Pixel needs to reply, we may also look up your Instagram username. We never ask for passwords or payment card details.</p>

<h2>How we use it</h2>
<p>We answer your messages, follow up on requests and check how well the assistant works. If we originally contacted your business, we also match your username and replies to our outreach records to track responses. We do not sell your data.</p>

<h2>Who processes it for us</h2>
<ul>
<li>Meta (Instagram) delivers the messages between you and us.</li>
<li>Anthropic (Claude) writes the assistant's replies from the conversation.</li>
<li>Railway hosts the server that runs the assistant.</li>
<li>Telegram, if we switch it on, tells SVD Pixel when a chat needs a person. That notice includes your username and your last message.</li>
</ul>

<h2>How long we keep it</h2>
<p>The assistant keeps conversation text in memory for up to 3 days after the last message. The time of your last message and whether a person is handling your chat are kept for up to 7 days. The assistant logs your Instagram ID, times, short message references and actions such as a skipped reply or referral to a person. These events contain no message text. The chat itself stays in Instagram, as with any DM.</p>
<p>Our separate business outreach records can retain your public profile, our initial message, response times, reply categories and follow-up notes until deleted. The automatic sync reads the conversation to identify replies and does not save incoming message text to these records.</p>

<h2 id="delete">Deleting your data</h2>
<p>To have your data deleted, ${contact}, saying "delete my data". We will delete what this assistant holds about you and confirm it. You can also delete the chat in Instagram at any time.</p>

<h2>Contact</h2>
<p>For any question about this policy, ${contact}.</p>

<p><small>Last updated: December 2026</small></p>
</body>
</html>`;
}
