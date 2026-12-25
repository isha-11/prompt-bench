# Slot 02 — Easy: AG News prompt ladder

- **Date:** 2026-12-24 local (run timestamps 2026-12-25 UTC).
- **Dataset:** AG News, single-label, canonical labels `World`, `Sports`, `Business`, `Sci/Tech`.
- **Slices:** dev n=400, test n=1,000, seed 42, official `test` split (`data/agnews/`).
- **Provider:** `nvidia` (`https://integrate.api.nvidia.com/v1`).
- **Requested model:** `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning` (`config/model.json`).
- **Actual model ID returned:** `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning` (all runs).
- **Decoding:** `temperature: 0`, `max_tokens: 1024`, concurrency 2, RPM 35, timeout 60 s, max retries 5. Same provider/model/decoding/settings for every variant.
- **Selection:** `v2_fewshot` selected on dev macro-F1; scored once on test with `--allow-test`.

## Prompt paths and hashes

| Variant | Path | SHA-256 |
|---|---|---|
| v0 baseline | `prompts/agnews/v0_baseline.json` | `e3b8c81886c53e6b4bd9e2fce55f2153223dbe75657cb7f7cc292e66dfe43783` |
| v1 definitions | `prompts/agnews/v1_definitions.json` | `c8b75c579a6dbf78941f6f7388c67b09c18d92874521b78ffd4ee3568bbd508d` |
| v2 few-shot | `prompts/agnews/v2_fewshot.json` | `48b4a05f6c715eee266b905f67ba1546f862a88b3f4bed2685bd7989a107c7c3` |
| v3 reasoning | `prompts/agnews/v3_reasoning.json` | `274e8268b94e5b2dc5f60ccd9ac64224e463b33bc75ef3f934b870e0876876b1` |

All four passed `validate-prompt`.

## Model selection and preflight

`NVIDIA_API_KEY` was present and `GEMINI_API_KEY` was not, so provider `nvidia` was used. `models --provider nvidia` listed 33 model IDs, but many were not callable for this account. Attempts and probes (short 10 s probes where noted; preflight otherwise):

| Candidate | Result |
|---|---|
| `moonshotai/kimi-k3.1-pro` | Preflight timed out after retries; no usable response. |
| `z-ai/glm-5.3-flash` | Preflight returned 2 valid responses with matching model ID, then timed out on the third call. |
| `minimaxai/minimax-m3.1-flash` | Short curl connected in 9 ms but returned 0 bytes/headers within 10 s; preflight did not complete. |
| `nvidia/nemotron-3.5-lightning-30b-a3b` | Preflight returned matching model ID but empty content (`""`) for all 5 calls: FAIL. |
| `nvidia/nemotron-3.5-bolt-e4b` | 10 s probe timed out. |
| `google/gemma-3-12b-it`, `google/gemma-3-4b-it`, `nvidia/nemotron-3-ultra-550b-a55b` | HTTP 404: `Function ... not found for account`. |
| `nvidia/nemotron-3.5-decision-8b` | HTTP 404: `404 page not found`. |
| `nvidia/nemotron-3.5-super-vl-120b-a12b` | HTTP 200 but `content: null`; returned model ID differed (`private/nvidia/...`). Not chosen. |
| `stepfun-ai/step-5-preview`, `thinkingmachines/inkling-2-small` | 10 s probe timed out. |
| `thinkingmachines/inkling-2-mini` | Returned truncated content `"{"` in probe. |
| `qwen/qwen4-35b-a3b`, `poolside/laguna-xs-2.1` | Probes returned valid JSON, but `nemotron` is earlier in the required preference order. |
| `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning` | Probe returned valid JSON in 0.75 s; preflight **PASS**: 5/5 parsed, all model IDs matched. |

`config/model.json` now records the requested and actual ID above.

## Decoding protocol fix (256-token pilot)

The pinned model is a reasoning model whose provider response includes `reasoning_content`; `max_tokens` limits completion tokens, so the original default of 256 truncated some answers. In the 256-token pilot dev runs (before the protocol fix):

- `v0_baseline`: 3/400 invalid
- `v1_definitions`: 27/400 invalid
- `v2_fewshot`: 35/400 invalid

Every invalid pilot row had `finish_reason: "length"` and empty content (`""`). A debug probe with `EVAL_MAX_TOKENS=1024` on `v2_fewshot` (`--limit 20`, under `cache/debug-runs/`) produced 20/20 `finish_reason: "stop"` and 0 invalid; 2048 was not needed. `DEFAULT_MAX_TOKENS` in `evalkit/config.js` was raised from 256 to **1024** (with matching updates in `docs/harness.md` and tests), without relying on `EVAL_MAX_TOKENS` for scored runs. The four 256-token pilot dev runs were removed, and all numbers below come from fresh runs with `max_tokens: 1024` (`meta.json` confirms `"max_tokens": 1024`, `"max_tokens_overridden": false`).

