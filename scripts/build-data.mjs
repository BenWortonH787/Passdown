// Builds data/seed-recalls.json: the bundled starter dataset used to seed a new database and the in-browser demo.
// Usage: node scripts/build-data.mjs [path-to-kids-product-recalls.json]   (omit the path to download the live feed)
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { normalizeKindlyKiddo, LANDMARKS, KK_URL } from "../server/ingest/sources.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const src = process.argv[2];
const feed = src ? JSON.parse(readFileSync(src, "utf8")) : await (await fetch(KK_URL)).json();
const recent = normalizeKindlyKiddo(feed);
const all = [...recent, ...LANDMARKS].sort((a, b) => b.date.localeCompare(a.date));
const meta = { builtAt: new Date().toISOString(), feedFetchedAt: feed.fetchedAt, feedCoverage: feed.coverage, counts: { recent: recent.length, landmark: LANDMARKS.length } };
const body = "{\"meta\":" + JSON.stringify(meta) + ",\n\"recalls\":[\n" + all.map((r) => JSON.stringify(r)).join(",\n") + "\n]}\n";
writeFileSync(join(here, "..", "data", "seed-recalls.json"), body);
console.log(`wrote ${all.length} records (${recent.length} recent, ${LANDMARKS.length} landmark)`);
