# Slot 04: Hard — GoEmotions prompt ladder

## Summary

- **Dataset:** GoEmotions `simplified` (28 labels: 27 emotions + `neutral`, multi-label), dev slice n=500, test slice n=1,000 (`data/goemotions/`).
- **Provider:** `nvidia` (`https://integrate.api.nvidia.com/v1`).
- **Requested model:** `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning` (`config/model.json`).
- **Actual model ID returned:** `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning` (preflight and every dev/test run; same ID as `reports/02-easy-agnews.md`).
- **Decoding:** `temperature: 0`, `max_tokens: 4096` (the `goemotions` entry of `config/decoding.json`, not overridden), concurrency 2, RPM 35, timeout 60 s, max retries 5. Same provider, model and settings for every variant and the test run.
- **Date:** 2026-12-24 (runs logged 2026-12-25 03:53–07:01 UTC). Built on the grok machine, branch `slot-04`.
- **Selected on dev:** `v2_definitions` (highest dev macro-F1, 43.2%).
- **Test (single run, n=1,000):** micro-F1 44.5% [42.1, 47.1], macro-F1 43.0% [37.3, 45.6], subset accuracy 31.1%, invalid 7 (0.7%).

## Preflight

`node bin/evalkit.js preflight` (5 live AG News dev calls at the `agnews` ceiling of 1024): every response reported `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning`, all 5 outputs parsed, result **PASS**. This equals `actual_model` in `config/model.json`. `npm test`: 75 pass, 0 fail.

## Prompts

All four use `dataset: "goemotions"`, `output_schema: "multi"`, the 28 canonical labels from `labels.json`, and no dev/test text. Every system prompt and the shared user template say to output raw JSON only, with no markdown or code fences (the slot 03 handover note).

**Definitions are not fully grounded in `train_pool.jsonl`.** The slot requires v2/v3 definitions to be grounded only in the label names and `train_pool.jsonl`. The definition text follows the label names, but each line also carries example cue phrases in parentheses, and 24 of those 62 phrases do not appear in any `train_pool` row with that label (word-boundary, case-insensitive match). Two are descriptions rather than phrases (anger "swearing in fury", caring "comfort"); the other 22 are cue phrases written from general knowledge:

| Label | Cue phrases with no `train_pool` row of that label |
|---|---|
| admiration | "well done" |
| annoyance | "ugh", "so annoying" |
| approval | "good point", "that works" |
| disappointment | "let down", "too bad it was not better" |
| disapproval | "that's not right", "bad idea" |
| excitement | "can't wait" |
| joy | "so good" |
| love | "<3" |
| optimism | "it will get better" |
| realization | "oh I see", "I thought ... but" |
| relief | "glad it's over", "phew", "at least nothing bad happened" |
| remorse | "my bad" |
| surprise | "no way", "I can't believe", "shocked" |

The other 38 phrases each occur in at least one `train_pool` row with that label. v3 uses the same system prompt as v2, so it carries the same phrases. This is a breach of the slot's grounding rule, not dev/test leakage: no dev or test text was used to write the prompts. The prompts and runs were kept as they are, because editing the prompts after the test run would be tuning after seeing test. Read the v2 and v3 results as "definitions plus general-knowledge cue phrases", not as definitions grounded in training data only.

