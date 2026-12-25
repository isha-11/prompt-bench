# prompt-bench

A learning project for evaluating prompts and improving them with planned levers. It scores prompt variants on three real datasets of rising difficulty: AG News (4 topics), BANKING77 (77 intents) and GoEmotions (28 emotions, multi-label). It runs against an OpenAI-compatible chat API, with one model pinned per tier.

- Reference for prompts, config, metrics and the cache: [`docs/harness.md`](docs/harness.md).
- Dataset provenance, label notes and leak checks: [`data/DATASETS.md`](data/DATASETS.md).
- Work plan: `work/` (rules, status, one file per slot).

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
config/model.json         provider and model pinned for the current tier (created in slot 02)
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

`config/model.json` holds `provider`, `requested_model` and `actual_model` for the current tier. `main` sets it before a tier starts and it stays fixed during that tier. Prompt comparisons are valid only on one model within a tier: every variant and the test run in a tier use the same actual model ID, and `run` stops if a response reports a different one. Different tiers may use different models; each tier's report and run `meta.json` files record the model used. AG News ran on `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning`; BANKING77 and GoEmotions use the non-reasoning `poolside/laguna-xs-2.1` to avoid hidden reasoning-token length truncation.

## Decoding

`config/decoding.json` sets a `max_tokens` ceiling per dataset: `agnews` 1024, `banking77` 4096, `goemotions` 4096. Temperature is fixed at 0. Every variant and the test run within a tier use the same settings; different tiers may use different ceilings. `max_tokens` covers hidden reasoning plus visible output for reasoning models (the AG News model), and visible output only for non-reasoning models; unused headroom costs nothing. `preflight` uses the `agnews` entry because its probes are AG News examples. Each run records its actual settings in `meta.json`; `compare` refuses runs with different `max_tokens`.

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
