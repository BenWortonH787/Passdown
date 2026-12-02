import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createHmac } from "node:crypto";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { openDb } from "../server/db.mjs";
import { RecallStore } from "../server/recalls.mjs";
import { createMailer } from "../server/mailer.mjs";
import { createBilling } from "../server/billing.mjs";
import { createApp } from "../server/app.mjs";
import { runIngest } from "../server/jobs.mjs";
import { normalizeCpsc, fetchCpsc } from "../server/ingest/sources.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
let server, base, ctx, cookie = "";
const WHSEC = "whsec_test";

before(async () => {
  const db = openDb(":memory:");
  const recalls = new RecallStore(db);
  recalls.seedIfEmpty(join(root, "data/seed-recalls.json"));
  ctx = { db, recalls, mailer: createMailer({ log: () => {} }), billing: createBilling({ webhookSecret: WHSEC }), config: { dev: true, adminToken: "admintok" } };
  server = createServer(createApp(ctx));
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
  ctx.config.baseUrl = base;
});
after(() => server.close());

async function api(method, path, body, headers = {}) {
  const res = await fetch(base + path, {
    method, redirect: "manual",
    headers: { ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers },
    body: body !== undefined ? (typeof body === "string" ? body : JSON.stringify(body)) : undefined,
  });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text, headers: res.headers };
}

test("serves the web app and metadata", async () => {
  const meta = await api("GET", "/api/meta");
  assert.equal(meta.status, 200);
  assert.equal(meta.json.recalls.count, 211);
  assert.equal(meta.json.recalls.coverage.from, "2025-10-09");
  assert.equal(meta.json.recalls.coverage.cpscFull, false);
  const core = await fetch(base + "/core.js");
  assert.equal(core.status, 200);
});

test("anonymous check returns a verdict and a shareable link", async () => {
  const preview = await api("POST", "/api/check", { item: { cat: "sleeper", brand: "Fisher-Price", model: "Rock 'n Play Sleeper", made: "2017-05" } });
  assert.equal(preview.json.id, null, "previews are not stored");
  const r = await api("POST", "/api/check", { save: true, item: { cat: "sleeper", brand: "Fisher-Price", model: "Rock 'n Play Sleeper", made: "2017-05" } });
  assert.equal(r.status, 200);
  assert.equal(r.json.result.verdict, "stop");
  const shared = await api("GET", "/api/checks/" + r.json.id);
  assert.equal(shared.json.result.verdict, "stop");
  assert.equal((await api("GET", "/api/checks/nope")).status, 404);
  const typed = await api("POST", "/api/check", { item: { q: "graco snugride 35 car seat", made: "2017-03" } });
  assert.deepEqual([typed.json.result.item.brand, typed.json.result.item.cat], ["Graco", "car-seat"]);
  assert.equal(typed.json.result.report.length, 3);
  assert.ok(typed.json.result.steps.length > 0);
  const page = await fetch(base + "/");
  assert.match(page.headers.get("content-security-policy"), /default-src 'self'/);
});

test("rejects empty items and non-JSON or cross-site posts", async () => {
  assert.equal((await api("POST", "/api/check", { item: { cat: "toy" } })).status, 400);
  assert.equal((await api("POST", "/api/check", "x=1", { "Content-Type": "application/x-www-form-urlencoded" })).status, 415);
  assert.equal((await api("POST", "/api/check", { item: { brand: "a" } }, { Origin: "https://evil.example" })).status, 403);
});

