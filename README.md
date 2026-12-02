# Passdown

**Is this safe to pass down?** Passdown checks secondhand baby and kids' gear against recalls, federal bans and expiry rules, and gives a plain-English verdict.

- **Parents (free):** check an item, share the check with a buyer, and watch saved gear for new recalls.
- **Consignment sales, thrift and resale stores (paid):** import an intake list, get the pull list and consignor notices, and keep sold items under recall watch.

## Run it

Requires Node 22.5 or later. There are no npm dependencies; the app uses Node's built-in `node:sqlite`.

```bash
npm run dev        # http://localhost:8080 (development mode: sign-in links are shown on screen, payments simulated)
npm test           # 32 tests: engine, API, auth, billing webhooks, recall watch, ingest
npm run ingest     # pull recalls now (CPSC full history + KindlyKiddo feed)
npm run build:demo # static, server-less build of the app in dist/demo
```

Production: `docker build -t passdown .`, then run it with a volume mounted at `/data` and the variables in `.env.example`.

## Layout

| Path | What it is |
|---|---|
| `shared/core.js` | Check engine: recall matching (indexed), rules for 16 product types, car seat expiry, copy text |
| `shared/domain.js` | Plans and limits, screening records, CSV intake parsing, consignor and buyer notices |
| `server/app.mjs` | HTTP API and static hosting: checks, share links, sign-in by email link, gear, alerts, events, billing |
| `server/jobs.mjs` | Recall import and recall watch (re-screens saved and sold items, emails a digest) |
| `server/ingest/sources.mjs` | CPSC Recall API (by year, from 1973), KindlyKiddo feed, landmark recall summaries |
| `server/billing.mjs` | Stripe Checkout + verified webhooks (no SDK) |
| `web/` | The web app. `api.js` talks to the server, or runs everything in the browser for the demo |
| `data/seed-recalls.json` | Starter dataset that seeds a new database and the demo |
| `docs/` | v0 prototype and plan notes |

## Configuration

See `.env.example`. With no keys set, email is logged to the console and checkout runs in development mode only.

## Status

- The CPSC full-history import is tested against sample records only. It has not yet run against the live API.
- NHTSA all-years car seat import is not built. Recent car seat recalls arrive through the KindlyKiddo feed.
- The rules text needs a product-safety lawyer's review before paid launch.

Passdown is a screening aid, not a certification. The official recall notice always has the final word.
