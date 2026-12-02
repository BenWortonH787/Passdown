// Regression tests for defects found in the independent review (December 2026).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { createHmac } from "node:crypto";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { openDb } from "../server/db.mjs";
import { RecallStore } from "../server/recalls.mjs";
import { createMailer } from "../server/mailer.mjs";
import { createBilling } from "../server/billing.mjs";
import { createApp } from "../server/app.mjs";
import { runIngest, runWatch } from "../server/jobs.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const WHSEC = "whsec_test";
let server, base, ctx;
const stripeCalls = [];

before(async () => {
  const db = openDb(":memory:");
  const recalls = new RecallStore(db);
  recalls.seedIfEmpty(join(root, "data/seed-recalls.json"));
  const fakeStripe = async (url, opts) => { stripeCalls.push(`${opts.method} ${String(url).replace("https://api.stripe.com/v1/", "")}`); return { ok: true, json: async () => ({ id: "x", url: "https://billing.example/portal" }) }; };
  ctx = { db, recalls, mailer: createMailer({ log: () => {} }), billing: createBilling({ secretKey: "sk_test_x", webhookSecret: WHSEC, fetchImpl: fakeStripe }), config: { dev: true, loginPerIp: 1000 } };
  const app = createApp(ctx);
  server = createServer((q, s) => app(q, s).catch(() => s.destroy()));
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
  ctx.config.baseUrl = base;
});
after(() => server.close());