| Variant | Path | Lever | `prompt_sha256` |
|---|---|---|---|
| v0 | `prompts/goemotions/v0_single_label.json` | Zero-shot; list of 28 labels; choose exactly one; `{"labels": ["<label>"]}` | `bee3e4465beebebf937535742862cfa2c3e9e890bc8ff4dfce60ad64550545e2` |
| v1 | `prompts/goemotions/v1_multi_basic.json` | Zero-shot; every emotion that clearly applies (one or more); `neutral` only alone | `66c8fcca0e36313734c4ad10ba056870224f14e247fc73fb2555e8f517344b04` |
| v2 | `prompts/goemotions/v2_definitions.json` | v1 plus a one-line definition per label, with contrasts for the overlapping pairs named in the slot (annoyance/anger, admiration/approval, sadness/disappointment, love/caring, excitement/joy, disapproval/disgust, confusion/curiosity, realization/surprise, remorse/embarrassment, grief/sadness, nervousness/fear) | `430124252e1f52078b5bfd3a586550d342f90c09260671aecaa6d0ee96aebb92` |
| v3 | `prompts/goemotions/v3_fewshot.json` | v2 plus 29 `train_pool` few-shot examples | `f536ac6413bc89c7e161a0258a7ee9dc5665c9b957b3468d37f23049770ee7bf` |

### v3 few-shot examples

29 examples, one or more for each of the 28 labels; 11 have 2+ gold labels (two have 3); the rare dev/test labels `grief`, `relief`, `pride`, `nervousness` and `embarrassment` each have at least one. Gold labels are copied unchanged from `train_pool.jsonl`. Train rows whose gold combines `neutral` with an emotion were not used, because the prompt rule says `neutral` never appears with other labels. Each few-shot user turn uses the same user template as the real query; each assistant turn is pure JSON (`{"labels": [...]}`, labels in `labels.json` order).

| Train id | Gold labels |
|---|---|
| `goemotions-train-0177` | admiration, approval |
| `goemotions-train-0187` | amusement, love |
| `goemotions-train-0037` | anger, annoyance, disgust |
| `goemotions-train-0093` | annoyance, disapproval |
| `goemotions-train-0159` | caring |
| `goemotions-train-0005` | confusion, curiosity, realization |
| `goemotions-train-0085` | desire |
| `goemotions-train-0343` | disappointment |
| `goemotions-train-0029` | disapproval, disgust |
| `goemotions-train-0145` | embarrassment |
| `goemotions-train-0364` | excitement |
| `goemotions-train-0054` | fear, surprise |
| `goemotions-train-0081` | gratitude |
| `goemotions-train-0062` | grief, sadness |
| `goemotions-train-0111` | joy |
| `goemotions-train-0617` | nervousness |
| `goemotions-train-0088` | optimism |
| `goemotions-train-0329` | pride |
| `goemotions-train-0491` | relief |
| `goemotions-train-0016` | remorse |
| `goemotions-train-0003` | neutral |
| `goemotions-train-0077` | gratitude, realization |
| `goemotions-train-0182` | admiration, excitement |
| `goemotions-train-0032` | amusement, joy |
| `goemotions-train-0255` | sadness |
| `goemotions-train-0100` | love |
| `goemotions-train-0066` | curiosity |
| `goemotions-train-0057` | anger |
| `goemotions-train-0014` | neutral |

`validate-prompt` output for all four: `OK prompts/goemotions/v0_single_label.json`, `OK prompts/goemotions/v1_multi_basic.json`, `OK prompts/goemotions/v2_definitions.json`, `OK prompts/goemotions/v3_fewshot.json`.

## Dev results (n=500 each)

Deltas are against v0 with paired-bootstrap 95% CIs (1,000 resamples, seed 42), from `node bin/evalkit.js compare`.

| Variant | Micro-F1 [95% CI] | Δ micro vs v0 [95% CI] | Macro-F1 [95% CI] | Δ macro vs v0 [95% CI] | Subset acc. | Invalid | Mean gold / pred labels | Live / cache | Retries |
|---|---|---|---|---|---|---|---|---|---|
| `v0_single_label` | 42.9 [38.9, 47.0] | — | 37.2 [30.6, 41.0] | — | 38.0 | 1 (0.2%) | 1.16 / 1.00 | 500 / 0 | 1 |
| `v1_multi_basic` | 41.0 [37.5, 44.4] | -1.9 [-4.7, 1.1] | 41.0 [34.3, 44.6] | +3.9 [-0.6, 9.1] | 25.6 | 1 (0.2%) | 1.16 / 1.66 | 500 / 0 | 6 |
| `v2_definitions` | 45.6 [41.7, 49.1] | +2.6 [-0.3, 5.7] | 43.2 [35.8, 46.8] | +6.0 [0.2, 11.0] | 31.4 | 4 (0.8%) | 1.16 / 1.44 | 500 / 0 | 1 |
| `v3_fewshot` | 45.4 [41.5, 49.2] | +2.4 [-0.5, 5.7] | 41.7 [34.8, 45.8] | +4.5 [-0.8, 9.0] | 34.0 | 13 (2.6%) | 1.16 / 1.25 | 500 / 0 | 8 |

