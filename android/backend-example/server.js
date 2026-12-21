const crypto = require("crypto");
const express = require("express");
const Razorpay = require("razorpay");

const app = express();
app.use(express.json());

const RAZORPAY_KEY_ID = process.env.RAZORPAY_KEY_ID;
const RAZORPAY_KEY_SECRET = process.env.RAZORPAY_KEY_SECRET;

if (!RAZORPAY_KEY_ID || !RAZORPAY_KEY_SECRET) {
  console.warn("WARNING: Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET before accepting real payments.");
}

const PLANS = {
  monthly: { amount: 29900, currency: "INR", durationDays: 30 },
  yearly: { amount: 249900, currency: "INR", durationDays: 365 },
};

const razorpay = new Razorpay({
  key_id: RAZORPAY_KEY_ID || "",
  key_secret: RAZORPAY_KEY_SECRET || "",
});

app.get("/health", (_req, res) => {
  res.json({ ok: true });
});

// Create a Razorpay order using server-trusted pricing
app.post("/api/create-order", async (req, res) => {
  try {
    const plan = PLANS[req.body?.planId];
    if (!plan) {
      return res.status(400).json({ error: "Invalid planId" });
    }

    const order = await razorpay.orders.create({
      amount: plan.amount,
      currency: plan.currency,
      receipt: `cs_${req.body.planId}_${Date.now()}`,
      notes: {
        planId: req.body.planId,
        email: req.body.email || "",
        phone: req.body.phone || "",
      },
    });

    res.json({
      orderId: order.id,
      amount: order.amount,
      currency: order.currency,
    });
  } catch (err) {
    console.error("create-order error:", err);
    res.status(500).json({ error: "Failed to create order" });
  }
});

// Verify Razorpay HMAC-SHA256 signature before granting Pro access
app.post("/api/verify-payment", (req, res) => {
  const { razorpay_order_id, razorpay_payment_id, razorpay_signature, planId } = req.body || {};
  if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature || !PLANS[planId]) {
    return res.status(400).json({ verified: false, error: "Missing fields" });
  }

  const expectedSignature = crypto
    .createHmac("sha256", RAZORPAY_KEY_SECRET || "")
    .update(`${razorpay_order_id}|${razorpay_payment_id}`)
    .digest("hex");

  const a = Buffer.from(expectedSignature, "utf8");
  const b = Buffer.from(String(razorpay_signature), "utf8");
  const verified = a.length === b.length && crypto.timingSafeEqual(a, b);

  // TODO: Persist the verified subscription in your database (e.g., Firestore / Postgres)
  // keyed by authenticated user ID and compute expiry server-side.
  res.json({
    verified,
    planId: verified ? planId : null,
    durationDays: verified ? PLANS[planId].durationDays : 0,
  });
});

const port = Number(process.env.PORT) || 8080;
app.listen(port, () => {
  console.log(`Coins Sniper payment server listening on :${port}`);
});
