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
      words: ["car seat", "carseat", "booster", "infant seat", "convertible", "snugride", "keyfit", "child restraint"],
      fields: ["expires", "lifeYears", "crash", "parts"],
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
      fields: ["dropSide"],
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
      words: ["bassinet", "sleeper", "lounger", "nursing pillow", "dock", "nest", "co-sleeper", "cosleeper", "moses basket", "rock n play", "rock 'n play", "boppy", "snuggle"],
      fields: ["sleeperKind", "inclined"],
      checklist: [
        "The sleep surface must be flat and firm. Babies should sleep on their backs, on a flat surface, with nothing else in it.",
        "Use only the mattress or pad that came with it. No added padding.",
        "Check that legs lock and the frame doesn't wobble or fold.",
        "Fabric sides should be taut, with no tears or loose stitching.",
      ],
    },
    swing: {
      name: "Swing, rocker or bouncer", data: ["sleep", "toy"], label: "the label under the seat or on the base (model number and date of manufacture)",
      words: ["swing", "rocker", "bouncer", "glider", "mamaroo", "rockaroo", "snuga", "jumperoo", "jumper"],
      fields: [],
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
      fields: ["bumperKind"],
      checklist: [
        "Babies need a bare crib: fitted sheet only, no bumpers, pillows, blankets or positioners.",
      ],
    },
    stroller: {
      name: "Stroller, carrier or sling", data: ["stroller"], label: "the label on the frame or the sewn-in tag (model number and date of manufacture)",
      words: ["stroller", "pram", "pushchair", "jogger", "carrier", "sling", "wrap", "ergobaby", "travel system"],
      fields: [],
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
      fields: [],
      checklist: [
        "There must be a crotch post or strap, plus a waist and shoulder harness that buckles.",
        "Legs lock in place and the chair doesn't tip when you push on the back.",
        "The tray latches on both sides.",
        "Never put floor seats on a table, counter or other raised surface.",
      ],
    },
    playyard: {
      name: "Play yard / travel crib", data: ["sleep", "crib"], label: "the label on the side rail or floor (model number and date of manufacture)",
      words: ["play yard", "playyard", "playard", "pack n play", "pack 'n play", "playpen", "travel crib"],
      fields: [],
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
      fields: ["madeAfterSturdy", "anchor"],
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
      fields: ["smallParts", "buttonBattery", "magnets"],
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
      fields: ["drawstring", "size"],
      checklist: [
        "No drawstrings at the hood or neck on sizes 2T–12.",
        "Pajamas for sizes 9 months to 14 should be snug-fitting or labeled flame-resistant.",
        "Buttons, snaps and decorations are firmly attached.",
      ],
    },
    walker: {
      name: "Baby walker", data: ["toy", "other"], label: "the label under the seat (model number and date of manufacture)",
      words: ["walker", "activity walker"],
      fields: [],
      checklist: [
        "Make sure it has friction strips or another feature that stops it at the edge of a step.",
        "The American Academy of Pediatrics recommends against using baby walkers at all.",
      ],
    },
    gate: {
      name: "Safety gate", data: ["furniture", "other"], label: "the label on the frame (model number and date of manufacture)",
      words: ["gate", "baby gate", "stair gate"],
      fields: ["gateKind"],
      checklist: [
        "Only hardware-mounted gates belong at the top of stairs, never pressure-mounted ones.",
        "No V-shaped or diamond-shaped openings that could trap a head or neck.",
        "The latch closes on its own and holds when you push it.",
      ],
    },
    bath: {
      name: "Bath seat or tub", data: ["bath"], label: "the molded or printed label (model number and date of manufacture)",
      words: ["bath seat", "bath tub", "bathtub", "bather", "potty"],
      fields: [],
      checklist: [
        "Bath seats are not safety devices. Babies drown in seconds, so stay within arm's reach.",
        "Suction cups still grip and there are no cracks.",
      ],
    },
    helmet: {
      name: "Bike helmet", data: ["ride-on"], label: "the sticker inside the helmet (CPSC certification and date of manufacture)",
      words: ["helmet"],
      fields: ["crash", "certSticker"],
      checklist: [
        "There must be a CPSC certification sticker inside.",
        "The foam liner has no cracks or dents, and the straps and buckle are intact.",
      ],
    },
    "ride-on": {
      name: "Bike, scooter or ride-on", data: ["ride-on"], label: "the label on the frame (model number and date of manufacture)",
      words: ["bike", "bicycle", "scooter", "tricycle", "trike", "balance bike", "ride-on", "power wheels", "wagon", "hoverboard"],
      fields: [],
      checklist: [
        "Brakes work, the handlebars are tight and the grips cover the bar ends.",
        "For battery-powered ride-ons, use only the original charger and look for swelling or heat damage on the battery.",
      ],
    },
    other: {
      name: "Something else", data: ["other", "electronics", "feeding", "toy"], label: "the manufacturer label (model number and date of manufacture)",
      words: ["monitor", "baby monitor", "humidifier", "nightlight", "night light"],
      fields: [],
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
  function buildIndex(recalls) {
    const byToken = new Map();
    for (const r0 of recalls) {
      for (const t of prepRecall(r0).all) {
        let set = byToken.get(t);
        if (!set) byToken.set(t, (set = []));
        set.push(r0);
      }
    }
    return { list: recalls, byToken, size: recalls.length };
  }
  function candidates(index, keys) {
    const seen = new Set();
    for (const k of keys) for (const r of index.byToken.get(k) || []) seen.add(r);
    return seen;
  }
  // Which recall category a free-text product description belongs to.
  function dataCatFor(text) { return (CATS[guessCategory(text)] || CATS.other).data[0]; }

  function matchRecalls(item, recalls) {
    const cat = CATS[item.cat] || CATS.other;
    const brandT = tokens(item.brand);
    const brandSet = new Set(brandT);
    const modelT = [...tokenSet(item.model)].filter((t) => !brandSet.has(t));
    const specific = modelT.filter((t) => !GENERIC.has(t) && !/^\d{1,2}$/.test(t));
    const generic = modelT.filter((t) => GENERIC.has(t));
    const made = ymIndex(parseYM(item.made), "early");
    const out = [];
    const brandJoinedAll = brandT.join("");
    const pool = recalls && recalls.byToken
      ? candidates(recalls, [...brandT, brandJoinedAll, ...specific])
      : (recalls || []);
    for (const r0 of pool) {
      const pr = prepRecall(r0);
      const r = { _all: pr.all, _prod: pr.prod, cat: r0.cat, date: r0.date };
      const brandJoined = brandJoinedAll;
      const brandHit = brandT.length > 0 && (brandT.every((t) => r._all.has(t)) || (brandT.length > 1 && r._all.has(brandJoined)));
      const specHits = specific.filter((t) => r._prod.has(t));
      const genHits = generic.filter((t) => r._prod.has(t));
      const catHit = cat.data.includes(r.cat);
      let level = null;
      if (specHits.length >= 1 && brandHit && (catHit || genHits.length || specHits.length >= 2)) level = "likely";
      // Without a brand we can't be sure it's the same product, so the best we say is "possible".
      else if (specHits.length >= 2 || (brandT.length === 0 && specHits.length >= 1 && (catHit || genHits.length))) level = "possible";
      else if (brandHit && catHit && (genHits.length || !generic.length)) level = "brand";
      if (!level) continue;
      const score = (brandHit ? 3 : 0) + specHits.length * 2 + genHits.length * 0.5 + (catHit ? 1 : 0) + (level === "likely" ? 10 : level === "possible" ? 5 : 0);
      const recallIdx = ymIndex(parseYM(r.date.slice(0, 7)), "early");
      let note = "";
      if (made != null && recallIdx != null && made > recallIdx) {
        note = "Your item was made after this recall was announced, so it is less likely to be covered. Check the model numbers and date ranges in the notice to be sure.";
        if (level === "likely") level = "possible";
      }
      out.push({ recall: r0, level, score, note, matched: [...new Set([...(brandHit ? brandT : []), ...specHits, ...genHits])] });
    }
    out.sort((a, b) => b.score - a.score || b.recall.date.localeCompare(a.recall.date));
    return out.slice(0, 6);
  }

  // ---------- rules ----------
  // Findings: { level: "stop" | "check" | "ok" | "info", title, body }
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
    const add = (level, title, body) => f.push({ level, title, body });

    switch (item.cat) {
      case "car-seat": {
        let exp = ymIndex(parseYM(x.expires), "early");
        let how = "the date printed on the seat";
        const life = parseFloat(x.lifeYears);
        if (exp == null && madeEarly != null && life > 0) { exp = madeEarly + Math.round(life * 12); how = `${life} years from manufacture`; }
        if (exp == null) {
          add("check", "Expiration date unknown", "Car seats expire, usually 6 to 10 years after manufacture, because plastic degrades and standards change. Find the \"do not use after\" date on the label or shell, or enter the lifespan from the manual.");
        } else if (exp <= now) {
          add("stop", `Expired ${fmtIdx(exp)}`, `Based on ${how}. Don't use, sell or donate an expired seat. Cut the straps and mark it EXPIRED before recycling it.`);
        } else if (exp - now < 12) {
          add("check", `Expires ${fmtIdx(exp)}, in ${spanText(exp - now)}`, "The seat is still in date, but a buyer will get less than a year's use from it. Price it to match, or pass on it.");
        } else {
          add("ok", `In date until ${fmtIdx(exp)}`, `${spanText(exp - now)} of use left (${how}).`);
        }
        if (x.crash === "yes") add("stop", "Has been in a crash", "NHTSA advises replacing a car seat after a moderate or severe crash, and many manufacturers say to replace it after any crash. Damage is often invisible, so don't sell or use it.");
        else if (x.crash === "unknown" || !x.crash) add("check", "Crash history unknown", "Child passenger safety technicians advise against a used seat unless you know its full history from someone you trust. Ask the seller directly and get the answer in writing.");
        else add("ok", "No crash history reported", "The seller says the seat has never been in a crash.");
        if (x.parts === "no") add("check", "Missing parts or manual", "Get replacement parts only from the manufacturer. The manual is needed to install the seat correctly, and most are available as PDFs on the brand's website.");
        break;
      }
      case "crib": {
        if (x.dropSide === "yes") add("stop", "Drop-side crib: banned", "Drop-side cribs have been banned from manufacture and sale since June 2011 after infant deaths. It is illegal to sell or donate one, and it should not be used.");
        else if (x.dropSide === "unsure") add("check", "Check whether a side moves", "If any side slides or folds down, it's a drop-side crib and banned from sale. Immobilizer kits don't make it compliant.");
        if (madeLate != null && madeLate < CRIB_STANDARD) add("stop", "Made before the 2011 crib standard", "Cribs made before 28 June 2011 don't meet the current federal standard, which requires stronger slats, mattress supports and hardware. They can't legally be resold, including through consignment or thrift stores.");
        else if (madeEarly != null && madeEarly < CRIB_STANDARD) add("check", "Made around June 2011", "Cribs made before 28 June 2011 don't meet the current standard. Check the exact date on the label and look for a statement that it meets 16 CFR 1219 or 1220.");
        else if (madeEarly != null) add("ok", "Made after the 2011 crib standard", "Cribs made after June 2011 had to meet the current federal crib standard.");
        else add("check", "Find the date of manufacture", "Cribs made before 28 June 2011 can't legally be resold. The date is on the label on the headboard or mattress support.");
        break;
      }
      case "sleeper": {
        const k = x.sleeperKind;
        if (x.inclined === "yes" || k === "inclined") add("stop", "Inclined sleeper: banned", "Infant sleepers with a seat back angle over 10 degrees, like the Rock 'n Play, are banned from sale under the Safe Sleep for Babies Act of 2022. Babies have died in them. Don't sell, donate or use one.");
        else if (x.inclined === "unsure") add("check", "Check the sleep surface angle", "If the baby's head sits higher than their feet, it's an inclined sleeper and banned from sale. A flat sleep surface is required.");
        if (k === "lounger") add("check", "Loungers are not for sleep", "Several loungers have been recalled after infant suffocation deaths, including about 3.3 million Boppy Newborn Loungers. Never leave a baby asleep on one. Check the brand and model carefully against recalls.");
        if (k === "nursing") add("check", "Nursing pillows are not for sleep", "Never let a baby sleep on or propped against a nursing pillow. Newer federal rules cover nursing pillows, so older ones may not meet them.");
        if (k === "inbed") add("check", "In-bed sleepers and baby nests", "Since 2022, products sold for infant sleep must meet a federal bassinet-type standard, and most in-bed sleepers and soft nests don't. Don't sell or use one for sleep.");
        if (k === "bassinet" && x.inclined !== "yes") add("info", "Bassinets", "Stop using a bassinet once the baby can roll over or push up, or at the weight limit on the label, whichever comes first.");
        break;
      }
      case "swing":
        add("info", "Never for sleep", "Swings, rockers and bouncers have been linked to infant deaths when used for sleep, and several big-brand models have been recalled. Move a sleeping baby to a flat crib or bassinet.");
        break;
      case "bumper":
        if (x.bumperKind === "padded" || !x.bumperKind) add(x.bumperKind ? "stop" : "check", x.bumperKind ? "Padded crib bumper: banned" : "Is it padded?", "Padded crib bumpers are banned from sale under the Safe Sleep for Babies Act of 2022. Babies have suffocated against them. Don't sell, donate or use one.");
        else add("info", "Mesh liners", "Vertical mesh liners aren't covered by the ban, but the American Academy of Pediatrics still advises a completely bare crib.");
        break;
      case "clothing": {
        const size = String(x.size || "").toUpperCase();
        if (x.drawstring === "hood") add("stop", "Hood or neck drawstring", "For sizes 2T–12, drawstrings at the hood or neck are a federal substantial product hazard, because they can catch on playground slides and strangle a child. Pull the drawstring out completely before selling, or don't sell it.");
        else if (x.drawstring === "waist") add("check", "Waist or bottom drawstring", "For sizes 2T–16, waist and bottom drawstrings must be stitched in place at the middle, have no toggles or knots, and hang no more than 3 inches outside the channel.");
        else if (x.drawstring === "none") add("ok", "No drawstrings", "");
        if (size && /PJ|PAJAMA|SLEEP/.test(norm(item.model).toUpperCase())) add("info", "Pajamas", "Children's sleepwear in sizes 9 months to 14 must be snug-fitting or flame-resistant.");
        break;
      }
      case "furniture":
        if (madeLate != null && madeLate < STURDY) add("check", "Made before the 2023 tip-over standard", "Dressers and chests made before September 2023 didn't have to meet the federal STURDY tip-over standard. Many have been recalled, so check the model carefully and always anchor it to the wall.");
        else if (madeEarly != null && madeEarly >= STURDY) add("ok", "Made after the 2023 tip-over standard", "Clothing storage units made from September 2023 must pass the federal tip-over tests. Still anchor it.");
        else add("check", "Find the date of manufacture", "Dressers made before September 2023 may not meet the federal tip-over standard. The date is usually on a label inside a drawer or on the back.");
        if (x.anchor === "no") add("check", "No anti-tip kit", "Get a tip-over restraint kit before using it. They cost a few dollars, and the manufacturer often sends one free.");
        break;
      case "toy":
        if (madeLate != null && madeLate < CPSIA) add("check", "Made before 2009", "Children's products made before February 2009 weren't held to today's lead and phthalate limits. Painted, vinyl and metal toys are the main concern. Consider keeping old toys as display pieces only.");
        if (x.buttonBattery === "yes") add("check", "Button or coin battery", "Swallowed button batteries can burn through a child's esophagus within hours. Under Reese's Law, the compartment must need a tool or two hands to open. If it doesn't, don't sell it.");
        if (x.magnets === "yes") add("check", "Contains magnets", "If magnets are small enough to swallow and can come loose, it's a serious hazard. Two or more swallowed magnets can pinch through the intestines.");
        if (x.smallParts === "yes") add("check", "Small parts", "Not for children under 3. Label or list it accordingly.");
        break;
      case "walker":
        if (madeLate != null && madeLate < WALKER_STD) add("check", "Made before the 2010 walker standard", "Walkers made before December 2010 may lack the stair-fall protection the federal standard now requires.");
        add("info", "Pediatricians advise against walkers", "The American Academy of Pediatrics recommends against baby walkers, which have caused thousands of injuries from stair falls.");
        break;
      case "gate":
        if (x.gateKind === "accordion") add("stop", "Accordion-style gate", "Older accordion and expanding gates with V- or diamond-shaped openings can trap a child's head or neck. Don't sell or use them.");
        else if (x.gateKind === "pressure") add("info", "Pressure-mounted gate", "Never use one at the top of stairs. Use a hardware-mounted gate there.");
        break;
      case "helmet":
        if (x.crash === "yes") add("stop", "Helmet has been in a crash", "Bike helmets are built for one impact. Replace a helmet after any crash, even if it looks fine.");
        else if (x.crash === "unknown" || !x.crash) add("check", "Impact history unknown", "A helmet can be damaged without visible signs. Only buy used from someone you trust.");
        if (x.certSticker === "no") add("stop", "No CPSC certification sticker", "Bike helmets sold in the US must meet the CPSC safety standard and carry a certification sticker inside. Don't sell one without it.");
        break;
      case "bath":
        add("info", "Supervision", "Bath seats and tubs are linked to drownings when caregivers step away even briefly. Stay within arm's reach.");
        break;
    }

    if (madeP == null && !["car-seat", "crib", "furniture"].includes(item.cat)) {
      add("info", "Note the date of manufacture", "Recalls often cover only certain model numbers and date ranges, so the date on the label lets you rule a recall in or out.");
    }
    return f;
  }

  // ---------- full check ----------
  const RANK = { stop: 3, check: 2, info: 1, ok: 0 };
  // Fill in answers the person already gave in the model text ("padded bumper", "drop-side crib", "lounger").
  function inferExtras(item) {
    const x = { ...(item.extras || {}) };
    const t = " " + norm(item.brand + " " + item.model) + " ";
    const has = (re) => re.test(t);
    if (item.cat === "bumper" && !x.bumperKind) { if (has(/ padded /)) x.bumperKind = "padded"; else if (has(/ mesh /)) x.bumperKind = "mesh"; }
    if (item.cat === "crib" && !x.dropSide && has(/ drop ?side /)) x.dropSide = "yes";
    if (item.cat === "sleeper" && !x.sleeperKind) {
      if (has(/ rock n play | inclined | incline /)) x.sleeperKind = "inclined";
      else if (has(/ lounger /)) x.sleeperKind = "lounger";
      else if (has(/ nursing /)) x.sleeperKind = "nursing";
      else if (has(/ nest | dock | in bed /)) x.sleeperKind = "inbed";
      else if (has(/ bassinet | moses /)) x.sleeperKind = "bassinet";
    }
    if (item.cat === "gate" && !x.gateKind && has(/ accordion | expanding /)) x.gateKind = "accordion";
    if (item.cat === "clothing" && !x.drawstring && has(/ drawstring /)) x.drawstring = has(/ waist | hem /) ? "waist" : "hood";
    return { ...item, extras: x };
  }

  function check(item, recalls, today) {
    today = today || new Date();
    item = inferExtras(item);
    const cat = CATS[item.cat] || CATS.other;
    const matches = matchRecalls(item, recalls || []);
    const findings = rulesFor(item, today);
    for (const m of matches) {
      const r = m.recall;
      if (m.level === "likely") findings.push({ level: "stop", title: "Matches a recall: " + r.product, body: `Treat it as recalled unless the model number or date on your label is not covered by the notice (${r.agency}, ${fmtDate(r.date)}).`, recall: r, match: m });
      else if (m.level === "possible") findings.push({ level: "check", title: "Possible recall match: " + r.product, body: m.note || "Some words match. Compare the model number on your label with the notice.", recall: r, match: m });
      else findings.push({ level: "check", title: `Same brand has a ${cat.name.toLowerCase()} recall`, body: "Compare your model number and date with this notice: " + r.title + ".", recall: r, match: m });
    }
    let verdict = "clear";
    const top = Math.max(0, ...findings.map((x) => RANK[x.level]));
    if (top === 3) verdict = "stop";
    else if (top === 2) verdict = "check";
    findings.sort((a, b) => RANK[b.level] - RANK[a.level]);
    return { item, cat, verdict, findings, matches, checklist: cat.checklist, checkedAt: today };
  }

  const VERDICTS = {
    stop: { short: "Don't sell or use", long: "Don't sell, buy or use this item" },
    check: { short: "Check first", long: "Check these points before you buy or sell" },
    clear: { short: "No problems found", long: "No problems found in Passdown's checks" },
  };

  // ---------- official lookups ----------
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
    const { item, verdict, findings, checkedAt } = result;
    const d = checkedAt.toISOString().slice(0, 10);
    const lines = [`Safety check (${d}): ${describe(item)}${item.made ? ", made " + item.made : ""}.`];
    if (verdict === "clear") lines.push("Not found in Passdown's recall data, and passes the category safety checks.");
    for (const x of findings.filter((x) => x.level === "ok")) lines.push("✓ " + x.title + (x.body ? ". " + x.body : ""));
    if (verdict !== "clear") lines.push("Open items: " + findings.filter((x) => x.level === "stop" || x.level === "check").map((x) => x.title).join("; ") + ".");
    lines.push("Buyers: please double-check the model number at cpsc.gov/Recalls.");
    return lines.join("\n");
  }

  // ---------- batch ----------
  // One item per line: category, brand, model, made (YYYY-MM), [expires YYYY-MM for car seats]
  function parseBatch(text) {
    const items = [];
    for (const raw of String(text).split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith("#")) continue;
      const cells = line.split(/\t|,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map((c) => c.trim().replace(/^"|"$/g, ""));
      if (/^category$/i.test(cells[0])) continue; // header row
      const [catText = "", brand = "", model = "", made = "", expires = ""] = cells;
      let cat = CATS[catText] ? catText : guessCategory(catText);
      if (cat === "other") { const g = guessCategory(catText + " " + model); if (g !== "other") cat = g; }
      items.push({ line, cat, brand, model, made, extras: { expires } });
    }
    return items;
  }

  const api = { buildIndex, dataCatFor, inferExtras, CATS, VERDICTS, norm, tokens, tokenSet, parseYM, guessCategory, matchRecalls, rulesFor, check, officialLinks, sellerMessage, listingNote, parseBatch, fmtDate, describe };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Passdown = api;
})(typeof window !== "undefined" ? window : globalThis);
