# Slot 01: Harness and data slices

**Goal:** A working, offline-tested evaluation project with deterministic dev/test slices for all three tiers and a runner/scorer ready for prompt variants.
**Read:** `work/RULES.md`, `work/STATUS.md`, and this slot file only.
**Needs:** Nothing. No API key is needed in this slot. Do not call an LLM API.

## Do

1. **Scaffold.**
   - Work in the project root. If `git rev-parse` fails, run `git init -b main` and commit these work files as `Add runbook work files`. If `origin` is configured, fetch it and branch from latest `origin/main`; otherwise branch from `main`. Create branch `slot-01`.
   - Create `.gitignore` containing `.env`, `node_modules/`, `cache/`, `data/raw/`, `coverage/`. Do **not** ignore `runs/`: run outputs are committed so other machines can review them and the summary can read them.
   - Create `.gitattributes` with `* text=auto eol=lf` for consistent line endings across machines.
   - Use **Node.js 20+** and **plain JavaScript ESM** (`"type": "module"`), no TypeScript or build step. Create `package.json` with `"engines": {"node": ">=20"}`, `"scripts": {"test": "node --test", "verify:slices": "node scripts/verify-slices.js"}`, and exact dependency versions; commit `package-lock.json` after `npm install`. Record the Node version and install command in `README.md`. Use built-in `fetch`, `node:test`, `node:assert/strict`, `node:crypto`, and `node:fs`. Add only npm packages you actually use (for example `dotenv` for `.env`, and a pinned Hugging Face parquet reader or the datasets-server REST API for data). The evaluated runner is plain HTTP, not a vendor SDK.
   - Create `README.md` (setup, sync workflow, commands, layout, how to add a prompt variant), `docs/harness.md` (prompt schema, env vars, config, API/caching/rate-limit behavior, metric definitions, CIs, power note), `bin/evalkit.js` + `evalkit/` modules (CLI invoked as `node bin/evalkit.js <command>`), `scripts/verify-slices.js`, and `tests/`.

2. **Data slices.** Pull the real data from Hugging Face (official parquet files or the datasets-server `/rows` API; record which in `data/DATASETS.md`; do not hand-type data). The datasets-server returns the same three datasets at `fancyzhx/ag_news` (`default`), `PolyAI/banking77` (`default`), and `google-research-datasets/go_emotions` (`simplified`); rows carry integer label ids, and the response's feature metadata gives the label names to map them. Write, for each dataset `agnews`, `banking77`, `goemotions`:
   - `data/<name>/dev.jsonl` and `data/<name>/test.jsonl` drawn only from the official `test` split; disjoint rows; deterministic seed `42`; shuffled order.
     * Single-label row: `{"id": string, "text": string, "label": string, "source": "<hf id>", "source_split": "test"}`.
     * GoEmotions row: `{"id": string, "text": string, "labels": [string, ...], "source": "<hf id>", "source_split": "test"}`.
     * IDs are stable and unique: `agnews-dev-0001`, `banking77-test-0001`, etc.
   - `data/<name>/train_pool.jsonl`: deterministic subset of the official `train` split (same schema, `source_split: "train"`), with at least 20 examples per label where available; for GoEmotions include at least 100 rows with 2+ labels; at most 2,000 rows per dataset. This is the only allowed source of few-shot examples.
   - `data/<name>/labels.json`: `{"dataset": ..., "task": "single"|"multi", "labels": [...], "label_notes": ...}` in fixed order.
     * AG News (`fancyzhx/ag_news`): `World`, `Sports`, `Business`, `Sci/Tech`.
     * BANKING77 (`PolyAI/banking77`): the 77 intent names from the dataset card, normalized only as: `Refund_not_showing_up` -> `refund_not_showing_up`; `reverted_card_payment?` -> `reverted_card_payment`. Document the mapping.
     * GoEmotions (`google-research-datasets/go_emotions`, config `simplified`): the 28 names from the card (27 emotions + `neutral`).
   - Sizes and stratification:
     * `agnews`: dev 400 (100 per label), test 1,000 (250 per label), stratified by label.
     * `banking77`: dev 400, test 1,000, stratified by intent so all 77 labels are present.
     * `goemotions`: dev 500, test 1,000; stratify by the example's rarest gold label (tie-break: first in `labels.json` order); every one of the 28 labels must have gold support in both slices (report the support table).
   - Duplicate and leakage checks:
     * Normalize text with lowercase + whitespace collapse for comparisons.
     * No duplicate normalized text within dev, within test, or across dev/test. If the draw has duplicates, drop and refill from the remaining official test rows.
     * Report exact normalized-text overlap of dev/test with the official train split and with `train_pool.jsonl`. Do not edit source data for train overlap; record the count.
     * Verify every label has support; counts and stratification are exact.
   - Write `data/<name>/slices_meta.json`: seed, source, sizes, per-label support for dev/test, duplicate/leak results, creation timestamp, HF dataset id/config. Commit the slices and metadata (they are small).

