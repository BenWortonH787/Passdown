// Passdown HTTP application. Plain node:http, JSON API under /api, static web app at /.
import { createHash, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { now, parseJSON, tx } from "./db.mjs";
import { applyPurchase, endSubscription } from "./billing.mjs";
import { runIngest } from "./jobs.mjs";
const require = createRequire(import.meta.url);
const P = require("../shared/core.js");
const D = require("../shared/domain.js");

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const STATIC = {
  "/core.js": join(ROOT, "shared/core.js"),
  "/domain.js": join(ROOT, "shared/domain.js"),
};
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".webmanifest": "application/manifest+json" };
const SESSION_DAYS = 60;
const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "same-origin",
  "Content-Security-Policy": "default-src 'self'; style-src 'self' https://fonts.googleapis.com; style-src-attr 'unsafe-inline'; font-src https://fonts.gstatic.com; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
};
const sha = (s) => createHash("sha256").update(s).digest("hex");
const token = () => randomBytes(24).toString("base64url");

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
const bad = (m) => new HttpError(400, m);

// ---------- input cleaning ----------
const str = (v, n = 120) => String(v ?? "").trim().slice(0, n);
export function cleanItem(raw, index) {
  try { return D.resolveItem(raw, index); } catch (e) { throw bad(e.message); }
}
const isEmail = (e) => /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,}$/i.test(e);

