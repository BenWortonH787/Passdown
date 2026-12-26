# Passdown: project summary

A record of one autonomous build, written as context for the next one. Read the "Why it was shelved" and "Lessons for the next project" sections first; the rest is reference.

## The brief

The owner gave Claude an open brief with no input along the way:

> Research, plan and build any product you want. It has to solve a real problem in a non-crowded market. Do not stop until you have a software or real-world product that you feel would solve the identified gap.

One question was allowed up front. Claude asked whether there was a domain the owner knew from the inside; the answer was "choose freely". Later instructions, in order:

1. Flesh it out into a full working product with custom UI, a rollout plan and a monetization plan. Come back only for critical decisions.
2. Scrutinize your own work and find gaps. Focus on an extremely simple UI and rich but easily understandable results. "This is your project. Take ownership."
3. The design has no brand feel and looks intimidating to a new user. Consider the audience, research website design, and create a brand system that is simple, clean and user friendly.
4. The dark colors are off-putting. Try a light version: crisp, clean, heavy emphasis on the core UI.
5. Final call: shelve it. Too much legal risk for a solo individual.

## What was built

**Passdown** checks secondhand baby and kids' gear against recalls, federal bans and expiry rules, and gives a plain-English verdict.

- **Parents (free):** type an item, answer up to three questions one at a time, get a verdict, a short report card and next steps. Save items to get an alert if they are recalled later. Share a check as a link.
- **Consignment sales and resale stores (paid):** paste an intake list, get a pull list, notes to consignors, a Sell or Pull decision per item, and recall watch on everything sold.

### The gap it targeted

- About two-thirds of new parents buy some baby gear used, and reselling a recalled product is illegal.
- CPSC had asked Meta to remove about 1,000 Marketplace listings a month for one recalled lounger.
- The official tool is a search box on cpsc.gov, one item at a time, by model number.
- A recall list alone misses a lot: a 2009 crib with no recall still can't legally be resold, a car seat can be recall-free and expired, a hoodie with a hood drawstring breaks a federal rule.
- Around 1,200 seasonal kids' consignment events in the US screen intake by hand or by consignor waiver.
- No consumer or reseller tool was found that combined recalls with the ban and expiry rules, or that screened a whole intake list.

### State at the end

| Part | Status |
| --- | --- |
| Check engine: free-text parsing, recall matching, rules for 16 product types, car seat expiry, report card, next steps | Built, unit tested |
| Web app: check flow, share links, saved gear with alerts, sales events, pricing, account | Built, browser tested at desktop and phone widths |
| Server: Node 22 with built-in SQLite and no npm dependencies; email-link sign-in; Stripe checkout and webhooks; daily recall import; recall watch with email digests | Built, 48 automated tests pass |
| In-browser demo: the whole product running without a server | Built and published |
| Brand system: tokens, voice, components, logo | Built and published |
| Rollout and monetization plan | Written |
| Deployment (Dockerfile, Fly.io config, deploy guide) | Written, never deployed |
| CPSC full-history import | Tested on sample records only; the build sandbox could not reach the API |
| Stripe | Tested with signed test events and a stubbed API only |
| NHTSA car seat history, team logins, label-photo reading | Not built |
| Accuracy measurement on real listings | Not done |
| Testing with real users | Not done |

### Where everything lives

- Code: https://github.com/BenWortonH787/Passdown (private). `main` holds the first two commits. `redesign/brand-system` holds the final state and was never merged.
- Clickable demo: https://claude.ai/artifact/59NXMubZsHtMMeTt5aZJPD
- Rollout and monetization plan: https://claude.ai/artifact/3maxijJgiCuYT3NeT39EP1
- Brand system: https://claude.ai/artifact/5VKnM1Fg19vCZZK4DDH3fn
- In the repo: `README.md`, `docs/BRAND.md`, `docs/DEPLOY.md`.

## Why it was shelved

The owner judged the legal exposure too high for one person. That judgment is sound, and the risk was visible from the start:

- **The product gives safety verdicts about children's products.** A wrong "No problems found" on an item that later injures a child is a liability event, whatever the disclaimers say.
- **It tells people something is illegal to sell.** That is close to legal advice, and the rules text was written from Claude's knowledge of federal standards without a lawyer's review.
- **Matching is fuzzy by nature.** Recalls are defined by model number and date range; people describe items by name. Some misses and false alarms are unavoidable.
- **The mitigations cost money and time a solo founder may not have:** a product-safety lawyer ($3k to $5k estimated), professional liability insurance, an LLC, and an accuracy study before launch.

Claude listed "false reassurance" as the top risk in the very first write-up, then kept building. The better move would have been to stop and ask whether that class of risk was acceptable before investing further.

## Lessons for the next project

### Choosing the idea

