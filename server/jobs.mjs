// Background jobs: pull new recalls, then re-screen watched items and raise alerts for new matches.
import { createRequire } from "node:module";
import { now, parseJSON } from "./db.mjs";
import { fetchCpsc, fetchKindlyKiddo } from "./ingest/sources.mjs";
const require = createRequire(import.meta.url);
const P = require("../shared/core.js");
const D = require("../shared/domain.js");

const SOURCES = {
  kindlykiddo: async () => fetchKindlyKiddo(),
  cpsc: async (db) => {
    // Incremental after the first full pull: re-read the last 60 days to catch corrections.
    const last = db.prepare("SELECT MAX(date) AS d FROM recalls WHERE source = 'cpsc'").get().d;
    let since = null;
    if (last) { const d = new Date(last); d.setUTCDate(d.getUTCDate() - 60); since = d.toISOString().slice(0, 10); }
    return fetchCpsc(since);
  },
};

export async function runIngest(ctx, names = Object.keys(SOURCES), impls = SOURCES) {
  const { db, recalls } = ctx;
  const addedAll = [];
  const report = [];
  for (const name of names) {
    const run = db.prepare("INSERT INTO ingest_runs (source, started_at) VALUES (?, ?)").run(name, now());
    try {
      const records = await impls[name](db);
      const { added, updated } = recalls.upsert(records);
      db.prepare("UPDATE ingest_runs SET finished_at = ?, added = ?, updated = ? WHERE id = ?").run(now(), added.length, updated, run.lastInsertRowid);
      addedAll.push(...added);
      report.push({ source: name, fetched: records.length, added: added.length, updated });
    } catch (e) {
      db.prepare("UPDATE ingest_runs SET finished_at = ?, error = ? WHERE id = ?").run(now(), String(e.message || e), run.lastInsertRowid);
      report.push({ source: name, error: String(e.message || e) });
    }
  }
  const alerts = addedAll.length ? await runWatch(ctx) : { gear: 0, eventItems: 0 };
  return { report, added: addedAll.length, alerts };
}

function eventWatched(org, event, today) {
  const plan = D.PLANS[org.plan] || D.PLANS.free;
  if (!plan.recheck) return false;
  if (org.plan !== "event") return true;
  const end = new Date(event.ends_on || event.created_at);
  return today - end < 90 * 86400e3;
}

// Re-screens saved gear and sold or on-floor event items. Creates one alert per (item, new recall).
export async function runWatch(ctx, today = new Date()) {
  const { db, recalls, mailer } = ctx;
  const idx = recalls.index;
  const insAlert = db.prepare("INSERT INTO alerts (user_id, org_id, gear_id, event_item_id, recall_id, created_at) VALUES (?, ?, ?, ?, ?, ?)");
  const emails = new Map(); // email -> lines
  const queue = (email, line) => { if (!emails.has(email)) emails.set(email, []); emails.get(email).push(line); };
  let gearAlerts = 0, eventAlerts = 0;

  const gear = db.prepare("SELECT g.*, u.email, u.alerts_email FROM gear g JOIN users u ON u.id = g.user_id").all();
  const updGear = db.prepare("UPDATE gear SET verdict = ?, screening = ? WHERE id = ?");
  for (const g of gear) {
    const prev = parseJSON(g.screening, {});
    const s = D.screen(parseJSON(g.item), idx, today);
    const fresh = D.newRecalls(prev.recallIds, s);
    updGear.run(s.verdict, JSON.stringify(s), g.id);
    for (const rid of fresh) {
      insAlert.run(g.user_id, null, g.id, null, rid, now()); gearAlerts++;
      const r = recalls.get(rid);
      if (g.alerts_email && r) queue(g.email, `• ${g.nickname || P.describe(parseJSON(g.item))}: ${r.title}\n  ${r.url}`);
    }
  }

  const items = db.prepare(`SELECT ei.*, e.name AS event_name, e.ends_on, e.created_at AS event_created, e.org_id, o.plan
    FROM event_items ei JOIN events e ON e.id = ei.event_id JOIN orgs o ON o.id = e.org_id WHERE ei.status IN ('sold','cleared')`).all();
  const owners = db.prepare("SELECT u.id, u.email, u.alerts_email FROM org_members m JOIN users u ON u.id = m.user_id WHERE m.org_id = ?");
  const updItem = db.prepare("UPDATE event_items SET verdict = ?, screening = ? WHERE id = ?");
  for (const it of items) {
    if (!eventWatched({ plan: it.plan }, { ends_on: it.ends_on, created_at: it.event_created }, today)) continue;
    const prev = parseJSON(it.screening, {});
    const s = D.screen(parseJSON(it.item), idx, today);
    const fresh = D.newRecalls(prev.recallIds, s);
    updItem.run(s.verdict, JSON.stringify(s), it.id);
    for (const rid of fresh) {
      const r = recalls.get(rid);
      for (const o of owners.all(it.org_id)) {
        insAlert.run(o.id, it.org_id, null, it.id, rid, now()); eventAlerts++;
        if (o.alerts_email && r) queue(o.email, `• ${it.event_name}: ${P.describe(parseJSON(it.item))}${it.tag ? " (tag " + it.tag + ")" : ""}, ${it.status}${it.buyer_contact ? ", buyer " + it.buyer_contact : ""}\n  ${r.title}\n  ${r.url}`);
      }
    }
  }

  for (const [email, lines] of emails) {
    try {
      await mailer.send({ to: email, subject: `Recall alert: ${lines.length} item${lines.length === 1 ? "" : "s"} you're watching`,
        text: `New recalls match items you're watching on Passdown:\n\n${lines.join("\n\n")}\n\nOpen Passdown to see details and next steps.` });
    } catch (e) { console.error("alert email failed", email, e.message); }
  }
  return { gear: gearAlerts, eventItems: eventAlerts };
}