Micro and macro precision / recall:

| Variant | Micro P | Micro R | Macro P | Macro R |
|---|---|---|---|---|
| `v0_single_label` | 46.5 | 39.9 | 40.7 | 39.4 |
| `v1_multi_basic` | 34.9 | 49.8 | 37.9 | 57.4 |
| `v2_definitions` | 41.1 | 51.0 | 41.6 | 54.1 |
| `v3_fewshot` | 43.8 | 47.1 | 41.5 | 48.7 |

Step-by-step deltas (same `compare` command, first run as base):

| Step | Δ micro-F1 [95% CI] | Δ macro-F1 [95% CI] |
|---|---|---|
| v1 -> v2 (definitions) | +4.5 [2.1, 7.0] | +2.2 [-2.6, 6.5] |
| v2 -> v3 (few-shot) | -0.2 [-2.9, 2.4] | -1.5 [-4.4, 1.5] |

Every invalid output in every dev run is an empty answer with `finish_reason: "length"`: the model spent all 4,096 tokens on reasoning. No output failed to parse because of code fences, prose or an unknown label.

## Selection

`v2_definitions` has the highest dev macro-F1 (43.2 vs 41.7 for v3, 41.0 for v1, 37.2 for v0), so it is selected; no tie-break was needed. It also has the highest dev micro-F1 (45.6). Its macro-F1 lead over v3 and v1 is inside the noise (CIs above span zero); it is the only variant whose macro-F1 gain over v0 has a CI that excludes zero, and only just (+6.0 [0.2, 11.0]).

## Best dev variant: `v2_definitions` per label (dev, n=500)

Macro-F1 averages these 28 labels (all have dev support > 0).

| Label | Precision | Recall | F1 | Support | Predicted |
|---|---|---|---|---|---|
| admiration | 52.9 | 78.3 | 63.2 | 46 | 68 |
| amusement | 50.0 | 80.0 | 61.5 | 25 | 40 |
| anger | 35.3 | 63.2 | 45.3 | 19 | 34 |
| annoyance | 19.6 | 33.3 | 24.7 | 27 | 46 |
| approval | 38.5 | 31.3 | 34.5 | 32 | 26 |
| caring | 13.8 | 30.8 | 19.0 | 13 | 29 |
| confusion | 38.5 | 35.7 | 37.0 | 14 | 13 |
| curiosity | 33.3 | 22.2 | 26.7 | 27 | 18 |
| desire | 28.6 | 57.1 | 38.1 | 7 | 14 |
| disappointment | 31.3 | 35.7 | 33.3 | 14 | 16 |
| disapproval | 20.3 | 69.6 | 31.4 | 23 | 79 |
| disgust | 38.9 | 63.6 | 48.3 | 11 | 18 |
| embarrassment | 33.3 | 66.7 | 44.4 | 3 | 6 |
| excitement | 20.0 | 44.4 | 27.6 | 9 | 20 |
| fear | 60.0 | 85.7 | 70.6 | 7 | 10 |
| gratitude | 96.4 | 81.8 | 88.5 | 33 | 28 |
| grief | 100.0 | 50.0 | 66.7 | 2 | 1 |
| joy | 36.7 | 73.3 | 48.9 | 15 | 30 |
| love | 76.2 | 80.0 | 78.0 | 20 | 21 |
| nervousness | 16.7 | 50.0 | 25.0 | 2 | 6 |
| optimism | 28.0 | 41.2 | 33.3 | 17 | 25 |
| pride | 11.1 | 50.0 | 18.2 | 2 | 9 |
| realization | 30.0 | 21.4 | 25.0 | 14 | 10 |
| relief | 28.6 | 100.0 | 44.4 | 2 | 7 |
| remorse | 100.0 | 40.0 | 57.1 | 5 | 2 |
| sadness | 37.5 | 42.9 | 40.0 | 14 | 16 |
| surprise | 18.8 | 46.2 | 26.7 | 13 | 32 |
| neutral | 69.4 | 41.0 | 51.5 | 166 | 98 |

