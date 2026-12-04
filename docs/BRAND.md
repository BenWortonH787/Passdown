# Passdown brand system

The live, browsable version is the Passdown Design System artifact. This file is the same brand book, kept with the code. Token values are in `docs/brand-tokens.json` and are mirrored as CSS variables at the top of `web/styles.css`.

Passdown is a calm second pair of eyes for parents buying, selling or handing down kids' gear. Everything here serves one rule: **ask one thing, answer one thing.**

## Who we design for

- **A parent with one free thumb.** Often on a phone, in a car park or mid-scroll on Marketplace, tired and a little anxious. They have never seen Passdown before and they will give it ten seconds.
- **A volunteer running a consignment sale.** Capable, busy, not technical. They want to know what to pull and to get on with their day.

Neither is here to learn a tool. Both are here for an answer.

## Principles

1. **One thing at a time.** A screen asks for one input or gives one answer. Never open with a form. Questions arrive one by one, each with big tap targets and a way to say "I don't know".
2. **Loud only where it matters.** On any screen, the thing the person should act on (the search field, the current question, the answer) is the only thing with color and weight. Everything else is quiet text on white.
3. **Calm first, then specific.** A new visitor sees a welcome, never a warning. Alarm colors appear only on a real result, and always say what to do next.
4. **Plain words.** Write the way a friend who knows the rules would talk. If a word needs explaining, replace it.
5. **Honest, never falsely reassuring.** Say "No problems found", not "Safe". Say how far back the records go when they don't go back far enough.
6. **Thumb-sized.** Buttons and options are at least 48px tall. Body text is 16px or larger.

## Voice

Short sentences. Second person. Contractions. Sentence case everywhere, including buttons. No exclamation marks, no emoji, no jargon, no blame.

| Instead of | Write |
| --- | --- |
| Product category | What kind of thing is it? |
| Date of manufacture (YYYY-MM) | When was it made? |
| Unknown | I don't know |
| Critical: recalled product detected | This one's been recalled |
| Verification incomplete | One quick question |
| Submit | Check it |
| Safe to use | No problems found |

Headlines for results, exactly as the product writes them: `No problems found`, `No problems found so far`, `One thing to check first`, `3 things to check first`, `One fix before you use or sell it`, `This one's been recalled`, `Don't use or sell this one`.

Every result ends with what to do, as numbered steps, most important first, four at most.

## Color

Passdown is light only. There is no dark theme: the page stays white whatever the device is set to.

- The ground is white (`cloud`). Cards are the same white, set apart by a hairline (`shadow-1`, a one-pixel `line` outline). No drop shadows on cards, and no large dark or saturated blocks anywhere.
- `blueberry` is saved for what people act on: the search field's border, the current question's border, the one primary button, and links. The search field and the current question also carry `focus-ring`, a soft `blueberry-soft` halo. Nothing else gets a halo.
- One primary button per view. Once a result is showing, the search field steps back to a plain outlined field with a quiet button.
- `butter` appears only in the logo's eyelet and the featured-plan ribbon.
- **Status colors are for results only.** `good`, `check` and `stop` never decorate. Each always appears with an icon and words, on its `-soft` background or on white. `good` is a teal, not a green, so it stays distinct from `stop` for color-blind readers.
- While Passdown is still asking questions there is no tinted card at all: a small line says "2 quick questions" and the question card carries the emphasis. An unanswered question is not a warning.
- Text is `ink` or `ink-muted` on every ground.

## Type

- Headings in `display` (Bricolage Grotesque, weight 700, tight tracking). Everything else in `body` (Figtree).
- Both load from Google Fonts. There are no font files in this system.
- No uppercase labels, no monospace. Small labels are 14px sentence case in `ink-muted`.
- Keep running text under about 62 characters wide.

## Shape and space

- Rounded and soft: cards `radius-md`, the verdict and question cards `radius-lg`, anything tappable in a row `radius-pill`.
- One centered column with generous white space. Landing pages center a headline, the search field and nothing that competes with it. Results sit in a 720px column.
- Space sections with `space-8`, cards with `space-4`, and pad cards with `space-5`.
- Motion is one soft rise when a result appears. Nothing else moves, and nothing moves under reduced motion.

## The hang tag

The brand shape is the paper tag a consignment sale ties to an item: a rounded shape with a punched hole. It lives in the logo and on this system's cover. It is not used as decoration inside the product.

## Logo

`assets/Logos/passdown-mark.svg` is the mark: a blueberry tag with a butter eyelet and a white tick. Set the wordmark as the word Passdown in `display` at weight 700 beside it, in `ink`. Don't recolor the mark, tilt it, or put it on butter.

## Icons

Line icons, 2.2px stroke, round caps, drawn on a 24px grid, in the current text color. Results use exactly three: a ticked circle (good), a warning triangle (check), a crossed circle (stop). A question-mark circle marks a pending question. Icons sit in a 44px circle tinted with the matching `-soft` color. No emoji and no illustrations of babies or products.

## Don't

- Don't open any screen with a form or with a sample warning.
- Don't use red, amber or teal for anything that isn't a result.
- Don't use left-border accent stripes, gradients, uppercase mono labels or more than one primary button.
- Don't add a dark theme, dark panels or full-color banners. Emphasis comes from the blueberry outline and halo, not from filled blocks.
- Don't say an item is safe, certified or approved.

## Research behind the system

The system was designed in December 2026 from a short review of published guidance. Each choice below traces to a source.

| Finding | Source | What we did with it |
| --- | --- | --- |
| Showing a subset of options at each step helps novices and reduces mistakes | [Nielsen Norman Group: Progressive disclosure](https://nngroup.com/articles/progressive-disclosure/), [Interaction Design Foundation](https://ixdf.org/literature/topics/progressive-disclosure) | No up-front form. One question per card, with skip. |
| New parents are distracted, forgetful and often one-handed: "one thumb, one eyeball" | [Smashing Magazine: one-hand usage](https://shop.smashingmagazine.com/2020/02/design-mobile-apps-one-hand-usage/), [CACM: Interface design for new mothers](https://cacm.acm.org/blogcacm/interface-design-for-new-mothers) | 48px targets, 16px+ text, no time limits, state kept if they leave and return. |
| People process risk emotionally; plain, specific, chunked wording builds trust | [CDC: Understanding risk communication](https://www.cdc.gov/public-health-risk-communication/php/about/understanding-risk-communication.html), [FEMA warning guidance](https://fema.gov/es/node/637823) | Calm headlines, one-line reasons, numbered next steps. Unanswered questions are never shown as warnings. |
| The category leans on calm, gender-neutral palettes, and all-beige has become a cliche | [Babylist gear trends](https://babylist.com/hello-baby/baby-gear-trends), [AOL on "sad beige" parenting](https://www.aol.com/articles/sad-beige-parenting-did-120017373.html) | A cool white ground with one confident color (blueberry) and a warm accent (butter). No pink-or-blue, no beige. |
| Status must not rely on red versus green | WCAG 2 use-of-color and contrast criteria | Status always carries an icon and words; "good" is teal; every text pair meets 4.5:1 in both themes. |

Limits: this was desk research, not testing with parents. The first usability sessions should check whether the question flow and the result wording work as intended.
