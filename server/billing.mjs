// Stripe billing over its REST API (no SDK). Checkout Sessions with inline price data, so no products
// need to be created in the Stripe dashboard first. Webhook signatures are verified with the signing secret.
import { createHmac, timingSafeEqual } from "node:crypto";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const D = require("../shared/domain.js");

export function createBilling({ secretKey = process.env.STRIPE_SECRET_KEY, webhookSecret = process.env.STRIPE_WEBHOOK_SECRET, baseUrl = process.env.BASE_URL || "http://localhost:8080", fetchImpl = fetch } = {}) {
  const configured = Boolean(secretKey);

  async function stripe(path, params, method = "POST") {
    const body = new URLSearchParams();
    const add = (prefix, v) => {
      if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) add(prefix ? `${prefix}[${k}]` : k, x);
      else if (v !== undefined && v !== null) body.append(prefix, String(v));
    };
    add("", params);
    const res = await fetchImpl("https://api.stripe.com/v1/" + path, {
      method,
      headers: { Authorization: `Bearer ${secretKey}`, "Content-Type": "application/x-www-form-urlencoded" },
      ...(method === "POST" ? { body } : {}),
    });
    const json = await res.json();
    if (!res.ok) throw new Error((json.error && json.error.message) || `Stripe responded ${res.status}`);
    return json;
  }

  async function createCheckout({ org, planId, email }) {
    const plan = D.PLANS[planId];
    if (!plan || !plan.price) throw new Error("Unknown plan.");
    const recurring = plan.interval === "month" || plan.interval === "year";
    const params = {
      mode: recurring ? "subscription" : "payment",
      success_url: `${baseUrl}/#sales?paid=1`,
      cancel_url: `${baseUrl}/#pricing`,
      customer_email: org.stripe_customer_id ? undefined : email,
      customer: org.stripe_customer_id || undefined,
      client_reference_id: String(org.id),
      metadata: { org_id: String(org.id), plan: planId },
      line_items: { 0: { quantity: 1, price_data: { currency: "usd", unit_amount: plan.price, product_data: { name: `Passdown ${plan.name}` }, ...(recurring ? { recurring: { interval: plan.interval } } : {}) } } },
    };
    if (recurring) params.subscription_data = { metadata: { org_id: String(org.id), plan: planId } };
    const s = await stripe("checkout/sessions", params);
    return { url: s.url, id: s.id };
  }

  // Stripe-Signature: t=timestamp,v1=hex. Signed payload is `${t}.${rawBody}`.
  function verifyWebhook(raw, header, toleranceSec = 300, nowSec = Math.floor(Date.now() / 1000)) {
    if (!webhookSecret) throw new Error("Webhook secret not configured.");
    const parts = Object.fromEntries(String(header || "").split(",").map((p) => p.split("=")).filter((p) => p.length === 2));
    const sigs = String(header || "").split(",").filter((p) => p.startsWith("v1=")).map((p) => p.slice(3));
    if (!parts.t || !sigs.length) throw new Error("Malformed signature header.");
    if (Math.abs(nowSec - Number(parts.t)) > toleranceSec) throw new Error("Signature timestamp outside tolerance.");
    const expected = createHmac("sha256", webhookSecret).update(`${parts.t}.${raw}`).digest("hex");
    const ok = sigs.some((s) => s.length === expected.length && timingSafeEqual(Buffer.from(s), Buffer.from(expected)));
    if (!ok) throw new Error("Signature mismatch.");
    return JSON.parse(raw);
  }

  // Stripe's hosted page for cancelling, changing the card and downloading invoices.
  async function createPortal({ org }) {
    if (!org.stripe_customer_id) throw new Error("No billing account yet.");
    const s = await stripe("billing_portal/sessions", { customer: org.stripe_customer_id, return_url: `${baseUrl}/#account` });
    return { url: s.url };
  }
  const cancelSubscription = (id) => stripe("subscriptions/" + encodeURIComponent(id), {}, "DELETE");

  return { configured, createCheckout, createPortal, cancelSubscription, verifyWebhook };
}

// Applies a completed purchase to an org. Shared by the webhook and the development shortcut.
export function applyPurchase(db, { orgId, planId, paymentId, amount }) {
  const plan = D.PLANS[planId];
  if (!plan || !plan.price) return false;
  if (paymentId) {
    const seen = db.prepare("SELECT 1 FROM payments WHERE id = ?").get(paymentId);
    if (seen) return false; // webhook retries are idempotent
    db.prepare("INSERT INTO payments (id, org_id, plan, amount, created_at) VALUES (?, ?, ?, ?, ?)").run(paymentId, orgId, planId, amount ?? plan.price, new Date().toISOString());
  }
  if (planId === "event") {
    const org = db.prepare("SELECT plan FROM orgs WHERE id = ?").get(orgId);
    // A pass never downgrades a subscription; it only adds an event credit.
    const keep = org && (org.plan === "season" || org.plan === "store");
    // Bought mid-trial: the pass upgrades the event already started instead of leaving it capped at the free limit.
    const started = org && org.plan === "free"
      ? db.prepare("SELECT id FROM events WHERE org_id = ? AND item_limit = ? ORDER BY id DESC LIMIT 1").get(orgId, D.PLANS.free.itemsTotal) : null;
    if (started) db.prepare("UPDATE events SET item_limit = ? WHERE id = ?").run(D.PLANS.event.itemsPerEvent, started.id);
    db.prepare(`UPDATE orgs SET plan = ?, event_credits = event_credits + ? WHERE id = ?`).run(keep ? org.plan : "event", started ? 0 : 1, orgId);
  } else {
    const renews = new Date();
    if (plan.interval === "year") renews.setFullYear(renews.getFullYear() + 1); else renews.setMonth(renews.getMonth() + 1);
    db.prepare("UPDATE orgs SET plan = ?, plan_renews_at = ? WHERE id = ?").run(planId, renews.toISOString(), orgId);
  }
  return true;
}

// A subscription ended: fall back to unused passes if there are any, otherwise to the free plan.
export function endSubscription(db, subscriptionId) {
  const org = db.prepare("SELECT id, event_credits FROM orgs WHERE stripe_subscription_id = ?").get(subscriptionId);
  if (!org) return false; // not the subscription this org is on now (for example, the old one after a plan change)
  db.prepare("UPDATE orgs SET plan = ?, plan_renews_at = NULL, stripe_subscription_id = NULL WHERE id = ?").run(org.event_credits > 0 ? "event" : "free", org.id);
  return true;
}
