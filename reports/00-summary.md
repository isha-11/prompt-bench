# Slot 05: Final summary and quality checklist

Three prompt ladders, one pinned model, one test run per tier. This summary only collects numbers from the tier reports and their committed `meta.json` / `metrics.json` files. No API calls were made and no runs were added in this slot.

- **Model (every run):** provider `nvidia`, requested = actual `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning` (`config/model.json`; every `meta.json` reports this ID).
- **Decoding:** `temperature: 0`; `max_tokens` from `config/decoding.json`: `agnews` 1024, `banking77` 4096, `goemotions` 4096; never overridden in a scored run (`max_tokens_overridden: false`). Concurrency 2, RPM 35, timeout 60 s, max retries 5.
- **CIs:** 95% paired percentile bootstrap over examples, 1,000 resamples, seed 42. All scores are percentages.
- **Tier reports:** `reports/02-easy-agnews.md`, `reports/03-medium-banking77.md`, `reports/04-hard-goemotions.md`.

## Results across tiers

Primary metrics: accuracy and macro-F1 for the single-label tiers; micro-F1 and macro-F1 for GoEmotions (multi-label). Selection rule in every tier: best dev macro-F1.

| Tier | Dataset | Labels | Dev / test n | Baseline -> selected | Baseline dev (acc or micro / macro) | Selected dev (acc or micro / macro) | Selected test (acc or micro / macro) | Test invalid | Live calls / cache hits (tier) |
|---|---|---|---|---|---|---|---|---|---|
| Easy | AG News | 4, single | 400 / 1,000 | `v0_baseline` -> `v2_fewshot` | 85.3 [82.0, 88.5] / 85.2 [81.8, 88.4] | 87.0 [83.8, 90.3] / 87.1 [83.6, 90.2] | 80.9 [78.5, 83.3] / 80.5 [78.1, 82.8] | 2 (0.2%) | 2,580 / 20 |
| Medium | BANKING77 | 77, single | 400 / 1,000 | `v0_baseline` -> `v3_fewshot` | 74.0 [69.8, 78.3] / 72.5 [66.0, 74.5] | 82.0 [78.3, 85.8] / 82.4 [76.1, 84.2] | 80.8 [78.4, 83.2] / 80.8 [77.9, 82.6] | 11 (1.1%) | 2,600 / 0 |
| Hard | GoEmotions `simplified` | 28, multi | 500 / 1,000 | `v0_single_label` -> `v2_definitions` | 42.9 [38.9, 47.0] / 37.2 [30.6, 41.0] | 45.6 [41.7, 49.1] / 43.2 [35.8, 46.8] | 44.5 [42.1, 47.1] / 43.0 [37.3, 45.6] | 7 (0.7%) | 3,000 / 0 |

Selected minus baseline on dev (paired, same rows):

| Tier | Δ accuracy or micro-F1 [95% CI] | Δ macro-F1 [95% CI] | Distinguishable from noise? |
|---|---|---|---|
| AG News (`v2_fewshot` vs `v0`) | +1.7 [-0.5, 4.0] | +1.9 [-0.3, 4.0] | No |
| BANKING77 (`v3_fewshot` vs `v0`) | +8.0 [4.2, 12.0] | +9.9 [6.2, 13.8] | Yes |
| GoEmotions (`v2_definitions` vs `v0`) | +2.6 [-0.3, 5.7] | +6.0 [0.2, 11.0] | Macro-F1 only, barely |

Dev invalid rates for the baseline and selected variants: AG News 0 (0.0%) and 1 (0.3%); BANKING77 8 (2.0%) and 7 (1.8%); GoEmotions 1 (0.2%) and 4 (0.8%).

**Dev to test.** BANKING77 and GoEmotions test scores land inside the selected variant's dev CIs. AG News does not: test macro-F1 is 80.5 against 87.1 on dev (dev CI [83.6, 90.2]). Most of the drop is Sci/Tech recall (72.0 on dev, 57.2 on test, mostly predicted as Business). Picking the best of four on 400 dev rows favours a lucky draw, and the baseline was never scored on test, so this data cannot separate selection luck from a harder test slice.

## What each lever did on dev

### AG News (easy, 4 labels)

- **Definitions (v0 -> v1): no effect.** Macro-F1 +0.1 [-2.6, 2.9].
- **Few-shot, 8 examples (v1 -> v2): best point estimate, within noise.** Macro-F1 +1.7 [-0.5, 4.0], accuracy +1.5 [-0.7, 3.7].
- **Reasoning field (v2 -> v3): made it worse.** Macro-F1 -1.8 [-3.6, -0.2], accuracy -1.7 [-3.7, -0.2]. Both CIs exclude zero, though only narrowly. v3 falls back to v0's level (macro-F1 85.2), and `v2_fewshot` stays the selected variant.
- **Error patterns.** Sci/Tech read as Business when the story is about a tech company's money or deals (dev 24, test 70 rows; for example "Nortel lowers expectations"). Business read as World for strikes and government policy (dev 10, test 32 rows).