3. **`data/DATASETS.md`.** Record for each dataset, citing the HF card and paper where relevant:
   - HF id/config/split, download date, license: AG News = `unknown` on the card, original AG corpus says research/non-commercial use; BANKING77 = CC-BY-4.0; GoEmotions = Apache-2.0.
   - Provenance and label quality: AG News labels are source news categories ("annotations_creators: found"), not per-item human annotation; no annotation guideline or IAA is reported in the card. BANKING77 is expert-generated intent labels (13,083 queries, 77 intents, card lists `annotations_creators: expert-generated`); no IAA statement in the card. GoEmotions is crowdsourced Reddit comments with multiple raters aggregated into `simplified` labels (27 emotions + neutral); the card notes rater/domain biases and that raw usernames exist while `simplified` omits the author field, though text may still contain PII.
   - Label ambiguity and expected ceiling caveats; do not relabel gold data.
   - Contamination risk: all three are public benchmarks; the model's pretraining exposure cannot be verified; absolute scores may be inflated, so within-tier variant comparisons are the signal. Repeat this caveat in reports.
   - Representativeness limits: English, random stratified slices of official test splits, not production-sampled. Missing slicing metadata: no domain/difficulty/subgroup fields; error analysis is by gold label and, for GoEmotions, gold label count.
   - Text policy: AG News article text is not committed, because its license is `unknown` on the card. Runs, prompts and reports refer to AG News rows by ID. `npm run build:slices -- agnews` downloads the text. BANKING77 (CC-BY-4.0) and GoEmotions (Apache-2.0) slices are committed.
   - The canonical label list/mapping and slice/leak results.

