# Passdown

**Is this safe to pass down?** Passdown checks secondhand baby and kids' gear against recalls, federal bans and expiry rules, and gives a plain-English verdict.

- **Parents (free):** check an item, share the check with a buyer, and watch saved gear for new recalls.
- **Consignment sales, thrift and resale stores (paid):** import an intake list, get the pull list and consignor notices, and keep sold items under recall watch.

## Run it

Requires Node 22.5 or later. There are no npm dependencies; the app uses Node's built-in `node:sqlite`.

```bash
npm run dev        # http://localhost:8080 (development mode: sign-in links are shown on screen, payments simulated)
npm test           # 48 tests
npm run ingest     # pull recalls now (CPSC full history + KindlyKiddo feed)
npm run build:demo # static, server-less build of the app in dist/demo
```

Production: `docker build -t passdown .`, then run it with a volume mounted at `/data` and the variables in `.env.example`.

## Layout

| Path | What it is |
|---|---|
| `shared/core.js` | Check engine: free-text parsing, recall matching (indexed), rules for 16 product types, the report card and next steps |
| `shared/domain.js` | Plans and limits, screening records, CSV intake parsing, event stats, pull list, consignor notes |
| `server/app.mjs` | HTTP API and static hosting: checks, share links, sign-in by email link, gear, alerts, events, billing |
| `server/jobs.mjs` | Recall import and recall watch (re-screens saved and sold items, emails a digest) |
| `server/ingest/sources.mjs` | CPSC Recall API (by year, from 1973), KindlyKiddo feed, landmark recall summaries |
| `server/billing.mjs` | Stripe Checkout + verified webhooks (no SDK) |
| `web/` | The web app. `api.js` talks to the server, or runs everything in the browser for the demo |
| `data/seed-recalls.json` | Starter dataset that seeds a new database and the demo |
| `docs/BRAND.md`, `docs/brand-tokens.json` | The brand system: principles, voice, colors, type, components |
| `docs/` | Deploy guide and the v0 prototype |

## Configuration

See `.env.example`. With no keys set, email is logged to the console and checkout runs in development mode only.

## Status

Verified here: 48 automated tests (engine, API, sign-in, billing webhooks, recall watch, ingest, and regressions from an independent code review), plus scripted browser runs of every journey against the real server and the demo at desktop and phone widths.

Not yet verified or built:

- The CPSC full-history import has only run on sample records, never against the live API.
- Older NHTSA car seat recalls aren't imported. Every car seat result says so and links to NHTSA's lookup.
- Stripe has only been exercised with signed test events and a stubbed API.
- The rules text needs a product-safety lawyer's review before paid launch.
- Team members (several logins for one organization) aren't built.

Passdown is a screening aid, not a certification. The official recall notice always has the final word.