### BANKING77 (medium, 77 labels)

- **Definitions (v0 -> v1): clear gain.** Macro-F1 +7.2 [3.9, 11.1], accuracy +6.5 [3.0, 10.3]. This is the only step whose CI excludes zero.
- **Grouping into 9 families (v1 -> v2): within noise.** Macro-F1 +1.3 [-2.0, 4.3]. It cut invalid outputs from 8 to 2 by stopping the invented label `get_virtual_card`.
- **Targeted few-shot, 12 examples (v2 -> v3): within noise.** Macro-F1 +1.4 [-1.3, 4.0]. Errors on the 12 targeted pairs fell from 19 to 14, but the compact JSON few-shot turns brought in a new failure: valid JSON followed by a stray closing code fence (3 dev, 6 test), which the strict parser scores invalid.
- **Error patterns.** Near-neighbour intents: `card_about_to_expire` -> `order_physical_card` (4 dev, 5 test), `pending_transfer` -> `transfer_timing` (2 dev, 5 test), `direct_debit_payment_not_recognised` -> `card_payment_not_recognised` (7 test). Many of these texts fit both intents.

### GoEmotions (hard, 28 labels, multi-label)

- **Multi-label output (v0 -> v1): mixed.** Macro-F1 +3.9 [-0.6, 9.1] but micro-F1 -1.9 [-4.7, 1.1] and subset accuracy 38.0 -> 25.6. The model over-predicted (1.66 labels per row against 1.16 gold).
- **Definitions (v1 -> v2): helped on micro-F1.** Micro-F1 +4.5 [2.1, 7.0]; macro-F1 +2.2 [-2.6, 6.5] (within noise). Labels per row fell from 1.66 to 1.44. 24 of the 62 example cue phrases in these definitions are not found in a `train_pool` row with that label (for example "well done", "my bad"), against the slot rule. The lever is therefore "definitions plus some general-knowledge cue phrases". This was found in review and is recorded in the tier report. The prompts were not changed, because the test run had already been scored.
- **Few-shot, 29 examples (v2 -> v3): no help.** Micro-F1 -0.2 [-2.9, 2.4], macro-F1 -1.5 [-4.4, 1.5]. It made the model more conservative (1.25 labels per row) and raised `length` truncations from 4 to 13 of 500. These truncations were already present in v0, v1 and v2 (1, 1 and 4 rows), so few-shot made an existing failure more frequent rather than adding a new one.
- **Error patterns.** The model reads emotion into comments raters marked `neutral` (test: 207 of 326 `neutral` rows missed). It also over-predicts `disapproval` (180 predictions against 46 gold on test).

### Across tiers

- Definitions helped where labels are many and fine-grained (BANKING77 clearly; GoEmotions on micro-F1). They did nothing on AG News, whose four labels are self-explanatory.
- Few-shot examples never produced a step gain whose CI excludes zero, in any tier. They also raised invalid outputs in two tiers: in BANKING77 they introduced a new mode (stray code fences, none in v0 to v2), and in GoEmotions they made existing `length` truncations more frequent (4 to 13 of 500).
- Asking for reasoning (AG News v3) lowered dev scores against the few-shot prompt it was added to (macro-F1 -1.8 [-3.6, -0.2]) on a reasoning model that already thinks before answering.
- The pinned model is a reasoning model. Every tier has some empty answers cut off at `max_tokens` (`finish_reason: "length"`), and these are scored invalid.

## Eval-dataset quality checklist

