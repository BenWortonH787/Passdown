// SQLite storage via Node's built-in driver (Node 22.5+). No native dependencies.
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

const MIGRATIONS = [
  `CREATE TABLE users (
     id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT, created_at TEXT NOT NULL,
     alerts_email INTEGER NOT NULL DEFAULT 1);
   CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at TEXT NOT NULL);
   CREATE TABLE login_tokens (token_hash TEXT PRIMARY KEY, email TEXT NOT NULL, expires_at TEXT NOT NULL, used INTEGER NOT NULL DEFAULT 0);
   CREATE TABLE recalls (
     id TEXT PRIMARY KEY, agency TEXT NOT NULL, date TEXT NOT NULL, title TEXT NOT NULL, firm TEXT, product TEXT, models TEXT,
     cat TEXT, hazard TEXT, remedy TEXT, url TEXT, source TEXT, ingested_at TEXT NOT NULL);
   CREATE INDEX recalls_date ON recalls(date);
   CREATE TABLE checks (
     id TEXT PRIMARY KEY, user_id INTEGER REFERENCES users(id) ON DELETE SET NULL, item TEXT NOT NULL,
     verdict TEXT NOT NULL, screening TEXT NOT NULL, created_at TEXT NOT NULL);
   CREATE TABLE gear (
     id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, nickname TEXT, item TEXT NOT NULL,
     status TEXT NOT NULL DEFAULT 'own', verdict TEXT, screening TEXT, created_at TEXT NOT NULL);
   CREATE TABLE orgs (
     id INTEGER PRIMARY KEY, name TEXT NOT NULL, plan TEXT NOT NULL DEFAULT 'free', plan_renews_at TEXT,
     event_credits INTEGER NOT NULL DEFAULT 0, stripe_customer_id TEXT, created_at TEXT NOT NULL);
   CREATE TABLE org_members (org_id INTEGER NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     role TEXT NOT NULL DEFAULT 'owner', PRIMARY KEY (org_id, user_id));
   CREATE TABLE events (
     id INTEGER PRIMARY KEY, org_id INTEGER NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, name TEXT NOT NULL,
     starts_on TEXT, ends_on TEXT, item_limit INTEGER, created_at TEXT NOT NULL);
   CREATE TABLE event_items (
     id INTEGER PRIMARY KEY, event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE, consignor TEXT, tag TEXT,
     item TEXT NOT NULL, verdict TEXT NOT NULL, screening TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'intake',
     buyer_contact TEXT, sold_at TEXT, created_at TEXT NOT NULL);
   CREATE INDEX event_items_event ON event_items(event_id);
   CREATE TABLE alerts (
     id INTEGER PRIMARY KEY, user_id INTEGER REFERENCES users(id) ON DELETE CASCADE, org_id INTEGER REFERENCES orgs(id) ON DELETE CASCADE,
     gear_id INTEGER REFERENCES gear(id) ON DELETE CASCADE, event_item_id INTEGER REFERENCES event_items(id) ON DELETE CASCADE,
     recall_id TEXT NOT NULL, created_at TEXT NOT NULL, read_at TEXT);
   CREATE TABLE usage (org_id INTEGER NOT NULL, period TEXT NOT NULL, items INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (org_id, period));
   CREATE TABLE payments (id TEXT PRIMARY KEY, org_id INTEGER, plan TEXT, amount INTEGER, created_at TEXT NOT NULL);
   CREATE TABLE ingest_runs (id INTEGER PRIMARY KEY, source TEXT NOT NULL, started_at TEXT NOT NULL, finished_at TEXT, added INTEGER, updated INTEGER, error TEXT);`,
  // 2: subscription tracking, alert delivery state, per-event intake counter, and the indexes the hot queries need.
  `ALTER TABLE orgs ADD COLUMN stripe_subscription_id TEXT;
   ALTER TABLE alerts ADD COLUMN emailed_at TEXT;
   ALTER TABLE events ADD COLUMN items_added INTEGER NOT NULL DEFAULT 0;
   UPDATE events SET items_added = (SELECT COUNT(*) FROM event_items WHERE event_id = events.id);
   CREATE UNIQUE INDEX alerts_gear_once ON alerts(user_id, gear_id, recall_id) WHERE gear_id IS NOT NULL;
   CREATE UNIQUE INDEX alerts_item_once ON alerts(user_id, event_item_id, recall_id) WHERE event_item_id IS NOT NULL;
   CREATE INDEX alerts_user ON alerts(user_id, read_at);
   CREATE INDEX alerts_gear ON alerts(gear_id);
   CREATE INDEX alerts_event_item ON alerts(event_item_id);
   CREATE INDEX gear_user ON gear(user_id);
   CREATE INDEX events_org ON events(org_id);`,
];

export function openDb(path = process.env.DATABASE_PATH || "data/passdown.db") {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  db.exec("CREATE TABLE IF NOT EXISTS schema_version (v INTEGER NOT NULL)");
  const row = db.prepare("SELECT v FROM schema_version").get();
  let v = row ? row.v : 0;
  if (!row) db.prepare("INSERT INTO schema_version (v) VALUES (0)").run();
  for (; v < MIGRATIONS.length; v++) {
    db.exec("BEGIN");
    try { db.exec(MIGRATIONS[v]); db.prepare("UPDATE schema_version SET v = ?").run(v + 1); db.exec("COMMIT"); }
    catch (e) { db.exec("ROLLBACK"); throw e; }
  }
  return db;
}

export function tx(db, fn) {
  db.exec("BEGIN");
  try { const r = fn(); db.exec("COMMIT"); return r; }
  catch (e) { db.exec("ROLLBACK"); throw e; }
}

export const now = () => new Date().toISOString();
export const parseJSON = (s, d = null) => { try { return s == null ? d : JSON.parse(s); } catch { return d; } };
