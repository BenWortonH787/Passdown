/* Passdown domain logic shared by the server and the in-browser demo backend.
   Pure functions only: no storage, no network. Depends on Passdown core (core.js). */
(function (root) {
  "use strict";
  const P = typeof module !== "undefined" && module.exports ? require("./core.js") : root.Passdown;

  // ---------- plans ----------
  // Prices in US cents. Individuals are always free; organizations pay.
  const PLANS = {
    free: {
      id: "free", name: "Starter", price: 0, interval: null,
      blurb: "Try Passdown on a real intake list.",
      itemsTotal: 150, events: 1, itemsPerEvent: 150, recheck: false,
      features: ["150 items in one event", "Pull list, consignor notes and export", "Single-item checks are always free"],
    },
    event: {
      id: "event", name: "Event Pass", price: 4900, interval: "one-time",
      blurb: "One consignment sale, start to finish.",
      events: 1, itemsPerEvent: 2500, recheck: true,
      features: ["1 event, up to 2,500 items", "Everything in Starter", "Recall watch on what you sold for 90 days"],
    },
    season: {
      id: "season", name: "Season", price: 14900, interval: "year",
      blurb: "For sales that run spring and fall, or several locations.",
      events: Infinity, itemsPerEvent: 6000, recheck: true,
      features: ["Unlimited events, up to 6,000 items each", "Everything in Event Pass", "Year-round recall watch on everything you sold"],
    },
    store: {
      id: "store", name: "Store", price: 3900, interval: "month",
      blurb: "For kids' resale shops and thrift stores with daily intake.",
      events: Infinity, itemsPerEvent: Infinity, itemsPerMonth: 5000, recheck: true,
      features: ["Ongoing intake, 5,000 items a month", "Everything in Season", "Daily recall alerts on your stock"],
    },
  };
  const PLAN_ORDER = ["free", "event", "season", "store"];

  function money(cents) { return cents === 0 ? "Free" : "$" + (cents / 100).toFixed(cents % 100 ? 2 : 0); }

  // org: { plan, eventCredits, itemsThisMonth }, eventCount: events the org owns, event: { itemCount, paid }
  function canCreateEvent(org, eventCount) {
    const plan = PLANS[org.plan] || PLANS.free;
    if (org.plan === "event") return (org.eventCredits || 0) > 0 ? { ok: true } : { ok: false, reason: "Your Event Pass is used. Buy another pass or switch to Season for unlimited events." };
    if (eventCount >= plan.events) return { ok: false, reason: `The ${plan.name} plan includes ${plan.events} event. Upgrade to add another.` };
    return { ok: true };
  }
  // org: { plan, itemsThisMonth, itemsLifetime }, event: { itemCount (items ever added to it), itemLimit }
  function canAddItems(org, event, n) {
    const plan = PLANS[org.plan] || PLANS.free;
    const fmt = (x) => x.toLocaleString("en-US");
    const subscribed = org.plan === "season" || org.plan === "store";
    // A subscription lifts whatever cap an event was created with; without one, the event's own cap applies.
    let limit = subscribed ? Math.max(event.itemLimit || 0, plan.itemsPerEvent) : (event.itemLimit || plan.itemsPerEvent);
    let used = event.itemCount;
    let what = `This event can hold ${fmt(limit)} items on the ${plan.name} plan`;
    if (org.plan === "free" && limit <= PLANS.free.itemsTotal) {
      // The free allowance is 150 items in total, however many times an event is deleted and recreated.
      limit = PLANS.free.itemsTotal; used = Math.max(used, org.itemsLifetime || 0);
      what = `The ${plan.name} plan screens ${fmt(limit)} items in total`;
    }
    if (used + n > limit) {
      const left = Math.max(0, limit - used);
      return { ok: false, left, reason: `${what}, and ${fmt(left)} ${left === 1 ? "is" : "are"} left. Upgrade to screen the rest.` };
    }
    if (plan.itemsPerMonth && (org.itemsThisMonth || 0) + n > plan.itemsPerMonth) {
      return { ok: false, left: Math.max(0, plan.itemsPerMonth - (org.itemsThisMonth || 0)), reason: `You've reached this month's ${fmt(plan.itemsPerMonth)}-item allowance.` };
    }
    return { ok: true };
  }

  // ---------- screening ----------
  // The compact record stored with each saved item or event item.
  function screen(item, recalls, today) {
    const res = P.check(item, recalls, today);
    return {
      verdict: res.verdict,
      headline: res.headline,
      reasons: res.findings.filter((f) => f.level === "stop" || f.level === "check").map((f) => ({ level: f.level, area: f.area, title: f.title, recallId: f.recall ? f.recall.id : null })),
      recallIds: res.matches.map((m) => m.recall.id),
      strongIds: res.matches.filter((m) => m.level !== "brand").map((m) => m.recall.id),
      checkedAt: (today || new Date()).toISOString(),
    };
  }
  const isCat = (k) => typeof k === "string" && Object.hasOwn(P.CATS, k);
  // Turn whatever the client sent (free text or separate fields) into a clean item.
  function resolveItem(raw, index) {
    if (!raw || typeof raw !== "object") throw new Error("Tell us what the item is.");
    const str = (v, n) => String(v ?? "").trim().slice(0, n);
    let brand = str(raw.brand, 120), model = str(raw.model, 120), cat = isCat(raw.cat) ? raw.cat : null;
    const q = str(raw.q, 160);
    if (q && !brand && !model) { const p = P.parseQuery(q, index); brand = p.brand; model = p.model; cat = cat || p.cat; }
    if (!cat) cat = P.guessCategory(brand + " " + model);
    const extras = {};
    for (const [k, v] of Object.entries(raw.extras || {})) if (EXTRA_KEYS.has(k) && v !== "" && v != null) extras[k] = str(v, 40);
    if (!brand && !model) throw new Error("Type the brand and product name so Passdown has something to match.");
    return { cat, brand, model, made: str(raw.made, 20), extras };
  }
  const EXTRA_KEYS = new Set(["expires", "lifeYears", "crash", "parts", "dropSide", "sleeperKind", "inclined", "bumperKind", "anchor", "smallParts", "buttonBattery", "magnets", "drawstring", "size", "gateKind", "certSticker"]);
  // When a re-check turns an item into a "don't sell", it is pulled unless someone already decided on it as flagged.
  function statusAfter(status, wasVerdict, nowVerdict) {
    return nowVerdict === "stop" && wasVerdict !== "stop" && (status === "intake" || status === "cleared") ? "pulled" : status;
  }
  // Recalls that match now but didn't at the last screening.
  function newRecalls(prevIds, screening) {
    const prev = new Set(prevIds || []);
    return screening.recallIds.filter((id) => !prev.has(id));
  }

  // The JSON shape of a full check that the API returns and the web app renders.
  const recallLite = (r) => r && { id: r.id, agency: r.agency, date: r.date, title: r.title, product: r.product, hazard: r.hazard, remedy: r.remedy, url: P.safeUrl(r.url), source: r.source };
  const findingView = (f) => ({
    level: f.level, area: f.area, title: f.title, body: f.body, action: f.action || "",
    recall: f.recall ? recallLite(f.recall) : null,
    recalls: f.recalls ? f.recalls.map(recallLite) : null, more: f.more || 0,
    match: f.match ? { level: f.match.level, note: f.match.note } : null,
  });
  function resultView(res) {
    return {
      verdict: res.verdict, headline: res.headline, summary: res.summary,
      item: res.item, cat: res.item.cat, checklist: res.checklist, steps: res.steps,
      coverage: res.coverage,
      checkedAt: res.checkedAt instanceof Date ? res.checkedAt.toISOString() : res.checkedAt,
      report: res.report.map((row) => ({ area: row.area, label: row.label, status: row.status, line: row.line, findings: row.findings.map(findingView) })),
      findings: res.findings.map(findingView),
    };
  }

  // ---------- event summaries ----------
  const REASONS = [["recall", "Recalled"], ["rules", "Banned or fails a safety rule"], ["expiry", "Expired"], ["history", "Crash or damage history"]];
  // items: [{ verdict, status, consignor, screening: { reasons } }]
  function eventStats(items) {
    const counts = { total: items.length, pulled: 0, decide: 0, selling: 0 };
    const why = new Map(REASONS.map(([k]) => [k, 0]));
    const cons = new Map();
    for (const it of items) {
      const state = it.status === "pulled" ? "pulled" : it.status === "intake" ? "decide" : "selling";
      counts[state]++;
      if (it.verdict === "stop") {
        const stops = ((it.screening && it.screening.reasons) || []).filter((r) => r.level === "stop").map((r) => r.area || "rules");
        // One reason per item, most serious first, so the bars add up to the number of flagged items.
        const key = REASONS.map(([k]) => k).find((k) => stops.includes(k)) || "rules";
        why.set(key, why.get(key) + 1);
      }
      const name = it.consignor || "No consignor";
      if (!cons.has(name)) cons.set(name, { consignor: name, total: 0, pulled: 0, decide: 0, selling: 0 });
      const c = cons.get(name); c.total++; c[state]++;
    }
    return {
      counts,
      why: REASONS.map(([key, label]) => ({ key, label, count: why.get(key) })).filter((r) => r.count > 0).sort((a, b) => b.count - a.count),
      consignors: [...cons.values()].sort((a, b) => b.pulled - a.pulled || b.decide - a.decide || a.consignor.localeCompare(b.consignor)),
    };
  }
  // Pull list for floor staff: one block per consignor, one line per item.
  function pullList(eventName, items) {
    const pulled = items.filter((i) => i.status === "pulled");
    const by = new Map();
    for (const i of pulled) { const k = i.consignor || "No consignor"; if (!by.has(k)) by.set(k, []); by.get(k).push(i); }
    const lines = [`PULL LIST: ${eventName} (${pulled.length} item${pulled.length === 1 ? "" : "s"})`, ""];
    for (const [name, list] of [...by].sort((a, b) => a[0].localeCompare(b[0]))) {
      lines.push(`${name} (${list.length})`);
      for (const i of list) lines.push(`  [ ] ${i.tag ? i.tag + "  " : ""}${P.describe(i.item)}: ${((i.screening.reasons || []).filter((r) => r.level === "stop").map((r) => r.title).join("; ")) || "pulled by hand"}`);
      lines.push("");
    }
    return lines.join("\n").trim();
  }

  // ---------- CSV ----------
  function csvCell(v) {
    let s = String(v ?? "");
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function toCSV(rows) { return rows.map((r) => r.map(csvCell).join(",")).join("\n") + "\n"; }

  // Intake import: header row optional. Recognized headers (any order, case-insensitive):
  // category, brand, model, made, expires, consignor, tag
  const HEADER_ALIASES = {
    category: ["category", "type", "item type", "kind"],
    description: ["description", "item description", "desc", "title"],
    brand: ["brand", "manufacturer", "make"],
    model: ["model", "model name", "model number", "item", "name", "product"],
    made: ["made", "date of manufacture", "manufactured", "mfg date", "dom", "year"],
    expires: ["expires", "expiration", "expiry", "do not use after"],
    consignor: ["consignor", "consignor id", "seller", "seller id", "consignor #"],
    tag: ["tag", "tag id", "item id", "barcode", "sku", "item #"],
  };
  function splitLine(line) {
    if (line.includes("\t")) return line.split("\t").map((c) => c.trim());
    const out = []; let cur = "", q = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (q) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
      else if (ch === '"') q = true;
      else if (ch === ",") { out.push(cur.trim()); cur = ""; }
      else cur += ch;
    }
    out.push(cur.trim());
    return out;
  }
  function parseIntake(text) {
    const lines = String(text || "").split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
    if (!lines.length) return { items: [], columns: null };
    let cols = ["category", "brand", "model", "made", "expires", "consignor", "tag"];
    const first = splitLine(lines[0]).map((c) => c.toLowerCase());
    const mapped = first.map((h) => Object.keys(HEADER_ALIASES).find((k) => HEADER_ALIASES[k].includes(h)) || null);
    let start = 0;
    if (mapped.filter(Boolean).length >= 2) { cols = mapped; start = 1; }
    const items = [];
    for (const line of lines.slice(start)) {
      const cells = splitLine(line);
      const row = {};
      cols.forEach((c, i) => { if (c && cells[i] != null && cells[i] !== "") row[c] = cells[i]; });
      // A lone "Description" column is the product name as well as the best clue to its type.
      if (!row.model && row.description) row.model = row.description;
      if (!row.brand && !row.model && !row.category) continue;
      const hint = [row.category, row.description, row.model].filter(Boolean).join(" ");
      let cat = isCat(row.category) ? row.category : P.guessCategory(row.category || "");
      if (cat === "other") cat = P.guessCategory(hint);
      items.push({
        item: { cat, brand: row.brand || "", model: row.model || "", made: row.made || "", extras: row.expires ? { expires: row.expires } : {} },
        consignor: row.consignor || "", tag: row.tag || "",
      });
    }
    return { items, columns: cols };
  }

  // ---------- consignor & buyer notices ----------
  function consignorNotice(eventName, consignor, items) {
    const lines = [
      `Hi${consignor ? " " + consignor : ""},`,
      "",
      `Thanks for consigning with ${eventName}. During intake we screened every item against federal recall and safety rules, and ${items.length === 1 ? "this item" : "these " + items.length + " items"} can't go on the sales floor:`,
      "",
      ...items.map((e) => `• ${P.describe(e.item)}${e.tag ? " (tag " + e.tag + ")" : ""}: ${e.screening.reasons.filter((r) => r.level === "stop").map((r) => r.title).join("; ") || "pulled after a hands-on check"}`),
      "",
      "You can collect them at pickup. For recalled items, the manufacturer usually offers a free repair kit, replacement or refund, and the official notice explains how to claim it.",
      "",
      "Thank you for helping keep kids safe.",
    ];
    return lines.join("\n");
  }
  function buyerNotice(eventName, e, recall) {
    return [
      `Safety notice from ${eventName}`,
      "",
      `You bought a ${P.describe(e.item)} at our sale. It has since been included in a recall:`,
      "",
      recall.title,
      "Hazard: " + recall.hazard,
      "What to do: " + recall.remedy,
      "Official notice: " + recall.url,
      "",
      "Please stop using it and follow the remedy above. We're sorry for the trouble.",
    ].join("\n");
  }

  const api = { recallLite, resultView, resolveItem, statusAfter, eventStats, pullList, PLANS, PLAN_ORDER, money, canCreateEvent, canAddItems, screen, newRecalls, toCSV, parseIntake, splitLine, consignorNotice, buyerNotice };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.PassdownDomain = api;
})(typeof window !== "undefined" ? window : globalThis);
