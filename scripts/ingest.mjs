// One-off ingest from the command line: npm run ingest -- cpsc kindlykiddo
import { openDb } from "../server/db.mjs";
import { RecallStore } from "../server/recalls.mjs";
import { createMailer } from "../server/mailer.mjs";
import { runIngest } from "../server/jobs.mjs";
const db = openDb();
const recalls = new RecallStore(db);
const names = process.argv.slice(2);
const r = await runIngest({ db, recalls, mailer: createMailer() }, names.length ? names : undefined);
console.log(JSON.stringify(r, null, 2));
