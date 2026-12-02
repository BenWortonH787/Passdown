// Passdown server entry point.
//   PORT, BASE_URL, DATABASE_PATH, NODE_ENV, ADMIN_TOKEN, INGEST_HOURS (default 24, 0 = off)
//   RESEND_API_KEY, MAIL_FROM, STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { openDb } from "./db.mjs";
import { RecallStore } from "./recalls.mjs";
import { createMailer } from "./mailer.mjs";
import { createBilling } from "./billing.mjs";
import { createApp } from "./app.mjs";
import { runIngest } from "./jobs.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const db = openDb();
const recalls = new RecallStore(db);
const seeded = recalls.seedIfEmpty(join(root, "data/seed-recalls.json"));
if (seeded) console.log(`seeded ${seeded} recalls from the bundled dataset`);
const ctx = { db, recalls, mailer: createMailer(), billing: createBilling() };
const port = Number(process.env.PORT || 8080);
const app = createApp(ctx);
createServer((req, res) => { app(req, res).catch((e) => { console.error(e); res.destroy(); }); }).listen(port, () => console.log(`Passdown listening on :${port} with ${recalls.count} recalls`));

const hours = Number(process.env.INGEST_HOURS ?? 24);
if (hours > 0) {
  const tick = async () => {
    try { const r = await runIngest(ctx); console.log("ingest", JSON.stringify(r)); }
    catch (e) { console.error("ingest failed", e); }
  };
  setTimeout(tick, 30e3);
  setInterval(tick, hours * 3600e3).unref();
}
