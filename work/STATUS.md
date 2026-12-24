# Status

**Current slot: 01**

| Slot | Work | Needs | State |
|---|---|---|---|
| 01 | Harness, data slices, offline tests | — | todo |
| U1 | **User:** put API key in `.env`, then mark U1 done | 01 | todo |
| 02 | Easy: AG News prompt ladder + report | 01, U1 | todo |
| 03 | Medium: BANKING77 prompt ladder + report | 01, U1, 02 | todo |
| 04 | Hard: GoEmotions prompt ladder + report | 01, U1, 02 | todo |
| 05 | Final summary + quality checklist | 02, 03, 04 | todo |

`todo`, `doing`, `review`, `done`. Only the user sets `done` and moves the current slot on.

## Handover notes

Slot 01 is first. Follow `work/slots/01-harness-and-slices.md`. After slot 01 is merged, the user does U1 (create `.env`). Slot 02 starts with `preflight`, picks and pins the project model, and records its exact ID in `reports/02-easy-agnews.md`; later tiers must use the same model.

## Decisions and targets

Settled by the user. If one looks wrong, stop and say why. Report missed targets; do not change them.

| Topic | Decision or target | Reason |
|---|---|---|
| Purpose | Learning exercise: evaluate prompts and improve them with pre-planned levers; the baseline must leave room | Learn prompt evaluation and iteration on real data |
| Datasets | AG News (easy), BANKING77 (medium), GoEmotions `simplified` (hard) | Real, human/source-labeled; difficulty rises from 4 clear topics to 77 overlapping intents to 28-label ambiguity |
| Data provenance | Only real dataset labels; no synthetic, model-generated, or manually relabeled gold labels | Ground truth must be independent of the prompt/model being tested |
| Slices | Seed 42, shuffled, stratified: AG News dev 400 / test 1,000; BANKING77 dev 400 / test 1,000; GoEmotions dev 500 / test 1,000 | Enough per-label support; GoEmotions test is 1,000 for rare labels |
| Train data | Official `train` split used only via `data/<name>/train_pool.jsonl` for few-shot examples | Few-shot examples must be real and separate from dev/test |
| Holdout | Iterate on dev; select one variant on dev; score it once on test with `--allow-test`; never tune after seeing test | Prevent overfitting the prompt to the eval |
| API | NVIDIA NIM primary; Gemini OpenAI-compatible free tier fallback (Gemma 4); provider-agnostic runner | Free, enough daily requests for 400–1,000-call runs; no card |
| Model pin | Slot 02 picks the model from the live `/models` list, records requested + actual ID in `reports/02-easy-agnews.md`; later tiers must use the same actual model ID | Prompt comparisons are valid only on one model |
| Decoding | Temperature 0, `max_tokens` 256 (env-overridable), same provider/model/settings across variants; record in `meta.json` | Reproducible comparisons |
| Labels | Canonical labels in `labels.json`. BANKING77 normalizes only `Refund_not_showing_up` -> `refund_not_showing_up` and `reverted_card_payment?` -> `reverted_card_payment`. Parser matches labels case-insensitively and exactly; no fuzzy matching | Prompt output schema must match gold labels |
| Metrics | Single-label: accuracy, macro-F1, per-label precision/recall/F1/support, confusion matrix, invalid rate. Multi-label: micro and macro precision/recall/F1, subset accuracy, per-label P/R/F1/support, mean predicted vs gold labels, invalid rate. 95% paired-bootstrap CI, 1,000 resamples, seed 42 | Precision/recall/accuracy with visible sampling noise |
| Targets | No score targets. Process targets: every planned variant runs on full dev; the selected variant runs on test exactly once; data quality checks pass; test labels are never edited | This is a learning exercise; scores are unknown before running |
