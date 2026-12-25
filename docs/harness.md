# Harness reference

Plain JavaScript ESM, Node.js 20+, no build step. CLI: `node bin/evalkit.js <command>`. Modules live in `evalkit/`.

## Prompt files

`prompts/<dataset>/<variant>.json` (`prompts/agnews/`, `prompts/banking77/`, `prompts/goemotions/`):

| Key | Required | Meaning |
|---|---|---|
| `name` | yes | Variant name; becomes the run folder name. Letters, digits, `_`, `-`, `.`; must start with a letter or digit. |
| `dataset` | yes | `agnews`, `banking77` or `goemotions`. Must match a `data/<dataset>/labels.json`. |
| `output_schema` | yes | `single` (model returns `{"label": "..."}`) or `multi` (`{"labels": ["...", ...]}`). Must equal the dataset's `task`. |
| `system` | yes | System message. |
| `few_shot` | no | List of `{"user": string, "assistant": string}`. Assistant content must be a JSON object string with canonical labels. |
| `user` | yes | User message template containing `{text}` exactly once. |

No other keys are allowed. Messages are built as: system, each few-shot user + assistant pair, then `user` with `{text}` replaced literally by the input text. Extra keys in a model response (for example `reasoning`) are ignored; only `label` / `labels` is read.

`node bin/evalkit.js validate-prompt <path>` checks all of the above and exits non-zero on failure.

## Model pin per tier: `config/model.json`

```json
{ "provider": "nvidia", "requested_model": "vendor/model", "actual_model": "vendor/model" }
```

- Committed; created in slot 02. It is the only place provider and model are chosen. There are no provider or model environment overrides.
- `provider` is `nvidia` or `gemini`. `requested_model` is what is sent in requests. `actual_model` is the `model` ID the API returns.
- `preflight` needs a non-null `requested_model`. `run` needs a non-null `actual_model`. `models` needs no config; it takes `--provider`.
- **Model-pin rule (within a tier):** prompt comparisons are valid only on one model. `main` sets `config/model.json` before a tier starts and it stays unchanged for all variants and the single test run in that tier. If any response's `model` differs from `actual_model`, `run` stops with an error and writes nothing. Never switch provider or model silently or mid-tier.
- **Different tiers may use different models.** Each run's `meta.json` and each tier report record the model used, so cross-tier comparisons also differ in model. AG News (slot 02) was scored on the reasoning model `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning`; BANKING77 and GoEmotions pin the non-reasoning model `poolside/laguna-xs-2.1`, because the reasoning model hit `finish_reason: "length"` even at `max_tokens: 4096`.

## Decoding: `config/decoding.json`

```json
{ "max_tokens": { "agnews": 1024, "banking77": 4096, "goemotions": 4096 } }
```

- Committed. One positive integer `max_tokens` ceiling per dataset; all three dataset keys are required.
- `temperature` is fixed at 0 in the harness.
- Every variant and the test run within a tier use the same value, which is recorded in each run's `meta.json`. `compare` refuses runs whose `max_tokens` differ. Different tiers may use different ceilings.
- `preflight` makes AG News dev calls, so it uses the `agnews` value.
- `max_tokens` covers hidden reasoning plus visible output for reasoning models (the slot 02 AG News model), and visible output only for non-reasoning models. It is a ceiling, not a reservation: responses that stop earlier are unaffected. `agnews` stays at 1024 to match its completed slot 02 runs; `banking77` and `goemotions` use 4096.
- `EVAL_MAX_TOKENS` is a debugging override only; it is recorded in `meta.json` with `max_tokens_overridden: true`.

## Environment variables

`.env` in the project root is machine-local, gitignored, and holds API keys only. Real environment variables win over `.env`. Never print, commit or copy keys.

| Variable | Purpose |
|---|---|
| `NVIDIA_API_KEY` | Key for NVIDIA NIM (`https://integrate.api.nvidia.com/v1`). |
| `GEMINI_API_KEY` | Key for the Gemini OpenAI-compatible endpoint (`https://generativelanguage.googleapis.com/v1beta/openai`). |
| `EVAL_MAX_TOKENS` | Debugging only. Overrides the dataset's `max_tokens` from `config/decoding.json`. Recorded in `meta.json`. |
| `EVAL_RPM` | Optional. Overrides the requests-per-minute limit. Recorded in `meta.json`. |

## Requests, retries, rate limit, cache

- Endpoints: `POST /chat/completions` and `GET /models`, over plain `fetch` (no vendor SDK).
- Decoding: `temperature` 0; `max_tokens` from `config/decoding.json` for the prompt's dataset. Same settings for every variant and the test run in a tier. Recorded in `meta.json` under `params`.
- Concurrency 2. One shared rate limiter spaces request starts at least `60000 / rpm` ms apart: 35 RPM for nvidia, 25 RPM for gemini. Timeout 60 s per request.
- On 429, 5xx, a network error, or an HTTP 200 whose body is an error or has no usable `choices[0].message`: up to 5 retries with exponential backoff (1 s, 2 s, 4 s, ... capped at 60 s), waiting at least `Retry-After` when sent. After the last retry the run stops and reports the error, and no outputs are written. Other 4xx errors are not retried. A well-formed reply whose `content` is `null` counts as an empty model answer (scored invalid).
- **Cache** (`cache/`, gitignored, machine-local): successful responses stored by `sha256` of the stable JSON of (base URL, requested model, messages, `temperature`, `max_tokens`). Only responses whose `model` equals `config/model.json` `actual_model` are stored; failures, malformed bodies and wrong-model responses are never cached. A stored entry with a different model is ignored and re-requested, so a bad response never blocks a rerun and `cache/` never needs deleting.
- **Resume:** re-running the same command on the same machine is served from cache with no new API calls (`meta.json` shows `cache_hits`). A different machine has no cache, so it makes live calls again; keep each slot on one machine.

