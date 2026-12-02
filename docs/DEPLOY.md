# Deploying Passdown to Fly.io

One machine, one volume, about $5–$10 a month.

## First deploy

1. Install flyctl and sign in: `fly auth login`
2. Create the app (pick an available name; update `app` in `fly.toml` to match): `fly apps create passdown`
3. Create the database volume in the same region as `primary_region`: `fly volumes create passdown_data --region iad --size 1`
4. Set secrets. Real values go here, never in `fly.toml` or git:
   ```
   fly secrets set BASE_URL=https://passdown.fly.dev ADMIN_TOKEN=$(openssl rand -hex 24) \
     RESEND_API_KEY=re_... MAIL_FROM="Passdown <alerts@yourdomain>" \
     STRIPE_SECRET_KEY=sk_live_... STRIPE_WEBHOOK_SECRET=whsec_...
   ```
5. Deploy: `fly deploy`
6. Load the full recall history once: `curl -X POST https://passdown.fly.dev/api/admin/ingest -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" -d '{}'`
   Then check the counts with `curl https://passdown.fly.dev/api/meta`. `recalls.count` should be in the thousands, and `lastRuns` should show no errors.

## Stripe

- Dashboard → Developers → Webhooks → add endpoint `https://<your domain>/api/billing/webhook`
- Events: `checkout.session.completed`, `customer.subscription.deleted`, `invoice.paid`
- Copy the signing secret into `STRIPE_WEBHOOK_SECRET`.
- No products need creating: checkout sends the price with each session.
- Dashboard → Settings → Billing → Customer portal: save the default settings once. The Account page's billing button opens this portal for cancelling, card changes and invoices.
- Changing plan starts a new subscription and Passdown cancels the old one through the API. Test this once in Stripe test mode before going live; it has only been tested against a stub.

## Email (Resend)

Verify your sending domain in Resend, then set `RESEND_API_KEY` and `MAIL_FROM`. Without a key, production sign-in emails are only logged, so sign-in won't work.

## Custom domain

`fly certs add passdown.example`, then point the DNS records it prints at Fly and update `BASE_URL`.

## Recall data

The app imports recalls every 24 hours and re-screens everything people are watching. Run imports through the admin endpoint above, not `npm run ingest`, on a live server: the command-line import writes to the database but the running server keeps its in-memory index until the next scheduled import.

## Backups

SQLite lives on the volume. Fly takes daily volume snapshots (kept 5 days by default). For more, copy the database off-site on a schedule.
