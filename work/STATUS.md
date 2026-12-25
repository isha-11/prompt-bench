# Status

**Current slot: 04**

| Slot | Work | Needs | State |
|---|---|---|---|
| 01 | Harness, data slices, offline tests | — | done |
| U1 | **User:** put the provider key in `.env` on each live-builder machine (deepseek and grok), then mark U1 done | 01 | done |
| 02 | Easy: AG News prompt ladder + report | 01, U1 | done |
| 03 | Medium: BANKING77 prompt ladder + report | 01, U1, 02 | done |
| 04 | Hard: GoEmotions prompt ladder + report | 01, U1, 02 | review |
| 05 | Final summary + quality checklist | 02, 03, 04 | review |

`todo`, `doing`, `review`, `done`. Only the user sets `done` and moves the current slot on.

## Handover notes

Slot 01 is first. Follow `work/slots/01-harness-and-slices.md`. After slot 01 is merged, the user does U1: create `.env` with the provider key on each live-builder machine (deepseek and grok; not the claude reviewer). Slot 02 checks the key, picks the provider/model from the live `/models` list, writes `config/model.json` (provider, requested + actual model), runs preflight, and records the model in `reports/02-easy-agnews.md`. Later tiers pull that committed config and must get the same actual model ID.

U1 is done: the NVIDIA key is in `.env` on the grok and deepseek checkouts (not in the claude checkout), and `/models` accepted it. Slot 02 starts on deepseek.

Slot 02 (deepseek) pinned model: provider `nvidia`, requested = actual `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning`; preflight PASS (5/5 valid, same model ID). Note: `/models` lists ids that 404 (`Function ... not found for account`), time out, or return empty content on this account; the pinned model replies quickly and parses. AG News variants `v0_baseline`–`v3_reasoning` validated.

Slot 02 protocol fix: the pinned model is a reasoning model that spends completion tokens on `reasoning_content`; at the old `max_tokens` 256 default, empty/truncated `length` responses caused dev pilot invalid counts of 3/400 (v0), 27/400 (v1) and 35/400 (v2), every invalid row with `finish_reason: "length"`. Debug probe `EVAL_MAX_TOKENS=1024 node bin/evalkit.js run --prompt prompts/agnews/v2_fewshot.json --split dev --limit 20` gave 20/20 `finish_reason: "stop"`, 0 invalid (no 2048 retry needed). `DEFAULT_MAX_TOKENS` was raised to 1024 in `evalkit/config.js` (and docs/tests); the old 256-token dev runs were discarded and v0–v3 are rerun with the 1024 default. Final report numbers use 1024 (`meta.json` `max_tokens: 1024`).

Slot 02 result (reviewed clean and merged to `main`): dev v0–v3 each n=400 at `max_tokens: 1024` (v0 acc 85.25%/macro-F1 85.20%, v1 85.50%/85.33%, v2 87.00%/87.06%, v3 85.25%/85.23%; v2 live 380/cache 20 from the 1024 probe, others 400/0); selected `v2_fewshot` on dev macro-F1; single test run n=1,000: acc 80.9%, macro-F1 80.5% (95% CI 78.1–82.8%), invalid 2/1,000 (`length`). Full report: `reports/02-easy-agnews.md`. Later tiers pull `config/model.json` and must use actual model `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning`; rare `length` invalid outputs can still occur.

After slot 02 merge: added committed `config/decoding.json` with per-dataset `max_tokens` (`agnews` 1024 to match slot 02 runs, `banking77` 4096, `goemotions` 4096). `run` reads the value for the prompt's dataset; `preflight` uses the `agnews` value; each run records the value in `meta.json`; `compare` refuses mixed values. All variants and the test run in a tier must use the same value. Slots 03 and 04 must not edit `config/model.json` or `config/decoding.json`; their runs should record `max_tokens: 4096`.

