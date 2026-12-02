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
  const num = (n) => Number(n || 0).toLocaleString("en-US");
  const plural = (n, one, many) => `${num(n)} ${n === 1 ? one : many || one + "s"}`;
  const VERDICT_CLASS = { stop: "l-stop", check: "l-check", clear: "l-ok" };

  // ---------- icons ----------
  function icon(status, size = 22) {
    const a = `width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="i-${status}"`;
    if (status === "stop") return `<svg ${a}><circle cx="12" cy="12" r="9.5"/><path d="M8.5 8.5l7 7M15.5 8.5l-7 7"/></svg>`;
    if (status === "check" || status === "partial") return `<svg ${a}><path d="M12 3.5l9.5 16.5h-19z"/><path d="M12 10v4.5M12 17.2v.3"/></svg>`;
    if (status === "ask") return `<svg ${a}><circle cx="12" cy="12" r="9.5"/><path d="M9.3 9.4a2.8 2.8 0 1 1 4.2 2.5c-.9.6-1.5 1.1-1.5 2.2M12 17.2v.3"/></svg>`;
    if (status === "ban") return `<svg ${a}><circle cx="12" cy="12" r="9.5"/><path d="M5.5 5.5l13 13"/></svg>`;
    if (status === "clock") return `<svg ${a}><circle cx="12" cy="12" r="9.5"/><path d="M12 6.8V12l3.4 2.2"/></svg>`;
    if (status === "tag") return `<svg ${a}><path d="M10 4h8a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-8l-6-8z"/><circle cx="10" cy="12" r="1.2"/></svg>`;
    if (status === "shield") return `<svg ${a}><path d="M12 3l7.5 3v5.5c0 4.6-3 8.2-7.5 9.5-4.5-1.3-7.5-4.9-7.5-9.5V6z"/><path d="M8.8 12.2l2.3 2.3 4.2-4.6"/></svg>`;
    if (status === "info") return `<svg ${a}><circle cx="12" cy="12" r="9.5"/><path d="M12 11v6M12 7.5v.3"/></svg>`;
    return `<svg ${a}><circle cx="12" cy="12" r="9.5"/><path d="M7.5 12.5l3 3 6-6.5"/></svg>`;
  }
  const STATUS_WORD = { stop: "Problem", check: "Check", partial: "Partly checked", ok: "OK" };

  // ---------- feedback ----------
  let toastTimer;
  function toast(msg) {
    let t = $(".toast");
    if (!t) { t = document.createElement("div"); t.className = "toast"; t.setAttribute("role", "status"); document.body.appendChild(t); }
    t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 2800);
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
  const errorBox = (err) => `<div class="notice stop">${esc(err.message || String(err))}</div>`;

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
        toast(r.alerts ? `New recall published. ${plural(r.alerts, "alert")} raised.` : "New recall published, but it doesn't match anything you're watching.");
        render();
      } catch (e) { toast(e.message); }
    });
    $("#resetDemo").addEventListener("click", async () => { await api.resetDemo(); ss.set("pd-pending", null); ss.set("pd-check2", null); st = blank(); await refreshMe(); location.hash = "#check"; render(); toast("Demo reset"); });
  }
  function coverageNote() {
    const c = api.meta.recalls.coverage;
    if (!c || c.cpscFull) return `Checked against ${num(api.meta.recalls.count)} recall records from CPSC, NHTSA and FDA.`;
    return `Checked against ${num(api.meta.recalls.count)} recall records. They are complete from ${P.monthYear(c.from)}; older recalls are only partly covered${api.mode === "demo" ? " in this demo" : ""}.`;
  }

  // ---------- result rendering (check page, shared link, detail pop-ups) ----------
  function recallCard(r, match) {
    const sure = !match ? "" : match.level === "likely" ? "Strong match. The brand and product name both match."
      : match.note ? "Possible match. " + match.note : "Possible match. Compare the model number on your label with the notice.";
    const url = P.safeUrl(r.url);
    return `<div class="recall"><div class="rtitle">${esc(r.product || r.title)}</div>
      <dl class="facts">
        <div><dt>Announced</dt><dd>${esc(P.fmtDate(r.date))} by ${esc(r.agency)}${r.source === "demo" ? " (simulated for the demo)" : ""}</dd></div>
        ${r.hazard ? `<div><dt>What's wrong</dt><dd>${esc(r.hazard)}</dd></div>` : ""}
        ${r.remedy ? `<div><dt>What to do</dt><dd>${esc(r.remedy)}</dd></div>` : ""}
        ${sure ? `<div><dt>How sure</dt><dd>${esc(sure)}</dd></div>` : ""}
      </dl>
      ${url ? `<a href="${esc(url)}" target="_blank" rel="noopener">${r.source === "landmark" ? "Find the official notice" : "Read the official notice"} ↗</a>` : ""}</div>`;
  }
  function findingHtml(f, rowLine) {
    // Don't repeat a title the row already shows as its headline.
    return `<div class="f">${f.title === rowLine ? "" : `<b>${esc(f.title)}</b>`}${f.body ? `<p>${esc(f.body)}</p>` : ""}
      ${f.recall ? recallCard(f.recall, f.match) : ""}
      ${f.recalls ? `<ul class="rlist">${f.recalls.map((r) => { const u = P.safeUrl(r.url); return `<li><span class="d">${esc(P.monthYear(r.date))}</span><span>${esc(r.title)}${u ? ` <a href="${esc(u)}" target="_blank" rel="noopener">Notice ↗</a>` : ""}</span></li>`; }).join("")}</ul>${f.more ? `<p class="small">And ${f.more} more. Search the official database for the full list.</p>` : ""}` : ""}</div>`;
  }
  function rowBody(row, result) {
    if (row.findings.length) return row.findings.map((f) => findingHtml(f, row.findings.length === 1 ? row.line : "")).join("");
    const short = P.CATS[result.item.cat].short;
    if (row.area === "recall") {
      const c = result.coverage || {};
      if (c.partial) {
        const link = c.source === "NHTSA" ? P.officialLinks(result.item).find((l) => /NHTSA/.test(l.label)) : P.officialLinks(result.item)[0];
        return `<div class="f"><p>We compared the brand and product name with ${num(api.meta.recalls.count)} recall records and found no match. Our ${c.source === "NHTSA" ? "car seat " : ""}records start in ${esc(P.monthYear(c.from))}, so an older recall could be missing.</p>${link ? `<p style="margin-top:10px"><a class="btn sm quiet" href="${esc(link.url)}" target="_blank" rel="noopener">${esc(link.label)} ↗</a></p>` : ""}</div>`;
      }
      return `<div class="f"><p>We compared the brand and product name with ${num(api.meta.recalls.count)} recall records from CPSC, NHTSA and FDA and found no match.</p></div>`;
    }
    if (row.area === "rules") return `<div class="f"><p>None of the bans or safety standards we track flags this ${esc(short)}, based on what you've told us.</p></div>`;
    return `<div class="f"><p>Nothing to flag.</p></div>`;
  }
  // The verdict card. `ask` = still collecting answers, so it stays neutral instead of warning.
  function verdictHtml(result, opts = {}) {
    const it = result.item;
    const what = P.describe(it) + (it.made ? ` · made ${P.madeText(it.made)}` : "");
    const st = opts.ask ? "ask" : result.verdict === "clear" ? "ok" : result.verdict;
    return `<div class="verdict v-${opts.ask ? "ask" : result.verdict}">
      <div class="top"><span class="vicon">${icon(st, 30)}</span><h2>${esc(opts.ask ? opts.ask.headline : result.headline)}</h2></div>
      <p class="why">${esc(opts.ask ? opts.ask.summary : result.summary)}</p>
      ${opts.ask ? "" : `<div class="what">${esc(opts.eyebrow ? opts.eyebrow + " · " : "")}${esc(what)}</div>`}
      ${opts.actions ? `<div class="actions">${opts.actions}</div>` : ""}
    </div>`;
  }
  function reportHtml(result, opts = {}) {
    const it = result.item;
    const noteResult = { item: it, verdict: result.verdict, findings: result.findings, checkedAt: result.checkedAt };
    return `
      <section><h3 class="report-h">What we checked</h3><div class="rows">
        ${result.report.map((row) => `<details class="rrow"${row.status === "stop" ? " open" : ""}>
          <summary><span class="bubble b-${row.status}">${icon(row.status, 24)}</span><span class="rlabel">${esc(row.label)}<span class="sr">: ${STATUS_WORD[row.status]}</span></span><span class="rline">${esc(row.line)}</span><span class="chev"><span class="more-word">Hide</span><span class="less-word">Details</span></span></summary>
          <div class="rbody">${rowBody(row, result)}</div></details>`).join("")}
      </div></section>
      <section class="panel steps"><h3>What to do now</h3><ol>
        ${result.steps.map((s) => { const u = P.safeUrl(s.url); return `<li><span>${esc(s.text)}${u ? ` <a href="${esc(u)}" target="_blank" rel="noopener">${esc(s.link || "Open")} ↗</a>` : ""}</span></li>`; }).join("")}
      </ol></section>
      <details class="more"><summary>Look it over in person (${result.checklist.length} checks)</summary><div class="mbody"><ul class="checklist">${result.checklist.map((c) => `<li>${esc(c)}</li>`).join("")}</ul></div></details>
      ${opts.copy === false ? "" : `
      <details class="more"><summary>Buying it? A message to send the seller</summary><div class="mbody copybox"><textarea id="msgSeller" readonly aria-label="Message to the seller">${esc(P.sellerMessage(it))}</textarea><div><button class="btn sm" type="button" data-copy="msgSeller">Copy message</button></div></div></details>
      <details class="more"><summary>Selling it? A note for your listing</summary><div class="mbody copybox"><textarea id="msgListing" readonly aria-label="Note for your listing">${esc(P.listingNote(noteResult))}</textarea><div><button class="btn sm" type="button" data-copy="msgListing">Copy note</button></div></div></details>`}
      <details class="more"><summary>Official sources</summary><div class="mbody"><div class="links">${P.officialLinks(it).map((l) => `<a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.label)} ↗</a>`).join("")}</div>
        <p class="small">Passdown is a screening aid, not a certification. Recalls are listed by model number and date range, so the official notice always has the final word.</p></div></details>`;
  }
  async function showDetails(item, title) {
    modal(title || P.describe(item), `<p class="loading">Checking…</p>`, async (body) => {
      try { const r = await api.check(item, false); body.innerHTML = `<div class="stack">${verdictHtml(r.result)}${reportHtml(r.result, { copy: false })}</div>`; }
      catch (e) { body.innerHTML = errorBox(e); }
    });
  }

  // ---------- CHECK ----------
  // Questions are asked one at a time. `skip` is the answer recorded when someone doesn't know.
  const QUESTIONS = {
    type: { label: "What kind of thing is it?", kind: "type", chip: "Type" },
    made: { label: "When was it made?", kind: "ym", chip: "Made", skipWord: "I can't find a date" },
    expires: { label: "Is there a “do not use after” date on the seat?", kind: "ym", chip: "Use by", hint: "It's molded into the plastic shell or printed on the label.", skipWord: "I can't find one" },
    crash: { label: "Has it ever been in a crash?", chip: "Crash", opts: [["no", "No, never"], ["yes", "Yes, it has"]], skip: "unknown" },
    dropSide: { label: "Does one side of the crib slide or fold down?", chip: "Drop side", opts: [["no", "No, all sides are fixed"], ["yes", "Yes, a side moves"]], skip: "unsure" },
    sleeperKind: { label: "Which of these is it?", chip: "Kind", opts: [["bassinet", "A flat bassinet"], ["inclined", "An inclined sleeper"], ["lounger", "A lounger"], ["nursing", "A nursing pillow"], ["inbed", "An in-bed sleeper or nest"]] },
    bumperKind: { label: "What is it made of?", chip: "Material", opts: [["padded", "Padded fabric"], ["mesh", "Thin mesh"]] },
    buttonBattery: { label: "Does it take a button or coin battery?", chip: "Button battery", opts: [["no", "No"], ["yes", "Yes"]] },
    magnets: { label: "Does it have magnets?", chip: "Magnets", opts: [["no", "No"], ["yes", "Yes"]] },
    drawstring: { label: "Does it have any drawstrings?", chip: "Drawstrings", opts: [["none", "No drawstrings"], ["hood", "Yes, at the hood or neck"], ["waist", "Yes, at the waist or hem"]] },
    gateKind: { label: "How does the gate attach?", chip: "Mount", opts: [["hardware", "Screwed to the wall"], ["pressure", "Pressure fit"], ["accordion", "It's an accordion-style gate"]] },
    certSticker: { label: "Is there a CPSC sticker inside the helmet?", chip: "CPSC sticker", opts: [["yes", "Yes"], ["no", "No"]] },
  };
  const NO_DATE = new Set(["clothing", "bumper", "gate", "helmet"]);
  const EXAMPLES = ["Graco SnugRide car seat", "Fisher-Price Rock 'n Play", "IKEA Malm dresser", "UPPAbaby Vista stroller"];
  const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const blank = () => ({ q: "", cat: "", catLocked: false, madeY: "", madeM: "", extras: {}, skipped: {}, editing: "" });
  let st = { ...blank(), ...(ss.get("pd-check2") || {}) };
  let lastResult = null;
  const ym = (y, m) => (y ? (m ? `${y}-${m}` : y) : "");
  function ymSelects(idBase, y, m, label) {
    const now = new Date().getFullYear();
    const years = []; for (let yy = now + (idBase === "expires" ? 12 : 0); yy >= 1990; yy--) years.push(yy);
    return `<div class="ym"><select id="${idBase}-m" aria-label="${esc(label)}: month"><option value="">Month</option>${MONTH_NAMES.map((n, i) => { const v = String(i + 1).padStart(2, "0"); return `<option value="${v}"${m === v ? " selected" : ""}>${n}</option>`; }).join("")}</select>
      <select id="${idBase}-y" aria-label="${esc(label)}: year"><option value="">Year</option>${years.map((yy) => `<option${String(yy) === y ? " selected" : ""}>${yy}</option>`).join("")}</select></div>`;
  }
  const searchForm = (value, big) => `<form class="search" id="searchForm" role="search" autocomplete="off">
      <label class="sr" for="q">Brand and product name</label>
      <input id="q" type="text" spellcheck="false" enterkeyhint="search" placeholder="${big ? "Try “Graco SnugRide car seat”" : "Brand and product name"}" value="${esc(value)}">
      <button class="btn" type="submit">Check it</button></form>`;

  function pageCheck() { if (st.q.trim()) pageResult(); else pageHome(); }
  function startCheck(q) {
    q = q.trim();
    if (!q) { $("#q").focus(); return; }
    if (q !== st.q) st = { ...blank(), q };
    ss.set("pd-check2", st);
    pageResult();
    window.scrollTo(0, 0);
  }

  function pageHome() {
    lastResult = null;
    view.innerHTML = `
      <section class="hero">
        <div class="hero-copy">
          <span class="kicker">Free safety check for hand-me-downs</span>
          <h1>Buying it used? <em>Check it first.</em></h1>
          <p class="lead">Type what it is. In a few seconds you'll know if it's been recalled, banned or past its date, and what to do about it.</p>
          ${searchForm("", true)}
          <div class="examples"><span>Popular:</span>${EXAMPLES.map((e) => `<button type="button" class="chip" data-example="${esc(e)}">${esc(e)}</button>`).join("")}</div>
          <ul class="reassure"><li>${icon("ok", 18)}Free for families</li><li>${icon("ok", 18)}No sign-up</li><li>${icon("ok", 18)}Official recall data</li></ul>
        </div>
        <div class="hero-art" aria-hidden="true">
          <div class="tagcard t1"><b>${icon("ok", 22)}No problems found</b><span>Stroller · made 2024</span></div>
          <div class="tagcard t2"><b>One thing to check first</b><span>Car seat · expiry date</span></div>
          <div class="tagcard t3"><b>${icon("stop", 22)}This one's been recalled</b><span>Baby swing · free fix available</span></div>
        </div>
      </section>
      <section class="how" aria-label="How it works">
        <div class="panel"><div class="n">1</div><h3>Tell us what it is</h3><p>The brand and the product name are enough to start.</p></div>
        <div class="panel"><div class="n">2</div><h3>Answer a question or two</h3><p>Like when it was made. Tap “I don't know” whenever you need to.</p></div>
        <div class="panel"><div class="n">3</div><h3>Get a clear answer</h3><p>Plain words, the reasons behind them, and what to do next.</p></div>
      </section>
      <section class="section">
        <h2>Four checks in one go</h2>
        <div class="covers">
          <div class="cover"><span class="bubble">${icon("tag", 22)}</span><h3>Recalls</h3><p>Matched against CPSC, NHTSA and FDA recall records.</p></div>
          <div class="cover"><span class="bubble">${icon("ban", 22)}</span><h3>Banned products</h3><p>Drop-side cribs, inclined sleepers, padded bumpers and more.</p></div>
          <div class="cover"><span class="bubble">${icon("clock", 22)}</span><h3>Expiry dates</h3><p>Car seats expire. We work it out from the label.</p></div>
          <div class="cover"><span class="bubble">${icon("shield", 22)}</span><h3>Hidden history</h3><p>A crashed car seat or helmet shouldn't be used again.</p></div>
        </div>
      </section>
      <section class="banner">
        <div><h2>Running a kids' consignment sale?</h2><p>Paste your intake list and get a pull list in minutes.</p></div>
        <a class="btn" href="#sales">See how it works for sales</a>
      </section>`;
    $("#searchForm").addEventListener("submit", (e) => { e.preventDefault(); startCheck($("#q").value); });
    $$("[data-example]").forEach((b) => b.addEventListener("click", () => startCheck(b.dataset.example)));
  }

  function pageResult() {
    view.innerHTML = `<div class="narrow result">
        ${searchForm(st.q, false)}
        <div id="verdict" aria-live="polite"><p class="loading">Checking…</p></div>
        <div id="asking"></div>
        <div id="answers" class="answers"></div>
        <div id="report" class="stack"></div>
        <div class="row"><button class="linkish" type="button" id="startOver">Check something else</button></div>
      </div>`;
    $("#searchForm").addEventListener("submit", (e) => { e.preventDefault(); startCheck($("#q").value); });
    $("#startOver").addEventListener("click", () => { st = blank(); ss.set("pd-check2", st); pageHome(); window.scrollTo(0, 0); $("#q").focus(); });
    let seq = 0;

    const keysFor = (cat) => [...(cat === "other" && !st.catLocked ? ["type"] : []), ...(NO_DATE.has(cat) ? [] : ["made"]), ...P.CATS[cat].fields.filter((k) => QUESTIONS[k])];
    function valueOf(key, item) {
      if (key === "type") return st.catLocked ? P.CATS[st.cat].name : "";
      if (key === "made") return st.madeY ? P.madeText(ym(st.madeY, st.madeM)) : "";
      const v = st.extras[key] || (item.extras && item.extras[key]) || "";
      if (!v) return "";
      const d = QUESTIONS[key];
      if (d.kind === "ym") return P.madeText(v);
      const o = (d.opts || []).find(([val]) => val === v);
      return o ? o[1] : v === d.skip ? "Not sure" : v;
    }
    const isDone = (key, item) => Boolean(valueOf(key, item)) || st.skipped[key];

    function askCard(key, keys, item) {
      const d = QUESTIONS[key], cat = item.cat;
      const pos = keys.indexOf(key) + 1;
      let body;
      if (d.kind === "type") body = `<div class="ym" style="grid-template-columns:1fr"><select id="type-sel" aria-label="Type of product">${Object.entries(P.CATS).map(([k, c]) => `<option value="${k}"${k === cat ? " selected" : ""}>${esc(c.name)}</option>`).join("")}</select></div><div class="row"><button class="btn" type="button" data-next="type">Continue</button></div>`;
      else if (d.kind === "ym") {
        const [y = "", m = ""] = key === "made" ? [st.madeY, st.madeM] : String(st.extras[key] || "").split("-");
        body = `${ymSelects(key, y, m, d.label)}<div class="row"><button class="btn" type="button" data-next="${key}">Continue</button></div>`;
      } else body = `<div class="opts">${d.opts.map(([v, l]) => `<button class="opt" type="button" data-ans="${key}" data-val="${v}">${esc(l)}</button>`).join("")}</div>`;
      const hint = d.hint || (key === "made" ? "Look on " + P.CATS[cat].label.replace(/\s*\(.*\)$/, "") + ". The year alone is fine." : "");
      return `<div class="askcard enter"><span class="count">Question ${pos} of ${keys.length}</span><h3>${esc(d.label)}</h3>${hint ? `<p class="muted">${esc(hint)}</p>` : ""}${body}
        ${d.kind === "type" ? "" : `<div class="row"><button class="linkish" type="button" data-skip="${key}">${esc(d.skipWord || "I don't know")}</button></div>`}</div>`;
    }

    async function update() {
      ss.set("pd-check2", st);
      const mine = ++seq;
      let r;
      try { r = await api.check({ q: st.q, cat: st.catLocked ? st.cat : undefined, made: ym(st.madeY, st.madeM), extras: st.extras }, false); }
      catch (e) { if (mine === seq && $("#verdict")) { $("#verdict").innerHTML = errorBox(e); $("#asking").innerHTML = $("#answers").innerHTML = $("#report").innerHTML = ""; } return; }
      if (mine !== seq || !$("#verdict")) return;
      const res = lastResult = r.result, item = res.item;
      const keys = keysFor(item.cat);
      const pending = keys.filter((k) => !isDone(k, item));
      const current = st.editing && keys.includes(st.editing) ? st.editing : (res.verdict !== "stop" ? pending[0] : "");
      const asking = res.verdict !== "stop" && pending.length > 0;

      if (asking) {
        const recall = res.report.find((x) => x.area === "recall");
        const soFar = recall && (recall.status === "ok" || recall.status === "partial") ? "No recall match so far. " : "";
        $("#verdict").innerHTML = verdictHtml(res, { ask: { headline: pending.length === 1 ? "One quick question" : `${pending.length} quick questions`, summary: `${soFar}A little more detail and you'll have your answer.` } });
      } else {
        // A flagged item needs passing on as a warning more than it needs watching.
        const actions = res.verdict === "stop"
          ? `<button class="btn" type="button" id="shareCheck">Share this result</button><button class="btn quiet" type="button" id="saveGear">Save to My gear</button>`
          : `<button class="btn" type="button" id="saveGear">Get recall alerts for this</button><button class="btn quiet" type="button" id="shareCheck">Share</button>`;
        $("#verdict").innerHTML = `<div class="enter">${verdictHtml(res, { actions })}</div>`;
        $("#saveGear").addEventListener("click", () => saveToGear(lastResult.item));
        $("#shareCheck").addEventListener("click", () => shareCheck(lastResult.item));
      }
      $("#asking").innerHTML = current ? askCard(current, keys, item) : "";
      const chips = [`<button type="button" class="answer" data-edit="type"><b>${esc(P.CATS[item.cat].name)}</b><small>Change</small></button>`,
        ...keys.filter((k) => k !== "type" && k !== current && isDone(k, item)).map((k) => `<button type="button" class="answer" data-edit="${k}">${esc(QUESTIONS[k].chip)}: <b>${esc(valueOf(k, item) || "Skipped")}</b><small>Change</small></button>`),
        ...(!asking && !current && pending.length ? [`<button type="button" class="answer" data-edit="${pending[0]}"><b>Add a detail</b><small>${pending.length} left</small></button>`] : [])];
      $("#answers").innerHTML = current === "type" ? "" : chips.join("");
      $("#report").innerHTML = asking ? (pending.length > 1 ? `<div class="row"><button class="linkish" type="button" id="skipAll">Skip the questions and show what you have</button></div>` : "") : reportHtml(res);
      const sa = $("#skipAll"); if (sa) sa.addEventListener("click", () => { for (const k of pending) skip(k); st.editing = ""; update(); });
    }
    function skip(key) {
      const d = QUESTIONS[key];
      if (d.skip) st.extras[key] = d.skip; else st.skipped[key] = true;
      if (key === "made") { st.madeY = ""; st.madeM = ""; }
    }
    view.querySelector(".result").addEventListener("click", (e) => {
      const ans = e.target.closest("[data-ans]"), sk = e.target.closest("[data-skip]"), next = e.target.closest("[data-next]"), edit = e.target.closest("[data-edit]");
      if (ans) { st.extras[ans.dataset.ans] = ans.dataset.val; delete st.skipped[ans.dataset.ans]; st.editing = ""; return update(); }
      if (sk) { skip(sk.dataset.skip); st.editing = ""; return update(); }
      if (next) {
        const key = next.dataset.next;
        if (key === "type") { st.cat = $("#type-sel").value; st.catLocked = true; st.extras = {}; st.skipped = {}; st.editing = ""; return update(); }
        const y = $(`#${key}-y`).value, m = $(`#${key}-m`).value;
        if (!y) { toast("Pick the year, or tap “" + (QUESTIONS[key].skipWord || "I don't know") + "”"); return; }
        if (key === "made") { st.madeY = y; st.madeM = m; } else st.extras[key] = ym(y, m);
        delete st.skipped[key]; st.editing = ""; return update();
      }
      if (edit) {
        const key = edit.dataset.edit;
        if (key !== "type" && key !== "made") delete st.extras[key];
        delete st.skipped[key]; st.editing = key; return update();
      }
    });
    update();
  }
  async function saveToGear(item) {
    if (!me.user) { ss.set("pd-pending", item); ss.set("pd-next", "#gear"); location.hash = "#signin"; return; }
    modal("Get recall alerts for this", `
      <form id="gearForm" class="stack">
        <p class="muted">We'll keep an eye on it and ${api.mode === "demo" ? "alert you if it's recalled. In the demo, press “Simulate a new recall” to see how" : "email you if it's ever recalled"}.</p>
        <div class="field"><label for="g-nick">Give it a name (optional)</label><input id="g-nick" class="plain" type="text" placeholder="Grey car seat from Sam" maxlength="80"></div>
        <div class="row"><button class="btn" type="submit">Save to My gear</button></div>
      </form>`, (body, close) => {
      $("#gearForm", body).addEventListener("submit", async (e) => {
        e.preventDefault();
        try { await api.addGear({ item, nickname: $("#g-nick", body).value }); close(); toast("Saved. We'll watch it for recalls."); await refreshMe(); }
        catch (err) { toast(err.message); }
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
      view.innerHTML = `<div class="page-head"><span class="eyebrow">Shared safety check</span><h1>${esc(P.describe(r.result.item))}</h1>
          <p>Someone ran this check on ${esc(fmtDay(r.createdAt))} and shared it with you. Passdown has just re-run it against the latest recalls.</p></div>
        <div style="max-width:760px" class="stack">
          ${changed ? `<div class="notice stop"><b>The result has changed since this was shared.</b> Then: ${esc(P.VERDICTS[r.original.verdict].short)}. Now: ${esc(P.VERDICTS[r.result.verdict].short)}.</div>` : ""}
          ${verdictHtml(r.result, { eyebrow: "Re-checked " + fmtDay(new Date().toISOString()) })}
          <div class="notice"><b>Before you hand over money,</b> ask for a photo of the label and compare the brand, model number and date with what's shown here.</div>
          ${reportHtml(r.result, { copy: false })}
          <div class="row"><a class="btn ghost" href="#check">Check another item</a></div></div>`;
    } catch (e) { view.innerHTML = `<div class="panel empty"><h3>Couldn't open this check</h3><p>${esc(e.message)}</p><a class="btn" href="#check">Run your own check</a></div>`; }
  }

  // ---------- SIGN IN ----------
  function pageSignin(expired) {
    const next = ss.get("pd-next") || "#gear";
    view.innerHTML = `<div style="max-width:460px;margin:0 auto" class="stack">
      <div class="page-head" style="margin:0"><h1>Sign in</h1><p>We'll email you a one-time link, so there's no password to remember. You only need an account to watch gear for recalls or to run a sale.</p></div>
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
  async function pageVerify(token) {
    view.innerHTML = `<p class="loading">Signing you in…</p>`;
    try {
      const r = await api.verifyLogin(token);
      await refreshMe(); ss.set("pd-next", null);
      location.hash = r.next || "#gear";
    } catch { location.hash = "#signin-expired"; }
  }
  function needSignIn(next, title, body) {
    ss.set("pd-next", next);
    view.innerHTML = `<div class="panel empty" style="max-width:640px;margin:0 auto"><h3>${esc(title)}</h3><p>${body}</p><div class="row" style="justify-content:center"><a class="btn" href="#signin">Sign in</a><a class="btn ghost" href="#check">Check an item first</a></div></div>`;
  }

  // ---------- MY GEAR ----------
  async function pageGear() {
    if (!me.user) return needSignIn("#gear", "Get an alert if your gear is recalled", "Save the car seat, crib and stroller you own, and the ones you've sold or passed on. Passdown re-checks them every time new recalls are published.");
    const pending = ss.get("pd-pending");
    if (pending) { ss.set("pd-pending", null); try { await api.addGear({ item: pending }); toast("Saved to My gear"); } catch (e) { toast(e.message); } }
    view.innerHTML = `<p class="loading">Loading your gear…</p>`;
    try {
      const [{ gear }, { alerts }] = await Promise.all([api.gear(), api.alerts()]);
      const gearAlerts = alerts.filter((a) => a.gear);
      const unread = gearAlerts.filter((a) => !a.read);
      const attention = gear.filter((g) => g.result.verdict !== "clear").length;
      view.innerHTML = `
        <div class="spread" style="margin-bottom:20px"><div class="page-head" style="margin:0"><h1>My gear</h1>
          <p>${gear.length ? `${plural(gear.length, "item")} watched. ${attention ? `${attention} need${attention === 1 ? "s" : ""} attention.` : "Nothing needs attention."}` : "Save what you own and Passdown re-checks it whenever new recalls are published."}</p></div>
          <a class="btn" href="#check">Check and add an item</a></div>
        ${gearAlerts.length ? `<section class="stack" style="margin-bottom:26px"><div class="spread"><h2>Recall alerts</h2>${unread.length ? `<button class="btn sm quiet" type="button" id="readAll">Mark all read</button>` : ""}</div>
          <div class="alert-list">${gearAlerts.slice(0, 12).map(alertHtml).join("")}</div></section>` : ""}
        ${gear.length ? `<div class="gear-grid">${gear.map(gearCard).join("")}</div>` :
          `<div class="panel empty"><h3>Nothing saved yet</h3><p>Check an item, then choose “Watch for recalls”. Add gear you've sold or passed on too, so you can warn the new owner.</p><a class="btn" href="#check">Check an item</a></div>`}`;
      const ra = $("#readAll"); if (ra) ra.addEventListener("click", async () => { await api.readAlerts(unread.map((a) => a.id)); await refreshMe(); pageGear(); });
      $$("[data-gear-del]").forEach((b) => b.addEventListener("click", async () => { await api.deleteGear(b.dataset.gearDel); toast("Removed"); await refreshMe(); pageGear(); }));
      $$("[data-gear-open]").forEach((b) => b.addEventListener("click", () => { const g = gear.find((x) => String(x.id) === b.dataset.gearOpen); showDetails(g.item, g.nickname || P.describe(g.item)); }));
      $$("[data-alert-read]").forEach((b) => b.addEventListener("click", async () => { await api.readAlerts([Number(b.dataset.alertRead)]); await refreshMe(); pageGear(); }));
    } catch (e) { view.innerHTML = errorBox(e); }
  }
  function gearCard(g) {
    const v = g.result.verdict;
    return `<article class="gcard v-${v}">
      <div class="spread"><span class="pill ${VERDICT_CLASS[v]}">${esc(P.VERDICTS[v].short)}</span>${g.alerts ? `<span class="badge">${plural(g.alerts, "new alert")}</span>` : ""}</div>
      <div><h3>${esc(g.nickname || P.describe(g.item))}</h3><div class="sub">${esc(g.nickname ? P.describe(g.item) + " · " : "")}${esc(P.CATS[g.item.cat].name)}${g.item.made ? " · made " + esc(P.madeText(g.item.made)) : ""}</div></div>
      <p>${esc(g.result.summary)}</p>
      <div class="row"><button class="btn sm quiet" type="button" data-gear-open="${g.id}">See the full check</button><button class="btn sm danger" type="button" data-gear-del="${g.id}" aria-label="Remove ${esc(P.describe(g.item))}">Remove</button></div>
    </article>`;
  }
  function alertHtml(a) {
    const what = a.gear ? (a.gear.nickname || P.describe(a.gear.item)) : `${P.describe(a.eventItem.item)}${a.eventItem.tag ? " (tag " + a.eventItem.tag + ")" : ""}`;
    const u = P.safeUrl(a.recall.url);
    return `<div class="alert ${a.read ? "read" : ""}"><span class="pill l-stop">Recall alert</span>
      <div class="stack-s"><b>${esc(what)}</b><span>${esc(a.recall.title)}</span><span class="small">${esc(a.recall.hazard || "")}</span>
        ${a.eventItem ? `<span class="small">${esc(a.eventItem.eventName || "")}${a.eventItem.consignor ? " · consignor " + esc(a.eventItem.consignor) : ""}</span>` : ""}
        <span class="row">${u ? `<a href="${esc(u)}" target="_blank" rel="noopener">Official notice ↗</a>` : ""}<span class="small">${esc(fmtDay(a.createdAt))}</span></span></div>
      ${a.read ? "" : `<button class="btn sm quiet" type="button" data-alert-read="${a.id}">Mark read</button>`}</div>`;
  }

  // ---------- SALES ----------
  async function pageSales() {
    if (!me.user) {
      ss.set("pd-next", "#sales");
      view.innerHTML = `
        <section class="hero">
          <div class="hero-copy">
            <span class="kicker">For consignment sales, thrift and resale stores</span>
            <h1>Know what to pull <em>before the doors open.</em></h1>
            <p class="lead">Paste your intake list. Passdown tells you which items can't be sold and why, writes the notes to consignors, and keeps watching what you sold.</p>
            <div class="row"><a class="btn" href="#signin">Start free with 150 items</a><a class="btn quiet" href="#pricing">See pricing</a></div>
            <ul class="reassure"><li>${icon("ok", 18)}No card needed</li><li>${icon("ok", 18)}Works with your tagging software</li></ul>
          </div>
          <div class="hero-art" aria-hidden="true">
            <div class="tagcard t1"><b>${icon("stop", 22)}9 items pulled</b><span>6 recalled · 2 banned · 1 expired</span></div>
            <div class="tagcard t2"><b>3 for you to decide</b><span>A quick look at the label settles it</span></div>
            <div class="tagcard t3"><b>${icon("ok", 22)}438 OK to sell</b><span>And watched for recalls after the sale</span></div>
          </div>
        </section>
        <section class="how" aria-label="How it works">
          <div class="panel"><div class="n">1</div><h3>Paste your list</h3><p>Export it from your tagging software, or paste it from a spreadsheet.</p></div>
          <div class="panel"><div class="n">2</div><h3>Pull what's flagged</h3><p>Recalled, banned and expired items are pulled for you, each with its reason.</p></div>
          <div class="panel"><div class="n">3</div><h3>Stay covered</h3><p>If something you sold is recalled later, you get an alert naming the item and the consignor.</p></div>
        </section>`;
      return;
    }
    view.innerHTML = `<p class="loading">Loading your sales…</p>`;
    try {
      const { events } = await api.events();
      const org = me.org, plan = D.PLANS[org.plan];
      const used = org.plan === "free" ? org.usage.itemsTotal : org.plan === "store" ? org.usage.itemsThisMonth : null;
      const cap = org.plan === "free" ? plan.itemsTotal : org.plan === "store" ? plan.itemsPerMonth : null;
      const alerts = (await api.alerts()).alerts.filter((a) => a.eventItem && !a.read);
      view.innerHTML = `
        <div class="spread" style="margin-bottom:20px"><div><span class="eyebrow">Your organization</span><h1>${esc(org.name)}</h1></div>
          <button class="btn sm quiet" type="button" id="renameOrg">Rename</button></div>
        ${alerts.length ? `<section class="stack" style="margin-bottom:22px"><div class="spread"><h2>New recalls on items you sold</h2><button class="btn sm quiet" type="button" id="readEvAlerts">Mark all read</button></div><div class="alert-list">${alerts.slice(0, 10).map(alertHtml).join("")}</div></section>` : ""}
        <div class="ev-layout">
          <section class="stack">
            <h2>Events</h2>
            ${events.length ? `<div class="ev-list">${events.map((e) => `<a class="ev" href="#event-${e.id}"><div><h3>${esc(e.name)}</h3><span class="small">${e.startsOn ? esc(fmtDay(e.startsOn)) + (e.endsOn ? " – " + esc(fmtDay(e.endsOn)) : "") + " · " : ""}${plural(e.counts.total, "item")}</span></div>
              <div class="nums"><span>${icon("stop", 16)}<strong>${num(e.counts.pulled)}</strong>pulled</span><span>${icon("check", 16)}<strong>${num(e.counts.decide)}</strong>to decide</span><span>${icon("ok", 16)}<strong>${num(e.counts.selling)}</strong>OK</span></div></a>`).join("")}</div>`
              : `<div class="panel empty"><h3>Create your first event</h3><p>An event is one sale, or one month of intake for a store. You'll add items to it next.</p></div>`}
          </section>
          <aside class="stack">
            <form class="panel stack" id="newEvent"><h3>New event</h3>
              <div class="field"><label for="ev-name">Name</label><input id="ev-name" class="plain" type="text" required maxlength="100" placeholder="Spring Kids Consignment Sale"></div>
              <div class="row2"><div class="field"><label for="ev-start">Starts</label><input id="ev-start" type="date"></div><div class="field"><label for="ev-end">Ends</label><input id="ev-end" type="date"></div></div>
              <button class="btn" type="submit">Create event</button><div id="evMsg"></div></form>
            <div class="panel stack-s"><div class="spread"><h3>${esc(plan.name)} plan</h3><a href="#pricing" class="small">Change plan</a></div>
              ${cap ? `<div class="usage"><span class="small">${num(used)} of ${num(cap)} items used${org.plan === "store" ? " this month" : ""}</span><div class="meter"><span style="width:${Math.min(100, (used / cap) * 100)}%"></span></div></div>` : ""}
              ${org.plan === "event" ? `<p class="small">${plural(org.eventCredits, "unused Event Pass", "unused Event Passes")}.</p>` : ""}
              ${org.planRenewsAt ? `<p class="small">Renews ${esc(fmtDay(org.planRenewsAt))}</p>` : ""}
            </div>
          </aside></div>`;
      $("#renameOrg").addEventListener("click", () => modal("Rename organization", `<form id="ro" class="stack"><div class="field"><label for="ro-n">Name</label><input id="ro-n" class="plain" type="text" maxlength="80" value="${esc(org.name)}"></div><button class="btn" type="submit">Save</button></form>`, (b, close) => {
        $("#ro", b).addEventListener("submit", async (e) => { e.preventDefault(); await api.updateOrg({ name: $("#ro-n", b).value }); close(); await refreshMe(); pageSales(); });
      }));
      const rea = $("#readEvAlerts"); if (rea) rea.addEventListener("click", async () => { await api.readAlerts(alerts.map((a) => a.id)); await refreshMe(); pageSales(); });
      $$("[data-alert-read]").forEach((b) => b.addEventListener("click", async () => { await api.readAlerts([Number(b.dataset.alertRead)]); await refreshMe(); pageSales(); }));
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
    "A-102,Jones,car seat,Chicco,KeyFit 30,2026-02,2033-02",
    "A-103,Jones,swing,4moms,mamaRoo 4,2019-06,",
    "B-201,Lee,sleeper,Fisher-Price,Rock 'n Play Sleeper,2016-10,",
    "B-202,Lee,lounger,Boppy,Newborn Lounger,2020-04,",
    "B-203,Lee,crib,Babyletto,Hudson 3-in-1 crib,2026-01,",
    "C-301,Patel,crib,Stork Craft,Drop-side crib,2008-05,",
    "C-302,Patel,dresser,IKEA,MALM 3-drawer chest,2015-02,",
    "C-303,Patel,stroller,UPPAbaby,Cruz V2,2026-03,",
    "D-401,Garcia,high chair,Graco,Blossom 6-in-1,2026-04,",
    "D-402,Garcia,toy,Melissa & Doug,Wooden stacking blocks,2007,",
    "D-403,Garcia,sterilizer,Baby Brezza,Superfast sterilizer dryer,2025-03,",
    "E-501,Okafor,bumper,Pottery Barn Kids,Padded crib bumper,2018,",
    "E-502,Okafor,stroller,Maclaren,Volo stroller,2008,",
    "E-503,Okafor,hoodie,Old Navy,Drawstring hoodie size 6,2022,",
  ].join("\n");
  const evState = { filter: "all", q: "", consignor: "", limit: 200, allCons: false };
  const STATE_OF = (i) => (i.status === "pulled" ? "pulled" : i.status === "intake" ? "decide" : "selling");

  function importPanel(big) {
    return `<form class="${big ? "dropzone" : "stack"}" id="importForm">
      <div class="spread"><h3>${big ? "Add your intake list" : "Add more items"}</h3><button class="btn sm ghost" type="button" id="loadSample">Use sample list</button></div>
      <div class="field"><label for="csv">Paste it here</label><textarea id="csv" rows="${big ? 9 : 6}" spellcheck="false" placeholder="tag, consignor, category, brand, model, made&#10;A-101, Jones, car seat, Graco, SnugRide 35, 2019-03"></textarea>
        <span class="hint">One item per line, straight from a spreadsheet or your tagging software's export. With a header row, the columns can be in any order.</span></div>
      <div class="field"><label for="file">Or choose a CSV file</label><input id="file" type="file" accept=".csv,.txt,.tsv,text/csv,text/plain"></div>
      <div class="row"><button class="btn" type="submit">Screen these items</button></div><div id="impMsg"></div></form>`;
  }

  async function pageEvent(id) {
    if (!me.user) return needSignIn("#sales", "Sign in to open this event", "Events belong to your organization.");
    view.innerHTML = `<p class="loading">Loading the event…</p>`;
    let ev;
    try { ev = (await api.event(id)).event; } catch (e) { view.innerHTML = `<div class="panel empty"><h3>Couldn't open this event</h3><p>${esc(e.message)}</p><a class="btn" href="#sales">Back to events</a></div>`; return; }
    const myPlan = D.PLANS[me.org.plan] || D.PLANS.free;
    const subscribed = me.org.plan === "season" || me.org.plan === "store";
    const capRaw = subscribed ? Math.max(ev.itemLimit || 0, myPlan.itemsPerEvent) : (ev.itemLimit || myPlan.itemsPerEvent);
    const cap = Number.isFinite(capRaw) ? capRaw : 0;
    const head = `<a href="#sales" class="small">← All events</a>
      <div style="margin:8px 0 16px"><h1>${esc(ev.name)}</h1><p class="muted">${ev.startsOn ? esc(fmtDay(ev.startsOn)) + (ev.endsOn ? " – " + esc(fmtDay(ev.endsOn)) : "") + " · " : ""}${plural(ev.items.length, "item")}${cap ? ` · room for ${num(cap)} on your plan` : ""}</p></div>`;
    const cov = api.meta.recalls.coverage;
    const covNote = cov && !cov.cpscFull ? `<div class="notice" style="margin-bottom:16px"><b>Recall records here start in ${esc(P.monthYear(cov.from))}</b>, plus the best-known older recalls${api.mode === "demo" ? " (demo data)" : ""}. Bans and expiry rules are checked for every item, whatever its age.</div>` : "";

    if (!ev.items.length) {
      view.innerHTML = `${head}<div style="max-width:720px" class="stack">${importPanel(true)}<div class="row"><button class="btn danger sm" type="button" id="delEvent">Delete this event</button></div></div>`;
      wireImport(); wireDelete();
      return;
    }
    draw();

    function draw() {
      const s = D.eventStats(ev.items);
      const c = s.counts;
      const consignors = [...new Set(ev.items.map((i) => i.consignor).filter(Boolean))].sort();
      const maxWhy = Math.max(1, ...s.why.map((w) => w.count));
      const consShown = evState.allCons ? s.consignors : s.consignors.slice(0, 6);
      const flagged = ev.items.filter((i) => i.verdict === "stop").length;
      view.innerHTML = `${head}${covNote}
        <p class="headline">${c.pulled ? `${num(c.pulled)} of ${plural(c.total, "item")} pulled from the sale.` : `Nothing pulled out of ${plural(c.total, "item")}.`} ${c.decide ? `${num(c.decide)} need${c.decide === 1 ? "s" : ""} a quick look from you.` : "Nothing is waiting on you."}</p>
        <div class="tally" id="tally" style="margin:14px 0 16px">${[["all", "All items", c.total, ""], ["pulled", "Pulled", c.pulled, "stop"], ["decide", "For you to decide", c.decide, "check"], ["selling", "OK to sell", c.selling, "ok"]]
          .map(([k, l, n, ic]) => `<button type="button" data-filter="${k}" aria-pressed="${evState.filter === k}"><strong>${num(n)}</strong><span>${ic ? icon(ic, 16) : ""}${l}</span></button>`).join("")}</div>
        <div class="insights" style="margin-bottom:18px">
          <div class="panel"><h3>Why ${plural(flagged, "item")} can't be sold</h3>
            ${s.why.length ? `<div class="whylist">${s.why.map((w) => `<div class="whyrow" title="${esc(w.label)}: ${w.count} of ${flagged}"><span>${esc(w.label)}</span><b>${num(w.count)}</b><div class="bar"><span style="width:${(w.count / maxWhy) * 100}%"></span></div></div>`).join("")}</div>` : `<p class="muted">No recalled, banned or expired items found.</p>`}
          </div>
          <div class="panel"><h3>By consignor</h3>
            <div class="legend"><span><i class="sw k-pulled"></i>Pulled</span><span><i class="sw k-decide"></i>To decide</span><span><i class="sw k-selling"></i>OK to sell</span></div>
            <div class="cons">${consShown.map((r) => `<div class="consrow" title="${esc(r.consignor)}: ${r.pulled} pulled, ${r.decide} to decide, ${r.selling} OK to sell">
              <span class="name">${esc(r.consignor)}</span>
              <span class="seg3" role="img" aria-label="${r.pulled} pulled, ${r.decide} to decide, ${r.selling} OK to sell">${["pulled", "decide", "selling"].map((k) => (r[k] ? `<span class="k-${k}" style="flex:${r[k]}"></span>` : "")).join("")}</span>
              <span class="fig">${[r.pulled ? r.pulled + " pulled" : "", r.decide ? r.decide + " to decide" : "", r.selling ? r.selling + " OK" : ""].filter(Boolean).join(" · ")}</span></div>`).join("")}</div>
            ${s.consignors.length > 6 ? `<p style="margin-top:10px"><button class="linkish" type="button" id="moreCons">${evState.allCons ? "Show fewer" : `Show all ${s.consignors.length} consignors`}</button></p>` : ""}
          </div>
        </div>
        <div class="row" style="margin-bottom:16px">
          <button class="btn" type="button" id="pullList">Pull list for floor staff</button>
          <button class="btn quiet" type="button" id="notices">Notes to consignors</button>
          <button class="btn quiet" type="button" id="recheck">Re-check for new recalls</button>
          <button class="btn quiet" type="button" id="export">Export</button>
        </div>
        <section class="panel flush">
          <div class="filters">
            <input type="search" id="q" placeholder="Search brand, product or tag" value="${esc(evState.q)}" aria-label="Search items">
            <select id="cons" aria-label="Consignor"><option value="">All consignors</option>${consignors.map((x) => `<option${evState.consignor === x ? " selected" : ""}>${esc(x)}</option>`).join("")}</select>
            <span class="small" id="shown"></span>
          </div>
          <div class="tablewrap"><table class="ev-table"><thead><tr><th>Result</th><th>Tag</th><th>Item</th><th>Why</th><th>Your call</th></tr></thead><tbody id="rows"></tbody></table></div>
          <div id="more" style="padding:12px" hidden><button class="btn sm quiet" type="button">Show more</button></div>
        </section>
        <details class="more" style="margin-top:16px"><summary>Add more items</summary><div class="mbody">${importPanel(false)}</div></details>
        <div class="row" style="margin-top:16px"><button class="btn danger sm" type="button" id="delEvent">Delete this event</button></div>`;
      drawRows();
      $("#more button").addEventListener("click", () => { evState.limit += 200; drawRows(); });
      $("#tally").addEventListener("click", (e) => { const b = e.target.closest("[data-filter]"); if (!b) return; evState.filter = b.dataset.filter; $$("#tally button").forEach((x) => x.setAttribute("aria-pressed", x === b)); drawRows(); });
      $("#q").addEventListener("input", (e) => { evState.q = e.target.value; drawRows(); });
      $("#cons").addEventListener("change", (e) => { evState.consignor = e.target.value; drawRows(); });
      const mc = $("#moreCons"); if (mc) mc.addEventListener("click", () => { evState.allCons = !evState.allCons; draw(); });
      $("#rows").addEventListener("click", async (e) => {
        const open = e.target.closest("[data-open]"), dec = e.target.closest("[data-decide]");
        if (open) { const it = ev.items.find((x) => String(x.id) === open.dataset.open); showDetails(it.item, (it.tag ? it.tag + " · " : "") + P.describe(it.item)); }
        if (dec) {
          const it = ev.items.find((x) => String(x.id) === dec.dataset.id);
          try {
            const r = await api.updateItem(ev.id, it.id, { status: dec.dataset.decide });
            Object.assign(it, r.item);
            toast(dec.dataset.decide === "pulled" ? "Pulled from the sale" : it.verdict === "stop" ? "Marked OK to sell. Make sure the notice doesn't cover it." : "Marked OK to sell");
            draw();
          } catch (err) { toast(err.message); }
        }
      });
      wireImport(); wireDelete();
      $("#pullList").addEventListener("click", () => {
        const text = D.pullList(ev.name, ev.items);
        modal("Pull list", `<p class="muted">Hand this to whoever is working the floor. Items are grouped by consignor.</p><pre class="plain" id="pullText">${esc(text)}</pre><div class="row"><button class="btn" type="button" data-copy="pullText">Copy pull list</button></div>`);
      });
      $("#notices").addEventListener("click", async () => {
        const { notices } = await api.notices(ev.id);
        modal("Notes to consignors", notices.length ? `<p class="muted">One note for each consignor with pulled items. Copy it into an email or text.</p>${notices.map((n, k) => `<div class="panel copybox"><div class="spread"><h3>${esc(n.consignor || "No consignor recorded")}</h3><span class="pill l-stop">${n.count} pulled</span></div><textarea id="notice-${k}" rows="8" readonly>${esc(n.text)}</textarea><button class="btn sm" type="button" data-copy="notice-${k}">Copy note</button></div>`).join("")}`
          : `<div class="empty"><h3>No pulled items</h3><p>Notes appear here when items are pulled.</p></div>`);
      });
      $("#recheck").addEventListener("click", async () => {
        const r = await api.recheck(ev.id);
        ev = r.event; draw();
        modal("Re-check complete", r.changed.length
          ? `<p>${r.changed.length} of ${plural(r.checked, "item")} changed.</p><ul class="checklist">${r.changed.map((x) => { const it = ev.items.find((i) => i.id === x.id); return `<li><b>${esc(it ? P.describe(it.item) : "Item")}</b>: ${esc(P.VERDICTS[x.from].short)} → ${esc(P.VERDICTS[x.to].short)}${x.newRecalls.length ? ". New recall: " + esc(x.newRecalls.map((n) => n && n.title).join("; ")) : ""}</li>`; }).join("")}</ul>`
          : `<p>All ${plural(r.checked, "item")} re-checked against ${num(api.meta.recalls.count)} recall records. Nothing changed.</p>`);
      });
      $("#export").addEventListener("click", async () => {
        const r = await api.exportCSV(ev.id);
        if (r.url) { location.href = r.url; return; }
        modal("Export", `<p class="muted">Copy this and paste it into a spreadsheet. (File downloads aren't available in the demo.)</p><textarea id="csvOut" rows="12" readonly>${esc(r.text)}</textarea><button class="btn" type="button" data-copy="csvOut">Copy</button>`);
      });
    }
    function drawRows() {
      const q = evState.q.toLowerCase();
      const list = ev.items.filter((i) => (evState.filter === "all" || STATE_OF(i) === evState.filter)
        && (!evState.consignor || i.consignor === evState.consignor)
        && (!q || `${i.item.brand} ${i.item.model} ${i.tag || ""}`.toLowerCase().includes(q)));
      const shown = list.slice(0, evState.limit);
      $("#shown").textContent = `${num(list.length)} shown`;
      $("#rows").innerHTML = shown.map((i) => {
        const reasons = (i.screening.reasons || []).filter((r) => r.level === i.verdict).slice(0, 3);
        const state = STATE_OF(i);
        return `<tr><td><span class="pill ${VERDICT_CLASS[i.verdict]}">${esc(P.VERDICTS[i.verdict].short)}</span></td>
          <td class="tagcell">${esc(i.tag || "")}<small>${esc(i.consignor || "")}</small></td>
          <td class="item"><button class="linkish" type="button" data-open="${i.id}">${esc(P.describe(i.item))}</button><small>${esc(P.CATS[i.item.cat].name)}${i.item.made ? " · made " + esc(P.madeText(i.item.made)) : ""}</small></td>
          <td class="why">${reasons.length ? `<ul>${reasons.map((r) => `<li>${esc(r.title)}</li>`).join("")}</ul>` : `<span class="small">No recall match or rule problem</span>`}</td>
          <td class="call"><div class="decide" role="group" aria-label="Decision for ${esc(P.describe(i.item))}"><button type="button" class="d-sell" data-decide="cleared" data-id="${i.id}" aria-pressed="${state === "selling"}">Sell</button><button type="button" class="d-pull" data-decide="pulled" data-id="${i.id}" aria-pressed="${state === "pulled"}">Pull</button></div></td></tr>`;
      }).join("") || `<tr><td colspan="5"><div class="empty"><h3>No items match</h3><p>Clear the search or pick another group.</p></div></td></tr>`;
      $("#more").hidden = list.length <= shown.length;
    }
    function wireImport() {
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
          toast(`Screened ${plural(r.added, "item")}`);
          if (r.limited || r.errors.length) $("#impMsg").innerHTML = (r.limited ? `<div class="notice check">${esc(r.limited.reason)} ${plural(r.limited.skipped, "item")} not added. <a href="#pricing">See plans</a></div>` : "") + (r.errors.length ? `<div class="notice check">${plural(r.errors.length, "row")} skipped: ${esc(r.errors.slice(0, 3).map((x) => "row " + x.row + ": " + x.error).join("; "))}</div>` : "");
        } catch (err) { $("#impMsg").innerHTML = errorBox(err); btn.disabled = false; btn.textContent = "Screen these items"; }
      });
    }
    function wireDelete() {
      $("#delEvent").addEventListener("click", () => modal("Delete this event?", `<p>This removes <b>${esc(ev.name)}</b> and its ${plural(ev.items.length, "screened item")}. It can't be undone.</p><div class="row"><button class="btn danger" type="button" id="confirmDel">Delete event</button><button class="btn quiet" type="button" id="cancelDel">Keep it</button></div>`, (b, close) => {
        $("#cancelDel", b).addEventListener("click", close);
        $("#confirmDel", b).addEventListener("click", async () => { await api.deleteEvent(ev.id); close(); await refreshMe(); location.hash = "#sales"; });
      }));
    }
  }

  // ---------- PRICING ----------
  function pagePricing() {
    const plans = api.meta.plans;
    const cur = me.org && me.org.plan;
    view.innerHTML = `
      <div class="page-head"><h1>Free for families. Simple for sales.</h1><p>Checking an item, sharing a check and watching your own gear are free, always. Sales and stores that screen intake pay per event or by subscription.</p></div>
      <div class="plans">${plans.map((p) => `<article class="plan ${p.id === "event" ? "featured" : ""}">${p.id === "event" ? `<span class="ribbon">Most sales start here</span>` : ""}
        <div><h3>${esc(p.name)}</h3><p class="small">${esc(p.blurb)}</p></div>
        <div class="price">${esc(D.money(p.price))}${p.interval ? ` <small>${p.interval === "one-time" ? "per event" : "/ " + p.interval}</small>` : ""}</div>
        <ul>${p.features.map((f) => `<li>${esc(f)}</li>`).join("")}</ul>
        ${cur === p.id && p.id !== "event" ? `<span class="current">Your plan</span>` : p.price ? `<button class="btn" type="button" data-buy="${p.id}">${p.id === "event" ? (cur === "event" ? "Buy another pass" : "Buy an Event Pass") : "Choose " + esc(p.name)}</button>` : `<a class="btn ghost" href="${me.user ? "#sales" : "#signin"}">${me.user ? "Go to your events" : "Start free"}</a>`}
      </article>`).join("")}</div>
      <div class="stack" style="margin-top:34px"><h2>Questions</h2><div class="faq">
        <details><summary>Do parents ever pay?</summary><p>No. Checks, share links and recall alerts for your own gear are free. Sales and stores pay because Passdown saves them hours at intake.</p></details>
        <details><summary>I've already started on the free plan. Do I lose my work if I upgrade?</summary><p>No. Buying an Event Pass upgrades the event you've started, and a subscription lifts the limit on every event.</p></details>
        <details><summary>Where does the recall data come from?</summary><p>U.S. Consumer Product Safety Commission recalls, NHTSA car seat recalls and FDA reports for children's products, plus Passdown's own rules for federal bans and safety standards. Every result says how far back its records go.</p></details>
        <details><summary>Does “No problems found” mean an item is certified safe?</summary><p>No. Passdown is a screening aid. Recalls are listed by model number and date range, so always compare the label with the official notice. Passdown shows what it matched and links to the notice.</p></details>
        <details><summary>We already use tagging software. Do we have to re-enter items?</summary><p>No. Export your intake as a spreadsheet and paste or upload it. Passdown reads common column names like brand, model, consignor and tag.</p></details>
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
      <div class="panel stack-s"><h3>Organization</h3><p>${esc(org.name)} · ${esc(org.planName)} plan${org.planRenewsAt ? " · renews " + esc(fmtDay(org.planRenewsAt)) : ""}</p><div class="row"><a class="btn sm quiet" href="#sales">Events</a><a class="btn sm quiet" href="#pricing">Change plan</a>${org.canManageBilling ? `<button class="btn sm quiet" type="button" id="billing">Billing, invoices and cancelling</button>` : ""}</div></div>
      <div class="row"><button class="btn quiet" type="button" id="signout">Sign out</button></div></div>`;
    $("#acctForm").addEventListener("submit", async (e) => { e.preventDefault(); await api.updateMe({ name: $("#a-name").value, alertsEmail: $("#a-alerts").checked }); await refreshMe(); toast("Saved"); });
    const bill = $("#billing"); if (bill) bill.addEventListener("click", async () => { try { await api.manageBilling(); } catch (e) { toast(e.message); } });
    $("#signout").addEventListener("click", async () => { await api.logout(); await refreshMe(); location.hash = "#check"; toast("Signed out"); });
  }

  // ---------- ABOUT ----------
  function pageAbout() {
    view.innerHTML = `<div class="doc">
      <section><h1>How Passdown works</h1>
        <p>Most parents buy some baby gear secondhand. The safety information they need is public, but it's scattered across three federal agencies, a decade of rule changes and labels stuck under car seats. Passdown joins it up at the moment something changes hands.</p></section>
      <section><h2>What every check covers</h2><ul>
        <li><b>Recalls.</b> The brand and product name are compared with recall records from CPSC, NHTSA (car seats) and FDA. A match shows what's wrong, what to do and how sure we are.</li>
        <li><b>Bans and safety rules.</b> Drop-side cribs, cribs made before the 2011 standard, inclined sleepers and padded bumpers, hood drawstrings on kids' sizes, dressers made before the 2023 tip-over standard, button batteries and more.</li>
        <li><b>Expiry.</b> Car seats expire 6 to 10 years after they were made.</li>
        <li><b>History.</b> A car seat or helmet that has been in a crash shouldn't be used again.</li></ul></section>
      <section><h2>What the results mean</h2><ul>
        <li><b>Don't use or sell this</b> / <b>This looks recalled:</b> a ban, an expiry or a strong recall match.</li>
        <li><b>Check first:</b> something we can't rule out without the label, like a same-brand recall or an unknown crash history.</li>
        <li><b>No problems found:</b> nothing matched. It's a screen, not a certificate, so confirm with the official sources we link.</li></ul>
        <p>${esc(coverageNote())}</p></section>
      <section><h2>Why it matters</h2><div class="stats">
        <div class="stat"><strong>~1,000</strong><span>takedown requests a month CPSC sent Meta for one recalled baby lounger</span><a href="https://www.cpsc.gov/About-CPSC/Commissioner/Richard-Trumka/Statement/Two-More-Infant-Deaths-in-the-Recalled-Boppy-Newborn-Lounger-Facebook-Marketplace-Must-Do-More-To-Stop-Further-Sales" target="_blank" rel="noopener">CPSC</a></div>
        <div class="stat"><strong>66%</strong><span>of new and expecting parents bought secondhand baby gear</span><a href="https://www.modernretail.co/technology/why-secondhand-kids-marketplaces-like-goodbuygear-and-kidsy-are-bringing-on-new-brands/" target="_blank" rel="noopener">Modern Retail</a></div>
        <div class="stat"><strong>4 of 4</strong><span>big marketplaces got Consumer Reports' lowest rating for letting banned baby products be listed</span><a href="https://www.consumerreports.org/product-safety/recalled-products-are-being-sold-on-craigslist-facebook-marketplace/" target="_blank" rel="noopener">Consumer Reports</a></div></div></section>
    </div>`;
  }

  // ---------- router ----------
  function current() {
    const h = location.hash.replace(/^#/, "");
    let m;
    if ((m = /^c-([A-Za-z0-9_-]+)$/.exec(h))) return { name: "shared", arg: m[1] };
    if ((m = /^event-(\d+)$/.exec(h))) return { name: "event", arg: m[1] };
    if ((m = /^verify-([A-Za-z0-9_.-]+)$/.exec(h))) return { name: "verify", arg: m[1] };
    const name = h.replace(/\?.*$/, "");
    return { name: ["check", "gear", "sales", "pricing", "signin", "signin-expired", "account", "about"].includes(name) ? name : "check" };
  }
  async function render() {
    const r = current();
    const navFor = { event: "sales", pricing: "sales" }[r.name] || r.name;
    $$("nav.tabs a").forEach((a) => { if (a.dataset.nav === navFor) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });
    $("#modalRoot").innerHTML = "";
    switch (r.name) {
      case "shared": return pageShared(r.arg);
      case "verify": return pageVerify(r.arg);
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
