# Anthropic: what to buy, what testing costs, how it is capped (2026-12-19)

Nothing bought, nothing changed. Replaces the amounts in `PRODUCTION_READINESS_PREP_2026-12-13.md` section 5.

## 1. Look here first: you may already have the credit

Claude **Max includes $100 of API credit a month, Ultra $200** (Free, Pro and Enterprise don't). claude.ai > Settings > Billing >
**API credits** > link a Console organization. Two limits: it links to **one** organization and you can't change that yourself, and
what is unused expires each month. If you have it: link it to the **production** organization and buy the small staging amount
separately. Included credit alone is not enough after launch: when it runs out, checks stop until the next month unless purchased
credit is there too.

## 2. Amounts

| Organization | Buy | Monthly spend limit | Auto-reload | Enough for |
|---|---|---|---|---|
| Staging (created 2026-12-05) | **$5** | **$10** | off | every test below, several times over |
| Production | **$20** (or the included credit) | **$25** until launch | off until launch | stage B deploys, the daily re-check, your phone tests |

These are recommendations; the smallest purchase Anthropic accepts is shown on its Billing page.

A spend limit stops requests when reached. The app then refuses new public text ("Couldn't check this right now"): nothing
unscreened appears, but nobody can post either. So at launch: raise the production limit and turn auto-reload on.

Where: platform.claude.com > Billing (credit, auto-reload) and the spend limit settings. Give Nearby its own **workspace** with its own
limit, so nothing else you build there can use it up.

## 3. What testing costs

Prices per million tokens: Haiku 4.5 (used today) $1 in, $5 out. Haiku 5.5: $0.10 in, $0.50 out, and about 30% more tokens for the
same text. Assumed: one screening is about 1,500 tokens in, 150 out. These are estimates; no successful call exists to measure.

| Test | Calls | Haiku 4.5 | Haiku 5.5 |
|---|---|---|---|
| Language calibration for public text (0373), 3 repeats | about 200 | $0.45 | $0.06 |
| Offer, availability, profile and gathering saves on the staging website | about 60 | $0.14 | $0.02 |
| Outage alert test M5 | about 40 | $0.09 | $0.01 |
| Typed asks, incl. idea 296's phrases (longer prompt, about 4,000 tokens) | about 60 | $0.29 | $0.04 |
| Offers with pictures, assistants, translation | about 50 | $0.20 | $0.03 |
| **All of it once** | about 410 | **about $1.20** | **about $0.16** |

Running cost later, screening only: 100 a day = about $7 a month (4.5) or $1 (5.5); 1,000 a day = about $68 or $9.

## 4. NEW finding: the model Nearby uses can be switched off with 60 days' notice

All 16 places that call Anthropic name `claude-haiku-4-5-20251001`. Anthropic lists it as **legacy**, and its "not retired before" date
was **15 October 2026**, which has passed. No retirement is announced today. Once it is retired, requests fail. With 0373 live that
means nobody could post public text or send a written offer until every function is changed and redeployed. (It would be noticed:
20270387 and 20270443 report exactly this failure, once those are live.)

**Recommendation: switch to `claude-haiku-5-5` BEFORE the calibration run**, so the languages are calibrated once, on the model that
stays (not retired before October 2027) and costs a tenth.

It is not a one-word change. From the code and Anthropic's migration guide:
1. The new model thinks first unless told not to, and thinking counts against the answer limit. Nearby's limits are 50 to 600 tokens,
   so answers could be cut off. Send `thinking: {"type": "disabled"}` for these short jobs.
2. All 16 read the first piece of the answer; they must pick the text piece.
3. The same answer needs about 30% more room: raise the limits accordingly.
4. A "refusal" answer is possible. For screening that must count as "not checked" (held), never as "fine".
5. Safety screening must be proven again: the calibration set (0373) plus offer examples, pass rule unchanged.

Plan: one shared helper (model, limits, reading the answer, refusal) used by all 16, tests for each point, then calibration on
staging. No app build needed. **Needs your yes**, because it changes what decides about people's text.

## 5. Once staging has credit, Claude runs, in this order

Calibration (shows which languages can be checked automatically; nothing switches on by itself) -> staging website saves -> M5 ->
typed asks. You type the key once: `node scripts/staging/provider-secrets.js set anthropic` (hidden input, refuses production's key).

Sources: [models](https://platform.claude.com/docs/en/about-claude/models/overview),
[model retirement](https://platform.claude.com/docs/en/about-claude/model-deprecations),
[Haiku 5.5 migration](https://platform.claude.com/docs/en/models/haiku-5-5/migration-guide),
[included credits](https://platform.claude.com/docs/en/about-claude/api-credits-for-subscribers).