test("magic-link sign in", async () => {
  assert.equal((await api("GET", "/api/gear")).status, 401);
  const r = await api("POST", "/api/auth/request", { email: "Organizer@Example.com", next: "#sales" });
  const token = r.json.devLink.split("#verify-")[1];
  assert.ok(token.endsWith(".sales"));
  assert.match(ctx.mailer.outbox.at(-1).text, /#verify-/);
  // Fetching the emailed link (as a mail scanner would) spends nothing: only the page's POST signs in.
  assert.equal((await fetch(base + "/")).status, 200);
  assert.equal((await api("POST", "/api/auth/verify", { token: "wrong.sales" })).status, 400);
  const v = await api("POST", "/api/auth/verify", { token });
  assert.equal(v.status, 200);
  assert.equal(v.json.next, "#sales");
  cookie = v.headers.get("set-cookie").split(";")[0];
  assert.equal((await api("POST", "/api/auth/verify", { token })).status, 400, "links work once");
  const me = await api("GET", "/api/me");
  assert.equal(me.json.user.email, "organizer@example.com");
  assert.equal(me.json.org.plan, "free");
});

test("gear: save, list, update, delete", async () => {
  const add = await api("POST", "/api/gear", { item: { cat: "car-seat", brand: "Chicco", model: "KeyFit 30", made: "2023-08", extras: { expires: "2030-08", crash: "no" } }, nickname: "Grey infant seat" });
  assert.equal(add.status, 200);
  assert.equal(add.json.gear.nickname, "Grey infant seat");
  const list = await api("GET", "/api/gear");
  assert.equal(list.json.gear.length, 1);
  assert.equal(list.json.gear[0].result.headline, "No problems found so far");
  const upd = await api("PATCH", "/api/gear/" + add.json.gear.id, { nickname: "Infant seat" });
  assert.equal(upd.json.gear.nickname, "Infant seat");
});

let eventId;
test("events: free plan screens up to its limit and blocks a second event", async () => {
  const ev = await api("POST", "/api/events", { name: "Spring Kids Sale", startsOn: "2027-03-12", endsOn: "2027-03-14" });
  assert.equal(ev.status, 200);
  eventId = ev.json.event.id;
  const csv = "tag,consignor,category,brand,model,made\nA1,Jones,sleeper,Fisher-Price,Rock 'n Play Sleeper,2016-10\nA2,Jones,stroller,UPPAbaby,Cruz V2,2026-04\nB1,Lee,crib,Stork Craft,drop-side crib,2008\nB2,Lee,crib,Delta,Classic crib,";
  const imp = await api("POST", `/api/events/${eventId}/items`, { csv });
  assert.equal(imp.json.added, 4);
  assert.deepEqual([imp.json.event.counts.pulled, imp.json.event.counts.decide, imp.json.event.counts.selling], [2, 1, 1]);
  const byTag = (t) => imp.json.event.items.find((i) => i.tag === t);
  assert.equal(byTag("A1").status, "pulled", "flagged items are pulled automatically");
  assert.equal(byTag("B2").status, "intake", "items that need a look wait for a decision");
  assert.equal(byTag("A2").status, "cleared");
  assert.ok(byTag("A1").screening.reasons.every((r) => r.area));
  const decided = await api("PATCH", `/api/events/${eventId}/items/${byTag("B2").id}`, { status: "cleared" });
  assert.equal(decided.json.item.status, "cleared");
  const big = Array.from({ length: 200 }, (_, i) => `toy,Brand${i},Puzzle ${i},2024`).join("\n");
  const lim = await api("POST", `/api/events/${eventId}/items`, { csv: big });
  assert.equal(lim.json.added, 146);
  assert.ok(lim.json.limited.skipped === 54 && /150 items/.test(lim.json.limited.reason));
  assert.equal((await api("POST", "/api/events", { name: "Fall sale" })).status, 402);
});

test("events: notices, export and recheck", async () => {
  const n = await api("GET", `/api/events/${eventId}/notices`);
  assert.deepEqual(n.json.notices.map((x) => x.consignor).sort(), ["Jones", "Lee"]);
  assert.match(n.json.notices.find((x) => x.consignor === "Jones").text, /Rock 'n Play/);
  const csv = await fetch(`${base}/api/events/${eventId}/export.csv`, { headers: { Cookie: cookie } });
  assert.match(csv.headers.get("content-disposition"), /spring-kids-sale-screening\.csv/);
  assert.match(await csv.text(), /^tag,consignor,category/);
  const re = await api("POST", `/api/events/${eventId}/recheck`, {});
  assert.equal(re.json.checked, 150);
  const expired = ctx.db.prepare("INSERT INTO login_tokens (token_hash, email, expires_at) VALUES ('old', 'x@example.com', '2020-01-01T00:00:00Z')").run();
  const { cleanup } = await import("../server/jobs.mjs");
  cleanup(ctx.db);
  assert.equal(ctx.db.prepare("SELECT COUNT(*) AS n FROM login_tokens WHERE token_hash = 'old'").get().n, 0);
});

test("billing: dev upgrade, then webhook purchase is verified and idempotent", async () => {
  const up = await api("POST", "/api/billing/checkout", { plan: "season" });
  assert.equal(up.json.org.plan, "season");
  const more = await api("POST", `/api/events/${eventId}/items`, { csv: "toy,Acme,Blocks,2026" });
  assert.equal(more.json.added, 1, "upgrading lifts the free-plan cap on the event already started");
  assert.equal((await api("POST", "/api/events", { name: "Fall sale" })).status, 200);

  const me = await api("GET", "/api/me");
  const payload = JSON.stringify({ type: "checkout.session.completed", data: { object: { id: "cs_1", amount_total: 4900, customer: "cus_1", payment_status: "paid", metadata: { org_id: String(me.json.org.id), plan: "event" } } } });
  const t = Math.floor(Date.now() / 1000);
  const sig = createHmac("sha256", WHSEC).update(`${t}.${payload}`).digest("hex");
  const hook = (s) => fetch(base + "/api/billing/webhook", { method: "POST", headers: { "Stripe-Signature": s, "Content-Type": "application/json" }, body: payload });
  assert.equal((await hook(`t=${t},v1=${"0".repeat(64)}`)).status, 400, "bad signature is rejected");
  assert.equal((await hook(`t=${t},v1=${sig}`)).status, 200);
  assert.equal((await hook(`t=${t},v1=${sig}`)).status, 200);
  const after = await api("GET", "/api/me");
  assert.equal(after.json.org.plan, "season", "an event pass never downgrades a subscription");
  assert.equal(after.json.org.eventCredits, 1, "retried webhook applied once");
});

test("recall watch: a new recall alerts owners of saved gear and sold event items", async () => {
  const ev = await api("GET", `/api/events/${eventId}`);
  const stroller = ev.json.event.items.find((i) => i.tag === "A2");
  assert.equal(stroller.status, "cleared", "anything not pulled is watched, with no need to mark it sold");
  const mailsBefore = ctx.mailer.outbox.length;
  const fake = {
    test: async () => [
      { id: "27-999", agency: "CPSC", date: "2026-12-01", title: "UPPAbaby Recalls Cruz V2 Strollers Due to Fall Hazard", firm: "UPPAbaby", product: "Cruz V2 Strollers", cat: "stroller", hazard: "The frame can collapse.", remedy: "Stop using and contact UPPAbaby.", url: "https://www.cpsc.gov/Recalls/2027/example", source: "cpsc" },
      { id: "27-998", agency: "CPSC", date: "2026-12-01", title: "Chicco Recalls KeyFit 30 Infant Car Seats", firm: "Chicco", product: "KeyFit 30 Infant Car Seats", cat: "car-seat", hazard: "Buckle may release.", remedy: "Get a free buckle.", url: "https://www.cpsc.gov/Recalls/2027/example2", source: "cpsc" },
    ],
  };
  const r = await runIngest(ctx, ["test"], fake);
  assert.equal(r.added, 2);
  assert.equal(r.alerts.eventItems, 1);
  assert.equal(r.alerts.gear, 1);
  const mail = ctx.mailer.outbox.slice(mailsBefore);
  assert.equal(mail.length, 1, "one digest email per person");
  assert.match(mail[0].text, /consignor Jones/);
  const alerts = await api("GET", "/api/alerts");
  assert.equal(alerts.json.alerts.length, 2);
  assert.equal((await api("GET", "/api/me")).json.alertsUnread, 2);
  await api("POST", "/api/alerts/read", {});
  assert.equal((await api("GET", "/api/me")).json.alertsUnread, 0);
  const second = await runIngest(ctx, ["test"], fake);
  assert.equal(second.added, 0, "re-ingesting the same records adds nothing");
});

test("admin ingest requires the token", async () => {
  assert.equal((await api("POST", "/api/admin/ingest", {})).status, 403);
});

test("CPSC normalizer and windowed fetch", async () => {
  const rec = { RecallID: 1, RecallNumber: "19-094", RecallDate: "2019-04-12T00:00:00", Title: "Fisher-Price Recalls Rock 'n Play Sleepers Due to Reports of Deaths",
    URL: "https://www.cpsc.gov/x", Products: [{ Name: "Rock 'n Play Sleeper", Model: "CHP55; CJJ52" }], Manufacturers: [{ Name: "Fisher-Price" }], Hazards: [{ Name: "Infants rolled over." }], Remedies: [{ Name: "Refund" }] };
  const n = normalizeCpsc(rec);
  assert.deepEqual([n.id, n.date, n.firm, n.models, n.cat], ["19-094", "2019-04-12", "Fisher-Price", "CHP55; CJJ52", "sleep"]);
  const calls = [];
  const fake = async (url) => { calls.push(String(url)); return { ok: true, json: async () => [rec] }; };
  const out = await fetchCpsc("2025-10-01", fake, new Date("2026-06-01"));
  assert.equal(calls.length, 2);
  assert.match(calls[0], /RecallDateStart=2025-10-01/);
  assert.equal(out.length, 2);
});

test("logout ends the session", async () => {
  const r = await api("POST", "/api/auth/logout", {});
  assert.match(r.headers.get("set-cookie"), /Max-Age=0/);
  cookie = "";
  assert.equal((await api("GET", "/api/gear")).status, 401);
});
