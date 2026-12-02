/* Passdown web app. Hash-routed views over PassdownApi (server or in-browser demo). */
(function () {
  "use strict";
  const P = window.Passdown, D = window.PassdownDomain;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const view = $("#view");
  let api = null;
  let me = { user: null };
  const ss = {
    get(k) { try { return JSON.parse(sessionStorage.getItem(k)); } catch { return null; } },
    set(k, v) { try { v == null ? sessionStorage.removeItem(k) : sessionStorage.setItem(k, JSON.stringify(v)); } catch {} },
  };
  const fmtDay = (iso) => { if (!iso) return ""; const d = new Date(iso.length === 10 ? iso + "T12:00:00" : iso); return d.toLocaleDateString("en-US", { day: "numeric", month: "short", year: "numeric" }); };
  const VERDICT_CLASS = { stop: "l-stop", check: "l-check", clear: "l-ok" };
  const LEVEL_WORD = { stop: "Stop", check: "Check", ok: "OK", info: "Note" };

  // ---------- feedback ----------
  let toastTimer;
  function toast(msg) {
    let t = $(".toast");
    if (!t) { t = document.createElement("div"); t.className = "toast"; t.setAttribute("role", "status"); document.body.appendChild(t); }
    t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 2600);
  }
  function modal(title, html, onMount) {
    const root = $("#modalRoot");
    root.innerHTML = `<div class="scrim" role="presentation"><div class="modal enter" role="dialog" aria-modal="true" aria-labelledby="mTitle">
      <div class="modal-head"><h3 id="mTitle">${esc(title)}</h3><button class="x" type="button" aria-label="Close">×</button></div>
      <div class="modal-body">${html}</div></div></div>`;
    const close = () => { root.innerHTML = ""; document.removeEventListener("keydown", onKey); };
    const onKey = (e) => { if (e.key === "Escape") close(); };
    document.addEventListener("keydown", onKey);
    $(".x", root).addEventListener("click", close);
    $(".scrim", root).addEventListener("click", (e) => { if (e.target.classList.contains("scrim")) close(); });
    if (onMount) onMount($(".modal-body", root), close);
    $(".x", root).focus();
    return close;
  }
  async function copyText(text, btn) {
    const old = btn && btn.textContent;
    try { await navigator.clipboard.writeText(text); if (btn) btn.textContent = "Copied"; else toast("Copied"); }
    catch { if (btn) btn.textContent = "Select the text and copy it"; else toast("Select the text and copy it"); }
    if (btn) setTimeout(() => { btn.textContent = old; }, 1800);
  }
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-copy]");
    if (!b) return;
    const el = document.getElementById(b.dataset.copy);
    if (el) copyText(el.value ?? el.textContent, b);
  });
  function errorBox(err) { return `<div class="notice stop">${esc(err.message || String(err))}</div>`; }

  // ---------- account chrome ----------
  async function refreshMe() { try { me = await api.me(); } catch { me = { user: null }; } renderAcct(); }
  function renderAcct() {
    const el = $("#acct");
    if (me.user) {
      el.innerHTML = `<a class="bell" href="#gear" aria-label="${me.alertsUnread ? me.alertsUnread + " unread recall alerts" : "Recall alerts"}">
          <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 17V11a6 6 0 1 1 12 0v6l1.5 2h-15zM10 21h4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/></svg>
          ${me.alertsUnread ? `<span class="count">${me.alertsUnread}</span>` : ""}</a>
        <a class="who" href="#account">${esc(me.user.name || me.user.email)}</a>`;
    } else {
      el.innerHTML = `<a class="btn sm quiet" href="#signin">Sign in</a>`;
    }
    renderDemoStrip();
  }
  function renderDemoStrip() {
    const strip = $("#demoStrip");
    if (api.mode !== "demo") { strip.hidden = true; return; }
    strip.hidden = false;
    strip.innerHTML = `<div class="wrap"><span><b>Demo.</b> Everything runs in your browser. Sign-in, payments and emails are simulated.</span>
      ${me.user ? `<button type="button" id="simRecall">Simulate a new recall</button>` : ""}<button type="button" id="resetDemo">Reset demo</button></div>`;
    const sim = $("#simRecall");
    if (sim) sim.addEventListener("click", async () => {
      try {
        const r = await api.simulateRecall();
        await refreshMe();
        toast(r.alerts ? `New recall published. ${r.alerts} alert${r.alerts === 1 ? "" : "s"} raised.` : "New recall published, but it doesn't match anything you're watching.");
        render();
      } catch (e) { toast(e.message); }
    });
    $("#resetDemo").addEventListener("click", async () => { await api.resetDemo(); ss.set("pd-pending", null); await refreshMe(); location.hash = "#check"; render(); toast("Demo reset"); });
  }

  // ---------- result rendering (shared by check, shared link, gear and event details) ----------
  function recallBlock(f) {
    const r = f.recall, m = f.match || {};
    return `<div class="recall"><span class="rmeta">${esc(r.agency)} · ${esc(P.fmtDate(r.date))}${r.source === "landmark" ? " · landmark recall" : r.source === "demo" ? " · simulated" : " · #" + esc(r.id)}${m.matched && m.matched.length ? " · matched on: " + esc(m.matched.join(", ")) : ""}</span>
      <span>${esc(r.title)}</span>
      <span><b>Hazard:</b> ${esc(r.hazard)}</span>
      <span><b>Remedy:</b> ${esc(r.remedy)}</span>
      ${m.note ? `<span class="note">${esc(m.note)}</span>` : ""}
      <a href="${esc(r.url)}" target="_blank" rel="noopener">${r.source === "landmark" ? "Find the official notice" : "Read the official notice"} ↗</a></div>`;
  }
  function findingsList(result, hasInput) {
    const fs = result.findings.length ? result.findings : [{ level: "info", title: hasInput ? "Nothing in Passdown's data" : "Add the brand and model", body: hasInput ? "No recall in Passdown's data matches, and no category rule applies. Still confirm with the official search below." : "Copy them from the label so Passdown can match recalls." }];
    return `<ul class="findings">${fs.map((f) => `<li class="finding l-${f.level}"><span class="pill">${LEVEL_WORD[f.level]}</span><div><b>${esc(f.title)}</b>${f.body ? `<p>${esc(f.body)}</p>` : ""}${f.recall ? recallBlock(f) : ""}</div></li>`).join("")}</ul>`;
  }
  function tagHtml(result, opts = {}) {
    const V = P.VERDICTS[result.verdict];
    const it = result.item;
    const what = P.describe(it) + (it.made ? ` · made ${it.made}` : "");
    return `<div class="tag v-${result.verdict}">
      <div class="eyebrow">${esc(opts.eyebrow || "Passdown check · " + P.CATS[it.cat].name)}</div>
      <div class="verdict"><span class="dot" aria-hidden="true"></span><h2>${esc(V.long)}</h2></div>
      <div class="what">${esc(what)}</div>
      <div class="meta">${esc(opts.meta || `Checked against ${api.meta.recalls.count.toLocaleString("en-US")} recall records and ${P.CATS[it.cat].name.toLowerCase()} safety rules.`)}</div>
      ${opts.actions ? `<div class="actions">${opts.actions}</div>` : ""}
    </div>`;
  }
  function resultBody(result, opts = {}) {
    const it = result.item;
    const fake = { item: it, verdict: result.verdict, findings: result.findings, checkedAt: new Date(result.checkedAt || Date.now()) };
    const hasInput = it.brand || it.model;
    return `
      <div class="panel"><h3 style="margin-bottom:10px">What we found</h3>${findingsList(result, hasInput)}</div>
      <div class="panel"><h3 style="margin-bottom:10px">Inspect it in person</h3><ul class="checklist">${result.checklist.map((c) => `<li>${esc(c)}</li>`).join("")}</ul></div>
      ${opts.copy === false ? "" : `<div class="two">
        <div class="panel copybox"><h3>Buying? Ask the seller</h3><textarea id="msgSeller" readonly aria-label="Message to the seller">${esc(P.sellerMessage(it))}</textarea><button class="btn" type="button" data-copy="msgSeller">Copy message</button></div>
        <div class="panel copybox"><h3>Selling? Add to your listing</h3><textarea id="msgListing" readonly aria-label="Note for your listing">${esc(P.listingNote(fake))}</textarea><button class="btn" type="button" data-copy="msgListing">Copy note</button></div>
      </div>`}
      <div class="panel"><h3 style="margin-bottom:10px">Confirm with the official sources</h3>
        <div class="links">${P.officialLinks(it).map((l) => `<a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.label)} ↗</a>`).join("")}</div>
        <p class="small" style="margin-top:10px">Passdown is a screening aid, not a certification. Recalls are listed by model number and date range, so the official notice always has the final word.</p></div>`;
  }
  async function showDetails(item, title) {
    modal(title || P.describe(item), `<p class="loading">Checking…</p>`, async (body) => {
      try { const r = await api.check(item, false); body.innerHTML = `<div class="stack">${tagHtml(r.result)}${resultBody(r.result, { copy: false })}</div>`; }
      catch (e) { body.innerHTML = errorBox(e); }
    });
  }

  // ---------- CHECK ----------
  const yn = (label, opts) => ({ label, opts });
  const FIELD_DEFS = {
    expires: { label: "Expiration date on the seat", type: "text", placeholder: "YYYY-MM", hint: "\"Do not use after…\". Leave blank if you only know the lifespan." },
    lifeYears: { label: "Or: lifespan from the manual (years)", type: "number", placeholder: "e.g. 7" },
    crash: yn("Ever been in a crash?", [["no", "No"], ["yes", "Yes"], ["unknown", "Don't know"]]),
    parts: yn("Manual and all parts?", [["yes", "Yes"], ["no", "No"], ["unknown", "Not sure"]]),
    dropSide: yn("Does a side slide or fold down?", [["no", "No"], ["yes", "Yes"], ["unsure", "Not sure"]]),
    sleeperKind: yn("Which kind?", [["bassinet", "Bassinet"], ["inclined", "Inclined sleeper"], ["lounger", "Lounger"], ["nursing", "Nursing pillow"], ["inbed", "In-bed / nest"]]),
    inclined: yn("Is the head end raised?", [["no", "Flat"], ["yes", "Raised"], ["unsure", "Not sure"]]),
    bumperKind: yn("What is it made of?", [["padded", "Padded"], ["mesh", "Mesh liner"]]),
    anchor: yn("Comes with a wall-anchor kit?", [["yes", "Yes"], ["no", "No"]]),
    smallParts: yn("Small or detachable parts?", [["no", "No"], ["yes", "Yes"]]),
    buttonBattery: yn("Button or coin battery?", [["no", "No"], ["yes", "Yes"]]),
    magnets: yn("Magnets?", [["no", "No"], ["yes", "Yes"]]),
    drawstring: yn("Drawstrings?", [["none", "None"], ["hood", "Hood or neck"], ["waist", "Waist or hem"]]),
    size: { label: "Size", type: "text", placeholder: "e.g. 5T, 8, M" },
    gateKind: yn("How does it mount?", [["hardware", "Screwed in"], ["pressure", "Pressure"], ["accordion", "Accordion / expanding"]]),
    certSticker: yn("CPSC sticker inside?", [["yes", "Yes"], ["no", "No"]]),
  };
  const EXAMPLES = {
    rnp: { cat: "sleeper", brand: "Fisher-Price", model: "Rock 'n Play Sleeper", made: "2017-05", extras: { sleeperKind: "inclined", inclined: "yes" } },
    seat: { cat: "car-seat", brand: "Graco", model: "SnugRide 35 Lite", made: "2017-03", extras: { lifeYears: "7", crash: "unknown", parts: "yes" } },
    crib: { cat: "crib", brand: "Delta Children", model: "Eclipse crib", made: "2010-02", extras: { dropSide: "no" } },
    hoodie: { cat: "clothing", brand: "Old Navy", model: "Pullover hoodie", made: "", extras: { drawstring: "hood", size: "6" } },
    stroller: { cat: "stroller", brand: "UPPAbaby", model: "Vista V2", made: "2023-05", extras: {} },
  };
  let lastItem = ss.get("pd-last") || EXAMPLES.seat;

  function pageCheck() {
    view.innerHTML = `
      <div class="lede"><h1>Is this safe to pass down?</h1>
        <p>Before you buy, sell or hand down baby and kids' gear, check it against recalls, federal bans and expiry rules. Copy the details from the label. The result updates as you type.</p></div>
      <div class="grid-check">
        <form id="itemForm" autocomplete="off" novalidate>
          <div class="examples" aria-label="Examples"><span>Try:</span>
            <button type="button" class="chip" data-example="rnp">Rock 'n Play, 2017</button>
            <button type="button" class="chip" data-example="seat">Car seat, 2017</button>
            <button type="button" class="chip" data-example="crib">Crib, 2010</button>
            <button type="button" class="chip" data-example="hoodie">Hoodie, size 6</button>
            <button type="button" class="chip" data-example="stroller">Stroller, 2023</button></div>
          <div class="label">
            <div class="label-head"><span>Product label</span><span>Copy from the sticker</span></div>
            <div class="label-body">
              <div class="field"><label for="f-cat">What is it?</label><select id="f-cat" name="cat">${Object.entries(P.CATS).map(([k, c]) => `<option value="${k}">${esc(c.name)}</option>`).join("")}</select></div>
              <div class="row2">
                <div class="field"><label for="f-brand">Brand</label><input id="f-brand" name="brand" type="text" placeholder="Fisher-Price"></div>
                <div class="field"><label for="f-made">Date of manufacture</label><input id="f-made" name="made" type="text" inputmode="numeric" placeholder="YYYY-MM"></div>
              </div>
              <div class="field"><label for="f-model">Model name or number</label><input id="f-model" name="model" type="text" placeholder="Rock 'n Play Sleeper / CHP55"></div>
              <div class="extras" id="extras"></div>
            </div>
          </div>
          <div class="datastrip">${dataStrip()}</div>
        </form>
        <div id="result" aria-live="polite"></div>
      </div>`;
    const form = $("#itemForm"), cat = $("#f-cat");
    function renderExtras(values = {}) {
      const keys = P.CATS[cat.value].fields;
      let html = "", pair = [];
      for (const key of keys) {
        const d = FIELD_DEFS[key], id = "x-" + key;
        if (d.opts) {
          html += `<div class="field"><span class="flabel" id="${id}-l">${esc(d.label)}</span><div class="seg" role="radiogroup" aria-labelledby="${id}-l">${d.opts.map(([v, l]) => `<label><input type="radio" name="${key}" id="${id}-${v}" value="${v}"${values[key] === v ? " checked" : ""}><span>${esc(l)}</span></label>`).join("")}</div></div>`;
        } else {
          pair.push(`<div class="field"><label for="${id}">${esc(d.label)}</label><input id="${id}" name="${key}" type="${d.type}" placeholder="${esc(d.placeholder || "")}" value="${esc(values[key] || "")}"${d.type === "number" ? ' min="1" max="15"' : ""}>${d.hint ? `<span class="hint">${esc(d.hint)}</span>` : ""}</div>`);
          if (pair.length === 2) { html += `<div class="row2">${pair.join("")}</div>`; pair = []; }
        }
      }
      html += pair.join("");
      $("#extras").innerHTML = html;
    }
    function readItem() {
      const fd = new FormData(form), extras = {};
      for (const key of P.CATS[cat.value].fields) { const v = fd.get(key); if (v) extras[key] = String(v).trim(); }
      return { cat: cat.value, brand: String(fd.get("brand") || "").trim(), model: String(fd.get("model") || "").trim(), made: String(fd.get("made") || "").trim(), extras };
    }
    function load(it) { cat.value = it.cat; $("#f-brand").value = it.brand; $("#f-model").value = it.model; $("#f-made").value = it.made; renderExtras(it.extras); update(true); }
    let seq = 0, timer;
    async function update(animate) {
      const item = readItem(); lastItem = item; ss.set("pd-last", item);
      const box = $("#result");
      if (!item.brand && !item.model) {
        box.innerHTML = `<div class="panel empty"><h3>Copy the brand and model from the label</h3><p>Passdown matches them against recalls, then applies the safety rules for ${esc(P.CATS[item.cat].name.toLowerCase())}s.</p></div>`;
        return;
      }
      const mine = ++seq;
      try {
        const r = await api.check(item, false);
        if (mine !== seq || !$("#result")) return;
        const actions = `<button class="btn sm" type="button" id="saveGear">Watch for recalls</button><button class="btn sm quiet" type="button" id="shareCheck">Share this check</button>`;
        box.innerHTML = `<div class="stack ${animate ? "enter" : ""}">${tagHtml(r.result, { actions })}${resultBody(r.result)}</div>`;
        $("#saveGear").addEventListener("click", () => saveToGear(item));
        $("#shareCheck").addEventListener("click", () => shareCheck(item));
      } catch (e) { if (mine === seq) box.innerHTML = errorBox(e); }
    }
    $$("[data-example]").forEach((b) => b.addEventListener("click", () => load(EXAMPLES[b.dataset.example])));
    cat.addEventListener("change", () => { renderExtras(); update(true); });
    form.addEventListener("input", (e) => { if (e.target === cat) return; clearTimeout(timer); timer = setTimeout(() => update(false), 260); });
    form.addEventListener("submit", (e) => e.preventDefault());
    load(lastItem);
  }
  function dataStrip() {
    const m = api.meta.recalls;
    return `<span>${m.count.toLocaleString("en-US")} recall records${m.start ? ` · ${esc(fmtDay(m.start))} – ${esc(fmtDay(m.end))}` : ""}</span><span>CPSC · NHTSA · FDA</span>`;
  }
  async function saveToGear(item) {
    if (!me.user) { ss.set("pd-pending", item); ss.set("pd-next", "#gear"); location.hash = "#signin"; return; }
    modal("Watch this item for recalls", `
      <form id="gearForm" class="stack">
        <p class="muted">Passdown re-checks your saved items whenever new recalls are published${api.mode === "demo" ? " (in the demo, use “Simulate a new recall”)" : " and emails you if one matches"}.</p>
        <div class="field"><label for="g-nick">Nickname (optional)</label><input id="g-nick" class="plain" type="text" placeholder="Grey car seat from Sam" maxlength="80"></div>
        <div class="field"><span class="flabel" id="g-st-l">Status</span><div class="seg" role="radiogroup" aria-labelledby="g-st-l">${[["own", "I own it"], ["buying", "Thinking of buying"], ["selling", "Selling it"]].map(([v, l], i) => `<label><input type="radio" name="status" value="${v}"${i === 0 ? " checked" : ""}><span>${l}</span></label>`).join("")}</div></div>
        <div class="row"><button class="btn" type="submit">Save to My gear</button></div>
      </form>`, (body, close) => {
      $("#gearForm", body).addEventListener("submit", async (e) => {
        e.preventDefault();
        try {
          await api.addGear({ item, nickname: $("#g-nick", body).value, status: new FormData(e.target).get("status") });
          close(); toast("Saved. Passdown will watch it for recalls."); await refreshMe();
        } catch (err) { toast(err.message); }
      });
    });
  }
  async function shareCheck(item) {
    try {
      const r = await api.check(item, true);
      const link = location.href.split("#")[0] + "#c-" + r.id;
      modal("Share this check", `<p>Paste this link into your listing or send it to a buyer. Anyone who opens it sees the check re-run against the latest recalls.</p>
        <div class="field"><label for="shareLink">Check link</label><input id="shareLink" type="text" readonly value="${esc(link)}"></div>
        <div class="row"><button class="btn" type="button" data-copy="shareLink">Copy link</button></div>
        ${api.mode === "demo" ? `<p class="small">In the demo, shared links only open in this browser.</p>` : ""}`);
    } catch (e) { toast(e.message); }
  }

  // ---------- SHARED CHECK ----------
  async function pageShared(id) {
    view.innerHTML = `<p class="loading">Loading the shared check…</p>`;
    try {
      const r = await api.getCheck(id);
      const changed = r.original.verdict !== r.result.verdict;
      view.innerHTML = `<div class="lede"><span class="eyebrow">Shared safety check</span><h1>${esc(P.describe(r.result.item))}</h1>
          <p>Someone ran this check on ${esc(fmtDay(r.createdAt))} and shared it with you. Passdown has re-run it just now against the latest recall data.</p></div>
        <div class="grid-check"><div class="stack">
          ${changed ? `<div class="notice stop"><b>The result has changed since this was shared.</b> When shared: ${esc(P.VERDICTS[r.original.verdict].short)}. Now: ${esc(P.VERDICTS[r.result.verdict].short)}.</div>` : `<div class="notice ok">Same result as when it was shared.</div>`}
          <div class="panel stack-s"><h3>Before you hand over money</h3><ul class="checklist"><li>Ask for a photo of the label and compare the model number and date with what's shown here.</li><li>Go through the in-person checklist when you collect it.</li></ul>
          <a class="btn ghost" href="#check">Run your own check</a></div></div>
          <div class="stack">${tagHtml(r.result, { eyebrow: "Re-checked " + fmtDay(new Date().toISOString()) })}${resultBody(r.result, { copy: false })}</div></div>`;
    } catch (e) { view.innerHTML = `<div class="panel empty"><h3>Couldn't open this check</h3><p>${esc(e.message)}</p><a class="btn" href="#check">Run your own check</a></div>`; }
  }

  // ---------- SIGN IN ----------
  function pageSignin(expired) {
    const next = ss.get("pd-next") || "#gear";
    view.innerHTML = `<div style="max-width:460px;margin:0 auto" class="stack">
      <div class="lede" style="margin:0"><h1>Sign in</h1><p>We'll email you a one-time link. No password to remember. Checking items never needs an account. Sign in to watch your gear for recalls or to run a sale.</p></div>
      ${expired ? `<div class="notice check">That sign-in link has expired or was already used. Request a new one.</div>` : ""}
      <form id="signinForm" class="panel stack">
        <div class="field"><label for="email">Email</label><input id="email" type="email" autocomplete="email" required placeholder="you@example.com"></div>
        <button class="btn" type="submit">${api.mode === "demo" ? "Sign in (demo)" : "Email me a sign-in link"}</button>
        <div id="signinMsg"></div>
      </form></div>`;
    $("#signinForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const msg = $("#signinMsg"); const btn = e.target.querySelector("button");
      btn.disabled = true;
      try {
        const r = await api.requestLogin($("#email").value.trim(), next);
        if (r.signedIn) { await refreshMe(); ss.set("pd-next", null); location.hash = next; return; }
        msg.innerHTML = `<div class="notice ok">Check your inbox. The link works once and expires in 20 minutes.</div>${r.devLink ? `<p class="small">Development server: <a href="${esc(r.devLink)}">open the sign-in link</a></p>` : ""}`;
      } catch (err) { msg.innerHTML = errorBox(err); }
      btn.disabled = false;
    });
    $("#email").focus();
  }
  function needSignIn(next, title, body) {
    ss.set("pd-next", next);
    view.innerHTML = `<div class="panel empty" style="max-width:640px;margin:0 auto"><h3>${esc(title)}</h3><p>${body}</p><div class="row" style="justify-content:center"><a class="btn" href="#signin">Sign in</a><a class="btn ghost" href="#check">Check an item first</a></div></div>`;
  }

  // ---------- MY GEAR ----------
  const GEAR_STATUS = [["own", "I own it"], ["buying", "Thinking of buying"], ["selling", "Selling"], ["sold", "Sold"], ["passed", "Passed on"]];
  async function pageGear() {
    if (!me.user) return needSignIn("#gear", "Watch your kids' gear for recalls", "Save the car seat, crib and stroller you own, or the ones you've sold or passed on, and Passdown re-checks them every time new recalls are published.");
    const pending = ss.get("pd-pending");
    if (pending) { ss.set("pd-pending", null); try { await api.addGear({ item: pending, status: "own" }); toast("Saved to My gear"); } catch (e) { toast(e.message); } }
    view.innerHTML = `<p class="loading">Loading your gear…</p>`;
    try {
      const [{ gear }, { alerts }] = await Promise.all([api.gear(), api.alerts()]);
      const gearAlerts = alerts.filter((a) => a.gear);
      const unread = gearAlerts.filter((a) => !a.read);
      view.innerHTML = `
        <div class="spread" style="margin-bottom:20px"><div class="lede" style="margin:0"><h1>My gear</h1><p>Passdown re-checks these items whenever new recalls are published${me.user.alertsEmail && api.mode === "server" ? ` and emails ${esc(me.user.email)}` : ""}.</p></div>
          <a class="btn" href="#check">Check and add an item</a></div>
        ${gearAlerts.length ? `<section class="stack" style="margin-bottom:26px"><div class="spread"><h2>Recall alerts</h2>${unread.length ? `<button class="btn sm quiet" type="button" id="readAll">Mark all read</button>` : ""}</div>
          <div class="alert-list">${gearAlerts.slice(0, 12).map(alertHtml).join("")}</div></section>` : ""}
        ${gear.length ? `<div class="gear-grid">${gear.map(gearCard).join("")}</div>` :
          `<div class="panel empty"><h3>Nothing saved yet</h3><p>Check an item, then choose “Watch for recalls”. Saving the gear you've already sold or passed on helps you warn the new owner if it's recalled later.</p><a class="btn" href="#check">Check an item</a></div>`}`;
      const ra = $("#readAll"); if (ra) ra.addEventListener("click", async () => { await api.readAlerts(unread.map((a) => a.id)); await refreshMe(); pageGear(); });
      $$("[data-gear-status]").forEach((s) => s.addEventListener("change", async () => { await api.updateGear(s.dataset.gearStatus, { status: s.value }); toast("Status updated"); }));
      $$("[data-gear-del]").forEach((b) => b.addEventListener("click", async () => { await api.deleteGear(b.dataset.gearDel); toast("Removed"); await refreshMe(); pageGear(); }));
      $$("[data-gear-open]").forEach((b) => b.addEventListener("click", () => { const g = gear.find((x) => String(x.id) === b.dataset.gearOpen); showDetails(g.item, g.nickname || P.describe(g.item)); }));
      $$("[data-alert-read]").forEach((b) => b.addEventListener("click", async () => { await api.readAlerts([Number(b.dataset.alertRead)]); await refreshMe(); pageGear(); }));
    } catch (e) { view.innerHTML = errorBox(e); }
  }
  function gearCard(g) {
    const v = g.result.verdict;
    const reasons = g.result.findings.filter((f) => f.level === "stop" || f.level === "check").slice(0, 3);
    return `<article class="gcard v-${v}">
      <div class="spread"><span class="pill ${VERDICT_CLASS[v]}">${esc(P.VERDICTS[v].short)}</span>${g.alerts ? `<span class="badge">${g.alerts} new alert${g.alerts === 1 ? "" : "s"}</span>` : ""}</div>
      <div><h3>${esc(g.nickname || P.describe(g.item))}</h3><div class="sub">${esc(g.nickname ? P.describe(g.item) + " · " : "")}${esc(P.CATS[g.item.cat].name)}${g.item.made ? " · made " + esc(g.item.made) : ""}</div></div>
      ${reasons.length ? `<ul>${reasons.map((f) => `<li>${esc(f.title)}</li>`).join("")}</ul>` : `<p class="small">No recall match or rule issue right now.</p>`}
      <div class="spread"><select aria-label="Status" data-gear-status="${g.id}">${GEAR_STATUS.map(([k, l]) => `<option value="${k}"${g.status === k ? " selected" : ""}>${l}</option>`).join("")}</select>
        <div class="row"><button class="btn sm quiet" type="button" data-gear-open="${g.id}">Details</button><button class="btn sm danger" type="button" data-gear-del="${g.id}" aria-label="Remove ${esc(P.describe(g.item))}">Remove</button></div></div>
    </article>`;
  }
  function alertHtml(a) {
    const what = a.gear ? (a.gear.nickname || P.describe(a.gear.item)) : `${P.describe(a.eventItem.item)}${a.eventItem.tag ? " (tag " + a.eventItem.tag + ")" : ""}, ${a.eventItem.eventName}`;
    return `<div class="alert ${a.read ? "read" : ""}"><span class="pill l-stop">Recall</span>
      <div class="stack-s"><b>${esc(what)}</b><span>${esc(a.recall.title)}</span><span class="small">${esc(a.recall.hazard)}</span>
        ${a.eventItem && a.eventItem.buyerContact ? `<span class="small">Buyer contact: <span class="mono">${esc(a.eventItem.buyerContact)}</span></span>` : ""}
        <span class="row"><a href="${esc(a.recall.url)}" target="_blank" rel="noopener">Official notice ↗</a><span class="small">${esc(fmtDay(a.createdAt))}</span></span></div>
      ${a.read ? "" : `<button class="btn sm quiet" type="button" data-alert-read="${a.id}">Mark read</button>`}</div>`;
  }

  // ---------- SALES ----------
  async function pageSales() {
    if (!me.user) {
      ss.set("pd-next", "#sales");
      view.innerHTML = `<div class="stack" style="gap:26px">
        <div class="lede" style="margin:0"><span class="eyebrow">For consignment sales, thrift and resale stores</span><h1>Screen the whole drop-off before it hits the floor</h1>
          <p>Import your intake list from your tagging software. Passdown flags recalled, banned and expired items, writes the pull list and the notices to consignors, and keeps watching what you sold so you can warn buyers if a recall lands later.</p>
          <div class="row" style="margin-top:6px"><a class="btn" href="#signin">Start free: 150 items</a><a class="btn ghost" href="#pricing">See pricing</a></div></div>
        <div class="stats">
          <div class="stat"><strong>Minutes</strong><span>to screen a 1,500-item intake list, instead of checking items one at a time on cpsc.gov</span></div>
          <div class="stat"><strong>16</strong><span>product types with rule checks: cribs, car seats, sleepers, drawstrings, dressers and more</span></div>
          <div class="stat"><strong>90 days+</strong><span>of recall watch on sold items, with buyer-notice text ready to send</span></div>
        </div></div>`;
      return;
    }
    view.innerHTML = `<p class="loading">Loading your sales…</p>`;
    try {
      const { events } = await api.events();
      const org = me.org, plan = D.PLANS[org.plan];
      const used = org.plan === "free" ? org.usage.itemsTotal : org.plan === "store" ? org.usage.itemsThisMonth : null;
      const cap = org.plan === "free" ? plan.itemsTotal : org.plan === "store" ? plan.itemsPerMonth : null;
      const paid = /paid=1/.test(location.hash);
      view.innerHTML = `
        <div class="spread" style="margin-bottom:20px"><div class="lede" style="margin:0"><span class="eyebrow">Organization</span><h1 id="orgName">${esc(org.name)}</h1></div>
          <button class="btn sm quiet" type="button" id="renameOrg">Rename</button></div>
        ${paid ? `<div class="notice ok" style="margin-bottom:16px">Payment received. Thank you!</div>` : ""}
        <div class="ev-layout">
          <section class="stack">
            <div class="spread"><h2>Events</h2></div>
            ${events.length ? `<div class="ev-list">${events.map((e) => `<a class="ev" href="#event-${e.id}"><div><h3>${esc(e.name)}</h3><span class="small">${e.startsOn ? esc(fmtDay(e.startsOn)) + (e.endsOn ? " – " + esc(fmtDay(e.endsOn)) : "") : "No dates set"} · ${e.counts.total.toLocaleString("en-US")} items</span></div>
              <div class="nums"><span class="c-stop"><strong>${e.counts.stop}</strong>pull</span><span class="c-check"><strong>${e.counts.check}</strong>check</span><span class="c-ok"><strong>${e.counts.clear}</strong>clear</span></div></a>`).join("")}</div>`
              : `<div class="panel empty"><h3>Create your first event</h3><p>An event is one sale, or one month of intake for a store. You'll import items into it next.</p></div>`}
          </section>
          <aside class="stack">
            <div class="panel stack-s"><div class="spread"><h3>${esc(plan.name)} plan</h3><a href="#pricing" class="small">Change plan</a></div>
              ${cap ? `<div class="usage"><div class="spread small"><span>${used.toLocaleString("en-US")} of ${cap.toLocaleString("en-US")} items${org.plan === "store" ? " this month" : ""}</span></div><div class="meter ${used >= cap ? "full" : ""}"><span style="width:${Math.min(100, (used / cap) * 100)}%"></span></div></div>` : ""}
              ${org.plan === "event" ? `<p class="small">${org.eventCredits} unused event pass${org.eventCredits === 1 ? "" : "es"}. Each pass covers one event of up to 2,500 items.</p>` : ""}
              ${org.planRenewsAt ? `<p class="small">Renews ${esc(fmtDay(org.planRenewsAt))}</p>` : ""}
            </div>
            <form class="panel stack" id="newEvent"><h3>New event</h3>
              <div class="field"><label for="ev-name">Name</label><input id="ev-name" class="plain" type="text" required maxlength="100" placeholder="Spring Kids Consignment Sale"></div>
              <div class="row2"><div class="field"><label for="ev-start">Starts</label><input id="ev-start" type="date"></div><div class="field"><label for="ev-end">Ends</label><input id="ev-end" type="date"></div></div>
              <button class="btn" type="submit">Create event</button><div id="evMsg"></div></form>
          </aside></div>`;
      $("#renameOrg").addEventListener("click", () => modal("Rename organization", `<form id="ro" class="stack"><div class="field"><label for="ro-n">Name</label><input id="ro-n" class="plain" type="text" maxlength="80" value="${esc(org.name)}"></div><button class="btn" type="submit">Save</button></form>`, (b, close) => {
        $("#ro", b).addEventListener("submit", async (e) => { e.preventDefault(); await api.updateOrg({ name: $("#ro-n", b).value }); close(); await refreshMe(); pageSales(); });
      }));
      $("#newEvent").addEventListener("submit", async (e) => {
        e.preventDefault();
        try { const r = await api.createEvent({ name: $("#ev-name").value, startsOn: $("#ev-start").value, endsOn: $("#ev-end").value }); await refreshMe(); location.hash = "#event-" + r.event.id; }
        catch (err) { $("#evMsg").innerHTML = errorBox(err) + (err.status === 402 ? `<p style="margin-top:8px"><a class="btn sm" href="#pricing">See plans</a></p>` : ""); }
      });
    } catch (e) { view.innerHTML = errorBox(e); }
  }

  // ---------- EVENT ----------
  const SAMPLE_INTAKE = [
    "tag,consignor,category,brand,model,made,expires",
    "A-101,Jones,car seat,Graco,SnugRide 35 Lite,2017-03,2024-03",
    "A-102,Jones,car seat,Chicco,KeyFit 30,2023-08,2030-08",
    "A-103,Jones,swing,4moms,mamaRoo 4,2019-06,",
    "B-201,Lee,sleeper,Fisher-Price,Rock 'n Play Sleeper,2016-10,",
    "B-202,Lee,lounger,Boppy,Newborn Lounger,2020-04,",
    "B-203,Lee,crib,Babyletto,Hudson 3-in-1 crib,2019-11,",
    "C-301,Patel,crib,Stork Craft,Drop-side crib,2008-05,",
    "C-302,Patel,dresser,IKEA,MALM 3-drawer chest,2015-02,",
    "C-303,Patel,stroller,UPPAbaby,Cruz V2,2022-04,",
    "D-401,Garcia,high chair,Graco,Blossom 6-in-1,2021-09,",
    "D-402,Garcia,toy,Melissa & Doug,Wooden stacking blocks,2007,",
    "D-403,Garcia,sterilizer,Baby Brezza,Superfast sterilizer dryer,2025-03,",
    "E-501,Okafor,bumper,Pottery Barn Kids,Padded crib bumper,2018,",
    "E-502,Okafor,stroller,Maclaren,Volo stroller,2008,",
    "E-503,Okafor,hoodie,Old Navy,Drawstring hoodie size 6,2022,",
  ].join("\n");
  const ITEM_STATUS = [["intake", "Intake"], ["pulled", "Pulled"], ["cleared", "On floor"], ["sold", "Sold"]];
  const evState = { filter: "all", q: "", consignor: "", limit: 200 };

  async function pageEvent(id) {
    if (!me.user) return needSignIn("#sales", "Sign in to open this event", "Events belong to your organization.");
    view.innerHTML = `<p class="loading">Loading the event…</p>`;
    let ev;
    try { ev = (await api.event(id)).event; } catch (e) { view.innerHTML = `<div class="panel empty"><h3>Couldn't open this event</h3><p>${esc(e.message)}</p><a class="btn" href="#sales">Back to events</a></div>`; return; }
    const c = ev.counts;
    const consignors = [...new Set(ev.items.map((i) => i.consignor).filter(Boolean))].sort();
    view.innerHTML = `
      <a href="#sales" class="small">← All events</a>
      <div class="spread" style="margin:8px 0 18px"><div><h1>${esc(ev.name)}</h1><p class="muted">${ev.startsOn ? esc(fmtDay(ev.startsOn)) + (ev.endsOn ? " – " + esc(fmtDay(ev.endsOn)) : "") + " · " : ""}${c.total.toLocaleString("en-US")} items${ev.itemLimit ? ` of ${ev.itemLimit.toLocaleString("en-US")} allowed` : ""}</p></div></div>
      <div class="tally" id="tally">${[["all", "All items", c.total, ""], ["stop", "Pull from sale", c.stop, "c-stop"], ["check", "Check by hand", c.check, "c-check"], ["clear", "No problems found", c.clear, "c-ok"], ["sold", "Sold", c.sold, "c-muted"]]
        .map(([k, l, n, cls]) => `<button type="button" data-filter="${k}" aria-pressed="${evState.filter === k}"><strong class="${cls}">${n.toLocaleString("en-US")}</strong>${l}</button>`).join("")}</div>
      <div class="ev-layout" style="margin-top:18px">
        <section class="panel flush">
          <div class="filters">
            <input type="search" id="q" placeholder="Search brand, model or tag" value="${esc(evState.q)}" aria-label="Search items">
            <select id="cons" aria-label="Consignor"><option value="">All consignors</option>${consignors.map((x) => `<option${evState.consignor === x ? " selected" : ""}>${esc(x)}</option>`).join("")}</select>
            <span class="small" id="shown"></span>
          </div>
          <div class="tablewrap"><table><thead><tr><th>Result</th><th>Tag</th><th>Item</th><th>Why</th><th>Status</th></tr></thead><tbody id="rows"></tbody></table></div>
          <div id="more" style="padding:12px" hidden><button class="btn sm quiet" type="button">Show more</button></div>
        </section>
        <aside class="stack">
          <form class="panel stack" id="importForm"><div class="spread"><h3>Add items</h3><button class="btn sm ghost" type="button" id="loadSample">Load sample</button></div>
            <div class="field"><label for="csv">Paste intake list</label><textarea id="csv" rows="7" spellcheck="false" placeholder="tag,consignor,category,brand,model,made,expires"></textarea>
              <span class="hint">One item per line. A header row lets columns come in any order. Tab-separated text pasted from a spreadsheet works too.</span></div>
            <div class="field"><label for="file">Or upload a CSV</label><input id="file" type="file" accept=".csv,.txt,.tsv,text/csv,text/plain"></div>
            <button class="btn" type="submit">Screen items</button><div id="impMsg"></div></form>
          <div class="panel stack-s"><h3>Actions</h3>
            <button class="btn quiet" type="button" id="notices">Consignor notices</button>
            <button class="btn quiet" type="button" id="recheck">Re-check against latest recalls</button>
            <button class="btn quiet" type="button" id="export">Export results (CSV)</button>
            <button class="btn danger" type="button" id="delEvent">Delete event</button></div>
        </aside></div>`;

    function filtered() {
      const q = evState.q.toLowerCase();
      return ev.items.filter((i) => (evState.filter === "all" || (evState.filter === "sold" ? i.status === "sold" : i.verdict === evState.filter))
        && (!evState.consignor || i.consignor === evState.consignor)
        && (!q || `${i.item.brand} ${i.item.model} ${i.tag || ""}`.toLowerCase().includes(q)));
    }
    function drawRows() {
      const list = filtered();
      const shown = list.slice(0, evState.limit);
      $("#shown").textContent = `${list.length.toLocaleString("en-US")} shown`;
      $("#rows").innerHTML = shown.map((i) => {
        const reasons = (i.screening.reasons || []).filter((r) => r.level === i.verdict).slice(0, 3);
        return `<tr><td><span class="pill ${VERDICT_CLASS[i.verdict]}">${esc(P.VERDICTS[i.verdict].short)}</span></td>
          <td class="mono tagcell">${esc(i.tag || "")}<small class="muted" style="display:block;font-family:var(--f-body)">${esc(i.consignor || "")}</small></td>
          <td class="item"><button class="linkish" type="button" data-open="${i.id}">${esc(P.describe(i.item))}</button><small>${esc(P.CATS[i.item.cat].name)}${i.item.made ? " · " + esc(i.item.made) : ""}</small></td>
          <td class="why">${reasons.length ? `<ul>${reasons.map((r) => `<li>${esc(r.title)}</li>`).join("")}</ul>` : `<span class="small">No recall match or rule issue</span>`}</td>
          <td><select data-status="${i.id}" aria-label="Status of ${esc(P.describe(i.item))}">${ITEM_STATUS.map(([k, l]) => `<option value="${k}"${i.status === k ? " selected" : ""}>${l}</option>`).join("")}</select>
            ${i.status === "sold" ? `<input type="text" data-buyer="${i.id}" placeholder="Buyer email or phone" value="${esc(i.buyerContact || "")}" aria-label="Buyer contact">` : ""}</td></tr>`;
      }).join("") || `<tr><td colspan="5"><div class="empty"><h3>${ev.items.length ? "No items match these filters" : "No items yet"}</h3><p>${ev.items.length ? "Clear the search or pick another group." : "Paste your intake list on the right, or load the sample to see how it works."}</p></div></td></tr>`;
      $("#more").hidden = list.length <= shown.length;
    }
    drawRows();
    $("#more button").addEventListener("click", () => { evState.limit += 200; drawRows(); });
    $("#tally").addEventListener("click", (e) => { const b = e.target.closest("[data-filter]"); if (!b) return; evState.filter = b.dataset.filter; $$("#tally button").forEach((x) => x.setAttribute("aria-pressed", x === b)); drawRows(); });
    $("#q").addEventListener("input", (e) => { evState.q = e.target.value; drawRows(); });
    $("#cons").addEventListener("change", (e) => { evState.consignor = e.target.value; drawRows(); });
    $("#rows").addEventListener("change", async (e) => {
      const s = e.target.closest("[data-status]"), b = e.target.closest("[data-buyer]");
      try {
        if (s) { const r = await api.updateItem(ev.id, s.dataset.status, { status: s.value }); Object.assign(ev.items.find((x) => x.id === r.item.id), r.item); toast("Status updated"); drawRows(); }
        if (b) { const r = await api.updateItem(ev.id, b.dataset.buyer, { buyerContact: b.value }); Object.assign(ev.items.find((x) => x.id === r.item.id), r.item); toast("Buyer contact saved"); }
      } catch (err) { toast(err.message); }
    });
    $("#rows").addEventListener("click", (e) => { const b = e.target.closest("[data-open]"); if (!b) return; const it = ev.items.find((x) => String(x.id) === b.dataset.open); showDetails(it.item, (it.tag ? it.tag + " · " : "") + P.describe(it.item)); });
    $("#loadSample").addEventListener("click", () => { $("#csv").value = SAMPLE_INTAKE; });
    $("#file").addEventListener("change", (e) => {
      const f = e.target.files[0]; if (!f) return;
      if (f.size > 3e6) { toast("That file is over 3 MB. Split it into smaller lists."); return; }
      const rd = new FileReader(); rd.onload = () => { $("#csv").value = rd.result; toast(`Loaded ${f.name}`); }; rd.readAsText(f);
    });
    $("#importForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const btn = e.target.querySelector("button[type=submit]"); btn.disabled = true; btn.textContent = "Screening…";
      try {
        const r = await api.importItems(ev.id, $("#csv").value);
        await refreshMe();
        evState.filter = "all";
        await pageEvent(ev.id);
        const msg = [`Screened ${r.added.toLocaleString("en-US")} item${r.added === 1 ? "" : "s"}.`];
        toast(msg.join(" "));
        if (r.limited || r.errors.length) $("#impMsg").innerHTML = (r.limited ? `<div class="notice check">${esc(r.limited.reason)} ${r.limited.skipped} item${r.limited.skipped === 1 ? " was" : "s were"} not added. <a href="#pricing">See plans</a></div>` : "") + (r.errors.length ? `<div class="notice check">${r.errors.length} row${r.errors.length === 1 ? "" : "s"} skipped: ${esc(r.errors.slice(0, 3).map((x) => "row " + x.row + ": " + x.error).join("; "))}</div>` : "");
      } catch (err) { $("#impMsg").innerHTML = errorBox(err); btn.disabled = false; btn.textContent = "Screen items"; }
    });
    $("#notices").addEventListener("click", async () => {
      const { notices } = await api.notices(ev.id);
      modal("Consignor notices", notices.length ? `<p class="muted">One notice per consignor whose items were pulled. Copy each one into an email or text.</p>${notices.map((n, k) => `<div class="panel copybox"><div class="spread"><h3>${esc(n.consignor || "No consignor recorded")}</h3><span class="pill l-stop">${n.count} pulled</span></div><textarea id="notice-${k}" rows="8" readonly>${esc(n.text)}</textarea><button class="btn sm" type="button" data-copy="notice-${k}">Copy notice</button></div>`).join("")}`
        : `<div class="empty"><h3>No pulled items</h3><p>Consignor notices appear here when items are flagged to pull.</p></div>`);
    });
    $("#recheck").addEventListener("click", async () => {
      const r = await api.recheck(ev.id);
      await pageEvent(ev.id);
      modal("Re-check complete", r.changed.length
        ? `<p>${r.changed.length} of ${r.checked.toLocaleString("en-US")} items changed.</p><ul class="checklist">${r.changed.map((x) => { const it = ev.items.find((i) => i.id === x.id) || r.event.items.find((i) => i.id === x.id); return `<li><b>${esc(it ? P.describe(it.item) : "Item")}</b>: ${esc(P.VERDICTS[x.from].short)} → ${esc(P.VERDICTS[x.to].short)}${x.newRecalls.length ? ". New recall: " + esc(x.newRecalls.map((n) => n && n.title).join("; ")) : ""}</li>`; }).join("")}</ul>`
        : `<p>All ${r.checked.toLocaleString("en-US")} items checked. Nothing changed since the last screening.</p>`);
    });
    $("#export").addEventListener("click", async () => {
      const r = await api.exportCSV(ev.id);
      if (r.url) { location.href = r.url; return; }
      modal("Export results", `<p class="muted">Copy this CSV into a spreadsheet. (Downloads aren't available in the demo.)</p><textarea id="csvOut" rows="12" readonly>${esc(r.text)}</textarea><button class="btn" type="button" data-copy="csvOut">Copy CSV</button>`);
    });
    $("#delEvent").addEventListener("click", () => modal("Delete this event?", `<p>This removes <b>${esc(ev.name)}</b> and its ${c.total} screened items. It can't be undone.</p><div class="row"><button class="btn danger" type="button" id="confirmDel">Delete event</button><button class="btn quiet" type="button" id="cancelDel">Keep it</button></div>`, (b, close) => {
      $("#cancelDel", b).addEventListener("click", close);
      $("#confirmDel", b).addEventListener("click", async () => { await api.deleteEvent(ev.id); close(); await refreshMe(); location.hash = "#sales"; });
    }));
  }

  // ---------- PRICING ----------
  function pagePricing() {
    const plans = api.meta.plans;
    const cur = me.org && me.org.plan;
    view.innerHTML = `
      <div class="lede"><h1>Free for families. Simple for sales.</h1><p>Checking an item, sharing a check and watching your own gear for recalls are free, always. Organizations that screen intake pay per event or by subscription.</p></div>
      <div class="plans">${plans.map((p) => `<article class="plan ${p.id === "event" ? "featured" : ""}">${p.id === "event" ? `<span class="ribbon">Most sales start here</span>` : ""}
        <div><h3>${esc(p.name)}</h3><p class="small">${esc(p.blurb)}</p></div>
        <div class="price">${esc(D.money(p.price))}${p.interval ? ` <small>${p.interval === "one-time" ? "per event" : "/ " + p.interval}</small>` : ""}</div>
        <ul>${p.features.map((f) => `<li>${esc(f)}</li>`).join("")}</ul>
        ${cur === p.id && p.id !== "event" ? `<span class="current">Your plan</span>` : p.price ? `<button class="btn" type="button" data-buy="${p.id}">${p.id === "event" ? (cur === "event" ? "Buy another pass" : "Buy an Event Pass") : "Choose " + esc(p.name)}</button>` : `<a class="btn ghost" href="${me.user ? "#sales" : "#signin"}">${me.user ? "Go to your events" : "Start free"}</a>`}
      </article>`).join("")}</div>
      <div class="stack" style="margin-top:34px"><h2>Questions</h2><div class="faq">
        <details><summary>Do parents ever pay?</summary><p>No. Single-item checks, share links and recall watch for your own gear are free. Sales and stores pay because Passdown saves them hours at intake and reduces their legal risk.</p></details>
        <details><summary>Where does the recall data come from?</summary><p>U.S. Consumer Product Safety Commission recalls (full history), NHTSA child-seat recalls and FDA enforcement reports for children's products, refreshed daily, plus Passdown's rules for federal bans and standards.</p></details>
        <details><summary>Does a “No problems found” result mean an item is certified safe?</summary><p>No. Passdown is a screening aid. Recalls are listed by model number and date range, so always compare the label with the official notice. Passdown shows exactly what it matched and links to the notice.</p></details>
        <details><summary>We use a tagging system already. Do we have to re-enter items?</summary><p>No. Export your intake as CSV and paste or upload it. Passdown reads common column names like brand, model, consignor and tag.</p></details>
        <details><summary>Can we cancel?</summary><p>Season and Store plans cancel anytime and keep working until the end of the paid period. Event Passes don't expire until you use them.</p></details>
      </div></div>`;
    $$("[data-buy]").forEach((b) => b.addEventListener("click", async () => {
      if (!me.user) { ss.set("pd-next", "#pricing"); location.hash = "#signin"; return; }
      b.disabled = true;
      try {
        const r = await api.checkout(b.dataset.buy);
        if (r.redirecting) return;
        await refreshMe(); toast(api.mode === "demo" ? `Demo payment applied: ${D.PLANS[b.dataset.buy].name}` : "Plan updated"); location.hash = "#sales";
      } catch (e) { toast(e.message); b.disabled = false; }
    }));
  }

  // ---------- ACCOUNT ----------
  function pageAccount() {
    if (!me.user) return needSignIn("#account", "Sign in to see your account", "");
    const org = me.org;
    view.innerHTML = `<div style="max-width:620px" class="stack">
      <h1>Account</h1>
      <form class="panel stack" id="acctForm">
        <div class="field"><span class="flabel">Email</span><span class="mono">${esc(me.user.email)}</span></div>
        <div class="field"><label for="a-name">Name</label><input id="a-name" class="plain" type="text" maxlength="80" value="${esc(me.user.name || "")}"></div>
        <label class="toggle"><input type="checkbox" id="a-alerts"${me.user.alertsEmail ? " checked" : ""}> Email me when a recall matches something I'm watching</label>
        <div class="row"><button class="btn" type="submit">Save</button></div></form>
      <div class="panel stack-s"><h3>Organization</h3><p>${esc(org.name)} · ${esc(org.planName)} plan${org.planRenewsAt ? " · renews " + esc(fmtDay(org.planRenewsAt)) : ""}</p><div class="row"><a class="btn sm quiet" href="#sales">Events</a><a class="btn sm quiet" href="#pricing">Change plan</a></div></div>
      <div class="row"><button class="btn quiet" type="button" id="signout">Sign out</button></div></div>`;
    $("#acctForm").addEventListener("submit", async (e) => { e.preventDefault(); await api.updateMe({ name: $("#a-name").value, alertsEmail: $("#a-alerts").checked }); await refreshMe(); toast("Saved"); });
    $("#signout").addEventListener("click", async () => { await api.logout(); await refreshMe(); location.hash = "#check"; toast("Signed out"); });
  }

  // ---------- ABOUT ----------
  function pageAbout() {
    view.innerHTML = `<div class="doc">
      <section><h1>Why Passdown exists</h1>
        <p>Most parents buy some baby gear secondhand. The safety information they need is public, but it's scattered across three federal agencies, a decade of rule changes and labels stuck under car seats. Nobody joins it up at the moment of sale. Passdown does, for the parent on Marketplace and for the volunteer checking in 400 items at a church consignment sale.</p></section>
      <section><h2>The problem, in numbers</h2><div class="stats">
        <div class="stat"><strong>~1,000</strong><span>takedown requests a month CPSC sent Meta for recalled Boppy loungers alone</span><a href="https://www.cpsc.gov/About-CPSC/Commissioner/Richard-Trumka/Statement/Two-More-Infant-Deaths-in-the-Recalled-Boppy-Newborn-Lounger-Facebook-Marketplace-Must-Do-More-To-Stop-Further-Sales" target="_blank" rel="noopener">CPSC</a></div>
        <div class="stat"><strong>66%</strong><span>of new and expecting parents bought secondhand baby gear</span><a href="https://www.modernretail.co/technology/why-secondhand-kids-marketplaces-like-goodbuygear-and-kidsy-are-bringing-on-new-brands/" target="_blank" rel="noopener">Modern Retail</a></div>
        <div class="stat"><strong>~1,200</strong><span>seasonal consignment events in the US, most selling kids' items</span><a href="https://cea8.wildapricot.org" target="_blank" rel="noopener">Consignment Events Assoc.</a></div>
        <div class="stat"><strong>4 of 4</strong><span>major marketplaces got Consumer Reports' lowest rating for letting banned baby products be listed</span><a href="https://www.consumerreports.org/product-safety/recalled-products-are-being-sold-on-craigslist-facebook-marketplace/" target="_blank" rel="noopener">Consumer Reports</a></div></div>
        <p>Selling a recalled product is illegal, new or used. Yet the official advice to sellers is “search cpsc.gov,” one item at a time. A recall notice describes products by model number and date range, while sellers know the item as “the grey Graco seat.” And the recall list isn't the whole story: a 2009 crib can have no recall and still be illegal to resell. A car seat can be recall-free and expired. A size-6 hoodie can break a federal drawstring rule.</p></section>
      <section><h2>What Passdown checks</h2><ul>
        <li><b>Recalls</b> from CPSC, NHTSA (car seats) and FDA, matched on brand, model words and the manufacture date.</li>
        <li><b>Federal bans and standards:</b> drop-side cribs, cribs made before the 2011 standard, inclined sleepers and padded bumpers (Safe Sleep for Babies Act 2022), hood drawstrings on sizes 2T–12, dresser tip-over (STURDY 2023), button batteries (Reese's Law) and more.</li>
        <li><b>Car seat expiry,</b> from the label date or the lifespan in the manual, plus crash history.</li>
        <li><b>What to inspect in person,</b> for 16 product types.</li></ul></section>
      <section><h2>Our limits</h2><ul>
        <li>A “No problems found” result can't prove an item is safe. Passdown never certifies, always shows what it matched, and links the official notice.</li>
        <li>Model matching is fuzzy, so matches are labelled “likely” or “possible” with the reason.</li></ul></section>
    </div>`;
  }

  // ---------- router ----------
  function current() {
    const h = location.hash.replace(/^#/, "");
    let m;
    if ((m = /^c-([A-Za-z0-9_-]+)$/.exec(h))) return { name: "shared", arg: m[1] };
    if ((m = /^event-(\d+)$/.exec(h))) return { name: "event", arg: m[1] };
    const name = h.replace(/\?.*$/, "").replace(/-paid$/, "");
    return { name: ["check", "gear", "sales", "pricing", "signin", "signin-expired", "account", "about"].includes(name) ? name : "check" };
  }
  async function render() {
    const r = current();
    $$("nav.tabs a").forEach((a) => { const on = a.dataset.nav === r.name || (r.name === "event" && a.dataset.nav === "sales"); if (on) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });
    $("#modalRoot").innerHTML = "";
    switch (r.name) {
      case "shared": return pageShared(r.arg);
      case "gear": return pageGear();
      case "sales": return pageSales();
      case "event": return pageEvent(r.arg);
      case "pricing": return pagePricing();
      case "signin": return pageSignin(false);
      case "signin-expired": return pageSignin(true);
      case "account": return pageAccount();
      case "about": return pageAbout();
      default: return pageCheck();
    }
  }
  window.addEventListener("hashchange", () => { render(); window.scrollTo(0, 0); });

  (async function boot() {
    try { api = await window.PassdownApi.connect(); }
    catch (e) { view.innerHTML = errorBox(e); return; }
    await refreshMe();
    render();
  })();
})();