async function api(cookie, method, path, body, headers = {}) {
  const res = await fetch(base + path, { method, headers: { ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers }, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text, headers: res.headers };
}
async function signIn(email) {
  const r = await api("", "POST", "/api/auth/request", { email });
  const v = await api("", "POST", "/api/auth/verify", { token: r.json.devLink.split("#verify-")[1] });
  return v.headers.get("set-cookie").split(";")[0];
}
async function hook(evt) {
  const payload = JSON.stringify(evt), t = Math.floor(Date.now() / 1000);
  const sig = createHmac("sha256", WHSEC).update(`${t}.${payload}`).digest("hex");
  return fetch(base + "/api/billing/webhook", { method: "POST", headers: { "Stripe-Signature": `t=${t},v1=${sig}`, "Content-Type": "application/json" }, body: payload });
}
const rawGet = (path) => new Promise((resolve) => {
  const req = request({ host: "127.0.0.1", port: server.address().port, path, method: "GET" }, (res) => { res.resume(); res.on("end", () => resolve(res.statusCode)); });
  req.on("error", () => resolve("socket error")); req.end();
});

test("a malformed request line gets a 400 and the server keeps running", async () => {
  assert.equal(await rawGet("//"), 400);
  assert.equal(await rawGet("/\\\\"), 400);
  assert.equal((await api("", "GET", "/healthz")).status, 200);
});

test("deletes work without a JSON body, and stay scoped to their owner", async () => {
  const a = await signIn("a@example.com"), b = await signIn("b@example.com");
  const g = await api(a, "POST", "/api/gear", { item: { brand: "Nuna", model: "Pipa", cat: "car-seat" } });
  assert.equal((await api(b, "DELETE", "/api/gear/" + g.json.gear.id)).status, 200, "another user's delete is a silent no-op");
  assert.equal((await api(a, "GET", "/api/gear")).json.gear.length, 1);
  assert.equal((await api(a, "DELETE", "/api/gear/" + g.json.gear.id)).status, 200);
  assert.equal((await api(a, "GET", "/api/gear")).json.gear.length, 0);
  const ev = await api(a, "POST", "/api/events", { name: "Temp" });
  assert.equal((await api(b, "DELETE", "/api/events/" + ev.json.event.id)).status, 404);
  assert.equal((await api(a, "DELETE", "/api/events/" + ev.json.event.id)).status, 200);
  assert.equal((await api(a, "DELETE", "/api/gear/1", undefined, { Origin: "https://evil.example" })).status, 403);
});

test("hostile input gets a 400, never a 500", async () => {
  const c = await signIn("c@example.com");
  assert.equal((await api("", "POST", "/api/check", { item: { cat: "constructor", brand: "Graco" } })).status, 200);
  assert.equal((await api("", "POST", "/api/check", { item: { cat: "toString", brand: "Graco" } })).json.result.item.cat, "other");
  assert.equal((await api("", "POST", "/api/check", [1, 2])).status, 400);
  assert.equal((await api("", "POST", "/api/auth/request", { email: "d@example.com", next: { a: 1 } })).status, 200);
  const ev = await api(c, "POST", "/api/events", { name: "X", startsOn: "2027-13-45", endsOn: "9999-12-31" });
  assert.deepEqual([ev.json.event.startsOn, ev.json.event.endsOn], [null, null]);
  assert.equal((await api(c, "POST", `/api/events/${ev.json.event.id}/items`, { items: [null, 5] })).status, 400);
  assert.equal((await api(c, "POST", `/api/events/${ev.json.event.id}/items`, { csv: "constructor,Graco,SnugRide,2020" })).json.added, 1);
  assert.equal((await api(c, "PATCH", "/api/org", { name: "   " })).json.org.name, "My sale");
});

test("the free allowance is 150 items in total, even across deleted events", async () => {
  const d = await signIn("free@example.com");
  const big = Array.from({ length: 150 }, (_, i) => `toy,Brand${i},Puzzle ${i},2026`).join("\n");
  const e1 = (await api(d, "POST", "/api/events", { name: "One" })).json.event.id;
  assert.equal((await api(d, "POST", `/api/events/${e1}/items`, { csv: big })).json.added, 150);
  await api(d, "DELETE", "/api/events/" + e1);
  const e2 = (await api(d, "POST", "/api/events", { name: "Two" })).json.event.id;
  const again = await api(d, "POST", `/api/events/${e2}/items`, { csv: big });
  assert.equal(again.json.added, 0);
  assert.match(again.json.limited.reason, /150 items in total, and 0 are left/);
});

test("subscriptions: unpaid sessions grant nothing, plan changes cancel the old one, and endings fall back correctly", async () => {
  const cookie = await signIn("payer@example.com");
  const org = (await api(cookie, "GET", "/api/me")).json.org;
  const session = (id, plan, extra = {}) => ({ type: "checkout.session.completed", data: { object: { id, amount_total: 100, customer: "cus_1", payment_status: "paid", metadata: { org_id: String(org.id), plan }, ...extra } } });
  const plan = async () => (await api(cookie, "GET", "/api/me")).json.org;

  await hook(session("cs_unpaid", "season", { payment_status: "unpaid", subscription: "sub_X" }));
  assert.equal((await plan()).plan, "free", "an unpaid session grants nothing");
  assert.equal((await hook(session("cs_bogus", "platinum"))).status, 200, "an unknown plan is ignored, not retried forever");

  await hook(session("cs_pass", "event"));
  assert.deepEqual([(await plan()).plan, (await plan()).eventCredits], ["event", 1]);
  await hook(session("cs_season", "season", { subscription: "sub_A" }));
  assert.equal((await plan()).plan, "season");
  await hook(session("cs_store", "store", { subscription: "sub_B" }));
  assert.equal((await plan()).plan, "store");
  assert.ok(stripeCalls.includes("DELETE subscriptions/sub_A"), "the replaced subscription is cancelled so it stops billing");

  await hook({ type: "customer.subscription.deleted", data: { object: { id: "sub_A", metadata: { org_id: String(org.id) } } } });
  assert.equal((await plan()).plan, "store", "the old subscription ending doesn't touch the new plan");
  await hook({ type: "invoice.paid", data: { object: { subscription: "sub_B", lines: { data: [{ period: { end: 1900000000 } }] } } } });
  assert.equal((await plan()).planRenewsAt, new Date(1900000000 * 1000).toISOString());
  const portal = await api(cookie, "POST", "/api/billing/portal", {});
  assert.equal(portal.json.url, "https://billing.example/portal");

  await hook({ type: "customer.subscription.deleted", data: { object: { id: "sub_B" } } });
  const end = await plan();
  assert.deepEqual([end.plan, end.eventCredits], ["event", 1], "an unused pass survives the subscription");
  assert.equal((await api(cookie, "POST", "/api/events", { name: "Pass event" })).status, 200);
});

test("recall watch: emails retry after a failure, flagged stock is pulled, and old same-brand recalls don't alert", async () => {
  const cookie = await signIn("watch@example.com");
  const org = (await api(cookie, "GET", "/api/me")).json.org;
  ctx.db.prepare("UPDATE orgs SET plan = 'season' WHERE id = ?").run(org.id);
  const ev = (await api(cookie, "POST", "/api/events", { name: "Watch sale" })).json.event.id;
  const imp = await api(cookie, "POST", `/api/events/${ev}/items`, { csv: "tag,consignor,category,brand,model,made\nW1,Kim,stroller,Zoomy,Glide X stroller,2026-03\nW2,Kim,stroller,Zoomy,Trek stroller,2015" });
  assert.deepEqual(imp.json.event.items.map((i) => i.status), ["cleared", "cleared"]);

  const feed = (records) => ({ test: async () => records });
  const rec = (id, date, product) => ({ id, agency: "CPSC", date, title: `Zoomy Recalls ${product} Due to Fall Hazard`, firm: "Zoomy", product, cat: "stroller", hazard: "Frame can collapse.", remedy: "Contact Zoomy for a free repair kit.", url: "https://www.cpsc.gov/Recalls/x", source: "cpsc" });

  // An old same-brand recall arriving in a history backfill is not news.
  let r = await runIngest(ctx, ["test"], feed([rec("16-001", "2016-05-01", "Sprint Jogging Strollers")]));
  assert.equal(r.alerts.eventItems, 0);

  // A new recall that names the product: alert, auto-pull, and an email that survives one failed send.
  const real = ctx.mailer.send;
  ctx.mailer.send = async () => { throw new Error("429 from provider"); };
  r = await runIngest(ctx, ["test"], feed([rec("27-500", new Date().toISOString().slice(0, 10), "Glide X Strollers")]));
  assert.equal(r.alerts.eventItems, 2, "the named product, plus the same-brand stroller that needs ruling out");
  assert.equal(r.alerts.pulled, 1, "only the named product is pulled");
  assert.equal(r.alerts.emailed, 0);
  ctx.mailer.send = real;
  const before = ctx.mailer.outbox.length;
  r = await runWatch(ctx);
  assert.equal(r.eventItems, 0, "no duplicate alert on the next run");
  assert.equal(r.emailed, 1, "the unsent email goes out on the next run");
  assert.match(ctx.mailer.outbox.at(-1).text, /Glide X/);
  assert.equal(ctx.mailer.outbox.length, before + 1);
  assert.equal((await runWatch(ctx)).emailed, 0);

  const after = (await api(cookie, "GET", `/api/events/${ev}`)).json.event;
  assert.equal(after.items.find((i) => i.tag === "W1").status, "pulled");
  assert.equal(after.items.find((i) => i.tag === "W2").status, "cleared");
  const notices = (await api(cookie, "GET", `/api/events/${ev}/notices`)).json.notices;
  assert.match(notices[0].text, /Glide X/);
});

test("ingest skips malformed records and keeps official CPSC rows authoritative", async () => {
  const good = { id: "20-777", agency: "CPSC", date: "2020-02-02", title: "Acme Recalls Widgets", firm: "Acme", product: "Widgets", models: "ZX100; ZX200", cat: "toy", hazard: "h", remedy: "r", url: "https://www.cpsc.gov/x", source: "cpsc" };
  const res = ctx.recalls.upsert([good, { id: "bad-date", date: "soon", title: "x" }, { id: 7, date: "2020-01-01", title: "x" }, null, { ...good, title: "Third-party copy", models: null, source: "kindlykiddo" }]);
  assert.deepEqual(res.added, ["20-777"]);
  assert.equal(ctx.recalls.get("20-777").title, "Acme Recalls Widgets");
  assert.equal(ctx.recalls.get("20-777").models, "ZX100; ZX200");
});

test("development shortcuts are off unless the site is local or it is asked for", async () => {
  const probe = async (baseUrl) => {
    const app = createApp({ ...ctx, config: { baseUrl } });
    const srv = createServer((q, s) => app(q, s)); await new Promise((r) => srv.listen(0, r));
    const j = await (await fetch(`http://127.0.0.1:${srv.address().port}/api/meta`)).json(); srv.close();
    return j.dev;
  };
  assert.equal(await probe("https://passdown.example"), false);
  assert.equal(await probe("http://localhost:8080"), true);
});
