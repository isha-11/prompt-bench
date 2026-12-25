# prompt-bench

A learning project for evaluating prompts and improving them with planned levers. It scores prompt variants on three real datasets of rising difficulty: AG News (4 topics), BANKING77 (77 intents) and GoEmotions (28 emotions, multi-label). It runs against an OpenAI-compatible chat API with a pinned model.

- Reference for prompts, config, metrics and the cache: [`docs/harness.md`](docs/harness.md).
- Dataset provenance, label notes and leak checks: [`data/DATASETS.md`](data/DATASETS.md).
- Work plan: `work/` (rules, status, one file per slot).

## Terms in simple language

The repository description in plain terms:

> Node.js prompt evaluation harness on AG News, BANKING77, and GoEmotions: accuracy, per-label precision/recall/F1, macro/micro-F1, subset accuracy, invalid rates, paired bootstrap 95% CIs, response caching, dev selection, and one held-out test run per tier.

- **Node.js prompt evaluation harness:** The tool is written in Node.js. It runs prompt variants against a model and scores the outputs. "Harness" means the surrounding runner, parser, cache, and scoring code, not the model itself.
- **AG News, BANKING77, GoEmotions:** The three real labeled datasets.
  - **AG News:** News headline classification into 4 topics.
  - **BANKING77:** Customer messages classified into 77 banking intents.
  - **GoEmotions:** Text classified into 28 emotion labels, including multiple labels per example.
- **Tier:** One dataset in the project. Each tier has its own prompt variants, dev selection, and single test run.
- **Accuracy:** For single-label tasks, the fraction of examples where the predicted label exactly matches the gold label. Invalid outputs count as wrong.
- **Per-label precision/recall/F1:** Metrics for each individual label.
  - **Precision:** Of examples predicted as label X, how many were actually X.
  - **Recall:** Of examples that are actually X, how many were predicted as X.
  - **F1:** Harmonic mean of precision and recall.
- **Macro-F1:** The unweighted average of per-label F1 scores. Each label matters equally, even rare ones. For GoEmotions, labels with zero gold support in the split are not included in the average.
- **Micro-F1:** F1 computed from pooled counts across labels: total true positives, false positives, and false negatives. It weights frequent labels more heavily.
- **Subset accuracy:** For multi-label GoEmotions, the fraction of examples where the predicted label set exactly equals the gold label set. Partly right counts as wrong here.
- **Invalid rates:** The fraction of model outputs that fail strict parsing or use a label that is not in the canonical list. Invalid outputs are reported and scored as wrong for single-label tasks, or as an empty label set for multi-label tasks.
- **Paired bootstrap 95% CIs:** Uncertainty ranges for each metric and for the difference between two prompt variants. The same examples are resampled for both runs ("paired"), which reduces comparison noise from differences in example difficulty. A 95% confidence interval comes from a method that covers the true value in about 95% of repeated samples.
- **Response caching:** Successful model responses are saved locally, keyed by the request settings and prompt. Rerunning on the same machine reuses cached replies instead of making new API calls.
- **Dev selection:** Prompt variants are compared on the development slice, and the best variant is selected there. The test slice is not used to pick the winner.
- **One held-out test run per tier:** After selecting a variant on dev, that single selected variant is scored on the held-out test slice exactly once. You do not tune on test or run several variants on test.

## Setup

- Node.js **20 or newer** (developed on Node 26).
- Install: `npm ci` (installs exactly the versions in the committed `package-lock.json`).
- Dependencies are pinned exactly: `dotenv` (reads `.env`) and `hyparquet` (reads the Hugging Face parquet files when rebuilding slices). The evaluated runner uses plain `fetch`, no vendor SDK.
- Tests need no network and no `.env`: `npm test`.

## Commands

```
node bin/evalkit.js --help
node bin/evalkit.js models --provider nvidia|gemini
node bin/evalkit.js preflight
node bin/evalkit.js run --prompt prompts/agnews/baseline.json --split dev
node bin/evalkit.js run --prompt <selected variant> --split test --allow-test
node bin/evalkit.js score --run runs/agnews/dev/baseline
node bin/evalkit.js compare --runs runs/agnews/dev/baseline runs/agnews/dev/few_shot
node bin/evalkit.js errors --run runs/agnews/dev/baseline --limit 20
node bin/evalkit.js validate-prompt prompts/agnews/baseline.json
npm test
npm run verify:slices
npm run build:slices        # rebuild data/ from Hugging Face (network)
```