Slot 03 result (reviewed and merged to `main`): built on grok, branch `slot-03`, provider `nvidia`, requested = actual `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning`; preflight PASS, `npm test` 75/75, `verify:slices` PASS, all prompts validate, `config/` unchanged from `main`. Dev n=400, every run `max_tokens: 4096` (not overridden): v0 acc 74.0 / macro-F1 72.5 (invalid 8), v1 80.5 / 79.7 (8), v2 81.3 / 81.0 (2), v3 82.0 / 82.4 (7). Only definitions (v0 -> v1) is a clear gain; v1 -> v2 and v2 -> v3 deltas have CIs spanning zero. Selected `v3_fewshot` on dev macro-F1; single test run n=1,000: acc 80.8% [78.4, 83.2], macro-F1 80.8% [77.9, 82.6], invalid 11 (1.1%: 6 stray closing code fence after valid JSON, 4 `length`, 1 unknown label). Full report: `reports/03-medium-banking77.md`.

Slot 04 (GoEmotions) notes: keep the current model pin and `goemotions` `max_tokens: 4096` (do not edit `config/`). Because the strict parser rejected valid JSON followed by a stray closing ```` ``` ```` in slot 03 v3 (3/400 dev, 6/1,000 test), include an explicit "raw JSON only, no markdown code fences" instruction and keep few-shot assistant turns pure JSON. `length` invalids were 1-5/400 on BANKING77 dev and 4/1,000 on test at 4096; GoEmotions is multi-label, so watch invalid rate and stop per the replan point if v0 exceeds 20% invalid or length truncation dominates.

Slot 04 result (ready for review by claude, offline): built on grok, branch `slot-04`, provider `nvidia`, requested = actual `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning`; preflight PASS, `npm test` 75/75, `verify:slices` PASS, all four prompts validate, `config/` unchanged from `main`. Dev n=500, every run `max_tokens: 4096` (not overridden): v0 micro-F1 42.9 / macro-F1 37.2 / subset 38.0 (invalid 1), v1 41.0 / 41.0 / 25.6 (1), v2 45.6 / 43.2 / 31.4 (4), v3 45.4 / 41.7 / 34.0 (13). Every invalid is an empty `length` answer; no code-fence or label parse failures. Only definitions (v1 -> v2 micro-F1 +4.5 [2.1, 7.0]) is a clear step gain; few-shot did not help. Selected `v2_definitions` on dev macro-F1; single test run n=1,000: micro-F1 44.5 [42.1, 47.1], macro-F1 43.0 [37.3, 45.6], subset 31.1, invalid 7 (0.7%, all `length`). Main errors: under-predicting `neutral` and over-predicting `disapproval`. Full report: `reports/04-hard-goemotions.md`. Review finding, corrected in the report: 24 of 62 parenthetical cue phrases in the v2/v3 definitions (for example "well done", "my bad") have no `train_pool` row with that label, against the slot's grounding rule; not dev/test leakage; prompts and runs kept unchanged to avoid tuning after test. Second review round (report only): corrected the v1 over-prediction label list and the `goemotions-test-0043` quote, and added a caveat that the shared user message says "Classify the emotions" while the v0 system message asks for one label (no visible effect; v0 averaged 1.00 labels per row; prompt unchanged).

Slot 05 (final summary): taken over by grok at the user's request (planned for deepseek). Branch `slot-05` is cut from `slot-04` (including the review fix), because slot 04 is not yet merged to `main`; merge `slot-04` first. Offline only: no API calls, no new `runs/`. Result (ready for review): `reports/00-summary.md` with the cross-tier table, per-tier levers and error patterns, quality checklist, next levers and API usage (8,180 live calls and 20 cache hits in the 15 committed runs, plus 1,200 calls in the removed slot 02 pilot runs; no interrupted or resumed runs). Every quoted metric was checked against `metrics.json`/`meta.json` with an offline script; `runs/` unchanged from `slot-04`; `npm test` 75/75.

Slot 01 is done and merged to `main` (built on the grok machine, reviewed by claude). Slices are committed under `data/` (agnews 400/1,000, banking77 400/1,000, goemotions 500/1,000) and `npm test` (73 offline tests) and `npm run verify:slices` pass. Notes for later slots: GoEmotions `grief`, `relief`, `pride` and `nervousness` have only 2 gold rows in dev and 2-4 in test, so per-label scores for them are noisy; few-shot examples come only from `data/<name>/train_pool.jsonl`; `config/model.json` is now created in slot 02 (committed), and `run` needs a non-null `actual_model`; `--limit` debug runs go to `cache/debug-runs/`, not `runs/`.

Separate harnesses per model, coordinated only through the private git remote: G = grok/opencode machine (builds 01 offline, 03, 04; needs the key before 03); D = deepseek/opencode machine (builds 02, 05; needs the key before 02); C = claude machine (reviews 01, 04 offline; no API key needed). Each has its own checkout, `node_modules/`, `.env`, `cache/` and agent session. Each slot is built, tested, and committed on one machine; a reviewer checks out the pushed `slot-NN` branch in its own checkout. Only the user merges to `main` and pushes `main`.

## Decisions and targets

Settled by the user. If one looks wrong, stop and say why. Report missed targets; do not change them.

| Topic | Decision or target | Reason |
|---|---|---|
| Purpose | Learning exercise: evaluate prompts and improve them with pre-planned levers; the baseline must leave room | Learn prompt evaluation and iteration on real data |
| Stack | Node.js 20+ (LTS), plain JavaScript ESM, no build step; built-in `fetch` and `node:test`; npm dependencies pinned in `package.json`/`package-lock.json`; CLI `node bin/evalkit.js` | User preference for JavaScript |
| Datasets | AG News (easy), BANKING77 (medium), GoEmotions `simplified` (hard) | Real, human/source-labeled; difficulty rises from 4 clear topics to 77 overlapping intents to 28-label ambiguity |
| Data provenance | Only real dataset labels; no synthetic, model-generated, or manually relabeled gold labels | Ground truth must be independent of the prompt/model being tested |
| Slices | Seed 42, shuffled, stratified: AG News dev 400 / test 1,000; BANKING77 dev 400 / test 1,000; GoEmotions dev 500 / test 1,000 | Enough per-label support; GoEmotions test is 1,000 for rare labels |
| Train data | Official `train` split used only via `data/<name>/train_pool.jsonl` for few-shot examples | Few-shot examples must be real and separate from dev/test |
| Holdout | Iterate on dev; select one variant on dev; score it once on test with `--allow-test`; never tune after seeing test | Prevent overfitting the prompt to the eval |
| Coordination | Private git remote (`origin`) is the source of truth; `main` is integration; agents push only their `slot-NN` branch; user merges and pushes `main`; one slot at a time, each slot complete on one machine | Builds happen on separate machines for separate models |
| Separate harnesses | One checkout per model, each with its own `node_modules/`, `.env`, `cache/`, agent session; never a shared folder. Machine-local files are gitignored. Code, `data/`, prompts, `runs/`, reports, `config/model.json` are committed | Secrets and machine state must not travel; reviewers and later slots need the real outputs |
| API | NVIDIA NIM primary; Gemini OpenAI-compatible free tier fallback (Gemma 4); provider-agnostic runner. `.env` holds API key(s) only | Free, enough daily requests for 400–1,000-call runs; no card |
| Model pin | `config/model.json` (committed) stores provider, requested model, actual model; created in slot 02; later tiers pull it and must get the same actual model ID | Prompt comparisons are valid only on one model |
| Decoding | Temperature 0; per-dataset `max_tokens` in `config/decoding.json` (`agnews` 1024, `banking77` 4096, `goemotions` 4096; debug override `EVAL_MAX_TOKENS`); same provider/model/settings across variants and test within a tier; record in `meta.json` | Reproducible comparisons; raised from 256 in slot 02 because the pinned reasoning model spent completion tokens on `reasoning_content`, truncating outputs; harder tiers get larger ceilings |
| Labels | Canonical labels in `labels.json`. BANKING77 normalizes only `Refund_not_showing_up` -> `refund_not_showing_up` and `reverted_card_payment?` -> `reverted_card_payment`. Parser matches labels case-insensitively and exactly; no fuzzy matching | Prompt output schema must match gold labels |
| Metrics | Single-label: accuracy, macro-F1, per-label precision/recall/F1/support, confusion matrix, invalid rate. Multi-label: micro and macro precision/recall/F1, subset accuracy, per-label P/R/F1/support, mean predicted vs gold labels, invalid rate. 95% paired-bootstrap CI, 1,000 resamples, seed 42 | Precision/recall/accuracy with visible sampling noise |
| Targets | No score targets. Process targets: every planned variant runs on full dev; the selected variant runs on test exactly once; data quality checks pass; test labels are never edited; run outputs are committed | Learning exercise; results are unknown before running |