### Label cardinality (dev, `v2_definitions`)

Mean gold labels 1.16 per row, mean predicted 1.44. 18 dev rows have gold `neutral` together with an emotion, which the prompt rule (`neutral` never with other labels) cannot match exactly.

| Gold labels per row | Rows | Mean predicted labels | Subset accuracy |
|---|---|---|---|
| 1 | 427 | 1.42 | 34.9 |
| 2 | 64 | 1.58 | 10.9 |
| 3+ | 9 | 1.56 | 11.1 |

Predicted label counts: 0 (invalid) 4, 1 label 315, 2 labels 143, 3 labels 32, 4 labels 5, 5 labels 1.

## Selected variant on test: missed and extra labels

`v2_definitions`, test n=1,000. "Missed" = gold label not predicted (false negatives, including the 7 invalid rows); "extra" = predicted label not in gold (false positives).

| Top missed label | Missed | Gold support |
|---|---|---|
| neutral | 207 | 326 |
| annoyance | 39 | 64 |
| approval | 38 | 64 |
| curiosity | 37 | 49 |
| admiration | 23 | 92 |
| confusion | 22 | 28 |
| disappointment | 20 | 26 |
| anger | 19 | 35 |
| optimism | 18 | 33 |
| realization | 18 | 25 |

| Top extra label | Extra | Times predicted |
|---|---|---|
| disapproval | 149 | 180 |
| annoyance | 79 | 104 |
| admiration | 60 | 129 |
| neutral | 57 | 176 |
| surprise | 55 | 72 |
| approval | 53 | 79 |
| excitement | 49 | 60 |
| amusement | 44 | 92 |
| disappointment | 37 | 43 |
| desire | 35 | 43 |

The same pattern holds on dev for every variant: the model reads emotion into comments that raters marked `neutral` (dev `neutral` recall 30.7–41.0% across v0–v3), and over-uses `disapproval` (79 predictions for 23 gold on v2 dev; 180 for 46 on test).

## Test result (selected variant, single run)

Command: `node bin/evalkit.js run --prompt prompts/goemotions/v2_definitions.json --split test --allow-test`. Run once; nothing was tuned or rerun afterwards.

| Metric | Value |
|---|---|
| n | 1,000 |
| Micro-F1 [95% CI] | 44.5 [42.1, 47.1] (P 39.8 / R 50.6) |
| Macro-F1 [95% CI] | 43.0 [37.3, 45.6] (P 40.0 / R 54.6, 28 labels) |
| Subset accuracy | 31.1 |
| Invalid | 7 (0.7%), all empty answers with `finish_reason: "length"` |
| Mean gold / predicted labels | 1.15 / 1.47 |
| Live calls / cache hits / retries | 1,000 / 0 / 3 |

Test micro-F1 and macro-F1 are within 1.1 points of dev (45.6 / 43.2) and inside the dev CIs.

Test label cardinality: 1 gold label 857 rows (mean predicted 1.41, subset accuracy 33.3%); 2 gold labels 132 rows (1.78, 18.9%); 3+ gold labels 11 rows (2.00, 9.1%). 30 test rows have gold `neutral` with an emotion.

## Error examples (selected variant, test)

Real rows from `runs/goemotions/test/v2_definitions/predictions.jsonl`.

