# Haiku 5.5 evaluation (owner approved 2026-12-19: STAGING ONLY; production needs its own approval)

**Status: prepared and tested offline. NO real model answer has been compared yet:** staging has no Anthropic key, so accuracy,
speed and real cost are unknown. Nothing is deployed; production and staging still use Haiku 4.5.

## 1. Checked against Anthropic's own pages (read 2026-12-19)

| | Haiku 4.5 (today) | Haiku 5.5 |
|---|---|---|
| Model ID | `claude-haiku-4-5-20251001` | `claude-haiku-5-5` (fixed ID, no date version) |
| Status | Active, **legacy** | Active, latest (released 7 Oct 2026) |
| Retirement | "not sooner than 15 Oct 2026": that date has passed. None announced; at least 60 days' notice; afterwards every call fails | not sooner than 7 Oct 2027 |
| Price per million tokens | $1 in, $5 out | $0.10 in, $0.50 out (prompts up to 100,000 tokens; Nearby's are far below) |
| Same text counts as | 1x | about 1.3x tokens |
| Reads pictures | yes | yes (large pictures cost up to about 2.5x the tokens) |

Pages: models/haiku-5-5/overview, models/haiku-4-5/overview, about-claude/model-deprecations, models/haiku-5-5/migration-guide
(platform.claude.com/docs).

## 2. What changed in the code (no behaviour change until a setting is switched)

- `supabase/functions/_shared/anthropicModel.js`: the model is chosen in ONE place, from the server setting `NEARBY_AI_MODEL`.
  Unset or unknown = today's model. Going back = removing the setting; no redeploy, no app build.
- All 16 places that call Anthropic use it. For 5.5: thinking off, 1.5x answer room, the text piece is picked by type.
- The provider **declining to answer** is now handled: screening sends that text to a person ("medium"). Before, it would have looked
  like an outage and, for group chat, been retried. It can never count as fine.
- A verdict records which model gave it. Today's request to 4.5 is byte-for-byte what it was.

## 3. The comparison (ready to run)

`scripts/trust-safety/model-comparison.js` runs Nearby's real screening code on both models with the same texts, alternating.
- 11 languages + names + emoji (the 0373 calibration set), 37 user texts, 24 business offers: harmless, harmful, borderline, and
  attempts to instruct the checker. All invented.
- Measures: harmful passed as fine (a miss), harmless stopped (a false alarm), unreadable / cut-off / declined answers, middle and
  95th-percentile response time, tokens, cost. Borderline texts are listed side by side, never scored.
- Proposed rule for suggesting the switch: **no miss at all**, no unusable answer, false alarms at most 2 in 100 above today's, no
  more harmless texts refused outright, and not slower than 1.5x. You decide; the script changes nothing.
- It stops at a money limit ($3 default). Expected cost, two rounds: about $0.70, nearly all of it Haiku 4.5.

Tested offline on both models (`model-comparison.test.js`): timeout, outage, overload, no credit, retired model, cut-off, empty,
nonsense and declined answers never come back as fine. Deno type check: no new warning in the 14 functions (compared with before).

NOT covered by the script: offer pictures, typed asks (idea 296), translation and the assistants. Those are run on staging after it, with the setting on.

## 4. What is needed, in order

1. Owner: $5 of credit on the STAGING Anthropic organization, spend limit $10, then in the terminal:
   `node scripts/staging/provider-secrets.js set anthropic` (hidden input; production's key is refused).
2. Claude: the comparison, then this page gets the real numbers.
3. If it passes: the 16 functions on staging with `NEARBY_AI_MODEL=claude-haiku-5-5`, language calibration (0373) on that model,
   website saves, outage test M5, typed asks.
4. Production: separate approval.
