import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const P = require("../shared/core.js");
const DATA = require("../data/seed-recalls.json").recalls;
const TODAY = new Date("2026-12-02T12:00:00Z");
const run = (item) => P.check({ extras: {}, ...item }, DATA, TODAY);

test("Rock 'n Play is flagged as a recall and banned category", () => {
  const r = run({ cat: "sleeper", brand: "Fisher-Price", model: "Rock 'n Play Sleeper", made: "2017-05", extras: { sleeperKind: "inclined" } });
  assert.equal(r.verdict, "stop");
  assert.ok(r.matches.some((m) => m.level === "likely" && /Rock 'n Play/.test(m.recall.product)));
});

test("Rock n Play spelled loosely, no brand, still matches", () => {
  const r = run({ cat: "sleeper", brand: "", model: "rock n play", made: "" });
  assert.ok(r.matches.some((m) => /Rock 'n Play/.test(m.recall.product)), JSON.stringify(r.matches.map((m) => m.recall.product)));
});

test("Boppy newborn lounger matches", () => {
  const r = run({ cat: "sleeper", brand: "Boppy", model: "Newborn Lounger", made: "2020", extras: { sleeperKind: "lounger" } });
  assert.equal(r.verdict, "stop");
});

test("Boppy nursing pillow is not called the lounger recall with certainty", () => {
  const r = run({ cat: "sleeper", brand: "Boppy", model: "Original Nursing Pillow", made: "2022", extras: { sleeperKind: "nursing" } });
  assert.ok(!r.matches.some((m) => m.level === "likely" && /Lounger/.test(m.recall.product)));
});

test("mamaRoo written as two words matches", () => {
  const r = run({ cat: "swing", brand: "4moms", model: "mama roo 4", made: "2019-03" });
  assert.ok(r.matches.some((m) => /mamaRoo/.test(m.recall.product) && m.level === "likely"));
});

test("Expired car seat is a stop", () => {
  const r = run({ cat: "car-seat", brand: "Chicco", model: "KeyFit 30", made: "2017-02", extras: { lifeYears: "7", crash: "no", parts: "yes" } });
  assert.equal(r.verdict, "stop");
  assert.ok(r.findings.some((f) => /^Expired in Feb 2024/.test(f.title)));
  assert.equal(r.headline, "Don't use or sell this one");
});

test("In-date car seat with known history: only recall checks can raise it", () => {
  const r = run({ cat: "car-seat", brand: "Nuna", model: "PIPA lite", made: "2024-06", extras: { expires: "2031-06", crash: "no", parts: "yes" } });
  assert.ok(r.findings.some((f) => f.level === "ok" && /In date until Jun 2031/.test(f.title)));
  assert.ok(!r.findings.some((f) => f.level === "stop"));
});

test("Unknown crash history means check", () => {
  const r = run({ cat: "car-seat", brand: "Nuna", model: "RAVA", made: "2025-01", extras: { expires: "2035-01", crash: "unknown" } });
  assert.ok(["check", "stop"].includes(r.verdict));
});

test("Pre-2011 crib is a stop; 2015 crib is fine", () => {
  assert.equal(run({ cat: "crib", brand: "Delta", model: "Classic", made: "2009-04", extras: { dropSide: "no" } }).verdict, "stop");
  const ok = run({ cat: "crib", brand: "Babyletto", model: "Hudson 3-in-1", made: "2015-08", extras: { dropSide: "no" } });
  assert.ok(ok.findings.some((f) => f.level === "ok" && /after the 2011/.test(f.title)));
});

test("Crib with only year 2011 is a check, not a stop", () => {
  const r = rulesTitles({ cat: "crib", made: "2011", extras: { dropSide: "no" } });
  assert.ok(r.some((t) => /around the June 2011/.test(t)));
});
function rulesTitles(item) { return P.rulesFor({ brand: "", model: "", ...item }, TODAY).map((f) => f.title); }

test("Hoodie with hood drawstring is a stop", () => {
  assert.equal(run({ cat: "clothing", brand: "Carter's", model: "Zip hoodie", made: "", extras: { drawstring: "hood", size: "5T" } }).verdict, "stop");
});

test("Made after recall downgrades a likely match", () => {
  const r = run({ cat: "furniture", brand: "IKEA", model: "MALM 6-drawer dresser", made: "2024-03" });
  const m = r.matches.find((m) => /MALM/.test(m.recall.product));
  assert.ok(m, "should still list the MALM recall");
  assert.equal(m.level, "possible");
});

test("Unrelated item does not match random recalls", () => {
  const r = run({ cat: "stroller", brand: "UPPAbaby", model: "Vista V2", made: "2023-05" });
  assert.equal(r.matches.filter((m) => m.level === "likely").length, 0);
});

test("Recent feed recall matches by product words", () => {
  const rec = DATA.find((x) => x.source === "kindlykiddo" && /SuperFast Sterilizer/.test(x.product));
  assert.ok(rec);
  const r = run({ cat: "feeding", brand: "Baby Brezza", model: "Superfast sterilizer dryer", made: "2025-06" });
  assert.ok(r.matches.some((m) => m.recall.id === rec.id && m.level === "likely"));
});

test("Category guessing", () => {
  assert.equal(P.guessCategory("Graco car seat"), "car-seat");
  assert.equal(P.guessCategory("pack n play"), "playyard");
  assert.equal(P.guessCategory("kids hoodie"), "clothing");
  assert.equal(P.guessCategory("baby gate"), "gate");
  assert.equal(P.guessCategory("dresser"), "furniture");
});

test("Text helpers", () => {
  assert.match(P.sellerMessage({ cat: "car-seat", brand: "Graco", model: "SnugRide" }), /accident/);
  const note = P.listingNote(run({ cat: "stroller", brand: "UPPAbaby", model: "Vista V2", made: "2023-05" }));
  assert.match(note, /Safety check \(2026-12-02\)/);
});

test("Extras are inferred from the model text", () => {
  assert.equal(run({ cat: "bumper", brand: "Pottery Barn Kids", model: "Padded crib bumper", made: "2018" }).verdict, "stop");
  assert.equal(run({ cat: "crib", brand: "Generic", model: "drop-side crib", made: "2015" }).verdict, "stop");
  assert.equal(P.inferExtras({ cat: "sleeper", brand: "", model: "Newborn lounger", extras: {} }).extras.sleeperKind, "lounger");
});

test("Indexed matching returns the same results as a full scan", () => {
  const idx = P.buildIndex(DATA);
  const items = [
    { cat: "sleeper", brand: "Fisher-Price", model: "Rock 'n Play Sleeper", made: "2017" },
    { cat: "swing", brand: "4moms", model: "mama roo", made: "2019" },
    { cat: "car-seat", brand: "Evenflo", model: "Gold Revolve360", made: "2024" },
    { cat: "toy", brand: "", model: "Montessori wooden stacking toy", made: "" },
    { cat: "furniture", brand: "IKEA", model: "MALM", made: "2014" },
  ];
  for (const it of items) {
    const a = P.matchRecalls(it, DATA).map((m) => m.recall.id + m.level);
    const b = P.matchRecalls(it, idx).map((m) => m.recall.id + m.level);
    assert.deepEqual(b, a, it.model);
  }
});

test("Matching never mutates recall records (they stay JSON-serializable)", () => {
  const rec = JSON.parse(JSON.stringify(DATA.find((r) => /Rock 'n Play/.test(r.product))));
  const before = JSON.stringify(rec);
  P.matchRecalls({ cat: "sleeper", brand: "Fisher-Price", model: "Rock n Play", made: "" }, P.buildIndex([rec]));
  assert.equal(JSON.stringify(rec), before);
});

// ---------- free text, report card, coverage ----------
const D = require("../shared/domain.js");
const COV = { from: "2025-10-09", cpscFull: false, nhtsaFrom: "2025-10-09" };
const IDX = P.buildIndex(DATA, COV);
const ask = (q, made = "", extras = {}) => P.check(D.resolveItem({ q, made, extras }, IDX), IDX, TODAY);

test("Free text is split into brand, product and type", () => {
  assert.deepEqual(P.parseQuery("graco snugride 35 car seat", IDX), { brand: "Graco", model: "snugride 35 car seat", cat: "car-seat" });
  assert.deepEqual(P.parseQuery("Melissa & Doug wooden blocks", IDX), { brand: "Melissa & Doug", model: "wooden blocks", cat: "toy" });
  assert.equal(P.parseQuery("carters hoodie", IDX).brand, "Carter's");
  assert.equal(P.parseQuery("Fisher Price Rock 'n Play", IDX).cat, "sleeper");
  assert.equal(P.parseQuery("Kakgold 4WD remote control car", IDX).brand, "Kakgold", "brands seen in recall data are recognized too");
  assert.equal(P.parseQuery("wooden stacking toy", IDX).brand, "");
});

test("Generic words alone never make a recall match", () => {
  // "car seat" appears in the 2014 Graco buckle recall, but "SnugRide" does not.
  const r = ask("Graco SnugRide 35 car seat", "2012");
  assert.ok(!r.matches.some((m) => m.level === "likely"), JSON.stringify(r.matches.map((m) => [m.level, m.recall.product])));
  // A different brand's "Pack N Play" mattress recall is not a match for a Graco Pack 'n Play.
  assert.equal(ask("Graco Pack n Play", "2026-01").matches.filter((m) => m.level !== "brand").length, 0);
});

test("Same-brand recalls are grouped into one finding, and old ones are dropped", () => {
  const r = ask("Evenflo Revolve360 car seat", "2026-01", { crash: "no" });
  const group = r.findings.filter((f) => f.recalls);
  assert.equal(group.length, 1);
  assert.match(group[0].title, /^\d+ Evenflo car seat recalls? to rule out$/);
  // Made after every Evenflo recall on file: nothing to rule out.
  assert.equal(ask("Evenflo Revolve360 car seat", "2026-12", { crash: "no" }).findings.filter((f) => f.recalls).length, 0);
});

test("Report card has one row per area with a plain status", () => {
  const r = ask("Graco SnugRide 35 car seat", "2017-03");
  assert.deepEqual(r.report.map((x) => x.area), ["recall", "expiry", "history"]);
  assert.equal(r.report.find((x) => x.area === "expiry").line, "About 9 years old: may be expired");
  assert.equal(r.verdict, "check");
  assert.equal(r.headline, "3 things to check first");
  assert.ok(r.steps.length >= 3 && r.steps.length <= 4);
  const rnp = ask("Fisher-Price Rock 'n Play", "2017-05");
  assert.deepEqual(rnp.report.map((x) => x.status), ["stop", "stop"]);
  assert.equal(rnp.headline, "Don't use or sell this one");
});

test("Car seat age stands in for a missing expiry date", () => {
  assert.equal(ask("Nuna Pipa car seat", "2012", { crash: "no" }).verdict, "stop");
  const young = ask("Nuna Pipa car seat", "2026-03", { crash: "no" });
  assert.equal(young.verdict, "clear");
  assert.equal(young.headline, "No problems found", "made inside our data coverage");
});

test("A clear result on an older item says the records are partial", () => {
  const r = ask("UPPAbaby Vista stroller", "2021");
  assert.equal(r.verdict, "clear");
  assert.equal(r.headline, "No problems found so far");
  assert.equal(r.report[0].status, "partial");
  assert.match(r.steps[0].text, /^Search CPSC for recalls before Oct 2025/);
  // With the full CPSC history loaded, the same item is a plain clear.
  const full = P.buildIndex(DATA, { ...COV, cpscFull: true });
  assert.equal(P.check(D.resolveItem({ q: "UPPAbaby Vista stroller", made: "2021" }, full), full, TODAY).headline, "No problems found");
  // Car seats depend on NHTSA records, which CPSC history doesn't cover.
  assert.equal(P.check(D.resolveItem({ q: "Nuna Pipa car seat", made: "2021", extras: { crash: "no", expires: "2030-01" } }, full), full, TODAY).report[0].status, "partial");
});

test("A fixable problem gets a fixable headline", () => {
  const r = ask("Old Navy hoodie with a drawstring");
  assert.equal(r.verdict, "stop");
  assert.equal(r.headline, "One fix before you use or sell it");
  assert.match(r.steps[0].text, /^Pull the drawstring out/);
});

test("Unsafe links from a feed never reach the page", () => {
  assert.equal(P.safeUrl("javascript:alert(1)"), "");
  assert.equal(P.safeUrl("https://www.cpsc.gov/Recalls/2026/x"), "https://www.cpsc.gov/Recalls/2026/x");
  assert.equal(D.recallLite({ id: "1", url: "data:text/html,x" }).url, "");
});

test("Intake parsing, event stats, pull list and CSV safety", () => {
  const { items } = D.parseIntake('Tag,Consignor,Brand,Item,Type,Made\nA1,Jones,Graco,"SnugRide 35, Click Connect",car seat,2012\nB1,Lee,Fisher-Price,Rock \'n Play Sleeper,sleeper,2016');
  assert.equal(items.length, 2);
  assert.equal(items[0].item.model, "SnugRide 35, Click Connect");
  assert.equal(items[0].item.cat, "car-seat");
  const rows = items.map((x) => { const s = D.screen(x.item, IDX, TODAY); return { ...x, verdict: s.verdict, screening: s, status: s.verdict === "stop" ? "pulled" : s.verdict === "check" ? "intake" : "cleared" }; });
  const st = D.eventStats(rows);
  assert.deepEqual(st.counts, { total: 2, pulled: 2, decide: 0, selling: 0 });
  assert.deepEqual(st.why.map((w) => [w.key, w.count]), [["recall", 1], ["expiry", 1]]);
  assert.equal(st.consignors.length, 2);
  assert.match(D.pullList("Spring Sale", rows), /PULL LIST: Spring Sale \(2 items\)[\s\S]*Jones \(1\)[\s\S]*\[ \] A1/);
  assert.equal(D.toCSV([["=HYPERLINK(1)", "ok"]]), "'=HYPERLINK(1),ok\n");
});
