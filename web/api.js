/* Passdown API client. Two adapters with one interface:
   - HttpApi talks to the Passdown server.
   - LocalApi runs the whole product in the browser (used for the hosted demo): same shapes, data kept in localStorage,
     sign-in, payments and email simulated. */
(function (root) {
  "use strict";
  const P = root.Passdown, D = root.PassdownDomain;

  class ApiError extends Error { constructor(status, message) { super(message); this.status = status; } }

  // ---------------- HTTP ----------------
  function HttpApi(meta) {
    async function call(method, path, body) {
      const res = await fetch(path, { method, credentials: "same-origin", headers: body !== undefined ? { "Content-Type": "application/json" } : {}, body: body !== undefined ? JSON.stringify(body) : undefined });
      let json = null; try { json = await res.json(); } catch {}
      if (!res.ok) throw new ApiError(res.status, (json && json.error) || `Request failed (${res.status}).`);
      return json;
    }
    return {
      mode: "server", meta,
      check: (item, save) => call("POST", "/api/check", { item, save: !!save }),
      getCheck: (id) => call("GET", "/api/checks/" + encodeURIComponent(id)),
      requestLogin: (email, next) => call("POST", "/api/auth/request", { email, next }),
      verifyLogin: (token) => call("POST", "/api/auth/verify", { token }),
      me: () => call("GET", "/api/me"),
      updateMe: (patch) => call("PATCH", "/api/me", patch),
      logout: () => call("POST", "/api/auth/logout", {}),
      gear: () => call("GET", "/api/gear"),
      addGear: (body) => call("POST", "/api/gear", body),
      updateGear: (id, patch) => call("PATCH", "/api/gear/" + id, patch),
      deleteGear: (id) => call("DELETE", "/api/gear/" + id),
      alerts: () => call("GET", "/api/alerts"),
      readAlerts: (ids) => call("POST", "/api/alerts/read", ids ? { ids } : {}),
      updateOrg: (patch) => call("PATCH", "/api/org", patch),
      events: () => call("GET", "/api/events"),
      createEvent: (body) => call("POST", "/api/events", body),
      event: (id) => call("GET", "/api/events/" + id),
      updateEvent: (id, patch) => call("PATCH", "/api/events/" + id, patch),
      deleteEvent: (id) => call("DELETE", "/api/events/" + id),
      importItems: (id, csv) => call("POST", `/api/events/${id}/items`, { csv }),
      updateItem: (id, iid, patch) => call("PATCH", `/api/events/${id}/items/${iid}`, patch),
      deleteItem: (id, iid) => call("DELETE", `/api/events/${id}/items/${iid}`),
      recheck: (id) => call("POST", `/api/events/${id}/recheck`, {}),
      exportCSV: async (id) => ({ url: `/api/events/${id}/export.csv` }),
      notices: (id) => call("GET", `/api/events/${id}/notices`),
      checkout: async (plan) => {
        const r = await call("POST", "/api/billing/checkout", { plan });
        if (r.url) { location.href = r.url; return { redirecting: true }; }
        return r;
      },
      manageBilling: async () => { const r = await call("POST", "/api/billing/portal", {}); location.href = r.url; },
    };
  }

  const STATUS_WORDS = { pulled: "Pulled", cleared: "OK to sell", intake: "To decide", sold: "Sold" };

  // ---------------- Local (demo) ----------------
  const KEY = "passdown-demo-v2";
  function LocalApi(seed) {
    let base = seed.recalls.slice();
    let st = load();
    const coverage = { from: seed.meta.feedCoverage.startDate, cpscFull: false, nhtsaFrom: seed.meta.feedCoverage.startDate };
    const reindex = () => P.buildIndex(base.concat(st.extraRecalls), coverage);
    let index = reindex();
    const recallById = () => new Map(base.concat(st.extraRecalls).map((r) => [r.id, r]));

    function fresh() { return { v: 2, user: null, org: null, gear: [], events: [], items: [], alerts: [], checks: {}, extraRecalls: [], usage: {}, seq: 1 }; }
    function load() { try { const s = JSON.parse(localStorage.getItem(KEY)); if (s && s.v === 2) return s; } catch {} return fresh(); }
    function save() { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch {} }
    const id = () => st.seq++;
    const nowIso = () => new Date().toISOString();
    const delay = (x) => new Promise((r) => setTimeout(() => r(x), 60));
    const need = () => { if (!st.user) throw new ApiError(401, "Sign in to do that."); };
    const clean = (raw) => { try { return D.resolveItem(raw, index); } catch (e) { throw new ApiError(400, e.message); } };
    const period = () => nowIso().slice(0, 7);
    function orgView() {
      const o = st.org;
      return { id: o.id, name: o.name, plan: o.plan, planName: (D.PLANS[o.plan] || D.PLANS.free).name, planRenewsAt: o.planRenewsAt, eventCredits: o.eventCredits,
        canManageBilling: false,
        usage: { itemsThisMonth: st.usage[period()] || 0, itemsTotal: Object.values(st.usage).reduce((a, b) => a + b, 0), events: st.events.length } };
    }
    function gearView(g) {
      return { id: g.id, nickname: g.nickname, status: g.status, item: g.item, createdAt: g.createdAt, result: D.resultView(P.check(g.item, index)),
        alerts: st.alerts.filter((a) => a.gearId === g.id && !a.readAt).length };
    }
    const order = { stop: 0, check: 1, clear: 2 };
    function eventView(e, withItems) {
      const rows = st.items.filter((i) => i.eventId === e.id).sort((a, b) => order[a.verdict] - order[b.verdict] || a.id - b.id);
      const counts = { total: rows.length, stop: 0, check: 0, clear: 0, pulled: 0, decide: 0, selling: 0 };
      for (const r of rows) { counts[r.verdict]++; counts[r.status === "pulled" ? "pulled" : r.status === "intake" ? "decide" : "selling"]++; }
      const out = { id: e.id, name: e.name, startsOn: e.startsOn, endsOn: e.endsOn, itemLimit: e.itemLimit, createdAt: e.createdAt, counts };
      if (withItems) out.items = rows.map((r) => ({ id: r.id, consignor: r.consignor, tag: r.tag, item: r.item, verdict: r.verdict, screening: r.screening, status: r.status, buyerContact: r.buyerContact, soldAt: r.soldAt }));
      return out;
    }
    function eventOf(eid) { need(); const e = st.events.find((x) => x.id === Number(eid)); if (!e) throw new ApiError(404, "That event doesn't exist."); return e; }

    function runWatch() {
      const byId = recallById();
      let n = 0;
      for (const g of st.gear) {
        const s = D.screen(g.item, index); const fr = D.newRecalls(g.screening && g.screening.recallIds, s); g.screening = s;
        for (const rid of fr) { st.alerts.unshift({ id: id(), gearId: g.id, recallId: rid, createdAt: nowIso(), readAt: null }); n++; }
      }
      for (const it of st.items.filter((i) => i.status !== "pulled")) {
        if (!D.PLANS[st.org.plan].recheck) continue;
        const s = D.screen(it.item, index); const fr = D.newRecalls(it.screening && it.screening.recallIds, s);
        it.status = D.statusAfter(it.status, it.verdict, s.verdict); it.screening = s; it.verdict = s.verdict;
        for (const rid of fr) { st.alerts.unshift({ id: id(), itemId: it.id, recallId: rid, createdAt: nowIso(), readAt: null }); n++; }
      }
      const mails = st.alerts.slice(0, n).map((a) => byId.get(a.recallId)).filter(Boolean);
      return { count: n, recalls: mails };
    }

    const api = {
      mode: "demo",
      meta: { mode: "demo", recalls: { count: seed.recalls.length, coverage, updated: seed.meta.feedFetchedAt },
        plans: D.PLAN_ORDER.map((k) => D.PLANS[k]), billing: { configured: true }, mail: { configured: false }, dev: true },
      async check(item, saveIt) {
        const it = clean(item);
        const result = D.resultView(P.check(it, index));
        if (!saveIt) return delay({ id: null, result });
        const cid = Math.random().toString(36).slice(2, 10);
        st.checks[cid] = { item: it, verdict: result.verdict, createdAt: nowIso() }; save();
        return delay({ id: cid, result });
      },
      async getCheck(cid) {
        const c = st.checks[cid];
        if (!c) throw new ApiError(404, "This check link isn't valid here. In the demo, links only open in the browser that made them.");
        return delay({ id: cid, createdAt: c.createdAt, original: { verdict: c.verdict }, result: D.resultView(P.check(c.item, index)) });
      },
      async requestLogin(email) {
        if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(email || "")) throw new ApiError(400, "Enter a valid email address.");
        st.user = { id: 1, email: email.toLowerCase(), name: null, alertsEmail: true };
        if (!st.org) st.org = { id: 1, name: "My sale", plan: "free", eventCredits: 0, planRenewsAt: null };
        save();
        return delay({ ok: true, signedIn: true });
      },
      async verifyLogin() { throw new ApiError(400, "Sign-in links aren't used in the demo."); },
      async me() {
        if (!st.user) return delay({ user: null });
        return delay({ user: st.user, org: orgView(), alertsUnread: st.alerts.filter((a) => !a.readAt).length });
      },
      async updateMe(p) { need(); if (p.name !== undefined) st.user.name = String(p.name).slice(0, 80) || null; if (p.alertsEmail !== undefined) st.user.alertsEmail = !!p.alertsEmail; save(); return delay({ ok: true }); },
      async logout() { st.user = null; save(); return delay({ ok: true }); },
      async gear() { need(); return delay({ gear: st.gear.slice().sort((a, b) => b.id - a.id).map(gearView) }); },
      async addGear(body) {
        need(); const it = clean(body.item);
        const g = { id: id(), nickname: (body.nickname || "").slice(0, 80) || null, status: body.status || "own", item: it, screening: D.screen(it, index), createdAt: nowIso() };
        st.gear.push(g); save(); return delay({ gear: gearView(g) });
      },
      async updateGear(gid, p) {
        need(); const g = st.gear.find((x) => x.id === Number(gid)); if (!g) throw new ApiError(404, "Item not found.");
        if (p.nickname !== undefined) g.nickname = p.nickname || null;
        if (p.status !== undefined) g.status = p.status;
        if (p.item !== undefined) { g.item = clean(p.item); g.screening = D.screen(g.item, index); }
        save(); return delay({ gear: gearView(g) });
      },
      async deleteGear(gid) { need(); st.gear = st.gear.filter((x) => x.id !== Number(gid)); st.alerts = st.alerts.filter((a) => a.gearId !== Number(gid)); save(); return delay({ ok: true }); },
      async alerts() {
        need(); const byId = recallById();
        return delay({ alerts: st.alerts.slice(0, 100).map((a) => {
          const g = a.gearId && st.gear.find((x) => x.id === a.gearId);
          const it = a.itemId && st.items.find((x) => x.id === a.itemId);
          const ev = it && st.events.find((e) => e.id === it.eventId);
          return { id: a.id, createdAt: a.createdAt, read: !!a.readAt, recall: D.recallLite(byId.get(a.recallId)),
            gear: g ? { id: g.id, nickname: g.nickname, item: g.item } : null,
            eventItem: it ? { id: it.id, eventId: it.eventId, eventName: ev && ev.name, item: it.item, tag: it.tag, consignor: it.consignor, status: it.status } : null };
        }).filter((a) => a.recall) });
      },
      async readAlerts(ids) { need(); for (const a of st.alerts) if (!ids || ids.includes(a.id)) a.readAt = a.readAt || nowIso(); save(); return delay({ ok: true }); },
      async updateOrg(p) { need(); if (p.name) st.org.name = String(p.name).slice(0, 80); save(); return delay({ org: orgView() }); },
      async events() { need(); return delay({ events: st.events.slice().sort((a, b) => b.id - a.id).map((e) => eventView(e, false)) }); },
      async createEvent(body) {
        need();
        if (!body.name || !String(body.name).trim()) throw new ApiError(400, "Give the event a name.");
        const ok = D.canCreateEvent({ plan: st.org.plan, eventCredits: st.org.eventCredits }, st.events.length);
        if (!ok.ok) throw new ApiError(402, ok.reason);
        let limit = null;
        if (st.org.plan === "event") { st.org.eventCredits--; limit = D.PLANS.event.itemsPerEvent; }
        if (st.org.plan === "free") limit = D.PLANS.free.itemsTotal;
        const e = { id: id(), name: String(body.name).trim().slice(0, 100), startsOn: body.startsOn || null, endsOn: body.endsOn || null, itemLimit: limit, createdAt: nowIso() };
        st.events.push(e); save(); return delay({ event: eventView(e, true) });
      },
      async event(eid) { return delay({ event: eventView(eventOf(eid), true) }); },
      async updateEvent(eid, p) { const e = eventOf(eid); if (p.name) e.name = String(p.name).slice(0, 100); save(); return delay({ event: eventView(e, false) }); },
      async deleteEvent(eid) {
        const e = eventOf(eid); const gone = new Set(st.items.filter((i) => i.eventId === e.id).map((i) => i.id));
        st.events = st.events.filter((x) => x !== e); st.items = st.items.filter((i) => i.eventId !== e.id); st.alerts = st.alerts.filter((a) => !gone.has(a.itemId));
        save(); return delay({ ok: true });
      },
      async importItems(eid, csv) {
        const e = eventOf(eid);
        const parsed = D.parseIntake(csv).items;
        if (!parsed.length) throw new ApiError(400, "No items found. Paste one item per line: category, brand, model, made.");
        const lifetime = Object.values(st.usage).reduce((a, b) => a + b, 0);
        const gate = D.canAddItems({ plan: st.org.plan, itemsThisMonth: st.usage[period()] || 0, itemsLifetime: lifetime }, { itemCount: e.itemsAdded || 0, itemLimit: e.itemLimit }, parsed.length);
        let rows = parsed, limited = null;
        if (!gate.ok) { rows = parsed.slice(0, gate.left); limited = { skipped: parsed.length - rows.length, reason: gate.reason }; }
        let added = 0; const errors = [];
        rows.forEach((x, i) => {
          let it; try { it = clean(x.item); } catch (err) { errors.push({ row: i + 1, error: err.message }); return; }
          const s = D.screen(it, index);
          st.items.push({ id: id(), eventId: e.id, consignor: x.consignor || null, tag: x.tag || null, item: it, verdict: s.verdict, screening: s, status: s.verdict === "stop" ? "pulled" : s.verdict === "check" ? "intake" : "cleared", buyerContact: null, soldAt: null });
          added++;
        });
        st.usage[period()] = (st.usage[period()] || 0) + added; e.itemsAdded = (e.itemsAdded || 0) + added;
        save(); return delay({ added, errors, limited, event: eventView(e, true) });
      },
      async updateItem(eid, iid, p) {
        const e = eventOf(eid); const it = st.items.find((x) => x.id === Number(iid) && x.eventId === e.id); if (!it) throw new ApiError(404, "Item not found.");
        if (["pulled", "cleared", "intake", "sold"].includes(p.status)) { it.status = p.status; it.soldAt = p.status === "sold" ? nowIso() : null; }
        if (p.buyerContact !== undefined) it.buyerContact = p.buyerContact || null;
        save(); return delay({ item: eventView(e, true).items.find((x) => x.id === it.id) });
      },
      async deleteItem(eid, iid) { const e = eventOf(eid); st.items = st.items.filter((x) => !(x.id === Number(iid) && x.eventId === e.id)); st.alerts = st.alerts.filter((a) => a.itemId !== Number(iid)); save(); return delay({ ok: true }); },
      async recheck(eid) {
        const e = eventOf(eid); const byId = recallById(); const changed = [];
        for (const r of st.items.filter((i) => i.eventId === e.id)) {
          const s = D.screen(r.item, index); const fr = D.newRecalls(r.screening.recallIds, s);
          if (fr.length || s.verdict !== r.verdict) changed.push({ id: r.id, from: r.verdict, to: s.verdict, newRecalls: fr.map((x) => D.recallLite(byId.get(x))) });
          r.status = D.statusAfter(r.status, r.verdict, s.verdict); r.screening = s; r.verdict = s.verdict;
        }
        save(); return delay({ checked: st.items.filter((i) => i.eventId === e.id).length, changed, event: eventView(e, true) });
      },
      async exportCSV(eid) {
        const e = eventOf(eid);
        const csv = D.toCSV([["tag", "consignor", "category", "brand", "model", "made", "result", "status", "reasons"],
          ...st.items.filter((i) => i.eventId === e.id).map((r) => [r.tag, r.consignor, P.CATS[r.item.cat].name, r.item.brand, r.item.model, r.item.made, P.VERDICTS[r.verdict].short, STATUS_WORDS[r.status] || r.status, r.screening.reasons.map((x) => x.title).join("; ")])]);
        return delay({ text: csv });
      },
      async notices(eid) {
        const e = eventOf(eid); const by = new Map();
        for (const r of st.items.filter((i) => i.eventId === e.id && i.status === "pulled")) { const k = r.consignor || ""; if (!by.has(k)) by.set(k, []); by.get(k).push(r); }
        return delay({ notices: [...by].map(([consignor, items]) => ({ consignor, count: items.length, text: D.consignorNotice(e.name, consignor, items) })) });
      },
      async checkout(plan) {
        need(); const p = D.PLANS[plan]; if (!p || !p.price) throw new ApiError(400, "Choose a paid plan.");
        const freeLimit = D.PLANS.free.itemsTotal;
        if (plan === "event") {
          // A pass bought mid-trial upgrades the event already started instead of leaving it capped.
          const started = st.org.plan === "free" && st.events.slice().reverse().find((e) => e.itemLimit === freeLimit);
          if (st.org.plan !== "season" && st.org.plan !== "store") st.org.plan = "event";
          if (started) started.itemLimit = D.PLANS.event.itemsPerEvent; else st.org.eventCredits++;
        } else {
          st.org.plan = plan; const d = new Date(); if (p.interval === "year") d.setFullYear(d.getFullYear() + 1); else d.setMonth(d.getMonth() + 1); st.org.planRenewsAt = d.toISOString();
        }
        save(); return delay({ applied: true, org: orgView() });
      },
      // Demo only: publish a recall that matches something the person is watching, then run the watch job.
      async simulateRecall() {
        need();
        const hit = new Set(st.extraRecalls.map((r) => r.forKey));
        const key = (it) => `${it.brand}|${it.model}`;
        const target = [...st.gear, ...st.items.filter((i) => i.status !== "pulled" && D.PLANS[st.org.plan].recheck)].find((x) => !hit.has(key(x.item)));
        if (!target) throw new ApiError(400, st.gear.length || st.items.length ? "Everything you're watching already has a simulated recall. Save another item first." : "Save an item to My gear first, then try again.");
        const it = target.item;
        const name = [it.brand, it.model].filter(Boolean).join(" ");
        const rec = { id: "DEMO-" + (st.extraRecalls.length + 1), agency: "CPSC", date: nowIso().slice(0, 10),
          title: `${it.brand || "Manufacturer"} Recalls ${it.model || P.CATS[it.cat].name} Due to Fall Hazard`, firm: it.brand, product: it.model || P.CATS[it.cat].name,
          cat: P.CATS[it.cat].data[0], hazard: `Simulated for the demo: a part of the ${name} can fail and the child can fall.`, remedy: "Simulated: stop using it and contact the manufacturer for a free repair.",
          url: "https://www.cpsc.gov/Recalls", source: "demo", forKey: key(it) };
        st.extraRecalls.push(rec);
        index = reindex();
        const r = runWatch(); save();
        return delay({ recall: rec, alerts: r.count });
      },
      async manageBilling() { throw new ApiError(400, "Billing is simulated in the demo. Use “Reset demo” to start over."); },
      async resetDemo() { st = fresh(); save(); index = reindex(); return delay({ ok: true }); },
    };
    return api;
  }

  async function connect() {
    if (!root.PASSDOWN_STATIC) try {
      const res = await fetch("/api/meta", { headers: { Accept: "application/json" } });
      const ct = res.headers.get("content-type") || "";
      if (res.ok && ct.includes("application/json")) { const meta = await res.json(); if (meta.mode === "server") return HttpApi(meta); }
    } catch {}
    const res = await fetch("recalls.json");
    if (!res.ok) throw new Error("Couldn't load the recall data (HTTP " + res.status + ").");
    return LocalApi(await res.json());
  }

  root.PassdownApi = { connect, ApiError };
})(window);