| Id | Text | Gold | Predicted |
|---|---|---|---|
| `goemotions-test-0007` | Also one of my favorite parts of this story. | neutral | admiration |
| `goemotions-test-0034` | Probably [NAME] tbh. I feel like what [NAME] did in the long run was a bit scummier, not by much tho. | neutral | disapproval |
| `goemotions-test-0043` | Have you pulled an updated Batch Guidance sheet? If your tossing a lot of coffee out, it sounds like you might be brewing too much. | neutral | caring |
| `goemotions-test-0025` | Nice, I saw them during the Demo and was pretty impressed | admiration, approval | admiration |
| `goemotions-test-0003` | Not yet! But I waiting for a miracle any year now!! | desire, surprise | desire, excitement, optimism |
| `goemotions-test-0009` | Here, kiddo. Happy cake day. You need it more than I do. | caring, excitement | caring, joy |
| `goemotions-test-0019` | Dumb question: what's a gilding train? | annoyance, confusion, neutral | curiosity |
| `goemotions-test-0020` | Ok, thats my thinking too. If [NAME] really only gets 180 anyone who didn't make that deal (like us) is pretty dang foolish. | annoyance, disappointment | approval, disapproval |
| `goemotions-test-0028` | Yeah 150 is a little much. Reverting to 125 would be perfect | realization | annoyance, approval, disapproval |
| `goemotions-test-0343` | I felt bad for laughing | embarrassment | sadness |
| `goemotions-test-0510` | I mean, a lot of animals I've seen get terrified of regular stuffed animals, imagine having your fears super sized like that | fear, nervousness | amusement |
| `goemotions-test-0157` | Don’t I know it! I can’t believe this breading station thing is so enormous. | surprise | INVALID: empty answer, `finish_reason: "length"` |

Several of these are arguable rather than clear model errors: "Also one of my favorite parts" reads as admiration or love to many readers, "I felt bad for laughing" fits sadness or remorse as well as embarrassment, and `goemotions-test-0019` has gold `neutral` together with two emotions, which no prompt following the "neutral alone" rule can match.

## Which levers helped on dev

- **Multi-label output (v0 -> v1): mixed, not a clear win.** Allowing several labels raised macro-F1 by +3.9 [-0.6, 9.1] (recall on smaller labels went up) but lowered micro-F1 by -1.9 [-4.7, 1.1] and subset accuracy from 38.0 to 25.6. The model over-predicted (1.66 labels per row vs 1.16 gold), mostly `disapproval` (91 predictions for 23 gold, 76 of them wrong), then by wrong predictions `annoyance` (44), `approval` (37), `surprise` (34), `amusement` (33) and `excitement` (33).
- **Definitions (v1 -> v2): helped.** The lever is definitions plus cue phrases, 22 of which are not grounded in `train_pool` (see Prompts). Micro-F1 +4.5 [2.1, 7.0], the only step-to-step change whose CI excludes zero. Precision rose (micro P 34.9 -> 41.1), predicted labels per row fell from 1.66 to 1.44, and `neutral` recall rose from 30.7 to 41.0. The macro-F1 step (+2.2 [-2.6, 6.5]) is inside the noise. Against v0, v2 is the only variant whose macro-F1 CI excludes zero (+6.0 [0.2, 11.0]).
- **Few-shot (v2 -> v3): did not help.** Micro-F1 -0.2 [-2.9, 2.4] and macro-F1 -1.5 [-4.4, 1.5], both inside the noise. The examples made the model more conservative (1.25 labels per row; subset accuracy 31.4 -> 34.0; `disapproval` predictions 79 -> 56), but recall fell (macro R 54.1 -> 48.7), and `length` truncations rose from 4 to 13 of 500, each counted as an empty prediction. It did not fix the main error, `neutral` recall (41.0 -> 40.4).

## Caveats

