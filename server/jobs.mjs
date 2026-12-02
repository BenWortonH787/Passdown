// Background jobs: pull new recalls, then re-screen watched items and raise alerts for new matches.
import { createRequire } from "node:module";
import { now, parseJSON, tx } from "./db.mjs";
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

// Housekeeping: expired sign-in links and sessions, and shared checks older than six months.
export function cleanup(db) {
  const t = now();
  db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(t);
  db.prepare("DELETE FROM login_tokens WHERE expires_at < ?").run(t);
  db.prepare("DELETE FROM checks WHERE created_at < ?").run(new Date(Date.now() - 183 * 86400e3).toISOString());
}

export async function runIngest(ctx, names = Object.keys(SOURCES), impls = SOURCES) {
  const { db, recalls } = ctx;
  cleanup(db);
  let added = 0;
  const report = [];
  for (const name of names) {
    const run = db.prepare("INSERT INTO ingest_runs (source, started_at) VALUES (?, ?)").run(name, now());
    try {
      const records = await impls[name](db);
      const res = recalls.upsert(records);
      db.prepare("UPDATE ingest_runs SET finished_at = ?, added = ?, updated = ? WHERE id = ?").run(now(), res.added.length, res.updated, run.lastInsertRowid);
      added += res.added.length;
      report.push({ source: name, fetched: records.length, added: res.added.length, updated: res.updated });
    } catch (e) {
      db.prepare("UPDATE ingest_runs SET finished_at = ?, error = ? WHERE id = ?").run(now(), String(e.message || e), run.lastInsertRowid);
      report.push({ source: name, error: String(e.message || e) });
    }
  }
  // Always re-screen: an earlier run may have stopped between the import and the watch, and updates count too.
  const alerts = await runWatch(ctx);
  return { report, added, alerts };
}

function eventWatched(org, event, today) {
  const plan = D.PLANS[org.plan] || D.PLANS.free;
  if (!plan.recheck) return false;
  if (org.plan !== "event") return true;
  const end = new Date(event.ends_on || event.created_at);
  return Number.isNaN(end.getTime()) || today - end < 90 * 86400e3;
}

// Re-screens saved gear and every event item that wasn't pulled, and records one alert per (person, item, recall).
export async function runWatch(ctx, today = new Date()) {
  const { db, recalls } = ctx;
  const idx = recalls.index;
  const insAlert = db.prepare("INSERT OR IGNORE INTO alerts (user_id, org_id, gear_id, event_item_id, recall_id, created_at) VALUES (?, ?, ?, ?, ?, ?)");
  const recentCut = new Date(today.getTime() - 90 * 86400e3).toISOString().slice(0, 10);
  // Is a newly matching recall worth an alert? A recent recall always is. An old one that only now reached our
  // records (a history backfill) is worth it only for a real product match the person hasn't been told about.
  const worth = (rid, s, prev) => {
    const r = recalls.get(rid);
    if (!r) return false;
    if (r.date >= recentCut) return true;
    if (!(s.strongIds || []).includes(rid)) return false;
    return !(prev.recallIds || []).some((id) => String(id).startsWith("LM-"));
  };
  let gearAlerts = 0, eventAlerts = 0, pulled = 0;
  const failed = [];

  tx(db, () => {
    const updGear = db.prepare("UPDATE gear SET verdict = ?, screening = ? WHERE id = ?");
    for (const g of db.prepare("SELECT * FROM gear").all()) {
      try {
        const prev = parseJSON(g.screening, {}) || {};
        const s = D.screen(parseJSON(g.item), idx, today);
        updGear.run(s.verdict, JSON.stringify(s), g.id);
        for (const rid of D.newRecalls(prev.recallIds, s)) if (worth(rid, s, prev)) gearAlerts += Number(insAlert.run(g.user_id, null, g.id, null, rid, now()).changes);
      } catch (e) { failed.push("gear " + g.id + ": " + e.message); }
    }
    const items = db.prepare(`SELECT ei.*, e.ends_on, e.created_at AS event_created, e.org_id, o.plan
      FROM event_items ei JOIN events e ON e.id = ei.event_id JOIN orgs o ON o.id = e.org_id WHERE ei.status != 'pulled'`).all();
    const owners = db.prepare("SELECT user_id FROM org_members WHERE org_id = ?");
    const updItem = db.prepare("UPDATE event_items SET verdict = ?, screening = ?, status = ? WHERE id = ?");
    for (const it of items) {
      try {
        if (!eventWatched({ plan: it.plan }, { ends_on: it.ends_on, created_at: it.event_created }, today)) continue;
        const prev = parseJSON(it.screening, {}) || {};
        const s = D.screen(parseJSON(it.item), idx, today);
        // Newly flagged stock comes off the floor, so the pull list and the consignor notes include it.
        const status = D.statusAfter(it.status, it.verdict, s.verdict);
        if (status !== it.status) pulled++;
        updItem.run(s.verdict, JSON.stringify(s), status, it.id);
        for (const rid of D.newRecalls(prev.recallIds, s)) {
          if (!worth(rid, s, prev)) continue;
          for (const o of owners.all(it.org_id)) eventAlerts += Number(insAlert.run(o.user_id, it.org_id, null, it.id, rid, now()).changes);
        }
      } catch (e) { failed.push("item " + it.id + ": " + e.message); }
    }
  });
  if (failed.length) console.error(`recall watch: ${failed.length} item(s) could not be re-screened`, failed.slice(0, 5));
  const emailed = await sendAlertEmails(ctx);
  return { gear: gearAlerts, eventItems: eventAlerts, pulled, emailed };
}