## Dev ladder (n=400, max_tokens 1024)

| Variant | n | Accuracy (95% CI) | Macro-F1 (95% CI) | Invalid | Δ accuracy vs v0 [95% CI] | Δ macro-F1 vs v0 [95% CI] | Live calls / cache hits |
|---|---|---|---|---|---|---|---|
| `v0_baseline` | 400 | 85.3% [82.0, 88.5] | 85.2% [81.8, 88.4] | 0 (0.0%) | — | — | 400 / 0 |
| `v1_definitions` | 400 | 85.5% [82.0, 88.8] | 85.3% [81.7, 88.5] | 0 (0.0%) | +0.2 [-2.5, 3.0] | +0.1 [-2.6, 2.9] | 400 / 0 |
| `v2_fewshot` | 400 | 87.0% [83.8, 90.3] | 87.1% [83.6, 90.2] | 1 (0.3%) | +1.7 [-0.5, 4.0] | +1.9 [-0.3, 4.0] | 380 / 20 |
| `v3_reasoning` | 400 | 85.3% [81.8, 88.5] | 85.2% [81.5, 88.4] | 1 (0.3%) | +0.0 [-2.5, 2.2] | +0.0 [-2.5, 2.3] | 400 / 0 |

The 20 cache hits in `v2_fewshot` are the first 20 dev examples cached by the 1024-token debug probe (same model, messages and decoding); the remaining 380 were live calls. Exact metrics: v0 accuracy 0.8525, macro-F1 0.852036; v1 0.8550 / 0.853319; v2 0.8700 / 0.870587; v3 0.8525 / 0.852310.

**Selection:** `v2_fewshot` has the best dev macro-F1 (87.06%), ahead of v1 (85.33%), v3 (85.23%) and v0 (85.20%), and also the highest dev accuracy. Selected `v2_fewshot`; no tie-break was needed.

## Best dev variant (`v2_fewshot`) per class and confusion

| Class | Precision | Recall | F1 | Support |
|---|---|---|---|---|
| World | 86.7% | 91.0% | 88.8% | 100 |
| Sports | 98.0% | 98.0% | 98.0% | 100 |
| Business | 75.0% | 87.0% | 80.6% | 100 |
| Sci/Tech | 92.3% | 72.0% | 80.9% | 100 |

4×4 confusion matrix (rows = gold, columns = predicted; INVALID count separately):

| Gold \ Pred | World | Sports | Business | Sci/Tech | INVALID |
|---|---:|---:|---:|---:|---:|
| World | 91 | 2 | 4 | 3 | 0 |
| Sports | 1 | 98 | 1 | 0 | 0 |
| Business | 10 | 0 | 87 | 3 | 0 |
| Sci/Tech | 3 | 0 | 24 | 72 | 1 |

Top confused pairs (gold -> predicted): Sci/Tech -> Business 24; Business -> World 10; World -> Business 4; World -> Sci/Tech 3; Business -> Sci/Tech 3; Sci/Tech -> World 3.

## Test result — selected `v2_fewshot` (n=1,000, single run)

Scored once with `--allow-test`; no prompt changes after seeing test.

- **Accuracy:** 80.9% (95% CI [78.5, 83.3])
- **Macro-F1:** 80.5% (95% CI [78.1, 82.8])
- **Invalid rate:** 2/1,000 (0.2%) — both empty responses with `finish_reason: "length"`
- **Live calls / cache hits:** 1000 / 0; retries 8.

| Class | Precision | Recall | F1 | Support |
|---|---:|---:|---:|---:|
| World | 75.3% | 90.4% | 82.2% | 250 |
| Sports | 96.0% | 95.6% | 95.8% | 250 |
| Business | 70.8% | 80.4% | 75.3% | 250 |
| Sci/Tech | 86.7% | 57.2% | 68.9% | 250 |

Test confusion (rows gold, columns predicted): World [226, 8, 11, 5, 0]; Sports [7, 239, 2, 1, 1]; Business [32, 1, 201, 16, 0]; Sci/Tech [35, 1, 70, 143, 1] for columns [World, Sports, Business, Sci/Tech, INVALID].

## Real error examples (selected `v2_fewshot`, test)