- **Public benchmark.** GoEmotions is public; the model's pretraining exposure cannot be verified, so absolute scores may be inflated. The signal is the within-tier comparison of variants on the same slice and model.
- **Definition grounding.** 24 of the 62 parenthetical cue phrases in the v2/v3 definitions are not found in a `train_pool` row with that label, against the slot rule (see Prompts). Prompts and runs were left unchanged to avoid tuning after test.
- **v0 prompt wording.** The v0 system message asks for exactly one label, but its user message (shared with v1–v3) says "Classify the emotions" and shows `{"labels": [...]}`. The model followed the system message (1.00 predicted labels per row), so this had no visible effect; the prompt was left unchanged.
- **Single run.** One run per variant at temperature 0; no repeat runs, so run-to-run variance of the API is not measured.
- **Slice source.** Dev and test are stratified random slices of the official GoEmotions test split (`data/DATASETS.md`), not production traffic.
- **Confidence intervals.** Dev CIs are wide (±3.5–4 points for micro-F1, wider for macro-F1). Most step-to-step deltas are inside the noise; only v1 -> v2 micro-F1 and v0 -> v2 macro-F1 exclude zero.
- **Annotator disagreement and ambiguity.** Labels are aggregated crowd ratings of short, often sarcastic Reddit comments; many errors above are defensible alternative readings. No perfect score is expected, and gold labels were not edited.
- **`neutral` with emotions.** The slot requires "neutral only when no emotion applies and never with other labels", but 18 dev and 30 test gold rows combine `neutral` with an emotion. Those rows cannot be exact matches for v1–v3, which caps subset accuracy slightly.
- **Rare-label support is small.** Per-label scores for these labels rest on a handful of rows and swing heavily with one prediction:

| Label | Dev support | Test support |
|---|---|---|
| grief | 2 | 2 |
| nervousness | 2 | 4 |
| pride | 2 | 3 |
| relief | 2 | 2 |
| embarrassment | 3 | 7 |
| remorse | 5 | 10 |
| desire | 7 | 15 |
| fear | 7 | 15 |

  Macro-F1 averages all 28 labels equally, so these few rows move it a lot; this is why macro-F1 CIs are wider than micro-F1 CIs.
- **`length` truncation.** At `max_tokens: 4096` the reasoning model still sometimes returns an empty answer (dev 1–13 per 500, test 7 per 1,000). These rows score as empty predictions.

## Commands used

```sh
git fetch origin --prune
git switch main
git pull --ff-only
git switch -c slot-04
npm test
node bin/evalkit.js preflight
node bin/evalkit.js validate-prompt prompts/goemotions/v0_single_label.json
node bin/evalkit.js validate-prompt prompts/goemotions/v1_multi_basic.json
node bin/evalkit.js validate-prompt prompts/goemotions/v2_definitions.json
node bin/evalkit.js validate-prompt prompts/goemotions/v3_fewshot.json
node bin/evalkit.js run --prompt prompts/goemotions/v0_single_label.json --split dev
node bin/evalkit.js run --prompt prompts/goemotions/v1_multi_basic.json --split dev
node bin/evalkit.js run --prompt prompts/goemotions/v2_definitions.json --split dev
node bin/evalkit.js run --prompt prompts/goemotions/v3_fewshot.json --split dev
node bin/evalkit.js compare --runs runs/goemotions/dev/v0_single_label runs/goemotions/dev/v1_multi_basic runs/goemotions/dev/v2_definitions runs/goemotions/dev/v3_fewshot
node bin/evalkit.js compare --runs runs/goemotions/dev/v1_multi_basic runs/goemotions/dev/v2_definitions
node bin/evalkit.js compare --runs runs/goemotions/dev/v2_definitions runs/goemotions/dev/v3_fewshot
node bin/evalkit.js run --prompt prompts/goemotions/v2_definitions.json --split test --allow-test
```

Missed/extra label counts, cardinality tables and error examples were computed offline from the committed `predictions.jsonl` and `metrics.json` files.
