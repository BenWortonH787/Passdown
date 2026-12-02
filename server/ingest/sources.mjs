// Recall sources. Each normalizes into Passdown's record shape:
// { id, agency, date (YYYY-MM-DD), title, firm, product, models, cat, hazard, remedy, url, source }
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const P = require("../../shared/core.js");

// ---------- KindlyKiddo (CC0): recent children's recalls from CPSC, NHTSA and FDA ----------
export const KK_URL = process.env.KINDLYKIDDO_URL || "https://www.kindlykiddo.com/data/kids-product-recalls.json";
const CAT_MAP = {
  "Car Seats": "car-seat",
  "Cribs & Sleep": "sleep",
  "Strollers & Carriers": "stroller",
  "Feeding & High Chairs": "feeding",
  "Kids Furniture & Storage": "furniture",
  "Toys & Games": "toy",
  "Bikes, Scooters & Ride-ons": "ride-on",
  "Bath & Potty": "bath",
  "Children's Clothing & Accessories": "clothing",
  "Baby Electronics & Monitors": "electronics",
  "Other Children's Products": "other",
};

// "Firm Recalls Product Due to Hazard" -> { firm, product }
function splitTitle(title) {
  const m = title.match(/^(.*?)\s+Recalls?\s+(.*?)(?:\s+Due to\b|:|;|$)/i);
  if (!m) {
    // "Acme Baby Monitors Recalled Due to ..." style titles name the brand inside the product.
    const r = title.match(/^(.*?)\s+(?:are\s+|is\s+)?Recalled\b/i);
    return { firm: "", product: (r ? r[1] : title).trim() };
  }
  return { firm: m[1].trim(), product: m[2].trim() };
}

export { splitTitle };

export function normalizeKindlyKiddo(feed) {
  return (feed.recalls || []).filter((r) => r && typeof r.title === "string" && typeof r.id === "string").map((r) => {
    const { firm, product } = splitTitle(r.title);
    return { id: r.id, agency: r.agency, date: r.date, title: r.title, firm, product, models: null,
      cat: CAT_MAP[r.category] || "other", hazard: r.hazard, remedy: r.remedy, url: P.safeUrl(r.url), source: "kindlykiddo" };
  });
}
export async function fetchKindlyKiddo(fetchImpl = fetch) {
  const res = await fetchImpl(KK_URL);
  if (!res.ok) throw new Error("KindlyKiddo responded " + res.status);
  return normalizeKindlyKiddo(await res.json());
}

// ---------- CPSC Recall REST service: full history since 1973 ----------
// https://www.saferproducts.gov/RestWebServices/Recall?format=json&RecallDateStart=YYYY-MM-DD&RecallDateEnd=YYYY-MM-DD
export const CPSC_URL = process.env.CPSC_URL || "https://www.saferproducts.gov/RestWebServices/Recall";

export function normalizeCpsc(rec) {
  const names = (arr) => (Array.isArray(arr) ? arr.map((x) => x && x.Name).filter(Boolean) : []);
  const products = Array.isArray(rec.Products) ? rec.Products : [];
  const product = names(products).join("; ") || splitTitle(rec.Title || "").product;
  const firm = names(rec.Manufacturers).join(", ") || names(rec.Importers).join(", ") || names(rec.Distributors).join(", ") || splitTitle(rec.Title || "").firm;
  return {
    id: String(rec.RecallNumber || rec.RecallID || ""),
    agency: "CPSC",
    date: String(rec.RecallDate || "").slice(0, 10),
    title: rec.Title || "",
    firm, product,
    models: products.map((p) => p && p.Model).filter(Boolean).join("; ") || null,
    cat: P.dataCatFor((rec.Title || "") + " " + product),
    hazard: names(rec.Hazards).join(" ") || (rec.Description || "").slice(0, 400),
    remedy: names(rec.Remedies).join(" ") || "",
    url: P.safeUrl(rec.URL),
    source: "cpsc",
  };
}

// Pulls one calendar window. Splitting by year keeps each response small.
export async function fetchCpscWindow(start, end, fetchImpl = fetch) {
  const url = new URL(CPSC_URL);
  url.searchParams.set("format", "json");
  url.searchParams.set("RecallDateStart", start);
  url.searchParams.set("RecallDateEnd", end);
  const res = await fetchImpl(url);
  if (!res.ok) throw new Error(`CPSC responded ${res.status} for ${start}..${end}`);
  const data = await res.json();
  return (Array.isArray(data) ? data : []).map(normalizeCpsc).filter((r) => r.id && r.date);
}

// since: "YYYY-MM-DD" (incremental) or null (full history from 1973).
export async function fetchCpsc(since, fetchImpl = fetch, today = new Date()) {
  const endYear = today.getUTCFullYear();
  const startYear = since ? Number(since.slice(0, 4)) : 1973;
  const out = [];
  for (let y = startYear; y <= endYear; y++) {
    const start = y === startYear && since ? since : `${y}-01-01`;
    out.push(...(await fetchCpscWindow(start, `${y}-12-31`, fetchImpl)));
  }
  return out;
}