// Sends one digest per person for alerts not yet emailed. A failed send leaves them queued for the next run.
export async function sendAlertEmails(ctx) {
  const { db, recalls, mailer } = ctx;
  const rows = db.prepare(`SELECT a.id, a.recall_id, u.email, u.alerts_email, g.nickname, g.item AS gear_item,
      ei.item AS event_item, ei.tag, ei.consignor, e.name AS event_name
    FROM alerts a JOIN users u ON u.id = a.user_id LEFT JOIN gear g ON g.id = a.gear_id
      LEFT JOIN event_items ei ON ei.id = a.event_item_id LEFT JOIN events e ON e.id = ei.event_id
    WHERE a.emailed_at IS NULL ORDER BY a.id LIMIT 5000`).all();
  const mark = db.prepare("UPDATE alerts SET emailed_at = ? WHERE id = ?");
  const byEmail = new Map();
  for (const a of rows) {
    const r = recalls.get(a.recall_id);
    // Nothing to send for people who turned emails off, or for a recall that has since been withdrawn.
    if (!a.alerts_email || !r || (!a.gear_item && !a.event_item)) { mark.run(now(), a.id); continue; }
    const line = a.gear_item
      ? `• ${a.nickname || P.describe(parseJSON(a.gear_item))}: ${r.title}\n  ${r.url}`
      : `• ${a.event_name}: ${P.describe(parseJSON(a.event_item))}${a.tag ? " (tag " + a.tag + ")" : ""}${a.consignor ? ", consignor " + a.consignor : ""}\n  ${r.title}\n  ${r.url}`;
    if (!byEmail.has(a.email)) byEmail.set(a.email, { ids: [], lines: [] });
    const b = byEmail.get(a.email); b.ids.push(a.id); b.lines.push(line);
  }
  let sent = 0;
  for (const [email, b] of byEmail) {
    try {
      await mailer.send({ to: email, subject: `Recall alert: ${b.lines.length} item${b.lines.length === 1 ? "" : "s"} you're watching`,
        text: `These recalls match items you're watching on Passdown:\n\n${b.lines.join("\n\n")}\n\nOpen Passdown to see the details and what to do next.` });
      const t = now();
      for (const id of b.ids) mark.run(t, id);
      sent++;
    } catch (e) { console.error("alert email failed, will retry next run:", e.message); }
  }
  return sent;
}
