import "dotenv/config";
import express from "express";
import cors from "cors";
import OpenAI from "openai";
import crypto from "node:crypto";

const app = express();
app.use(express.json({ limit: "32kb" }));

const allowedOrigin = process.env.ALLOWED_ORIGIN;
app.use(cors({
  origin: allowedOrigin ? allowedOrigin.split(",").map(x => x.trim()) : false
}));

const openai = process.env.OPENAI_API_KEY
  ? new OpenAI({ apiKey: process.env.OPENAI_API_KEY })
  : null;

const PORT = Number(process.env.PORT || 3000);
const ROOM_NAME = "sauda-live-demo";

/*
 * FIRST TEST VERSION:
 * - Confirmed product facts live in server memory.
 * - Restarting this server clears them. Add a database before production.
 * - Seller routes require SELLER_ADMIN_TOKEN.
 * - Replace this shared seller token with proper seller accounts before public launch.
 */
let confirmedFacts = null;
const recentQuestions = new Map();

function secureEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || !a || !b) return false;
  const aa = Buffer.from(a);
  const bb = Buffer.from(b);
  return aa.length === bb.length && crypto.timingSafeEqual(aa, bb);
}

function requireSeller(req, res, next) {
  const expected = process.env.SELLER_ADMIN_TOKEN;
  const supplied = req.get("x-seller-token");
  if (!expected || !secureEqual(supplied, expected)) {
    return res.status(401).json({ ok: false, error: "Сатушы рұқсаты расталмады." });
  }
  next();
}

app.get("/health", (_req, res) => {
  res.json({
    ok: true,
    service: "SAUDA LIVE V6 server",
    aiConfigured: Boolean(openai),
    factsConfirmed: Boolean(confirmedFacts?.confirmed)
  });
});

/* Seller confirms facts on the server. Do not accept facts from viewer requests. */
app.post("/api/seller/facts", requireSeller, (req, res) => {
  const body = req.body || {};
  const name = String(body.name || "").trim().slice(0, 100);
  const facts = body.facts || {};
  if (!name) return res.status(400).json({ ok: false, error: "Тауар атауы қажет." });

  confirmedFacts = {
    name,
    sizes: String(facts.sizes || "").trim().slice(0, 120),
    colors: String(facts.colors || "").trim().slice(0, 120),
    material: String(facts.material || "").trim().slice(0, 120),
    delivery: String(facts.delivery || "").trim().slice(0, 180),
    confirmed: true,
    confirmedAt: new Date().toISOString()
  };

  res.json({ ok: true, message: "Сатушы растаған мәлімет серверге сақталды." });
});

app.post("/api/ai-question", async (req, res) => {
  try {
    if (!openai) {
      return res.status(503).json({ ok: false, needsSeller: true,
        message: "AI кілті серверге әлі қосылмаған." });
    }

    const question = String(req.body?.question || "").trim().slice(0, 300);
    const room = String(req.body?.room || "").trim();
    const viewerIdentity = String(req.body?.viewerIdentity || "").trim().slice(0, 100);

    if (!question || !viewerIdentity) {
      return res.status(400).json({ ok: false, error: "Сұрақ немесе көрермен дерегі жетіспейді." });
    }
    if (room !== ROOM_NAME) {
      return res.status(403).json({ ok: false, error: "Эфир бөлмесі рұқсат етілмеген." });
    }
    if (!confirmedFacts?.confirmed) {
      return res.json({ ok: true, needsSeller: true,
        message: "Сатушы тауар мәліметтерін әлі растаған жоқ." });
    }

    const now = Date.now();
    const last = recentQuestions.get(viewerIdentity) || 0;
    if (now - last < 2500) {
      return res.status(429).json({ ok: false, error: "Сәл күтіп, қайта жіберіңіз." });
    }
    recentQuestions.set(viewerIdentity, now);

    const response = await openai.responses.create({
      model: process.env.OPENAI_MODEL || "gpt-6.2-sol",
      instructions: [
        "Сен SAUDA LIVE дүкеніндегі көмекшісің.",
        "Тек төмендегі сатушы растаған деректерді пайдалан.",
        "Жауапты тек дерек нақты болса бер.",
        "Бос өріс, болжам, жалпы білім немесе жорамал арқылы толықтырма.",
        "Егер жауап деректерде жоқ болса, answerable=false деп белгіле.",
        "Қысқа, сыпайы қазақ тілінде жауап бер.",
        "Бағаны ойдан шығарма. Бағаны сатушы эфирде айтады."
      ].join(" "),
      input: JSON.stringify({
        sellerConfirmedProduct: confirmedFacts,
        viewerQuestion: question
      }),
      text: {
        format: {
          type: "json_schema",
          name: "sauda_live_answer",
          strict: true,
          schema: {
            type: "object",
            additionalProperties: false,
            properties: {
              answerable: { type: "boolean" },
              answer: { type: "string" }
            },
            required: ["answerable", "answer"]
          }
        }
      }
    });

    let parsed;
    try { parsed = JSON.parse(response.output_text); }
    catch { parsed = { answerable: false, answer: "" }; }

    if (!parsed.answerable || !String(parsed.answer || "").trim()) {
      return res.json({
        ok: true, needsSeller: true,
        message: "Бұл сұрақтың жауабы сатушы растаған мәліметте жоқ. Сатушы нақтылайды."
      });
    }

    /* This HTTP response goes only to the browser that asked the question. */
    return res.json({
      ok: true,
      needsSeller: false,
      private: true,
      answer: String(parsed.answer).slice(0, 500)
    });
  } catch (error) {
    console.error("AI question error:", error?.message || error);
    return res.status(500).json({ ok: false, needsSeller: true,
      message: "AI уақытша жауап бере алмады. Сатушыдан сұраңыз." });
  }
});
app.get("/", (req, res) => {
  res.sendFile("index.html", {
    root: process.cwd()
  });
});
app.listen(PORT, "0.0.0.0", () => {
  console.log(`SAUDA LIVE V6 server listening on ${PORT}`);
});