// ---------- Landmark older recalls (hand-written summaries; fallback until CPSC full history is ingested) ----------
const cpscSearch = (q) => "https://www.cpsc.gov/Recalls?search_combined_fields=" + encodeURIComponent(q);

// Landmark recalls: large, well-publicised, and still turning up on resale sites.
// Summaries are deliberately short; the official notice is the authority on model numbers and dates.
export const LANDMARKS = [
  { date: "2019-04-12", firm: "Fisher-Price", product: "Rock 'n Play Sleepers", cat: "sleep",
    hazard: "About 4.7 million inclined sleepers recalled after infant deaths from rolling over while unrestrained. Inclined infant sleepers are now banned from sale.",
    remedy: "Stop using it. Do not sell, donate or give it away.", q: "Rock 'n Play" },
  { date: "2019-04-26", firm: "Kids II", product: "Rocking Sleepers", cat: "sleep",
    hazard: "About 694,000 inclined rocking sleepers recalled over the same rollover suffocation risk as other inclined sleepers.",
    remedy: "Stop using it. Do not sell or pass it on.", q: "Kids II Rocking Sleeper" },
  { date: "2021-09-23", firm: "The Boppy Company", product: "Boppy Newborn Loungers (also sold as Boppy Preferred and Pottery Barn Kids Boppy Newborn Loungers)", cat: "sleep",
    hazard: "About 3.3 million loungers recalled after infant suffocation deaths when babies were placed on the lounger and rolled or moved into a position that blocked breathing.",
    remedy: "Stop using it and contact Boppy for a refund. Do not sell it. CPSC still finds thousands listed on Facebook Marketplace.", q: "Boppy Newborn Lounger" },
  { date: "2023-06-27", firm: "Fisher-Price", product: "Snuga Swings", cat: "sleep",
    hazard: "About 2 million swings recalled because the removable headrest pad creates a suffocation risk if a baby falls asleep in the swing.",
    remedy: "Remove the headrest pad and body support insert and contact Fisher-Price. Never let a baby sleep in a swing.", q: "Snuga Swing" },
  { date: "2022-08-25", firm: "4moms", product: "mamaRoo Baby Swings and rockaRoo Baby Rockers", cat: "sleep",
    hazard: "About 2 million swings and rockers recalled because the restraint straps can dangle below the seat when not in use; a crawling baby can become entangled and strangle.",
    remedy: "Stop using until you get the free strap fastener from 4moms, and keep the unit out of reach of crawling babies.", q: "mamaRoo" },
  { date: "2016-06-28", firm: "IKEA", product: "MALM and other chests and dressers", cat: "furniture",
    hazard: "About 29 million chests and dressers recalled over tip-over hazards after child deaths. Units must be anchored to the wall.",
    remedy: "Stop using unanchored units and contact IKEA for a refund or free wall-anchoring kit.", q: "IKEA MALM" },
  { date: "2009-11-23", firm: "Stork Craft", product: "Drop-Side Cribs", cat: "crib",
    hazard: "About 2.1 million drop-side cribs recalled because the drop side could detach and trap a baby. All drop-side cribs were later banned.",
    remedy: "Do not use or sell. Drop-side cribs cannot be legally sold.", q: "Stork Craft drop-side crib" },
  { date: "2012-08-15", firm: "Bumbo International", product: "Bumbo Baby Seats", cat: "feeding",
    hazard: "About 4 million seats recalled after infants fell or wiggled out, including from raised surfaces, causing skull fractures.",
    remedy: "Install the free restraint-belt repair kit. Never use the seat on a raised surface.", q: "Bumbo" },
  { date: "2014-02-11", agency: "NHTSA", firm: "Graco", product: "Child Car Seat Harness Buckles (toddler and infant seats)", cat: "car-seat",
    hazard: "Roughly 6 million Graco car seats were recalled in 2014 because the harness buckle could become stuck latched, making it hard to remove a child in an emergency.",
    remedy: "Look the seat's model number and date of manufacture up with Graco or NHTSA, and get the free replacement buckle if it is covered.", q: "Graco harness buckle", nhtsa: true },
  { date: "2010-03-24", firm: "Infantino", product: "SlingRider and Wendy Bellissimo Baby Slings", cat: "stroller",
    hazard: "About 1 million bag-style slings recalled after infant suffocation deaths, mostly babies under 4 months.",
    remedy: "Stop using and contact Infantino.", q: "Infantino sling" },
  { date: "2009-11-09", firm: "Maclaren USA", product: "Strollers", cat: "stroller",
    hazard: "About 1 million strollers recalled because the folding hinge could amputate a child's fingertip.",
    remedy: "Get the free hinge-cover kit from Maclaren.", q: "Maclaren stroller hinge" },
].map((l, i) => ({
  id: "LM-" + String(i + 1).padStart(2, "0"),
  agency: l.agency || "CPSC",
  date: l.date,
  title: `${l.firm} Recalls ${l.product}`,
  firm: l.firm,
  product: l.product,
  cat: l.cat,
  hazard: l.hazard,
  remedy: l.remedy,
  url: l.nhtsa ? "https://www.nhtsa.gov/recalls" : cpscSearch(l.q),
  source: "landmark",
}));

