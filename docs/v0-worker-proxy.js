// Passdown recall proxy (Cloudflare Worker).
// The browser can't call CPSC's API directly from an artifact page, and the API has no CORS guarantees,
// so this Worker queries it server-side, normalizes records to Passdown's shape and caches for 12 hours.
//
//   GET /recalls?brand=Fisher-Price&model=Rock%20n%20Play
//   -> { source: "cpsc", query, recalls: [ {id, agency, date, title, firm, product, cat, hazard, remedy, url, models} ] }
//
// Status: drafted and unit-tested against a fixture (test/proxy.test.mjs). Not yet deployed or run
// against the live API. Field names follow CPSC's published Recall REST service:
// https://www.saferproducts.gov/RestWebServices/Recall?format=json

const CPSC = "https://www.saferproducts.gov/RestWebServices/Recall";
const TTL = 60 * 60 * 12;

export function normalizeCpsc(rec) {
  const names = (arr) => (Array.isArray(arr) ? arr.map((x) => x && x.Name).filter(Boolean) : []);
  const products = Array.isArray(rec.Products) ? rec.Products : [];
  return {
    id: String(rec.RecallNumber || rec.RecallID || ""),
    agency: "CPSC",
    date: String(rec.RecallDate || "").slice(0, 10),
    title: rec.Title || "",
    firm: names(rec.Manufacturers).join(", ") || names(rec.Retailers).join(", "),
    product: names(products).join("; ") || rec.Title || "",
    models: products.map((p) => p && p.Model).filter(Boolean).join("; "),
    cat: "other", // Passdown categorizes on the client from product words.
    hazard: names(rec.Hazards).join(" ") || "",
    remedy: names(rec.Remedies).join(" ") || "",
    url: rec.URL || "",
    source: "cpsc-live",
  };
}

async function queryCpsc(params) {
  const url = new URL(CPSC);
  url.searchParams.set("format", "json");
  for (const [k, v] of Object.entries(params)) if (v) url.searchParams.set(k, v);
  const res = await fetch(url, { cf: { cacheTtl: TTL, cacheEverything: true } });
  if (!res.ok) throw new Error("CPSC responded " + res.status);
  const data = await res.json();
  return Array.isArray(data) ? data : [];
}

export default {
  async fetch(request) {
    const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET", "Content-Type": "application/json" };
    const u = new URL(request.url);
    if (u.pathname !== "/recalls") return new Response(JSON.stringify({ error: "Use GET /recalls?brand=&model=" }), { status: 404, headers: cors });
    const brand = (u.searchParams.get("brand") || "").slice(0, 80);
    const model = (u.searchParams.get("model") || "").slice(0, 120);
    if (!brand && !model) return new Response(JSON.stringify({ error: "Give a brand or model." }), { status: 400, headers: cors });
    try {
      // Two narrow queries beat one broad one: by manufacturer, and by product name.
      const [byFirm, byName] = await Promise.all([
        brand ? queryCpsc({ Manufacturer: brand }) : [],
        model ? queryCpsc({ ProductName: model }) : [],
      ]);
      const seen = new Set();
      const recalls = [...byName, ...byFirm].map(normalizeCpsc).filter((r) => r.id && !seen.has(r.id) && seen.add(r.id));
      return new Response(JSON.stringify({ source: "cpsc", query: { brand, model }, recalls }), {
        headers: { ...cors, "Cache-Control": `public, max-age=${TTL}` },
      });
    } catch (err) {
      return new Response(JSON.stringify({ error: "Recall lookup failed: " + err.message }), { status: 502, headers: cors });
    }
  },
};