| Item | Status | Notes |
|---|---|---|
| Task match | Met, with one known mismatch | Prompt output schemas use the labels in each `labels.json`. The parser strips at most one surrounding code fence and matches labels exactly and case-insensitively, with no fuzzy matching (`docs/harness.md`). Invalid counts are reported for every run. Mismatch: the GoEmotions prompts follow the slot rule that `neutral` never appears with other labels, but 18 dev and 30 test gold rows combine `neutral` with an emotion, so they cannot be matched exactly. |
| Real provenance | Met | All three datasets are real and externally labeled; no gold label is synthetic, model-generated or relabeled. AG News labels are source news categories (`annotations_creators: found`), not per-item human annotation. BANKING77 intents are expert-generated. GoEmotions is crowdsourced, with several raters per comment aggregated into `simplified` labels. |
| Human label quality | Partly known | AG News and BANKING77 cards report no inter-annotator agreement. GoEmotions has known rater disagreement and the card notes rater and domain biases; many GoEmotions "errors" are defensible alternative readings. Gold labels were never edited. |
| Representative distribution | Limited | Random stratified slices (seed 42) of the official test splits. English only, not production-sampled. GoEmotions slices are stratified by each row's rarest gold label, so they do not reproduce the natural label mix exactly. |
| Size and noise | Met, results noisy | Dev 400 / 400 / 500, test 1,000 per tier, with 95% bootstrap CIs. Per-label support is small: BANKING77 has 5-6 dev and 12-13 test rows per intent; GoEmotions `grief`, `relief`, `pride` and `nervousness` have 2 dev rows each and 2-4 test rows. Most step-to-step deltas have CIs that cross zero and should not be read as wins. |
| Splits and leakage | Met, with one breach of a prompt-grounding rule | Dev used for iteration; test scored exactly once per tier (one `runs/<dataset>/test/` directory each). No dev/test text duplicates, and no dev/test text in any `train_pool`. Overlap with the official train split is small and reported in `data/DATASETS.md` (dev / test rows: AG News 1 / 3, BANKING77 1 / 2, GoEmotions 5 / 5). Few-shot examples came only from `train_pool.jsonl`. Breach: some GoEmotions v2/v3 definition cue phrases were not grounded in `train_pool` (see GoEmotions above); this is not dev/test leakage. |
| Slicing metadata | Missing | No domain, difficulty or subgroup fields. Error analysis was by gold label, plus gold label count for GoEmotions. Subgroup performance is unknown. |
| Contamination | Unverifiable | All three are public benchmarks. Pretraining exposure cannot be verified, so absolute scores may be inflated. Within-tier comparisons of variants on the same slice and model are the signal. |
| License and PII | Recorded | AG News: `unknown` on the card (original corpus: research / non-commercial use). BANKING77: CC-BY-4.0. GoEmotions: Apache-2.0. GoEmotions comment text may contain personal information. AG News text is not committed; reports refer to AG News rows by ID and quote only short error excerpts from the other two datasets. |
| Output format | Met | Slices are JSONL with stable ids (`agnews-dev-0001` and so on) and a fixed `labels.json` per dataset. Predictions are stored per id with gold, raw output, parsed prediction, validity, error and `finish_reason`, and every committed run has one prediction per slice row. |

## What to try next

Test slices stay untouched. Any new idea is iterated and selected on dev only. A new test score needs a fresh holdout that the user explicitly approves.

1. **Two-stage GoEmotions calls.** First ask whether the comment expresses any emotion (neutral vs not), then classify emotions only for the non-neutral rows. This targets the biggest error, missed `neutral`.
2. **Grounded definitions rebuild.** Rewrite the GoEmotions definitions with cue phrases taken only from `train_pool`, and compare them with the current v2 on dev. This tests whether the general-knowledge phrases helped.
3. **Self-check pass.** Have the model review its own label set against the definitions (for example "is `disapproval` actually expressed, or just disagreement?") before answering. This targets GoEmotions over-prediction and BANKING77 near-neighbour intents.
4. **Label-order effects.** Shuffle or reverse the label list to see whether position biases choices, especially on AG News Business vs Sci/Tech and on BANKING77's long list.

## API usage

| Tier | Committed scored runs | Live calls | Cache hits |
|---|---|---|---|
| AG News | 4 dev + 1 test | 2,580 | 20 |
| BANKING77 | 4 dev + 1 test | 2,600 | 0 |
| GoEmotions | 4 dev + 1 test | 3,000 | 0 |
| **Total** | **15** | **8,180** | **20** |

Live calls count each row once. Retried requests (HTTP 429, 5xx, network errors or unusable replies, up to 5 per row; `docs/harness.md`) are recorded separately in each `meta.json` as `retries` and are not included above: AG News 31, BANKING77 12, GoEmotions 19, 62 in total.

Calls not in the committed runs:

- Three 256-token AG News pilot dev runs (v0-v2, 400 live calls each, 1,200 total). Their invalid rates (3, 27 and 35 of 400) led to the `max_tokens` fix; they were committed and then removed before the reruns, and remain in git history (removed in commit `2c09338`). `reports/02-easy-agnews.md` says "four" pilot runs were removed, but it lists invalid counts for only three, and git history has only three; the summary uses three.
- One 20-call AG News debug probe at `max_tokens` 1024. Its responses are the 20 cache hits in `runs/agnews/dev/v2_fewshot`.
- Preflight runs (5 uncached calls each) in every live slot, plus short reachability probes of other models during slot 02 model selection. These were not logged in run files, so their exact count is unknown.

**Interrupted or resumed runs:** none. Every committed run has `live_calls + cache_hits = n` and one prediction per slice row. The only cache hits are the 20 from the planned debug probe, not from a resume.

## Caveats

- One run per variant at temperature 0. Run-to-run variance of the serving stack is not measured.
- Selection on a point estimate among four variants overstates the winner's dev score (see AG News dev to test above).
- GoEmotions macro-F1 averages 28 labels, several with 2-4 rows, so its CIs are wide.
- All numbers come from one model. The ladders say nothing about how other models respond to the same levers.