// ---------- small in-memory rate limiter ----------
function limiter(max, windowMs) {
  const hits = new Map();
  let swept = Date.now();
  return (key) => {
    const t = Date.now();
    const arr = (hits.get(key) || []).filter((x) => t - x < windowMs);
    arr.push(t); hits.set(key, arr);
    if (t - swept > 60e3) { swept = t; for (const [k, v] of hits) if (!v.some((x) => t - x < windowMs)) hits.delete(k); }
    return arr.length <= max;
  };
}
// One IPv6 customer usually holds a whole /64, so limit by network, not by address.
const ipKey = (ip) => (ip.includes(":") ? ip.split(":").slice(0, 4).join(":") : ip);
// "name+anything@x" reaches the same inbox as "name@x".
const emailKey = (e) => e.replace(/\+[^@]*@/, "@");
const validDate = (v) => {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const d = new Date(v + "T00:00:00Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v && v >= "2000-01-01" && v <= "2100-12-31" ? v : null;
};

export function createApp(ctx) {
  const { db, recalls, mailer, billing, config = {} } = ctx;
  const baseUrl = config.baseUrl || process.env.BASE_URL || "http://localhost:8080";
  const secure = baseUrl.startsWith("https://");
  // Development shortcuts (on-screen sign-in links, simulated payments) are only ever on for localhost or by explicit opt-in.
  const dev = config.dev ?? (process.env.PASSDOWN_DEV === "1" || /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(baseUrl));
  const loginLimit = limiter(5, 15 * 60e3);
  // Looser per network than per inbox: a whole sale's volunteers can share one Wi-Fi address.
  const loginIpLimit = limiter(config.loginPerIp || 20, 15 * 60e3);
  const mailLimit = limiter(300, 60 * 60e3);
  const checkLimit = limiter(120, 60e3);

  // ---------- auth ----------
  function sessionUser(req) {
    const m = /(?:^|;\s*)pd_session=([^;]+)/.exec(req.headers.cookie || "");
    if (!m) return null;
    const row = db.prepare("SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?").get(sha(m[1]), now());
    return row || null;
  }
  function requireUser(req) { const u = sessionUser(req); if (!u) throw new HttpError(401, "Sign in to do that."); return u; }
  function orgFor(user) {
    let org = db.prepare("SELECT o.* FROM orgs o JOIN org_members m ON m.org_id = o.id WHERE m.user_id = ? ORDER BY o.id LIMIT 1").get(user.id);
    if (!org) {
      tx(db, () => {
        const r = db.prepare("INSERT INTO orgs (name, created_at) VALUES (?, ?)").run(user.name ? `${user.name}'s sale` : "My sale", now());
        db.prepare("INSERT INTO org_members (org_id, user_id, role) VALUES (?, ?, 'owner')").run(r.lastInsertRowid, user.id);
      });
      org = db.prepare("SELECT o.* FROM orgs o JOIN org_members m ON m.org_id = o.id WHERE m.user_id = ? LIMIT 1").get(user.id);
    }
    return org;
  }
  const period = () => new Date().toISOString().slice(0, 7);
  function orgUsage(org) {
    const month = db.prepare("SELECT items FROM usage WHERE org_id = ? AND period = ?").get(org.id, period());
    const lifetime = db.prepare("SELECT COALESCE(SUM(items), 0) AS n FROM usage WHERE org_id = ?").get(org.id).n;
    const events = db.prepare("SELECT COUNT(*) AS n FROM events WHERE org_id = ?").get(org.id).n;
    return { itemsThisMonth: month ? month.items : 0, itemsTotal: lifetime, events };
  }
  function orgView(org) {
    const u = orgUsage(org);
    return { id: org.id, name: org.name, plan: org.plan, planName: (D.PLANS[org.plan] || D.PLANS.free).name, planRenewsAt: org.plan_renews_at, eventCredits: org.event_credits, canManageBilling: Boolean(org.stripe_customer_id && billing.configured), usage: u };
  }
  function eventFor(user, id) {
    const org = orgFor(user);
    const e = db.prepare("SELECT * FROM events WHERE id = ? AND org_id = ?").get(Number(id), org.id);
    if (!e) throw new HttpError(404, "That event doesn't exist or isn't yours.");
    return { org, e };
  }

  // ---------- views ----------
  const { recallLite, resultView } = D;
  function gearView(g) {
    const item = parseJSON(g.item);
    const res = P.check(item, recalls.index);
    return { id: g.id, nickname: g.nickname, status: g.status, item, createdAt: g.created_at, result: resultView(res),
      alerts: db.prepare("SELECT COUNT(*) AS n FROM alerts WHERE gear_id = ? AND read_at IS NULL").get(g.id).n };
  }
  function eventItemView(r) {
    return { id: r.id, consignor: r.consignor, tag: r.tag, item: parseJSON(r.item), verdict: r.verdict, screening: parseJSON(r.screening), status: r.status, buyerContact: r.buyer_contact, soldAt: r.sold_at };
  }
  function eventView(e, withItems) {
    const rows = db.prepare("SELECT * FROM event_items WHERE event_id = ? ORDER BY CASE verdict WHEN 'stop' THEN 0 WHEN 'check' THEN 1 ELSE 2 END, id").all(e.id);
    const counts = { total: rows.length, stop: 0, check: 0, clear: 0, pulled: 0, decide: 0, selling: 0 };
    for (const r of rows) { counts[r.verdict]++; counts[r.status === "pulled" ? "pulled" : r.status === "intake" ? "decide" : "selling"]++; }
    const out = { id: e.id, name: e.name, startsOn: e.starts_on, endsOn: e.ends_on, itemLimit: e.item_limit, createdAt: e.created_at, counts };
    if (withItems) out.items = rows.map(eventItemView);
    return out;
  }

  // ---------- routes ----------
  const routes = [];
  const route = (method, pattern, fn) => routes.push({ method, re: new RegExp("^" + pattern.replace(/:(\w+)/g, "(?<$1>[^/]+)") + "$"), fn });

  route("GET", "/healthz", () => ({ ok: true, recalls: recalls.count }));
  route("GET", "/api/meta", () => ({
    mode: "server", recalls: { count: recalls.count, coverage: recalls.coverage }, plans: D.PLAN_ORDER.map((id) => D.PLANS[id]),
    billing: { configured: billing.configured || dev }, mail: { configured: mailer.configured }, dev,
  }));

  // checks
  route("POST", "/api/check", ({ req, body, ip }) => {
    if (!checkLimit(ipKey(ip))) throw new HttpError(429, "Too many checks in a minute. Wait a moment and try again.");
    const item = cleanItem(body.item, recalls.index);
    const res = P.check(item, recalls.index);
    // Live typing sends previews; only an explicit share stores the check and returns a link id.
    if (body.save !== true) return { id: null, result: resultView(res) };
    const id = randomBytes(6).toString("base64url");
    const user = sessionUser(req);
    db.prepare("INSERT INTO checks (id, user_id, item, verdict, screening, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(id, user ? user.id : null, JSON.stringify(item), res.verdict, JSON.stringify(D.screen(item, recalls.index)), now());
    return { id, result: resultView(res) };
  });
  route("GET", "/api/checks/:id", ({ params }) => {
    const c = db.prepare("SELECT * FROM checks WHERE id = ?").get(params.id);
    if (!c) throw new HttpError(404, "This check link isn't valid. Ask the seller for a new one.");
    const item = parseJSON(c.item);
    return { id: c.id, createdAt: c.created_at, original: { verdict: c.verdict }, result: resultView(P.check(item, recalls.index)) };
  });

  // auth
  route("POST", "/api/auth/request", async ({ body, ip }) => {
    const email = str(body.email, 254).toLowerCase();
    if (!isEmail(email)) throw bad("Enter a valid email address.");
    if (!loginIpLimit(ipKey(ip)) || !loginLimit("e:" + emailKey(email))) throw new HttpError(429, "Too many sign-in emails. Try again in 15 minutes.");
    if (!mailLimit("all")) throw new HttpError(429, "Sign-in is busy right now. Try again in a few minutes.");
    const next = typeof body.next === "string" && /^#[a-z0-9-]{1,40}$/i.test(body.next) ? body.next.slice(1) : "gear";
    const t = token() + "." + next;
    db.prepare("INSERT INTO login_tokens (token_hash, email, expires_at) VALUES (?, ?, ?)").run(sha(t), email, new Date(Date.now() + 20 * 60e3).toISOString());
    const link = `${baseUrl}/#verify-${t}`;
    await mailer.send({ to: email, subject: "Your Passdown sign-in link", text: `Open this link to sign in to Passdown. It works once and expires in 20 minutes.\n\n${link}\n\nIf you didn't ask for this, you can ignore it.` });
    return { ok: true, ...(dev ? { devLink: link } : {}) };
  });
  // The emailed link carries the token in the URL fragment and only this POST can spend it,
  // so mail scanners that fetch links can't use it up.
  route("POST", "/api/auth/verify", ({ body }) => {
    const t = str(body.token, 200);
    const row = db.prepare("SELECT * FROM login_tokens WHERE token_hash = ?").get(sha(t));
    if (!row || row.used || row.expires_at < now()) throw new HttpError(400, "That sign-in link has expired or was already used.");
    const s = token();
    tx(db, () => {
      db.prepare("UPDATE login_tokens SET used = 1 WHERE token_hash = ?").run(row.token_hash);
      let u = db.prepare("SELECT * FROM users WHERE email = ?").get(row.email);
      if (!u) { db.prepare("INSERT INTO users (email, created_at) VALUES (?, ?)").run(row.email, now()); u = db.prepare("SELECT * FROM users WHERE email = ?").get(row.email); }
      db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)").run(sha(s), u.id, new Date(Date.now() + SESSION_DAYS * 86400e3).toISOString());
    });
    const next = (/\.([a-z0-9-]{1,40})$/i.exec(t) || [])[1] || "gear";
    return { ok: true, next: "#" + next, cookie: `pd_session=${s}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${secure ? "; Secure" : ""}` };
  });
  route("POST", "/api/auth/logout", ({ req }) => {
    const m = /(?:^|;\s*)pd_session=([^;]+)/.exec(req.headers.cookie || "");
    if (m) db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(sha(m[1]));
    return { ok: true, cookie: `pd_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? "; Secure" : ""}` };
  });
  route("GET", "/api/me", ({ req }) => {
    const u = sessionUser(req);
    if (!u) return { user: null };
    const org = orgFor(u);
    return { user: { id: u.id, email: u.email, name: u.name, alertsEmail: !!u.alerts_email }, org: orgView(org),
      alertsUnread: db.prepare("SELECT COUNT(*) AS n FROM alerts WHERE user_id = ? AND read_at IS NULL").get(u.id).n };
  });
  route("PATCH", "/api/me", ({ req, body }) => {
    const u = requireUser(req);
    if (body.name !== undefined) db.prepare("UPDATE users SET name = ? WHERE id = ?").run(str(body.name, 80) || null, u.id);
    if (body.alertsEmail !== undefined) db.prepare("UPDATE users SET alerts_email = ? WHERE id = ?").run(body.alertsEmail ? 1 : 0, u.id);
    return { ok: true };
  });

  // gear
  const GEAR_STATUS = new Set(["own", "buying", "selling", "sold", "passed"]);
  route("GET", "/api/gear", ({ req }) => {
    const u = requireUser(req);
    return { gear: db.prepare("SELECT * FROM gear WHERE user_id = ? ORDER BY id DESC").all(u.id).map(gearView) };
  });
  route("POST", "/api/gear", ({ req, body }) => {
    const u = requireUser(req);
    const n = db.prepare("SELECT COUNT(*) AS n FROM gear WHERE user_id = ?").get(u.id).n;
    if (n >= 200) throw bad("You're watching 200 items, which is the limit. Remove some to add more.");
    const item = cleanItem(body.item, recalls.index);
    const s = D.screen(item, recalls.index);
    const status = GEAR_STATUS.has(body.status) ? body.status : "own";
    const r = db.prepare("INSERT INTO gear (user_id, nickname, item, status, verdict, screening, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(u.id, str(body.nickname, 80) || null, JSON.stringify(item), status, s.verdict, JSON.stringify(s), now());
    return { gear: gearView(db.prepare("SELECT * FROM gear WHERE id = ?").get(r.lastInsertRowid)) };
  });
  route("PATCH", "/api/gear/:id", ({ req, body, params }) => {
    const u = requireUser(req);
    const g = db.prepare("SELECT * FROM gear WHERE id = ? AND user_id = ?").get(Number(params.id), u.id);
    if (!g) throw new HttpError(404, "Item not found.");
    if (body.nickname !== undefined) db.prepare("UPDATE gear SET nickname = ? WHERE id = ?").run(str(body.nickname, 80) || null, g.id);
    if (body.status !== undefined && GEAR_STATUS.has(body.status)) db.prepare("UPDATE gear SET status = ? WHERE id = ?").run(body.status, g.id);
    if (body.item !== undefined) {
      const item = cleanItem(body.item, recalls.index); const s = D.screen(item, recalls.index);
      db.prepare("UPDATE gear SET item = ?, verdict = ?, screening = ? WHERE id = ?").run(JSON.stringify(item), s.verdict, JSON.stringify(s), g.id);
    }
    return { gear: gearView(db.prepare("SELECT * FROM gear WHERE id = ?").get(g.id)) };
  });
  route("DELETE", "/api/gear/:id", ({ req, params }) => {
    const u = requireUser(req);
    db.prepare("DELETE FROM gear WHERE id = ? AND user_id = ?").run(Number(params.id), u.id);
    return { ok: true };
  });

  // alerts
  route("GET", "/api/alerts", ({ req }) => {
    const u = requireUser(req);
    const rows = db.prepare(`SELECT a.*, g.nickname, g.item AS gear_item, ei.item AS event_item, ei.tag, ei.consignor, ei.status AS item_status, ei.buyer_contact, ei.event_id, e.name AS event_name
      FROM alerts a LEFT JOIN gear g ON g.id = a.gear_id LEFT JOIN event_items ei ON ei.id = a.event_item_id LEFT JOIN events e ON e.id = ei.event_id
      WHERE a.user_id = ? ORDER BY a.id DESC LIMIT 100`).all(u.id);
    return { alerts: rows.map((a) => ({ id: a.id, createdAt: a.created_at, read: !!a.read_at, recall: recallLite(recalls.get(a.recall_id)),
      gear: a.gear_id ? { id: a.gear_id, nickname: a.nickname, item: parseJSON(a.gear_item) } : null,
      eventItem: a.event_item_id ? { id: a.event_item_id, eventId: a.event_id, eventName: a.event_name, item: parseJSON(a.event_item), tag: a.tag, consignor: a.consignor, status: a.item_status } : null })).filter((a) => a.recall) };
  });
  route("POST", "/api/alerts/read", ({ req, body }) => {
    const u = requireUser(req);
    if (Array.isArray(body.ids)) for (const id of body.ids.slice(0, 500)) db.prepare("UPDATE alerts SET read_at = ? WHERE id = ? AND user_id = ? AND read_at IS NULL").run(now(), Number(id), u.id);
    else db.prepare("UPDATE alerts SET read_at = ? WHERE user_id = ? AND read_at IS NULL").run(now(), u.id);
    return { ok: true };
  });

  // org + events
  route("GET", "/api/org", ({ req }) => ({ org: orgView(orgFor(requireUser(req))) }));
  route("PATCH", "/api/org", ({ req, body }) => {
    const org = orgFor(requireUser(req));
    if (str(body.name, 80)) db.prepare("UPDATE orgs SET name = ? WHERE id = ?").run(str(body.name, 80), org.id);
    return { org: orgView(db.prepare("SELECT * FROM orgs WHERE id = ?").get(org.id)) };
  });
  route("GET", "/api/events", ({ req }) => {
    const org = orgFor(requireUser(req));
    return { events: db.prepare("SELECT * FROM events WHERE org_id = ? ORDER BY id DESC").all(org.id).map((e) => eventView(e, false)) };
  });
  route("POST", "/api/events", ({ req, body }) => {
    const org = orgFor(requireUser(req));
    const name = str(body.name, 100);
    if (!name) throw bad("Give the event a name.");
    const ok = D.canCreateEvent({ plan: org.plan, eventCredits: org.event_credits }, orgUsage(org).events);
    if (!ok.ok) throw new HttpError(402, ok.reason);
    const id = tx(db, () => {
      let limit = null;
      if (org.plan === "event") { db.prepare("UPDATE orgs SET event_credits = event_credits - 1 WHERE id = ?").run(org.id); limit = D.PLANS.event.itemsPerEvent; }
      if (org.plan === "free") limit = D.PLANS.free.itemsTotal;
      return db.prepare("INSERT INTO events (org_id, name, starts_on, ends_on, item_limit, created_at) VALUES (?, ?, ?, ?, ?, ?)")
        .run(org.id, name, validDate(body.startsOn), validDate(body.endsOn), limit, now()).lastInsertRowid;
    });
    return { event: eventView(db.prepare("SELECT * FROM events WHERE id = ?").get(id), true) };
  });
  route("GET", "/api/events/:id", ({ req, params }) => ({ event: eventView(eventFor(requireUser(req), params.id).e, true) }));
  route("PATCH", "/api/events/:id", ({ req, params, body }) => {
    const { e } = eventFor(requireUser(req), params.id);
    if (str(body.name, 100)) db.prepare("UPDATE events SET name = ? WHERE id = ?").run(str(body.name, 100), e.id);
    if (body.startsOn !== undefined) db.prepare("UPDATE events SET starts_on = ? WHERE id = ?").run(validDate(body.startsOn), e.id);
    if (body.endsOn !== undefined) db.prepare("UPDATE events SET ends_on = ? WHERE id = ?").run(validDate(body.endsOn), e.id);
    return { event: eventView(db.prepare("SELECT * FROM events WHERE id = ?").get(e.id), false) };
  });
  route("DELETE", "/api/events/:id", ({ req, params }) => {
    const { e } = eventFor(requireUser(req), params.id);
    db.prepare("DELETE FROM events WHERE id = ?").run(e.id);
    return { ok: true };
  });
  route("POST", "/api/events/:id/items", ({ req, params, body }) => {
    const { org, e } = eventFor(requireUser(req), params.id);
    const parsed = typeof body.csv === "string" ? D.parseIntake(body.csv).items
      : Array.isArray(body.items) ? body.items.filter((x) => x && typeof x === "object").map((x) => ({ item: x.item, consignor: x.consignor, tag: x.tag })) : [];
    if (!parsed.length) throw bad("No items found. Paste one item per line: category, brand, model, made.");
    if (parsed.length > 6000) throw bad("Import at most 6,000 items at a time.");
    const u = orgUsage(org);
    // Counted by items ever added, so deleting rows doesn't hand the allowance back.
    const gate = D.canAddItems({ plan: org.plan, itemsThisMonth: u.itemsThisMonth, itemsLifetime: u.itemsTotal }, { itemCount: e.items_added, itemLimit: e.item_limit }, parsed.length);
    let rows = parsed, limited = null;
    if (!gate.ok) { rows = parsed.slice(0, gate.left); limited = { skipped: parsed.length - rows.length, reason: gate.reason }; }
    const ins = db.prepare("INSERT INTO event_items (event_id, consignor, tag, item, verdict, screening, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
    let added = 0; const errors = [];
    tx(db, () => {
      rows.forEach((x, i) => {
        let item;
        try { item = cleanItem(x.item, recalls.index); } catch (err) { errors.push({ row: i + 1, error: err.message }); return; }
        const s = D.screen(item, recalls.index);
        ins.run(e.id, str(x.consignor, 60) || null, str(x.tag, 60) || null, JSON.stringify(item), s.verdict, JSON.stringify(s), s.verdict === "stop" ? "pulled" : s.verdict === "check" ? "intake" : "cleared", now());
        added++;
      });
      db.prepare("INSERT INTO usage (org_id, period, items) VALUES (?, ?, ?) ON CONFLICT(org_id, period) DO UPDATE SET items = items + excluded.items").run(org.id, period(), added);
      db.prepare("UPDATE events SET items_added = items_added + ? WHERE id = ?").run(added, e.id);
    });
    return { added, errors, limited, event: eventView(e, true) };
  });
  const ITEM_STATUS = new Set(["intake", "pulled", "cleared", "sold"]);
  route("PATCH", "/api/events/:id/items/:iid", ({ req, params, body }) => {
    const { e } = eventFor(requireUser(req), params.id);
    const it = db.prepare("SELECT * FROM event_items WHERE id = ? AND event_id = ?").get(Number(params.iid), e.id);
    if (!it) throw new HttpError(404, "Item not found.");
    if (body.status && ITEM_STATUS.has(body.status)) db.prepare("UPDATE event_items SET status = ?, sold_at = ? WHERE id = ?").run(body.status, body.status === "sold" ? now() : null, it.id);
    if (body.buyerContact !== undefined) db.prepare("UPDATE event_items SET buyer_contact = ? WHERE id = ?").run(str(body.buyerContact, 120) || null, it.id);
    return { item: eventItemView(db.prepare("SELECT * FROM event_items WHERE id = ?").get(it.id)) };
  });
  route("DELETE", "/api/events/:id/items/:iid", ({ req, params }) => {
    const { e } = eventFor(requireUser(req), params.id);
    db.prepare("DELETE FROM event_items WHERE id = ? AND event_id = ?").run(Number(params.iid), e.id);
    return { ok: true };
  });
  route("POST", "/api/events/:id/recheck", ({ req, params }) => {
    const { e } = eventFor(requireUser(req), params.id);
    const rows = db.prepare("SELECT * FROM event_items WHERE event_id = ?").all(e.id);
    const upd = db.prepare("UPDATE event_items SET verdict = ?, screening = ?, status = ? WHERE id = ?");
    const changed = [];
    tx(db, () => {
      for (const r of rows) {
        const prev = parseJSON(r.screening, {});
        const s = D.screen(parseJSON(r.item), recalls.index);
        const fresh = D.newRecalls(prev.recallIds, s);
        if (fresh.length || s.verdict !== r.verdict) changed.push({ id: r.id, from: r.verdict, to: s.verdict, newRecalls: fresh.map((id) => recallLite(recalls.get(id))) });
        upd.run(s.verdict, JSON.stringify(s), D.statusAfter(r.status, r.verdict, s.verdict), r.id);
      }
    });
    return { checked: rows.length, changed, event: eventView(e, true) };
  });
  route("GET", "/api/events/:id/export.csv", ({ req, params }) => {
    const { e } = eventFor(requireUser(req), params.id);
    const rows = db.prepare("SELECT * FROM event_items WHERE event_id = ? ORDER BY id").all(e.id);
    const csv = D.toCSV([["tag", "consignor", "category", "brand", "model", "made", "result", "status", "reasons"],
      ...rows.map((r) => { const it = parseJSON(r.item); const s = parseJSON(r.screening, {}); return [r.tag, r.consignor, P.CATS[it.cat].name, it.brand, it.model, it.made, P.VERDICTS[r.verdict].short, { pulled: "Pulled", cleared: "OK to sell", intake: "To decide", sold: "Sold" }[r.status] || r.status, (s.reasons || []).map((x) => x.title).join("; ")]; })]);
    return { raw: csv, type: "text/csv; charset=utf-8", filename: `${e.name.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}-screening.csv` };
  });
  route("GET", "/api/events/:id/notices", ({ req, params }) => {
    const { e } = eventFor(requireUser(req), params.id);
    const rows = db.prepare("SELECT * FROM event_items WHERE event_id = ? AND status = 'pulled'").all(e.id).map(eventItemView);
    const by = new Map();
    for (const r of rows) { const k = r.consignor || ""; if (!by.has(k)) by.set(k, []); by.get(k).push(r); }
    return { notices: [...by].map(([consignor, items]) => ({ consignor, count: items.length, text: D.consignorNotice(e.name, consignor, items) })) };
  });

  // billing
  route("POST", "/api/billing/checkout", async ({ req, body }) => {
    const u = requireUser(req); const org = orgFor(u);
    const plan = D.PLANS[body.plan];
    if (!plan || !plan.price) throw bad("Choose a paid plan.");
    if (billing.configured) return billing.createCheckout({ org, planId: body.plan, email: u.email });
    if (!dev) throw new HttpError(503, "Payments aren't set up yet.");
    applyPurchase(db, { orgId: org.id, planId: body.plan, paymentId: "dev_" + token(), amount: 0 });
    return { applied: true, org: orgView(db.prepare("SELECT * FROM orgs WHERE id = ?").get(org.id)) };
  });
  route("POST", "/api/billing/portal", async ({ req }) => {
    const org = orgFor(requireUser(req));
    if (!billing.configured || !org.stripe_customer_id) throw new HttpError(409, "There's no paid subscription to manage on this account.");
    return billing.createPortal({ org });
  });
  route("POST", "/api/billing/webhook", async ({ raw, req }) => {
    let evt;
    try { evt = billing.verifyWebhook(raw, req.headers["stripe-signature"]); } catch (e) { throw bad(e.message); }
    const obj = (evt.data && evt.data.object) || {};
    if (evt.type === "checkout.session.completed") {
      const meta = obj.metadata || {};
      const org = db.prepare("SELECT * FROM orgs WHERE id = ?").get(Number(meta.org_id) || 0);
      const paid = obj.payment_status === "paid" || obj.payment_status === "no_payment_required";
      if (org && paid && applyPurchase(db, { orgId: org.id, planId: meta.plan, paymentId: obj.id, amount: obj.amount_total })) {
        if (obj.customer) db.prepare("UPDATE orgs SET stripe_customer_id = ? WHERE id = ?").run(String(obj.customer), org.id);
        if (obj.subscription) {
          // Changing plan starts a new subscription, so stop billing for the one it replaces.
          const old = org.stripe_subscription_id;
          db.prepare("UPDATE orgs SET stripe_subscription_id = ? WHERE id = ?").run(String(obj.subscription), org.id);
          if (old && old !== obj.subscription) { try { await billing.cancelSubscription(old); } catch (e) { console.error("could not cancel replaced subscription", old, e.message); } }
        }
      }
    }
    if (evt.type === "customer.subscription.deleted") endSubscription(db, String(obj.id || ""));
    if (evt.type === "invoice.paid" && obj.subscription) {
      const end = obj.lines && obj.lines.data && obj.lines.data[0] && obj.lines.data[0].period && obj.lines.data[0].period.end;
      if (end) db.prepare("UPDATE orgs SET plan_renews_at = ? WHERE stripe_subscription_id = ?").run(new Date(end * 1000).toISOString(), String(obj.subscription));
    }
    return { received: true };
  });

  // admin
  route("POST", "/api/admin/ingest", async ({ req, body }) => {
    const want = config.adminToken || process.env.ADMIN_TOKEN;
    if (!want || req.headers.authorization !== `Bearer ${want}`) throw new HttpError(403, "Forbidden.");
    return runIngest(ctx, Array.isArray(body.sources) ? body.sources : undefined);
  });

  // ---------- dispatcher ----------
  async function readBody(req, limit) {
    const chunks = []; let size = 0;
    for await (const c of req) { size += c.length; if (size > limit) throw new HttpError(413, "That upload is too large. Split it into smaller lists."); chunks.push(c); }
    return Buffer.concat(chunks).toString("utf8");
  }
  async function serveStatic(pathname, res) {
    let file = STATIC[pathname];
    if (!file) {
      const rel = normalize(pathname === "/" ? "/index.html" : pathname).replace(/^(\.\.[/\\])+/, "");
      file = join(ROOT, "web", rel);
      if (!file.startsWith(join(ROOT, "web"))) return false;
    }
    try {
      const data = await readFile(file);
      res.writeHead(200, { "Content-Type": MIME[extname(file)] || "application/octet-stream", "Cache-Control": extname(file) === ".html" ? "no-cache" : "public, max-age=300", ...SECURITY_HEADERS });
      res.end(data);
      return true;
    } catch { return false; }
  }

  return async function handler(req, res) {
    let url;
    // A malformed request line must never take the process down.
    try { url = new URL(req.url, baseUrl); } catch { res.writeHead(400, { "Content-Type": "text/plain" }); res.end("Bad request"); return; }
    const send = (status, obj, headers = {}) => {
      res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...headers });
      res.end(JSON.stringify(obj));
    };
    try {
      const r = routes.find((x) => x.method === req.method && x.re.test(url.pathname));
      if (!r) {
        if (req.method === "GET" && !url.pathname.startsWith("/api/") && (await serveStatic(url.pathname, res))) return;
        return send(404, { error: "Not found." });
      }
      // CSRF: state-changing API calls must be same-origin JSON (the Stripe webhook is signed instead).
      const isWebhook = url.pathname === "/api/billing/webhook";
      if (req.method !== "GET" && !isWebhook) {
        const origin = req.headers.origin;
        if (origin && origin !== new URL(baseUrl).origin && origin !== `http://${req.headers.host}` && origin !== `https://${req.headers.host}`) throw new HttpError(403, "Cross-site request blocked.");
        // Requests that carry a body must be JSON; DELETE has none and is covered by the origin check.
        if (req.method !== "DELETE" && !(req.headers["content-type"] || "").startsWith("application/json")) throw new HttpError(415, "Send JSON.");
      }
      const raw = req.method === "GET" ? "" : await readBody(req, isWebhook ? 1e6 : 4e6);
      const body = raw && !isWebhook ? parseJSON(raw, null) : {};
      if (body === null || typeof body !== "object" || Array.isArray(body)) throw bad("That request body isn't valid JSON.");
      const ip = (req.headers["fly-client-ip"] || req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").toString().split(",")[0].trim();
      const out = await r.fn({ req, url, params: r.re.exec(url.pathname).groups || {}, body, raw, ip });
      if (out && out.redirect) { res.writeHead(302, { Location: out.redirect, ...(out.cookie ? { "Set-Cookie": out.cookie } : {}) }); return res.end(); }
      if (out && out.raw !== undefined) {
        res.writeHead(200, { "Content-Type": out.type, "Content-Disposition": `attachment; filename="${out.filename}"`, "Cache-Control": "no-store" });
        return res.end(out.raw);
      }
      const { cookie, ...rest } = out || {};
      send(200, rest, cookie ? { "Set-Cookie": cookie } : {});
    } catch (e) {
      const status = e.status || 500;
      if (status === 500) console.error(e);
      send(status, { error: status === 500 ? "Something went wrong on our side. Try again in a minute." : e.message });
    }
  };
}
