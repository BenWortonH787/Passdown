// Recall store: SQLite is the source of truth; an in-memory index serves matching.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { now } from "./db.mjs";
const require = createRequire(import.meta.url);
const P = require("../shared/core.js");

const COLS = ["id", "agency", "date", "title", "firm", "product", "models", "cat", "hazard", "remedy", "url", "source"];

export class RecallStore {
  constructor(db) { this.db = db; this.index = P.buildIndex([]); this.reload(); }

  reload() {
    let rows = this.db.prepare(`SELECT ${COLS.join(",")} FROM recalls ORDER BY date DESC`).all();
    // Once the official CPSC history is loaded, the hand-written CPSC landmark summaries would only duplicate it.
    if (rows.filter((r) => r.source === "cpsc").length > 500) rows = rows.filter((r) => !(r.source === "landmark" && r.agency === "CPSC"));
    // How far back the records are complete, so results can say when an older recall might be missing.
    const cpscFull = rows.filter((r) => r.source === "cpsc").length > 500;
    const dated = rows.filter((r) => r.source !== "landmark" && r.source !== "demo");
    const min = (list) => list.reduce((m, r) => (m && m < r.date ? m : r.date), null);
    this.coverage = { from: min(dated.filter((r) => r.source !== "cpsc")) || min(dated), cpscFull, nhtsaFrom: min(dated.filter((r) => r.source !== "cpsc")) };
    this.index = P.buildIndex(rows.map((r) => ({ ...r })), this.coverage);
    this.byId = new Map(rows.map((r) => [r.id, r]));
    return this;
  }
  get count() { return this.index.size; }
  get(id) { return this.byId.get(id) || null; }

  // Insert new records and refresh changed ones. Returns ids that are new to the store.
  upsert(records) {
    const sel = this.db.prepare("SELECT title, hazard, remedy, url, models, source FROM recalls WHERE id = ?");
    const ins = this.db.prepare(`INSERT INTO recalls (${COLS.join(",")}, ingested_at) VALUES (${COLS.map(() => "?").join(",")}, ?)`);
    const upd = this.db.prepare("UPDATE recalls SET title=?, firm=?, product=?, models=?, cat=?, hazard=?, remedy=?, url=? WHERE id=?");
    const added = [];
    let updated = 0;
    this.db.exec("BEGIN");
    try {
      for (const r of records) {
        if (!r || typeof r.id !== "string" || !r.id || typeof r.title !== "string" || !r.title || !/^\d{4}-\d{2}-\d{2}$/.test(r.date || "")) continue;
        const cur = sel.get(r.id);
        // The official CPSC record is the authority for its own recall number.
        if (cur && cur.source === "cpsc" && r.source !== "cpsc") continue;
        const row = COLS.map((c) => (r[c] == null ? null : String(r[c])));
        if (!cur) { ins.run(...row, now()); added.push(r.id); }
        else if (cur.title !== r.title || cur.hazard !== (r.hazard ?? null) || cur.remedy !== (r.remedy ?? null) || cur.url !== (r.url ?? null) || cur.models !== (r.models ?? null)) {
          upd.run(r.title, r.firm ?? null, r.product ?? null, r.models ?? cur.models ?? null, r.cat ?? null, r.hazard ?? null, r.remedy ?? null, r.url ?? null, r.id); updated++;
        }
      }
      this.db.exec("COMMIT");
    } catch (e) { this.db.exec("ROLLBACK"); throw e; }
    this.reload();
    return { added, updated };
  }

  seedIfEmpty(path) {
    if (this.count) return 0;
    const data = JSON.parse(readFileSync(path, "utf8"));
    return this.upsert(data.recalls).added.length;
  }

  meta() {
    const r = this.db.prepare("SELECT MIN(date) AS start, MAX(date) AS end, COUNT(*) AS n FROM recalls").get();
    const bySource = this.db.prepare("SELECT source, COUNT(*) AS n FROM recalls GROUP BY source").all();
    const last = this.db.prepare("SELECT source, finished_at, added, error FROM ingest_runs WHERE finished_at IS NOT NULL ORDER BY id DESC LIMIT 5").all();
    return { count: this.count, start: r.start, end: r.end, coverage: this.coverage, bySource, lastRuns: last };
  }
}