1. **Screen for liability before anything else.** Ask of every candidate: if the product is wrong, who gets hurt, and who gets sued? Safety, health, legal, financial and child-related advice all fail this test for a solo operator unless the product only organizes information and never issues a verdict.
2. **Screen for solo operability.** Can one person build it, launch it, support it and carry its risk? Passdown needed a lawyer, insurance, outbound sales to event organizers and daily data operations.
3. **Check the sales motion.** The paying customer here was a volunteer-run event that happens twice a year, reached one at a time. The plan's own numbers put that whole segment under $150k a year. A product whose first customers need founder-led outreach is a slow start for one person.
4. **Verify data access on day one.** The core dataset (CPSC's API) was unreachable from the build sandbox, so the central import was never run for real. Confirm that the essential external service can be called before designing around it.
5. **Prefer problems where "roughly right" is fine.** Matching free text to official records was the hardest part and can never be perfect. Pick problems where an imperfect answer is still useful and harmless.
6. **Present two or three candidates with a risk table before building.** Claude chose alone and the owner discovered the risk late. A short comparison (problem, buyer, revenue path, legal exposure, what one person must do to run it) would have surfaced this in the first hour.

### How this owner likes to work

- Gives broad autonomy and expects ownership. Wants to be consulted only on decisions that are truly theirs: money, accounts, legal, naming, anything irreversible.
- Wants gaps found and fixed without being asked. The self-review round was requested explicitly; next time, do it before presenting.
- Reads the result, not the process. Lead with what exists and what to click.
- Asks direct follow-ups about feasibility. Raise feasibility concerns early and plainly.

### Design preferences (learned the hard way, over three rounds)

- **Light only.** White ground, no dark theme, no dark panels or saturated full-width banners. The second design switched to a dark theme automatically on dark-mode devices, and that is what the owner saw and disliked.
- **Crisp and clean.** Hairline outlines over drop shadows and tinted backgrounds. Generous white space.
- **One focus per screen.** The core control is the loudest thing: in Passdown, the search field, then the open question, then the answer. Everything else is quiet text.
- **Not intimidating.** Never open with a form or a sample warning. Ask one thing at a time with large buttons and an "I don't know" option.
- **A real brand feel.** The first version read like a compliance tool (condensed type, monospace capitals, dense panels). Friendly rounded type, one confident color and plain, warm wording fixed that.
- **Decoration was removed in the end.** Illustrations and feature sections that competed with the core control were cut.

Start the next design at this end state instead of working toward it.

### Process and engineering

- **Get an independent review.** A fresh reviewer with no stake in the code found a request that could crash the server, deletes that failed outside the demo, an unpaid checkout that granted a paid plan, and lost alert emails. None were caught by the author's own tests.
- **Drive the real thing in a browser.** Scripted browser runs caught bugs that unit tests missed, including a crash after reload and a flow where an unanswered question was reported as "clear".
- **Be honest in the product about what the data covers.** The first version said "No problems found" while holding only 13 months of recalls. Results later stated how far back the records went.
- **Don't promise features that aren't built.** A pricing page listed "5 team members" with no such feature behind it.
- **A zero-dependency stack worked well.** Node's built-in HTTP server and SQLite, plain JavaScript in the browser, shared logic used by both server and demo. Fast to build, easy to test, nothing to install.
- **Build a demo mode that needs no server.** The same interface running against an in-browser backend made the product reviewable as a single link.

### Working in this environment

- The cloud sandbox blocks most outbound hosts. GitHub and package registries work; most public APIs and all DNS lookups did not. Web search works.
- Claude cannot create a GitHub repository from a session. The owner creates an empty one and shares the name; Claude can then attach it and push.
- The container is temporary. Push early, and deliver anything the owner must keep as a file or a published page.
- Pushing to a feature branch, not `main`, was the default unless told otherwise.
- Published pages are private until the owner shares them.

## Reusable pieces

If a future project is adjacent, these are worth lifting from the repo:

- `server/app.mjs`: a small JSON API with email-link sign-in, sessions, rate limits and cross-site request protection.
- `server/billing.mjs`: Stripe Checkout and signed webhooks without the SDK, including plan changes and cancellations.
- `server/jobs.mjs`: a scheduled import plus a watch job that alerts each person once and retries failed emails.
- `web/api.js`: one interface with two backends, a real server and an in-browser demo.
- `web/styles.css` and `docs/BRAND.md`: the final light design system and its rules.
- `test/review.test.mjs`: regression tests for the classes of bug an outside review found.

## Suggested parameters for the next brief

Based on what went wrong here, the next brief could state:

- Must be operable by one person, with no need for a lawyer, a license or liability insurance to launch.
- Must not give safety, medical, legal or financial verdicts.
- The buyer must be reachable without one-to-one sales, and willing to pay by card on day one.
- Any external data or service it depends on must be confirmed reachable before the build starts.
- Present two or three candidate ideas with a risk and effort comparison, and wait for a choice.
- Design starts light, crisp and single-focus, as described above.
- State the budget of time, money and ongoing effort the owner is willing to put in after launch.