4. **Harness.** Implement:
   - **Prompt files** at `prompts/<tier>/<variant>.json` with keys: `name`, `dataset`, `output_schema` (`single` or `multi`), `system`, optional `few_shot` (list of `{"user": string, "assistant": string}`), `user` (string containing `{text}` exactly once). The runner builds messages: system, each few-shot user+assistant turn, then user with `{text}` replaced by the input text. Extra keys in a model response (for example `reasoning`, `group`) are ignored; the label field(s) are read.
   - **`validate-prompt <path>`:** validates schema; `dataset` and `output_schema` match `labels.json`; assistant labels in `few_shot` are canonical; `{text}` appears exactly once in `user`; no unknown keys. Exit non-zero on failure.
   - **Pinned model config:** `config/model.json` (committed, created by slot 02) is the single source of truth for the current tier's model: `{"provider": "nvidia"|"gemini", "requested_model": string, "actual_model": string|null}`. `preflight` and `run` read the provider/model from here (no provider/model environment overrides); if it is missing or lacks the field they need, they fail with a clear message. `models` takes `--provider` explicitly and needs no config.
   - **Provider client:** OpenAI-compatible chat completions over HTTP. `.env` in the project root is machine-local and holds API key(s) only (never print or commit it; load if present; no provider/model/decoding settings in it):
     * NVIDIA NIM: base URL `https://integrate.api.nvidia.com/v1`, key env `NVIDIA_API_KEY`.
     * Gemini OpenAI-compatible: base URL `https://generativelanguage.googleapis.com/v1beta/openai`, key env `GEMINI_API_KEY`.
     * Endpoints: `/chat/completions` and `/models`.
     * Decoding: temperature `0`, `max_tokens` (initial 256; now per-dataset from `config/decoding.json`, added after slot 02; optional `EVAL_MAX_TOKENS` override for debugging only; record actual values). Same settings for every variant within a tier. Record request params.
     * Requests: concurrency `2` by default, shared rate limiter at `35` RPM for nvidia / `25` RPM for gemini (optional `EVAL_RPM` override; record if used), timeout 60 s. On 429/5xx, retry up to 5 times with exponential backoff and honor `Retry-After`. Never silently switch provider or model. On final failure, stop and report the error.
   - **Parser:** strip surrounding whitespace and one optional ```json ... ``` or ``` ... ``` fence, parse exactly one JSON object. Single: require `label` string. Multi: require `labels` list of strings. Map each label to canonical by stripping whitespace/quotes then case-insensitive exact match; dedupe multi-label repeats. Unknown labels, missing/wrong-typed fields, non-JSON, or an empty label list make the prediction `invalid`; keep the raw output. No fuzzy matching. Multi-label order is ignored.
   - **Cache and runs:**
     * Cache successful model responses under `cache/` (gitignored, machine-local) keyed by sha256 of (base URL, requested model, messages, decoding params).
     * `run` writes committed outputs to `runs/<dataset>/<split>/<prompt_name>/`: `predictions.jsonl` (id, gold, raw output, parsed prediction, valid flag, optional extra fields), `metrics.json`, and `meta.json` (timestamp, provider, requested model, actual model ID(s) returned, prompt path + hash, dataset, split, n, params, live calls, cache hits, invalid count). Commit these files so reviewers and later slots on other machines can see them; they contain no secrets.
     * Re-running the same command on the same machine resumes from cache/predictions without duplicate API calls. A different machine has no cache, so re-running there makes live calls again; keep each slot on one machine. `--split test` requires `--allow-test`; `--limit N` is for debugging only.
   - **Commands:** `models --provider nvidia|gemini` (list provider model IDs from `/models`; needs that provider's key in `.env`; works without `config/model.json`), `preflight` (requires `config/model.json` with a non-null `requested_model` and the key for its provider; runs 5 AG News dev examples; prints the actual model ID returned in each response's `model` field, raw + parsed output, PASS/FAIL; if any response has no model ID or the IDs disagree it fails; never edits config), `run --prompt <path> --split dev|test [--allow-test] [--limit N]` (requires `config/model.json` with a non-null `actual_model`; if any response's `model` differs from it, stop and report), `score --run <dir>` (offline rescore), `compare --runs <dir>...` (dev table with deltas vs the first run), `errors --run <dir> [--limit N]` (misclassified rows with gold, prediction, text), `validate-prompt <path>`. `run` prints the summary and output directory.
   - **Metrics** (state exact formulas in `docs/harness.md`):
     * Single-label: accuracy; macro precision/recall/F1 over all labels in `labels.json` (a zero denominator gives 0); per-label precision/recall/F1/support; confusion matrix over labels plus an `INVALID` predicted bucket; invalid count/rate. Invalid predictions count as wrong for accuracy and contribute nothing to predicted counts in P/R/F1.
     * Multi-label: micro and macro precision/recall/F1 (macro over labels with gold support > 0 in the split); subset accuracy (exact label-set match); per-label precision/recall/F1/support; mean gold vs predicted labels; invalid count/rate. Invalid predictions score as the empty set in metrics, plus reported invalid rate.
     * 95% CIs: paired bootstrap over examples, 1,000 resamples, seed 42, percentile interval, for accuracy/macro-F1 (single) and micro-F1/macro-F1 (multi). Metrics JSON must contain enough per-example data for `score`/`compare` to recompute CIs consistently.
     * Power note in `docs/harness.md`: for a proportion near 0.8, the approximate 95% CI half-width is about ±4 pp at n=400, ±3.5 pp at n=500, ±2.5 pp at n=1,000; bootstrap CIs in each report are authoritative. Do not call deltas within noise a win.
   - **Tests** in `tests/` using `node:test` and `node:assert/strict` (files named `tests/*.test.js`, run by `npm test`), offline, no network, no `.env` required, using a mock/fixture client: parser cases (valid, fenced, invalid JSON, unknown label, case mapping, extra keys, duplicate multi labels); prompt schema/template validation; config/model resolution from `config/model.json`; cache key determinism and cache hit avoids a client call; retry with fake client; metric values on hand-computed toy fixtures for both schemas including invalid handling; CI determinism/range; slice checks (counts, stratification, unique IDs, no dev/test text duplicates, labels exist); a mocked end-to-end `run` → `score` → `compare` test. `runs/` and `cache/` tests must use temporary directories.

5. **Docs.** `README.md` and `docs/harness.md` must document commands, env var names (not values), `config/model.json`, how to add prompt variants, metric definitions, cache/resume behavior, and the model-pin rule. `README.md` must also state the separate-harness setup: one clone per model, each with its own `node_modules/`, `.env` (live-builder machines only), `cache/` and agent session; committed vs machine-local files; the sync workflow (agents push only `slot-NN`, reviewers check out `origin/slot-NN` read-only, the user merges and pushes `main`); and that only one slot runs at a time.

6. **Verify.** Run `npm test` and show real output. Run `node scripts/verify-slices.js` and show real output: counts, per-label support summary, duplicate/leak results. Confirm `node bin/evalkit.js --help` lists every command. Do not run `models`/`preflight`/any API call in this slot.

7. Commit on `slot-01`; set slot 01 to `review` in `work/STATUS.md`; update handover notes; push the branch if `origin` exists; stop.

## Check

- `npm test` passes with zero network or API calls and no `.env`; `package-lock.json` is committed.
- `data/<name>/{dev,test,train_pool}.jsonl`, `labels.json`, `slices_meta.json` exist and pass verification. Counts: agnews dev 400 / test 1,000; banking77 dev 400 / test 1,000; goemotions dev 500 / test 1,000; all labels have dev and test support; no duplicate normalized text within or across dev/test; train overlap reported.
- `data/DATASETS.md`, `docs/harness.md`, `README.md` exist with the required sections, including the separate-harness and multi-machine workflow in `README.md`; `.gitignore` covers `.env`, `node_modules/`, `cache/` but not `runs/`.
- A mocked end-to-end `run` → `score` → `compare` test passes; `validate-prompt` handles both valid and invalid inputs.
- `git status` is clean after the final commit.

**Replan point:** Once the harness and slices exist, slots 02–04 run as written. If data pulls or API compatibility force a change to a tier, stop and report; do not change decisions alone.
