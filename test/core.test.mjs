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
  assert.ok(r.findings.some((f) => /^Expired Feb 2024/.test(f.title)));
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
  assert.ok(r.some((t) => /around June 2011/.test(t)));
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

test("Batch parsing handles header, quotes and tabs", () => {
  const items = P.parseBatch('category,brand,model,made\ncar seat,Graco,"SnugRide 35, Click Connect",2018-03,2025-03\ncrib\tStork Craft\tdrop side crib\t2008\n# comment\n');
  assert.equal(items.length, 2);
  assert.equal(items[0].cat, "car-seat");
  assert.equal(items[0].model, "SnugRide 35, Click Connect");
  assert.equal(items[0].extras.expires, "2025-03");
  assert.equal(items[1].cat, "crib");
  assert.equal(run(items[0]).verdict, "stop");
  assert.equal(run(items[1]).verdict, "stop");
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
