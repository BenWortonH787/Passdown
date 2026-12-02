/* Passdown core: recall matching + category safety rules for secondhand kids' gear.
   Runs in the browser (window.Passdown) and in Node (module.exports) so it can be tested. */
(function (root) {
  "use strict";

  // ---------- text ----------
  const STOP = new Set(("the and for with of in a an to by on at from or inc llc ltd co corp corporation company usa us " +
    "international enterprises enterprise store shop brand brands product products group distribution recalls recall recalled " +
    "baby babies kids kid child children childrens infant infants toddler toddlers due sold also as other model models new " +
    "version edition series style styles type types amazon walmart target").split(" "));
  // Words that describe the kind of product rather than identify one. They count for little on their own.
  const GENERIC = new Set(("seat car crib stroller toy set chair high play yard gate bike helmet carrier rocker bassinet monitor " +
    "swing sleeper dresser chest drawer pillow lounger bed mattress bottle cup bowl teether rattle walker jumper bouncer " +
    "booster table highchair playpen playard sling wrap blanket bumper liner pad cover mat jacket hoodie sweatshirt pajama " +
    "shirt pant dress shoe sandal boot hat scooter tricycle trike balance ride wagon light lamp nightlight book game block " +
    "puzzle doll figure kit piece cushion sheet bath tub potty organizer storage shelf cabinet bunk loft charger battery").split(" "));

  function norm(s) {
    return String(s || "").toLowerCase()
      .replace(/[‘’'`]/g, "")
      .replace(/&/g, " and ")
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  }
  function stem(t) {
    if (t.length > 4 && t.endsWith("ies")) return t.slice(0, -3) + "y";
    if (t.length > 3 && t.endsWith("es") && /(ch|sh|x|ss)es$/.test(t)) return t.slice(0, -2);
    if (t.length > 3 && t.endsWith("s") && !t.endsWith("ss")) return t.slice(0, -1);
    return t;
  }
  function tokens(s) {
    return norm(s).split(" ").filter(Boolean).map(stem).filter((t) => t.length > 1 && !STOP.has(t));
  }
  // Join adjacent tokens too, so "fisher price" matches "fisherprice" and "mama roo" matches "mamaroo".
  function tokenSet(s) {
    const t = tokens(s);
    const set = new Set(t);
    for (let i = 0; i < t.length - 1; i++) set.add(t[i] + t[i + 1]);
    return set;
  }

  // ---------- dates ----------
  // Accepts "2019", "2019-04", "2019-04-12", "04/2019", "4/2019".
  function parseYM(s) {
    s = String(s || "").trim();
    let m;
    if ((m = s.match(/^(\d{4})(?:[-/.](\d{1,2}))?(?:[-/.]\d{1,2})?$/))) return { y: +m[1], m: m[2] ? +m[2] : null };
    if ((m = s.match(/^(\d{1,2})[-/.](\d{4})$/))) return { y: +m[2], m: +m[1] };
    return null;
  }
  // Month index; month unknown -> pessimistic choice is made by the caller via `edge`.
  function ymIndex(p, edge) {
    if (!p) return null;
    const m = p.m != null ? p.m : (edge === "late" ? 12 : 1);
    return p.y * 12 + (m - 1);
  }
  function todayIndex(today) { return today.getFullYear() * 12 + today.getMonth(); }
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  function fmtIdx(i) { return MONTHS[i % 12] + " " + Math.floor(i / 12); }
  function fmtDate(iso) {
    const [y, m, d] = iso.split("-").map(Number);
    return (d ? d + " " : "") + MONTHS[m - 1] + " " + y;
  }
  function spanText(months) {
    const y = Math.floor(months / 12), m = months % 12;
    const parts = [];
    if (y) parts.push(y + (y === 1 ? " year" : " years"));
    if (m) parts.push(m + (m === 1 ? " month" : " months"));
    return parts.join(" ") || "less than a month";
  }

  // ---------- categories ----------
  // label: where the manufacturer label usually is, for the "ask the seller" message.
  const CATS = {
    "car-seat": {
      name: "Car seat or booster", data: ["car-seat"], label: "the sticker on the side or underneath the seat (model number, date of manufacture and expiration date)",
      words: ["car seat", "carseat", "booster", "infant seat", "convertible", "snugride", "keyfit", "child restraint", "pipa", "mesa", "doona", "chicco fit", "nextfit", "4ever", "extend2fit", "turbobooster"],
      fields: ["expires", "crash"], short: "car seat", areas: ["recall", "expiry", "history"],
      checklist: [
        "Find the expiration or \"do not use after\" date. It's molded into the plastic shell or printed on the label.",
        "Make sure the harness webbing isn't frayed and the buckle clicks and releases cleanly.",
        "Look for cracks or stress marks (white lines) in the shell, especially around belt paths.",
        "Make sure the manual and all parts are there: base, inserts, chest clip and LATCH or tether straps.",
        "Register the seat with the manufacturer under your name so you get future recall notices.",
      ],
    },
    crib: {
      name: "Crib", data: ["crib", "sleep"], label: "the label on the headboard or underside of the mattress support (model number and date of manufacture)",
      words: ["crib", "cot", "convertible crib", "mini crib"],
      fields: ["dropSide"], short: "crib",
      checklist: [
        "Slats should be no more than 2⅜ inches (6 cm) apart, about the width of a soda can. None missing, loose or cracked.",
        "Corner posts no taller than 1/16 inch (1.5 mm), so clothing can't catch.",
        "No cutouts in the headboard or footboard that could trap a head.",
        "All hardware present and tight. Never substitute hardware-store parts. Get replacements from the manufacturer.",
        "The mattress should be firm and fit snugly: no more than two fingers' gap between it and the frame.",
      ],
    },
    sleeper: {
      name: "Bassinet, sleeper, lounger or nursing pillow", data: ["sleep"], label: "the sewn-in or underside label (model number and date of manufacture)",
      words: ["bassinet", "sleeper", "lounger", "nursing pillow", "dock", "nest", "co-sleeper", "cosleeper", "moses basket", "rock n play", "rock 'n play", "boppy", "snuggle", "dockatot", "snoo", "bassinest", "cradle"],
      fields: ["sleeperKind"], short: "sleep product",
      checklist: [
        "The sleep surface must be flat and firm. Babies should sleep on their backs, on a flat surface, with nothing else in it.",
        "Use only the mattress or pad that came with it. No added padding.",
        "Check that legs lock and the frame doesn't wobble or fold.",
        "Fabric sides should be taut, with no tears or loose stitching.",
      ],
    },
    swing: {
      name: "Swing, rocker or bouncer", data: ["sleep", "toy"], label: "the label under the seat or on the base (model number and date of manufacture)",
      words: ["swing", "rocker", "bouncer", "glider", "mamaroo", "mama roo", "rockaroo", "rocka roo", "snuga", "snugapuppy", "jumperoo", "jumper"],
      fields: [], short: "swing or bouncer",
      checklist: [
        "These are for awake, supervised time only. Move a sleeping baby to a crib or bassinet.",
        "Restraint straps should be intact and buckle securely. Straps shouldn't dangle below the seat when not in use.",
        "Check the frame for cracks and the motor or battery compartment for corrosion.",
        "Make sure any battery compartment is closed with a screw.",
      ],
    },
    bumper: {
      name: "Crib bumper or bedding", data: ["sleep"], label: "the sewn-in label",
      words: ["bumper", "crib liner", "crib bedding", "sleep positioner", "wedge"],
      fields: ["bumperKind"], short: "crib bumper",
      checklist: [
        "Babies need a bare crib: fitted sheet only, no bumpers, pillows, blankets or positioners.",
      ],
    },
    stroller: {
      name: "Stroller, carrier or sling", data: ["stroller"], label: "the label on the frame or the sewn-in tag (model number and date of manufacture)",
      words: ["stroller", "pram", "pushchair", "jogger", "carrier", "sling", "wrap", "ergobaby", "travel system", "baby carrier", "wagon stroller", "buggy"],
      fields: [], short: "stroller or carrier",
      checklist: [
        "Fold and unfold it twice. Both locks must click and hold, and no hinge should be able to pinch a finger.",
        "The brakes hold on a slope and the wheels don't wobble.",
        "The harness is intact and buckles securely.",
        "For carriers and slings: no frayed straps or buckles, and the baby's face must stay visible and clear.",
      ],
    },
    feeding: {
      name: "High chair, floor seat or feeding gear", data: ["feeding"], label: "the label under the seat (model number and date of manufacture)",
      words: ["high chair", "highchair", "booster seat", "hook-on", "floor seat", "bumbo", "bottle", "sterilizer", "bottle warmer", "feeding"],
      fields: [], short: "high chair or feeding item",
      checklist: [
        "There must be a crotch post or strap, plus a waist and shoulder harness that buckles.",
        "Legs lock in place and the chair doesn't tip when you push on the back.",
        "The tray latches on both sides.",
        "Never put floor seats on a table, counter or other raised surface.",
      ],
    },
    playyard: {
      name: "Play yard / travel crib", data: ["sleep", "crib"], label: "the label on the side rail or floor (model number and date of manufacture)",
      words: ["play yard", "playyard", "playard", "pack n play", "pack 'n play", "playpen", "travel crib", "play pen"],
      fields: [], short: "play yard",
      checklist: [
        "Top rails must lock fully. Press down on the center of each rail to check.",
        "The mesh has no holes or tears, and gaps are smaller than a pinkie finger.",
        "Use only the original thin mattress pad. Never add a second mattress.",
        "Any bassinet or changer attachments must clip on securely, and must be removed before the baby can push up.",
      ],
    },
    furniture: {
      name: "Dresser or kids' furniture", data: ["furniture"], label: "the label inside a drawer or on the back panel (model number and date of manufacture)",
      words: ["dresser", "chest", "drawers", "wardrobe", "bookcase", "bunk bed", "toddler bed", "toy box", "shelf", "malm", "changing table"],
      fields: [], short: "piece of furniture",
      checklist: [
        "Any dresser, chest or bookcase needs to be anchored to the wall. Ask for the tip-over restraint kit.",
        "Drawers have stops and can't be pulled all the way out.",
        "Toy box lids stay open in any position and won't slam shut.",
        "Bunk beds have guardrails on both sides of the top bunk.",
      ],
    },
    toy: {
      name: "Toy", data: ["toy"], label: "the box or a sewn-in or molded label (brand, model and age grading)",
      words: ["toy", "doll", "blocks", "puzzle", "game", "teether", "rattle", "stuffed", "plush", "magnet", "slime", "remote control"],
      fields: ["buttonBattery", "magnets"], short: "toy",
      checklist: [
        "For children under 3: no small parts. Anything that fits through a toilet paper tube is a choking hazard.",
        "Battery compartments are closed with a screw, especially for coin or button batteries.",
        "No loose or small magnets. Swallowing two or more can be fatal.",
        "No cords or strings longer than 12 inches (30 cm) on toys for babies.",
      ],
    },
    clothing: {
      name: "Children's clothing", data: ["clothing"], label: "the size and brand tag",
      words: ["hoodie", "jacket", "coat", "sweatshirt", "pajama", "pajamas", "dress", "shirt", "pants", "shoes", "clothes", "clothing", "onesie", "snowsuit"],
      fields: ["drawstring"], short: "piece of clothing",
      checklist: [
        "No drawstrings at the hood or neck on sizes 2T–12.",
        "Pajamas for sizes 9 months to 14 should be snug-fitting or labeled flame-resistant.",
        "Buttons, snaps and decorations are firmly attached.",
      ],
    },
    walker: {
      name: "Baby walker", data: ["toy", "other"], label: "the label under the seat (model number and date of manufacture)",
      words: ["walker", "activity walker"],
      fields: [], short: "walker",
      checklist: [
        "Make sure it has friction strips or another feature that stops it at the edge of a step.",
        "The American Academy of Pediatrics recommends against using baby walkers at all.",
      ],
    },
    gate: {
      name: "Safety gate", data: ["furniture", "other"], label: "the label on the frame (model number and date of manufacture)",
      words: ["gate", "baby gate", "stair gate"],
      fields: ["gateKind"], short: "gate",
      checklist: [
        "Only hardware-mounted gates belong at the top of stairs, never pressure-mounted ones.",
        "No V-shaped or diamond-shaped openings that could trap a head or neck.",
        "The latch closes on its own and holds when you push it.",
      ],
    },
    bath: {
      name: "Bath seat or tub", data: ["bath"], label: "the molded or printed label (model number and date of manufacture)",
      words: ["bath seat", "bath tub", "bathtub", "bather", "potty"],
      fields: [], short: "bath item",
      checklist: [
        "Bath seats are not safety devices. Babies drown in seconds, so stay within arm's reach.",
        "Suction cups still grip and there are no cracks.",
      ],
    },
    helmet: {
      name: "Bike helmet", data: ["ride-on"], label: "the sticker inside the helmet (CPSC certification and date of manufacture)",
      words: ["helmet"],
      fields: ["crash", "certSticker"], short: "helmet", areas: ["recall", "rules", "history"],
      checklist: [
        "There must be a CPSC certification sticker inside.",
        "The foam liner has no cracks or dents, and the straps and buckle are intact.",
      ],
    },
    "ride-on": {
      name: "Bike, scooter or ride-on", data: ["ride-on"], label: "the label on the frame (model number and date of manufacture)",
      words: ["bike", "bicycle", "scooter", "tricycle", "trike", "balance bike", "ride-on", "power wheels", "wagon", "hoverboard"],
      fields: [], short: "bike or ride-on",
      checklist: [
        "Brakes work, the handlebars are tight and the grips cover the bar ends.",
        "For battery-powered ride-ons, use only the original charger and look for swelling or heat damage on the battery.",
      ],
    },
    other: {
      name: "Something else", data: ["other", "electronics", "feeding", "toy"], label: "the manufacturer label (model number and date of manufacture)",
      words: ["monitor", "baby monitor", "humidifier", "nightlight", "night light", "breast pump", "sound machine"],
      fields: [], short: "item",
      checklist: [
        "Find the model number and date of manufacture on the label. Recalls are listed by model and date range.",
      ],
    },
  };

  function guessCategory(text) {
    const t = " " + norm(text) + " ";
    let best = "other", bestLen = 0;
    for (const [key, c] of Object.entries(CATS)) {
      for (const w of c.words) {
        const nw = norm(w);
        if (t.includes(" " + nw + " ") || t.includes(" " + nw + "s ")) {
          if (nw.length > bestLen) { best = key; bestLen = nw.length; }
        }
      }
    }
    return best;
  }

  // ---------- brands and free-text queries ----------
  // Well-known baby and kids' brands, so "graco snugride 35 car seat" can be split into brand + product.
  const BRANDS = ("Fisher-Price|Graco|Chicco|Britax|Evenflo|Nuna|UPPAbaby|Maxi-Cosi|Cybex|Clek|Diono|Safety 1st|Cosco|Baby Trend|Doona|" +
    "Bugaboo|BOB|Baby Jogger|Thule|Joovy|Summer Infant|Ingenuity|Bright Starts|Kids II|4moms|Halo|Happiest Baby|SNOO|Boppy|DockATot|" +
    "Snuggle Me|Owlet|Nanit|Infantino|Ergobaby|BabyBjorn|Lillebaby|Tula|Stokke|IKEA|Babyletto|DaVinci|Delta Children|Delta|Stork Craft|" +
    "Storkcraft|Dream On Me|Munchkin|Skip Hop|Bumbo|Regalo|Peg Perego|Mamas & Papas|Maclaren|Silver Cross|Mockingbird|Joie|Century|" +
    "Radio Flyer|Schwinn|Strider|Woom|Micro Kickboard|Razor|Melissa & Doug|LEGO|VTech|LeapFrog|Hasbro|Mattel|Little Tikes|Step2|" +
    "Carter's|OshKosh|Gap|Old Navy|H&M|Cat & Jack|Gerber|Hanna Andersson|Pottery Barn Kids|Crate & Kids|West Elm|Nestig|Newton|" +
    "Baby Brezza|Dr. Brown's|Philips Avent|Tommee Tippee|Nuby|Medela|Spectra|Elvie|Frida|Fridababy|Hatch|Kolcraft|Combi|Angelcare|" +
    "Baby Delight|Jool|Wonderfold|Veer|Keenz|Bell|Giro|Nutcase|Baby Einstein|Lovevery|Hape|Playskool|Huffy|Power Wheels|Jeep|" +
    "Baby Bjorn|Arm's Reach|Sorelle|Oeuf|Million Dollar Baby|Nurture&|SHEIN|Temu|Costway|Hiccapop|Momcozy|Tripp Trapp").split("|");
  const BRAND_KEYS = BRANDS.map((name) => ({ name, toks: norm(name).split(" ").filter((t) => t !== "and") }))
    .sort((a, b) => b.toks.length - a.toks.length || b.name.length - a.name.length);

  // "Graco SnugRide 35 car seat" -> { brand: "Graco", model: "SnugRide 35 car seat", cat: "car-seat" }
  function parseQuery(q, index) {
    const text = String(q || "").replace(/\s+/g, " ").trim().slice(0, 160);
    const words = text ? text.split(" ") : [];
    const flat = []; // one entry per normalized token, remembering which word it came from
    words.forEach((w, wi) => { for (const t of norm(w).split(" ")) if (t && t !== "and") flat.push({ t, wi }); });
    let brand = "", used = new Set();
    outer: for (const b of BRAND_KEYS) {
      for (let i = 0; i + b.toks.length <= flat.length; i++) {
        if (b.toks.every((t, k) => flat[i + k].t === t)) {
          brand = b.name;
          for (let k = 0; k < b.toks.length; k++) used.add(flat[i + k].wi);
          break outer;
        }
      }
    }
    if (!brand && flat.length > 1 && index && index.firmFirst) {
      const first = stem(flat[0].t);
      if (index.firmFirst.has(first) && !GENERIC.has(first) && !STOP.has(first)) { brand = words[flat[0].wi]; used.add(flat[0].wi); }
    }
    // Drop the brand's words (and a stray "&"/"and" left between them) to leave the product name.
    const model = words.filter((w, wi) => !used.has(wi) && !(/^(&|and)$/i.test(w) && used.has(wi - 1) && used.has(wi + 1))).join(" ");
    return { brand, model, cat: guessCategory(text) };
  }

  // ---------- recall matching ----------
  // Token sets are cached beside each record (never on it), so records stay plain, serializable data.
  const PREP = new WeakMap();
  function prepRecall(r) {
    let p = PREP.get(r);
    if (!p) {
      p = {
        all: tokenSet(r.firm + " " + r.product + " " + r.title + " " + (r.models || "")),
        prod: tokenSet(r.product + " " + r.title + " " + (r.models || "")),
      };
      PREP.set(r, p);
    }
    return p;
  }

  // Inverted index: token -> records. Every match level needs at least one brand or model-token hit,
  // so candidates can be drawn from the index instead of scanning every recall.
  // coverage: { from: "YYYY-MM-DD" (records are complete from here), cpscFull: bool, nhtsaFrom: "YYYY-MM-DD" | null }
  function buildIndex(recalls, coverage) {
    const byToken = new Map();
    const firmFirst = new Set();
    for (const r0 of recalls) {
      for (const t of prepRecall(r0).all) {
        let set = byToken.get(t);
        if (!set) byToken.set(t, (set = []));
        set.push(r0);
      }
      const ft = tokens(r0.firm)[0];
      if (ft) firmFirst.add(ft);
    }
    return { list: recalls, byToken, firmFirst, size: recalls.length, coverage: coverage || null };
  }
  function candidates(index, keys) {
    const seen = new Set();
    for (const k of keys) for (const r of index.byToken.get(k) || []) seen.add(r);
    return seen;
  }
  // Which recall category a free-text product description belongs to.
  function dataCatFor(text) { return (CATS[guessCategory(text)] || CATS.other).data[0]; }

  // Levels: "likely" (brand + product name), "possible" (product name only, or made after the recall),
  // "brand" (same brand and product type, name not matched).
  function matchRecalls(item, recalls) {
    const cat = CATS[item.cat] || CATS.other;
    const brandT = tokens(item.brand);
    const brandSet = new Set(brandT);
    const plain = (t) => GENERIC.has(t) || /^\d{1,2}$/.test(t);
    const words = tokens(item.model).filter((t) => !brandSet.has(t));
    const specific = words.filter((t) => !plain(t));
    const generic = words.filter((t) => GENERIC.has(t));
    // Joined neighbours ("mama roo" -> "mamaroo") count only when at least one half identifies the product.
    const joined = [];
    for (let i = 0; i < words.length - 1; i++) if (!plain(words[i]) || !plain(words[i + 1])) joined.push([words[i] + words[i + 1], words[i], words[i + 1]]);
    const made = ymIndex(parseYM(item.made), "early");
    const out = [];
    const brandJoined = brandT.join("");
    const pool = recalls && recalls.byToken
      ? candidates(recalls, [...brandT, brandJoined, ...specific, ...joined.map((j) => j[0])])
      : (recalls || []);
    for (const r0 of pool) {
      const pr = prepRecall(r0);
      const brandHit = brandT.length > 0 && (brandT.every((t) => pr.all.has(t)) || (brandT.length > 1 && pr.all.has(brandJoined)));
      const specHits = specific.filter((t) => pr.prod.has(t));
      // A joined pair adds a hit only when neither half already matched, so one name isn't counted twice.
      for (const [pair, a, b] of joined) if (pr.prod.has(pair) && !specHits.includes(a) && !specHits.includes(b)) specHits.push(pair);
      const genHits = generic.filter((t) => pr.prod.has(t));
      // "Something else" means we don't know the type, so the type can't rule a recall out.
      const catHit = cat.data.includes(r0.cat) || (item.cat === "other" && brandHit);
      let level = null;
      if (specHits.length >= 1 && brandHit && (catHit || genHits.length || specHits.length >= 2)) level = "likely";
      // Without a brand we can't be sure it's the same product, so the best we say is "possible".
      else if (specHits.length >= 2 || (brandT.length === 0 && specHits.length >= 1 && (catHit || genHits.length))) level = "possible";
      else if (brandHit && catHit && (genHits.length || !generic.length)) level = "brand";
      if (!level) continue;
      const recallIdx = ymIndex(parseYM(String(r0.date).slice(0, 7)), "early");
      const madeAfter = made != null && recallIdx != null && made > recallIdx;
      // A recall covers units already sold, so one announced before this item was made rarely applies.
      if (madeAfter && level === "brand") continue;
      let note = "";
      if (madeAfter) {
        note = "Your item was made after this recall was announced, so it is less likely to be covered. Check the model numbers and date ranges in the notice to be sure.";
        if (level === "likely") level = "possible";
      }
      const score = (brandHit ? 3 : 0) + specHits.length * 2 + genHits.length * 0.5 + (catHit ? 1 : 0) + (level === "likely" ? 10 : level === "possible" ? 5 : 0);
      out.push({ recall: r0, level, score, note, brandHit, matched: [...new Set([...(brandHit ? brandT : []), ...specHits, ...genHits])] });
    }
    out.sort((a, b) => b.score - a.score || String(b.recall.date).localeCompare(String(a.recall.date)));
    const strong = out.filter((m) => m.level !== "brand").slice(0, 6);
    const sameBrand = out.filter((m) => m.level === "brand").sort((a, b) => String(b.recall.date).localeCompare(String(a.recall.date))).slice(0, 60);
    return [...strong, ...sameBrand];
  }

  // ---------- rules ----------
  // Findings: { level: "stop" | "check" | "ok" | "info", area: "recall" | "rules" | "expiry" | "history",
  //             title, body, line? (short form for the report row), action? (what the person should do) }
  const CRIB_STANDARD = 2011 * 12 + 5;   // June 2011: current federal crib standard
  const STURDY = 2023 * 12 + 8;          // September 2023: federal dresser tip-over standard
  const CPSIA = 2009 * 12 + 1;           // February 2009: lead and phthalate limits for children's products
  const WALKER_STD = 2010 * 12 + 11;     // December 2010: federal baby walker standard

  function rulesFor(item, today) {
    const x = item.extras || {};
    const f = [];
    const madeP = parseYM(item.made);
    const madeEarly = ymIndex(madeP, "early");
    const madeLate = ymIndex(madeP, "late");
    const now = todayIndex(today);
    const add = (level, area, title, body, action) => f.push({ level, area, title, body, action: action || "" });

    switch (item.cat) {
      case "car-seat": {
        let exp = ymIndex(parseYM(x.expires), "early");
        let how = "the date printed on the seat";
        const life = parseFloat(x.lifeYears);
        if (exp == null && madeEarly != null && life > 0) { exp = madeEarly + Math.round(life * 12); how = `${life} years from manufacture`; }
        if (exp != null) {
          if (exp <= now) add("stop", "expiry", `Expired in ${fmtIdx(exp)}`, `Based on ${how}. Car seats expire because the plastic weakens and safety standards change.`, "Don't use, sell or donate it. Cut the straps and write EXPIRED on the shell before you recycle it.");
          else if (exp - now < 12) add("check", "expiry", `Expires soon, in ${fmtIdx(exp)}`, `It has ${spanText(exp - now)} left (${how}).`, "Decide whether under a year of use is worth the price.");
          else add("ok", "expiry", `In date until ${fmtIdx(exp)}`, `${spanText(exp - now)} of use left (${how}).`);
        } else if (madeLate != null) {
          // No expiry date given: reason from age. Lifespans run 6 to 10 years depending on the model.
          const age = now - madeLate, years = Math.floor(age / 12);
          if (age >= 144) add("stop", "expiry", `About ${years} years old: too old to use`, "Car seats last 6 to 10 years from the date of manufacture. This one is past any lifespan we know of.", "Don't use, sell or donate it. Cut the straps and write EXPIRED on the shell before you recycle it.");
          else if (age >= 60) add("check", "expiry", `About ${years} years old: may be expired`, "Car seats last 6 to 10 years from the date of manufacture, depending on the model. The exact “do not use after” date is molded into the shell or printed on the label.", "Find the “do not use after” date on the seat and add it above.");
          else add("ok", "expiry", `About ${years < 1 ? "a year" : years + (years === 1 ? " year" : " years")} old: should be in date`, "Car seats last 6 to 10 years from the date of manufacture. Confirm the “do not use after” date on the seat.");
        } else {
          add("check", "expiry", "Expiry date not known", "Car seats expire, usually 6 to 10 years after they were made, because the plastic weakens and standards change.", "Find the date of manufacture or the “do not use after” date on the seat and add it above.");
        }
        if (x.crash === "yes") add("stop", "history", "It has been in a crash", "NHTSA advises replacing a car seat after a moderate or severe crash, and many manufacturers say to replace it after any crash. The damage is often invisible.", "Don't use or sell it.");
        else if (x.crash === "no") add("ok", "history", "No crash reported", "The owner says the seat has never been in a crash.");
        else add("check", "history", "Crash history not known", "Child passenger safety technicians advise against a used seat unless you know its full history from someone you trust.", "Ask the seller, in writing, whether it has ever been in a crash.");
        if (x.parts === "no") add("check", "history", "Parts or manual missing", "The manual is needed to install the seat correctly, and most are available as PDFs on the brand's website.", "Get missing parts from the manufacturer only.");
        break;
      }
      case "crib": {
        if (x.dropSide === "yes") add("stop", "rules", "Drop-side cribs are banned", "Drop-side cribs have been banned from manufacture and sale since June 2011 after infant deaths. Immobilizer kits don't make one legal to sell.", "Don't use, sell or donate it. Take it apart before you throw it away.");
        else if (x.dropSide === "unsure") add("check", "rules", "Check whether a side slides down", "If any side slides or folds down, it's a drop-side crib and banned from sale.", "Push down on each side rail. If one moves, don't use or sell the crib.");
        if (madeLate != null && madeLate < CRIB_STANDARD) add("stop", "rules", "Made before the 2011 crib safety standard", "Cribs made before 28 June 2011 don't meet the current federal standard, which requires stronger slats, mattress supports and hardware. They can't legally be resold, including through consignment or thrift stores.", "Don't sell or donate it.");
        else if (madeEarly != null && madeEarly < CRIB_STANDARD) add("check", "rules", "Made around the June 2011 cut-off", "Cribs made before 28 June 2011 don't meet the current standard and can't be resold.", "Check the exact date on the label, and look for a statement that it meets 16 CFR 1219 or 1220.");
        else if (madeEarly != null) add("ok", "rules", "Made after the 2011 crib safety standard", "Cribs made after June 2011 had to meet the current federal crib standard.");
        else add("check", "rules", "Date of manufacture not known", "Cribs made before 28 June 2011 can't legally be resold.", "Find the date on the label, on the headboard or the mattress support, and add it above.");
        break;
      }
      case "sleeper": {
        const k = x.sleeperKind;
        if (x.inclined === "yes" || k === "inclined") add("stop", "rules", "Inclined sleepers are banned", "Infant sleepers that hold a baby at an angle of more than 10 degrees, like the Rock 'n Play, are banned from sale under the Safe Sleep for Babies Act of 2022. Babies have died in them.", "Don't use, sell or donate it. Take it apart before you throw it away.");
        else if (x.inclined === "unsure") add("check", "rules", "Check whether it's inclined", "If the baby's head sits higher than their feet, it's an inclined sleeper and banned from sale.", "Look at it from the side. The sleep surface must be flat.");
        if (k === "lounger") add("check", "rules", "Loungers aren't safe for sleep", "Several loungers have been recalled after babies suffocated, including about 3.3 million Boppy Newborn Loungers.", "Check the brand and model against recalls, and never leave a baby asleep on one.");
        if (k === "nursing") add("info", "rules", "Nursing pillows aren't for sleep", "Never let a baby sleep on or propped against a nursing pillow. Older ones may not meet the newer federal rules for nursing pillows.");
        if (k === "inbed") add("check", "rules", "In-bed sleepers and nests don't meet the infant sleep rule", "Since 2022, anything sold for infant sleep must meet a federal standard, and most in-bed sleepers and soft nests don't.", "Don't sell or use it for sleep.");
        if (k === "bassinet" && x.inclined !== "yes") add("info", "rules", "Bassinets have a short life", "Stop using a bassinet once the baby can roll over or push up, or at the weight limit on the label, whichever comes first.");
        if (!k && x.inclined == null) add("check", "rules", "Tell us which kind it is", "Some sleep products are banned outright, so the kind matters.", "Answer “Which kind is it?” in the details.");
        break;
      }
      case "swing":
        add("info", "rules", "Never for sleep", "Swings, rockers and bouncers have been linked to infant deaths when used for sleep. Move a sleeping baby to a flat crib or bassinet.");
        break;
      case "bumper":
        if (x.bumperKind === "padded") add("stop", "rules", "Padded crib bumpers are banned", "Padded crib bumpers are banned from sale under the Safe Sleep for Babies Act of 2022. Babies have suffocated against them.", "Don't use, sell or donate it.");
        else if (x.bumperKind === "mesh") add("info", "rules", "Mesh liners aren't banned", "Vertical mesh liners aren't covered by the ban, but the American Academy of Pediatrics still advises a completely bare crib.");
        else add("check", "rules", "Tell us whether it's padded", "Padded crib bumpers are banned from sale. Mesh liners are not.", "Answer “What is it made of?” in the details.");
        break;
      case "clothing":
        if (x.drawstring === "hood") add("stop", "rules", "Hood or neck drawstring", "On sizes 2T to 12, drawstrings at the hood or neck count as a federal product hazard. They catch on slides and can strangle a child.", "Pull the drawstring out completely before you sell it or hand it down.");
        if (x.drawstring === "hood") f[f.length - 1].fixable = true;
        else if (x.drawstring === "waist") add("check", "rules", "Waist or hem drawstring", "On sizes 2T to 16, a waist or hem drawstring must be stitched in place at the middle, have no toggles or knots, and hang no more than 3 inches out.", "Check the drawstring, or remove it.");
        else if (x.drawstring === "none") add("ok", "rules", "No drawstrings", "");
        else if (/ (hood|hoodie|hooded|jacket|coat|sweatshirt|snowsuit|parka) /.test(" " + norm(item.model) + " ")) add("check", "rules", "Check it for drawstrings", "On sizes 2T to 12, a drawstring at the hood or neck is a federal product hazard. Many older hoodies and jackets have one.", "Answer “Any drawstrings?” in the details.");
        break;
      case "furniture":
        if (madeLate != null && madeLate < STURDY) add("check", "rules", "Made before the 2023 tip-over standard", "Dressers and chests made before September 2023 didn't have to pass the federal tip-over tests, and many have been recalled.", "Anchor it to the wall. Ask for the anti-tip kit, or get one free from the manufacturer.");
        else if (madeEarly != null && madeEarly >= STURDY) add("ok", "rules", "Made after the 2023 tip-over standard", "Clothing storage made from September 2023 must pass the federal tip-over tests. Still anchor it to the wall.");
        else add("check", "rules", "Date of manufacture not known", "Dressers made before September 2023 may not meet the federal tip-over standard.", "Find the date on the label, inside a drawer or on the back, and anchor it to the wall either way.");
        if (x.anchor === "no") add("check", "rules", "No anti-tip kit", "Tip-over restraint kits cost a few dollars, and the manufacturer often sends one free.", "Get an anti-tip kit before you use it.");
        break;
      case "toy":
        if (madeLate != null && madeLate < CPSIA) add("check", "rules", "Made before the 2009 lead limits", "Children's products made before February 2009 weren't held to today's lead and phthalate limits. Painted, vinyl and metal toys are the main concern.", "Keep it away from children who still put things in their mouths.");
        if (x.buttonBattery === "yes") add("check", "rules", "Has a button or coin battery", "A swallowed button battery can burn through a child's throat within hours. Under Reese's Law, the compartment must need a tool or two hands to open.", "Try to open the battery compartment with one hand. If it opens, don't sell it.");
        if (x.magnets === "yes") add("check", "rules", "Contains magnets", "Small magnets that come loose are a serious hazard. Two or more swallowed magnets can pinch through the intestines.", "Tug on every magnet. If one is loose or small enough to swallow, don't sell it.");
        if (x.smallParts === "yes") add("check", "rules", "Has small parts", "Not for children under 3.", "Say so in your listing.");
        break;
      case "walker":
        if (madeLate != null && madeLate < WALKER_STD) add("check", "rules", "Made before the 2010 walker standard", "Walkers made before December 2010 may lack the stair-fall protection the federal standard now requires.", "Check it has friction strips or a brake that stops it at a step edge.");
        add("info", "rules", "Pediatricians advise against walkers", "The American Academy of Pediatrics recommends against baby walkers, which have caused thousands of injuries from stair falls.");
        break;
      case "gate":
        if (x.gateKind === "accordion") add("stop", "rules", "Accordion-style gates can trap a child", "Older accordion and expanding gates with V- or diamond-shaped openings can trap a child's head or neck.", "Don't use or sell it.");
        else if (x.gateKind === "pressure") add("info", "rules", "Pressure gates aren't for the top of stairs", "Use a hardware-mounted gate at the top of stairs.");
        break;
      case "helmet":
        if (x.crash === "yes") add("stop", "history", "It has been in a crash", "Bike helmets are built for one impact. Replace a helmet after any crash, even if it looks fine.", "Don't use or sell it.");
        else if (x.crash === "no") add("ok", "history", "No crash reported", "");
        else add("check", "history", "Impact history not known", "A helmet can be damaged with no visible sign.", "Only buy a used helmet from someone you trust.");
        if (x.certSticker === "no") add("stop", "rules", "No CPSC sticker inside", "Bike helmets sold in the US must meet the CPSC safety standard and carry a certification sticker inside.", "Don't sell it.");
        else if (x.certSticker === "yes") add("ok", "rules", "Has the CPSC sticker", "");
        break;
      case "bath":
        add("info", "rules", "Stay within arm's reach", "Bath seats and tubs are linked to drownings when a caregiver steps away, even briefly.");
        break;
    }
    return f;
  }

  // ---------- full check ----------
  const RANK = { stop: 3, check: 2, info: 1, ok: 0 };
  const AREAS = {
    recall: { label: "Recalls", ok: "No recall match" },
    rules: { label: "Bans and safety rules", ok: "No ban or outdated-standard problem found" },
    expiry: { label: "Expiry date", ok: "In date" },
    history: { label: "History", ok: "Nothing reported" },
  };
  // Fill in answers the person already gave in the product text ("padded bumper", "drop-side crib", "lounger").
  function inferExtras(item) {
    const x = { ...(item.extras || {}) };
    const t = " " + norm(item.brand + " " + item.model) + " ";
    const has = (re) => re.test(t);
    if (item.cat === "bumper" && !x.bumperKind) { if (has(/ padded /)) x.bumperKind = "padded"; else if (has(/ mesh /)) x.bumperKind = "mesh"; }
    if (item.cat === "crib" && !x.dropSide && has(/ drop ?side /)) x.dropSide = "yes";
    if (item.cat === "sleeper" && !x.sleeperKind) {
      if (has(/ rock n play | inclined | incline /)) x.sleeperKind = "inclined";
      else if (has(/ lounger | dockatot | snuggle me /)) x.sleeperKind = "lounger";
      else if (has(/ nursing /)) x.sleeperKind = "nursing";
      else if (has(/ nest | dock | in bed | co ?sleeper /)) x.sleeperKind = "inbed";
      else if (has(/ bassinet | bassinest | moses | snoo | cradle /)) x.sleeperKind = "bassinet";
    }
    if (item.cat === "gate" && !x.gateKind && has(/ accordion | expanding /)) x.gateKind = "accordion";
    if (item.cat === "clothing" && !x.drawstring && has(/ drawstrings? /)) x.drawstring = has(/ waist | hem /) ? "waist" : "hood";
    return { ...item, extras: x };
  }

  const monthYear = (iso) => { const p = parseYM(String(iso || "").slice(0, 7)); return p ? MONTHS[(p.m || 1) - 1] + " " + p.y : ""; };
  const firstSentence = (s) => { const m = String(s || "").match(/^.*?[.!?](?=\s|$)/); return (m ? m[0] : String(s || "")).trim(); };

  // Is our recall data complete enough to cover this item? Older items need the official search too.
  function coverageFor(item, index) {
    const cov = index && index.coverage;
    if (!cov) return { partial: false };
    const made = ymIndex(parseYM(item.made), "early");
    const isSeat = item.cat === "car-seat";
    const fromIso = isSeat ? (cov.nhtsaFrom || cov.from) : cov.from;
    if (!isSeat && cov.cpscFull) return { partial: false };
    const from = ymIndex(parseYM(String(fromIso || "").slice(0, 7)), "early");
    if (from == null) return { partial: false };
    if (made != null && made >= from) return { partial: false };
    return {
      partial: true, from: fromIso, source: isSeat ? "NHTSA" : "CPSC",
      line: isSeat
        ? `No match so far. Our car seat records start in ${monthYear(fromIso)}, so check NHTSA for older recalls`
        : `No match so far. Our records start in ${monthYear(fromIso)}, so search CPSC for older recalls`,
    };
  }

  function check(item, recalls, today) {
    today = today || new Date();
    item = inferExtras(item);
    const cat = CATS[item.cat] || CATS.other;
    const matches = matchRecalls(item, recalls || []);
    const findings = rulesFor(item, today);
    const sameBrand = matches.filter((m) => m.level === "brand");
    for (const m of matches) {
      const r = m.recall;
      if (m.level === "likely") findings.push({
        level: "stop", area: "recall", title: "Matches a recall: " + r.product, line: `Recalled in ${monthYear(r.date)}`,
        body: "The brand and the product name both match this recall. Treat it as recalled unless the notice shows that your model number or date isn't covered.",
        action: "Stop using it, and don't sell or give it away until you've done what the recall notice says. Selling a recalled product is illegal.",
        recall: r, match: m,
      });
      else if (m.level === "possible") findings.push({
        level: "check", area: "recall", title: "Possible recall: " + r.product, line: "A possible recall match to rule out",
        body: m.note || (!item.brand ? "The product name matches this recall, but we don't know the brand."
          : m.brandHit ? "The product name matches this recall." : "The product name matches this recall, but the brand looks different."),
        action: "Compare the brand, model number and date on your label with the recall notice.",
        recall: r, match: m,
      });
    }
    if (sameBrand.length) {
      const n = sameBrand.length;
      findings.push({
        level: "check", area: "recall",
        title: `${n} ${matches.length > n ? "other " : ""}${item.brand} ${cat.short} recall${n === 1 ? "" : "s"} to rule out`,
        body: `We couldn't match your product name to ${n === 1 ? "this recall" : "these recalls"}, but ${n === 1 ? "it's" : "they're"} for the same brand and type of product.`,
        action: `Compare the model number and date on your label with the ${item.brand} recall${n === 1 ? "" : "s"} listed under Recalls.`,
        recalls: sameBrand.slice(0, 5).map((m) => m.recall), more: Math.max(0, n - 5),
      });
    }
    const top = Math.max(0, ...findings.map((x) => RANK[x.level]));
    const verdict = top === 3 ? "stop" : top === 2 ? "check" : "clear";
    findings.sort((a, b) => RANK[b.level] - RANK[a.level]);
    const coverage = coverageFor(item, recalls);

    // Report card: one row per area that applies to this kind of product.
    const size = recalls && recalls.size != null ? recalls.size : (recalls || []).length;
    const report = (cat.areas || ["recall", "rules"]).map((area) => {
      const fs = findings.filter((x) => x.area === area);
      const worst = fs[0];
      const flagged = fs.filter((x) => x.level === "stop" || x.level === "check");
      let status = worst && RANK[worst.level] >= 2 ? worst.level : "ok";
      let line;
      if (flagged.length) line = (worst.line || worst.title) + (flagged.length > 1 ? `, and ${flagged.length - 1} more` : "");
      else if (area === "recall") {
        if (coverage.partial) { status = "partial"; line = coverage.line; }
        else line = `No match in ${size.toLocaleString("en-US")} recall records`;
      } else line = (fs.find((x) => x.level === "ok") || {}).title || AREAS[area].ok;
      return { area, label: area === "history" && item.cat === "car-seat" ? "Crash history" : AREAS[area].label, status, line, findings: fs };
    });

    // Headline and one-line reason.
    const stops = findings.filter((x) => x.level === "stop"), checks = findings.filter((x) => x.level === "check");
    const lines = (arr) => arr.slice(0, 2).map((x) => x.line || x.title).join(". ") + (arr.length > 2 ? `, and ${arr.length - 2} more` : "") + ".";
    let headline, summary;
    if (verdict === "stop") {
      headline = stops.every((x) => x.fixable) ? "One fix before you use or sell it"
        : stops.some((x) => x.area !== "recall") ? "Don't use or sell this one" : "This one's been recalled";
      summary = lines(stops);
    } else if (verdict === "check") {
      headline = checks.length === 1 ? "One thing to check first" : `${checks.length} things to check first`;
      summary = lines(checks);
    } else {
      headline = coverage.partial ? "No problems found so far" : "No problems found";
      summary = coverage.partial ? coverage.line + "." : `No recall match and no safety-rule problem for this ${cat.short}.`;
    }

    // What to do now: at most four steps, most important first.
    const steps = [];
    const push = (text, url, link) => { if (text && steps.length < 4 && !steps.some((s) => s.text === text)) steps.push({ text, url: url || "", link: link || "" }); };
    const ruleStops = stops.filter((x) => !x.recall), recallStops = stops.filter((x) => x.recall);
    for (const x of ruleStops) push(x.action);
    for (const x of recallStops) {
      const link = x.recall.source === "landmark" ? "Find the notice" : "Read the notice";
      if (ruleStops.length) push("It's also covered by a recall. The notice explains any refund or repair.", x.recall.url, link);
      else {
        push(x.action, x.recall.url, link);
        const fix = firstSentence(x.recall.remedy);
        if (/refund|replac|repair|kit|free|contact/i.test(fix)) push("The recall remedy: " + fix);
      }
    }
    for (const x of checks) {
      if (x.recall) push(x.action, x.recall.url, "Read the notice");
      else push(x.action);
    }
    if (coverage.partial && verdict !== "stop") {
      const q = [item.brand, item.model].filter(Boolean).join(" ");
      if (coverage.source === "NHTSA") push(`Look this seat up on NHTSA for recalls before ${monthYear(coverage.from)}.`, "https://www.nhtsa.gov/recalls", "Open NHTSA");
      else push(`Search CPSC for recalls before ${monthYear(coverage.from)}.`, "https://www.cpsc.gov/Recalls?search_combined_fields=" + encodeURIComponent(q), "Search CPSC");
    }
    if (verdict !== "stop") {
      push(`Look it over in person with the ${cat.checklist.length}-point checklist below.`);
      push("Save it to My gear and we'll alert you if it's recalled later.");
    }

    return { item, cat, verdict, headline, summary, report, steps, coverage, findings, matches, checklist: cat.checklist, checkedAt: today };
  }

  const VERDICTS = {
    stop: { short: "Don't sell or use", long: "Don't use or sell this" },
    check: { short: "Check first", long: "Check before you buy or sell" },
    clear: { short: "No problems found", long: "No problems found" },
  };

  // ---------- official lookups ----------
  // Recall links come from outside feeds, so only plain web links are ever passed on.
  function safeUrl(u) {
    try { const p = new URL(String(u || "")); return p.protocol === "https:" || p.protocol === "http:" ? p.href : ""; }
    catch { return ""; }
  }
  function officialLinks(item) {
    const q = [item.brand, item.model].filter(Boolean).join(" ").trim();
    const links = [];
    if (q) links.push({ label: "Search CPSC recalls", url: "https://www.cpsc.gov/Recalls?search_combined_fields=" + encodeURIComponent(q) });
    if (item.cat === "car-seat") links.push({ label: "NHTSA car seat recall lookup", url: "https://www.nhtsa.gov/recalls" });
    links.push({ label: "SaferProducts.gov reports", url: "https://www.saferproducts.gov/" });
    return links;
  }

  // ---------- copyable text ----------
  function describe(item) {
    return [item.brand, item.model].filter(Boolean).join(" ") || (CATS[item.cat] || CATS.other).name;
  }
  function madeText(made) {
    const p = parseYM(made);
    return p ? (p.m ? MONTHS[p.m - 1] + " " : "") + p.y : "";
  }
  function sellerMessage(item) {
    const cat = CATS[item.cat] || CATS.other;
    const what = describe(item);
    const lines = [
      `Hi! I'm interested in the ${what}. Before I buy, could you send a clear photo of ${cat.label}?`,
    ];
    if (item.cat === "car-seat") lines.push("Has it ever been in a car accident, even a minor one? And does it come with the manual and all the parts?");
    if (item.cat === "crib") lines.push("Do any of the sides slide or fold down?");
    if (item.cat === "helmet") lines.push("Has it ever taken a hit or been dropped hard?");
    if (item.cat === "furniture") lines.push("Does it come with the wall-anchor kit?");
    lines.push("I check everything against recall lists before buying. Thanks!");
    return lines.join(" ");
  }
  function listingNote(result) {
    const { item, verdict, findings } = result;
    const d = new Date(result.checkedAt || Date.now()).toISOString().slice(0, 10);
    const lines = [`Safety check (${d}): ${describe(item)}${item.made ? ", made " + madeText(item.made) : ""}.`];
    if (verdict === "clear") lines.push("No recall match in Passdown's records, and no safety-rule problems found.");
    for (const x of findings.filter((x) => x.level === "ok")) lines.push("✓ " + x.title + (x.body ? ". " + x.body : ""));
    if (verdict !== "clear") lines.push("Open items: " + findings.filter((x) => x.level === "stop" || x.level === "check").map((x) => x.title).join("; ") + ".");
    lines.push("Buyers: please double-check the model number at cpsc.gov/Recalls.");
    return lines.join("\n");
  }

  const api = { BRANDS, AREAS, parseQuery, buildIndex, dataCatFor, inferExtras, CATS, VERDICTS, norm, tokens, tokenSet, parseYM, guessCategory, matchRecalls, rulesFor, check, coverageFor, officialLinks, safeUrl, sellerMessage, listingNote, fmtDate, monthYear, madeText, describe };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Passdown = api;
})(typeof window !== "undefined" ? window : globalThis);