## Layout

```
bin/evalkit.js            CLI entry
evalkit/                  harness modules (parser, prompt, client, cache, metrics, runner, slices, commands)
scripts/                  build-slices.js (network), verify-slices.js (offline)
data/<name>/              dev.jsonl, test.jsonl, train_pool.jsonl, labels.json, slices_meta.json
data/DATASETS.md          provenance, labels, leak results
prompts/<dataset>/*.json  prompt variants (prompts/agnews/, prompts/banking77/, prompts/goemotions/)
config/model.json         pinned provider and model (created in slot 02)
config/decoding.json      per-dataset max_tokens ceilings
runs/<dataset>/<split>/<variant>/   predictions.jsonl, metrics.json, meta.json (committed)
reports/                  written reports (committed)
cache/                    machine-local response cache (gitignored)
tests/                    offline node:test suite (tests/*.test.js; shared fixtures in tests/helpers/)
docs/harness.md           reference
work/                     rules, status, slot instructions
```

## Environment variables

`.env` lives in the project root on one machine only. It is gitignored and holds API keys only:

- `NVIDIA_API_KEY`
- `GEMINI_API_KEY`

Optional debugging overrides: `EVAL_MAX_TOKENS`, `EVAL_RPM` (both are recorded in `meta.json`). Provider and model are never set by environment variables; they come from `config/model.json`. `max_tokens` comes from `config/decoding.json`.

## Model pin

`config/model.json` holds `provider`, `requested_model` and `actual_model`. Prompt comparisons are valid only on one model, so every tier uses the same actual model ID, and `run` stops if a response reports a different one.

## Decoding

`config/decoding.json` sets a `max_tokens` ceiling per dataset: `agnews` 1024, `banking77` 4096, `goemotions` 4096. Temperature is fixed at 0. Every variant and the test run within a tier use the same settings; different tiers may use different ceilings. `max_tokens` covers hidden reasoning plus visible output for the pinned reasoning model, and unused headroom costs nothing. `preflight` uses the `agnews` entry because its probes are AG News examples. Each run records its actual settings in `meta.json`; `compare` refuses runs with different `max_tokens`.

## Separate-harness setup

Each model (for example grok, deepseek, claude) has its **own private clone** of this repo, on its own machine or in its own separate folder, with its own agent session. Never share a working folder between models.

- **Per clone and machine-local, never committed:** `node_modules/`, `.env` (live-builder machines only; the reviewer does not need one), `cache/`, agent config and sessions.
- **Committed and shared through git:** code, tests, `package.json`, `package-lock.json`, `data/`, `prompts/`, `runs/`, `reports/`, `config/model.json`, `config/decoding.json`, `work/`.
- The private git remote (`origin`) is the only shared state. Keep the repo private; never make it public.

## Sync workflow

1. Only one slot runs at a time, and each slot is built on one machine.
2. The builder syncs `main` (`git fetch origin --prune`, `git switch main`, `git pull --ff-only`), then creates `slot-NN`, works, commits, and pushes only that branch: `git push -u origin slot-NN`. Never force-push, never push `main`.
3. A reviewer fetches and checks out `origin/slot-NN` read-only (`git switch --detach origin/slot-NN`), runs `npm ci` and the slot's checks in its own clone, and reports problems in chat. No commits, no pushes.
4. Only the user merges to `main` and pushes `main`, and moves `work/STATUS.md` forward.

Re-running a command on the same machine resumes from `cache/`. Another machine has no cache and makes live calls again, which is why each slot stays on one machine.

## Adding a prompt variant

1. Copy an existing file in `prompts/<dataset>/` and change `name` (it becomes the run folder name) and the text you are testing. One planned lever per variant.
2. Keep `dataset` and `output_schema` matching the dataset (`single` returns `{"label": ...}`, `multi` returns `{"labels": [...]}`). Keep `{text}` in `user` exactly once. Few-shot examples must come from `data/<name>/train_pool.jsonl` and use canonical labels.
3. `node bin/evalkit.js validate-prompt prompts/<dataset>/<name>.json`
4. `node bin/evalkit.js run --prompt prompts/<dataset>/<name>.json --split dev`
5. `node bin/evalkit.js compare --runs <baseline run> <new run>` and read the CIs before calling anything a win.
6. Select one variant on dev, then score it once on test with `--allow-test`. Never tune after seeing test.