## Commands

| Command | What it does |
|---|---|
| `models --provider nvidia\|gemini` | Lists model IDs from `/models`. Needs that provider's key. |
| `preflight` | Reads `config/model.json` and the `agnews` entry of `config/decoding.json`; makes 5 live AG News dev calls (not cached); prints the model ID, raw output and parsed output for each, then `PASS` or `FAIL`. Fails if any response lacks a model ID, the IDs disagree, or an output does not parse. Never edits config. |
| `run --prompt <path> --split dev\|test [--allow-test] [--limit N]` | Runs one variant. `--split test` needs `--allow-test`. `--limit` is for debugging and writes under `cache/debug-runs/`, not `runs/`. |
| `score --run <dir>` | Offline: re-parses each stored raw output with the current parser and recomputes `metrics.json`. If the invalid count changes, `meta.json` `invalid_count` is updated and `rescored_at` added. |
| `compare --runs <dir>...` | Dev table; deltas against the first run, each with a paired-bootstrap 95% CI. Refuses runs whose dataset, split, provider, requested model, actual model, `temperature` or `max_tokens` differ, and refuses test runs (there is no override). |
| `errors --run <dir> [--limit N]` | Misclassified or invalid rows with gold, prediction and text. |
| `validate-prompt <path>` | Validates a prompt file. |

Each command accepts only the options listed above. A mistyped or unknown option (for example `--limt`) or an extra argument is an error, so a debug run can never silently become a full live run.

## Outputs (committed)

`runs/<dataset>/<split>/<prompt_name>/`:

- `predictions.jsonl`: `id`, `gold`, `raw`, `prediction`, `valid`, `error`, `finish_reason`, `text`.
- `metrics.json`: all metrics below, per-label tables, confusion matrix (single), and `per_example` gold/prediction pairs so `score` and `compare` recompute CIs identically.
- `meta.json`: timestamp, provider, base URL, requested model, actual model, model IDs returned, prompt path and SHA-256, dataset, split, `n`, decoding and rate-limit params (with override flags), live calls, cache hits, retries, invalid count.

## Parser

Strip surrounding whitespace and at most one ```` ```json ```` or ```` ``` ```` fence, then parse exactly one JSON object. Single: `label` must be a string. Multi: `labels` must be a non-empty list of strings. Each label is trimmed of whitespace and quotes and matched to a canonical label case-insensitively and exactly; multi-label repeats are removed and order is ignored. Anything else (non-JSON, prose around the JSON, wrong type, unknown label, empty list) is `invalid`, with the raw output kept. There is no fuzzy matching.

## Metric definitions

Let `TP`, `FP`, `FN` be counts per label; `P = TP / (TP + FP)`, `R = TP / (TP + FN)`, `F1 = 2PR / (P + R)`. A zero denominator gives 0.

**Single-label** (all labels in `labels.json`):

- `accuracy` = correct / n. An invalid prediction is wrong.
- Per-label `P`, `R`, `F1`, `support` (gold count). Invalid predictions add nothing to predicted counts, so they lower recall only.
- `macro P / R / F1` = unweighted mean over **all** labels in `labels.json`.
- Confusion matrix: rows are gold labels; columns are predicted labels plus an `INVALID` column.
- `invalid_rate` = invalid / n.

**Multi-label:**

- Micro `P`, `R`, `F1` from `TP`, `FP`, `FN` summed over all labels.
- Macro `P`, `R`, `F1` = unweighted mean over labels with gold support > 0 in the split (that label set stays fixed inside bootstrap resamples).
- `subset_accuracy` = fraction of rows whose predicted label set equals the gold set exactly.
- Per-label `P`, `R`, `F1`, `support`; `mean_gold_labels` and `mean_pred_labels` per row.
- An invalid prediction scores as the empty set (all its gold labels become false negatives), and is also reported in `invalid_rate`.

**Confidence intervals:** paired percentile bootstrap over examples. 1,000 resamples, seed 42 (PRNG: mulberry32). The same index sets are used for every run of the same size, so runs are paired. The interval is the sorted values at positions `floor(0.025 * 1000)` and `ceil(0.975 * 1000) - 1`. Reported for accuracy and macro-F1 (single) and micro-F1 and macro-F1 (multi). `compare` also bootstraps the **difference** against the first run on the same resamples.

**Power note.** For a proportion near 0.8, the approximate 95% CI half-width is about ±4 pp at n=400, ±3.5 pp at n=500 and ±2.5 pp at n=1,000. The bootstrap CIs in each report are authoritative. Do not call a delta inside the noise a win.

## Data checks

`npm run verify:slices` re-checks the committed slices offline: exact counts and stratification, unique IDs, schema keys, canonical labels, label support in dev and test, no duplicate normalized text within or across dev/test, train-pool rules, and no dev/test text in the train pool. It prints the train-overlap counts recorded in `slices_meta.json`. See `data/DATASETS.md` for provenance and caveats.