| ID | Gold | Prediction | Short text |
|---|---|---|---|
| `agnews-test-0096` | Sci/Tech | Business | "Nortel lowers expectations Nortel said it expects revenue for the third quarter to fall short of expectations." |
| `agnews-test-0779` | Sci/Tech | Business | "AOL Supports Microsoft Antispam Plan To overcome industry objections, Microsoft revises its Sender ID proposal." |
| `agnews-test-0821` | Business | Sci/Tech | "Rumours surround Google browser The search giant Google is rumoured to be working on its own web browser." |
| `agnews-test-0915` | Business | World | "Transport strike hits Netherlands Public transport grinds to a halt in the Netherlands as workers strike against the government's planned welfare cuts." |
| `agnews-test-0301` | Sci/Tech | World | "E-mail scam targets police chief Wiltshire Police warns about \"phishing\" after its fraud squad chief was targeted." |
| `agnews-test-0404` | Sci/Tech | World | "MPAA Sues First Movie Swappers Industry group will offer a free program to help users find and eliminate illegal files." |
| `agnews-test-0851` | World | Business | "Crude Price Spike May Send Gas Higher (AP) AP - Amid soaring crude oil prices, gasoline costs have been dropping. But don't expect that to last, economists say." |
| `agnews-test-0751` | Sci/Tech | INVALID | "Feds Make A Strike Against Spyware Companies WASHINGTON -- In what regulators are calling a first, the federal government has asked for a court order to shut down a spyware operation." (empty response, `finish_reason: length`) |

## Which levers helped on dev

- **Few-shot examples (v1 -> v2):** helped on the point estimate; v2 had the best dev macro-F1 (87.1% vs 85.2% for v0 and 85.3% for v1), accuracy 87.0%, and better Business/Sci/Tech balance. The paired delta vs v0 is still inside the noise: +1.9 pp macro-F1 with 95% CI [-0.3, +4.0].
- **Definitions + boundary guidance (v0 -> v1):** no clear help; macro-F1 +0.1 pp [-2.6, +2.9], accuracy +0.2 pp [-2.5, +3.0], CI crosses zero.
- **Reasoning field (v2 -> v3):** did not help; v3 fell back to 85.2% macro-F1 and 85.3% accuracy and added no benefit over v0/v1, with one length-truncated invalid output.

## Caveats

- AG News is a public benchmark; pretraining contamination cannot be verified, so absolute scores may be inflated. Within-tier prompt comparisons on the same slice and pinned model are the intended signal.
- The slices are random stratified draws from the official `test` split, not production traffic; English only.
- These are single runs per variant on one model; test is a single 1,000-example slice scored once. Confidence intervals are paired percentile bootstrap over examples (1,000 resamples, seed 42), and many dev deltas cross zero.
- AG News gold labels are source news categories with some ambiguous boundary examples (Business vs Sci/Tech, World vs Business) and occasional apparent source-label noise; no gold labels were edited.
- The pinned model is a reasoning model; raising `max_tokens` to 1024 reduced but did not eliminate rare length/empty invalid outputs (1 in v2 dev, 1 in v3 dev, 2 in v2 test).
- A `v2_fewshot` debug probe (`--limit 20`) preceded the full dev run; its 20 cached responses were reused, recorded as 20 cache hits, with identical model/messages/decoding.

## Exact commands used

```sh
git fetch origin --prune
git switch main && git pull --ff-only
git switch -c slot-02
npm test
node bin/evalkit.js models --provider nvidia
node bin/evalkit.js preflight
node bin/evalkit.js validate-prompt prompts/agnews/v0_baseline.json
node bin/evalkit.js validate-prompt prompts/agnews/v1_definitions.json
node bin/evalkit.js validate-prompt prompts/agnews/v2_fewshot.json
node bin/evalkit.js validate-prompt prompts/agnews/v3_reasoning.json
EVAL_MAX_TOKENS=1024 node bin/evalkit.js run --prompt prompts/agnews/v2_fewshot.json --split dev --limit 20
node bin/evalkit.js run --prompt prompts/agnews/v0_baseline.json --split dev
node bin/evalkit.js run --prompt prompts/agnews/v1_definitions.json --split dev
node bin/evalkit.js run --prompt prompts/agnews/v2_fewshot.json --split dev
node bin/evalkit.js run --prompt prompts/agnews/v3_reasoning.json --split dev
node bin/evalkit.js compare --runs runs/agnews/dev/v0_baseline runs/agnews/dev/v1_definitions runs/agnews/dev/v2_fewshot runs/agnews/dev/v3_reasoning
node bin/evalkit.js run --prompt prompts/agnews/v2_fewshot.json --split test --allow-test
npm test
```

Also used for diagnostics (not scored runs): short-timeout `curl` POSTs to `/chat/completions` for reachability probes and a gitignored `cache/probe-models.mjs` reached-model probe.

## Few-shot train IDs used in `v2_fewshot` / `v3_reasoning`

`agnews-train-0104` (World), `agnews-train-0022` (World), `agnews-train-0054` (Sports), `agnews-train-0003` (Sports), `agnews-train-0002` (Business), `agnews-train-0006` (Business), `agnews-train-0040` (Sci/Tech), `agnews-train-0042` (Sci/Tech). All come from `data/agnews/train_pool.jsonl`.
