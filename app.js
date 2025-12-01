// server.js
const express = require("express");
const app = express();

app.use(express.json());

const port = process.env.PORT || 3000;
const verifyToken = process.env.VERIFY_TOKEN;

// Protect the polling endpoint so random people can’t read your inbox
const apiKey = process.env.API_KEY;

// In-memory inbox (WARNING: resets if Render restarts)
const inbox = [];
const MAX_INBOX = 300;

function requireApiKey(req, res, next) {
  if (!apiKey) return res.status(500).json({ error: "API_KEY not set" });
  const provided = req.header("x-api-key");
  if (provided !== apiKey) return res.status(401).json({ error: "Unauthorized" });
  next();
}

function extractWhatsAppMessages(body) {
  const out = [];
  const entries = body?.entry ?? [];

  for (const entry of entries) {
    for (const change of entry?.changes ?? []) {
      const value = change?.value;
      const messages = value?.messages ?? [];

      for (const msg of messages) {
        const type = msg?.type ?? "unknown";

        const text =
          type === "text" ? msg?.text?.body
          : type === "button" ? msg?.button?.text
          : type === "interactive"
            ? (msg?.interactive?.button_reply?.title ?? msg?.interactive?.list_reply?.title)
            : null;

        out.push({
          message_id: msg?.id ?? null,      // WhatsApp message id (best for dedupe)
          from: msg?.from ?? null,          // sender’s WA number (as a string)
          type,
          text: text ?? `[non-text message: ${type}]`,
          wa_timestamp: msg?.timestamp ?? null, // WA-provided timestamp (string, seconds)
          received_at_ms: Date.now(),       // your server receipt cursor
        });
      }
    }
  }
  return out;
}

// Meta webhook verification (GET /)
app.get("/", (req, res) => {
  const mode = req.query["hub.mode"];
  const challenge = req.query["hub.challenge"];
  const token = req.query["hub.verify_token"];

  if (mode === "subscribe" && token === verifyToken) {
    console.log("WEBHOOK VERIFIED");
    return res.status(200).send(challenge);
  }
  return res.sendStatus(403);
});

// Incoming WhatsApp webhook notifications (POST /)
app.post("/", (req, res) => {
  // ACK immediately
  res.sendStatus(200);

  const msgs = extractWhatsAppMessages(req.body);

  if (msgs.length === 0) {
    console.log("Webhook hit, but no messages found.");
    return;
  }

  for (const m of msgs) {
    inbox.push(m);
    if (inbox.length > MAX_INBOX) inbox.shift();

    console.log(`[WA] from=${m.from} type=${m.type} text="${m.text}" id=${m.message_id}`);
  }
});

// Polling endpoint: GET /messages?after=<cursor>
app.get("/messages", requireApiKey, (req, res) => {
  const after = Number(req.query.after ?? 0);
  const items = inbox.filter((m) => m.received_at_ms > after);

  const nextCursor = items.length
    ? Math.max(...items.map((m) => m.received_at_ms))
    : after;

  res.json({
    count: items.length,
    cursor: nextCursor,
    messages: items,
  });
});

app.get("/health", (req, res) => res.send("ok"));

app.listen(port, () => console.log(`Listening on port ${port}`));
