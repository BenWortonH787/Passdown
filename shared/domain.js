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
      features: ["1 event, up to 150 items", "Batch screening and pull list", "Single-item checks are always free"],
    },
    event: {
      id: "event", name: "Event Pass", price: 4900, interval: "one-time",
      blurb: "One consignment sale, start to finish.",
      events: 1, itemsPerEvent: 2500, recheck: true,
      features: ["1 event, up to 2,500 items", "Consignor recall notices", "Recall re-check of sold items for 90 days", "Pull list CSV export"],
    },
    season: {
      id: "season", name: "Season", price: 14900, interval: "year",
      blurb: "For sales that run spring and fall, or several locations.",
      events: Infinity, itemsPerEvent: 6000, recheck: true,
      features: ["Unlimited events, up to 6,000 items each", "Everything in Event Pass", "Year-round recall watch on sold items", "Up to 5 team members"],
    },
    store: {
      id: "store", name: "Store", price: 3900, interval: "month",
      blurb: "For kids' resale shops and thrift stores with daily intake.",
      events: Infinity, itemsPerEvent: Infinity, itemsPerMonth: 5000, recheck: true,
      features: ["Continuous intake, 5,000 items a month", "Everything in Season", "Daily recall alerts on stock", "Tagging-software CSV formats"],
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
  function canAddItems(org, event, n) {
    const plan = PLANS[org.plan] || PLANS.free;
    const limit = event.itemLimit || plan.itemsPerEvent;
    if (event.itemCount + n > limit) {
      const left = Math.max(0, limit - event.itemCount);
      return { ok: false, left, reason: `This event can hold ${limit.toLocaleString("en-US")} items on the ${plan.name} plan, and ${left.toLocaleString("en-US")} are left. Upgrade to screen the rest.` };
    }
    if (plan.itemsPerMonth && (org.itemsThisMonth || 0) + n > plan.itemsPerMonth) {
      return { ok: false, left: Math.max(0, plan.itemsPerMonth - (org.itemsThisMonth || 0)), reason: `You've reached this month's ${plan.itemsPerMonth.toLocaleString("en-US")}-item allowance.` };
    }
    return { ok: true };
  }

  // ---------- screening ----------
  // The compact record stored with each saved item or event item.
  function screen(item, recalls, today) {
    const res = P.check(item, recalls, today);
    return {
      verdict: res.verdict,
      reasons: res.findings.filter((f) => f.level === "stop" || f.level === "check").map((f) => ({ level: f.level, title: f.title, recallId: f.recall ? f.recall.id : null })),
      recallIds: res.matches.map((m) => m.recall.id),
      checkedAt: (today || new Date()).toISOString(),
    };
  }
  // Recalls that match now but didn't at the last screening.
  function newRecalls(prevIds, screening) {
    const prev = new Set(prevIds || []);
    return screening.recallIds.filter((id) => !prev.has(id));
  }

  // The JSON shape of a full check that the API returns and the web app renders.
  const recallLite = (r) => r && { id: r.id, agency: r.agency, date: r.date, title: r.title, product: r.product, hazard: r.hazard, remedy: r.remedy, url: r.url, source: r.source };
  function resultView(res) {
    return {
      verdict: res.verdict, item: res.item, cat: res.item.cat, checklist: res.checklist,
      checkedAt: res.checkedAt instanceof Date ? res.checkedAt.toISOString() : res.checkedAt,
      findings: res.findings.map((f) => ({ level: f.level, title: f.title, body: f.body, recall: f.recall ? recallLite(f.recall) : null,
        match: f.match ? { level: f.match.level, matched: f.match.matched, note: f.match.note } : null })),
    };
  }

  // ---------- CSV ----------
  function csvCell(v) {
    const s = String(v ?? "");
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function toCSV(rows) { return rows.map((r) => r.map(csvCell).join(",")).join("\n") + "\n"; }

  // Intake import: header row optional. Recognized headers (any order, case-insensitive):
  // category, brand, model, made, expires, consignor, tag
  const HEADER_ALIASES = {
    category: ["category", "type", "item type", "kind", "description"],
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
      if (!row.brand && !row.model && !row.category) continue;
      let cat = P.CATS[row.category] ? row.category : P.guessCategory(row.category || "");
      if (cat === "other") { const g = P.guessCategory((row.category || "") + " " + (row.model || "")); if (g !== "other") cat = g; }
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
      ...items.map((e) => `• ${P.describe(e.item)}${e.tag ? " (tag " + e.tag + ")" : ""}: ${e.screening.reasons.filter((r) => r.level === "stop").map((r) => r.title).join("; ") || "needs a hands-on check"}`),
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

  const api = { recallLite, resultView, PLANS, PLAN_ORDER, money, canCreateEvent, canAddItems, screen, newRecalls, toCSV, parseIntake, splitLine, consignorNotice, buyerNotice };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.PassdownDomain = api;
})(typeof window !== "undefined" ? window : globalThis);
