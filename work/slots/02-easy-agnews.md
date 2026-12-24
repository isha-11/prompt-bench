# Slot 02: Easy — AG News prompt ladder

**Goal:** Four pre-planned AG News prompt variants evaluated on the 400-example dev slice, the best dev variant scored once on the 1,000-example test slice, and `reports/02-easy-agnews.md`.
**Read:** `work/RULES.md`, `work/STATUS.md`, `README.md`, `docs/harness.md`, `data/DATASETS.md`, `data/agnews/labels.json`, `work/slots/02-easy-agnews.md`.
**Needs:** Slot 01 done and U1 done (`.env` exists with provider + key). If missing, stop.

## Do

1. **Pin the model and run preflight.**
   - Run `.venv/bin/python -m evalkit models` (works without `EVAL_MODEL`). Choose one live chat model:
     * If `EVAL_PROVIDER=nvidia`, prefer ids containing, in order: `mistral-large`, `kimi`, `glm`, `minimax`, `nemotron`; otherwise choose another available chat model. Do not choose embedding, rerank, vision-only, or guard models.
     * If `EVAL_PROVIDER=gemini`, prefer a `gemma-4` model (larger variant first); use a Flash-Lite model only if no Gemma 4 is listed.
   - Add a line `EVAL_MODEL=<chosen id>` to `.env` (do not print the key). Run `.venv/bin/python -m evalkit preflight`; show real output (actual model ID, 5 raw + parsed outputs, PASS/FAIL).
   - If preflight fails because the model is unusable or unavailable, try the next candidate from the same preference order and record every attempt. If no candidate passes, stop and report. Do not switch provider or edit `.env` keys.
   - The id returned by the API as the actual model is the **pinned model** for the project. Record requested + actual ID in the report and in `work/STATUS.md` handover notes.

2. **Write four prompt variants** in `prompts/02-agnews/` (JSON prompt schema from `docs/harness.md`; `dataset: "agnews"`, `output_schema: "single"`). Use only canonical labels from `labels.json`; never include dev/test examples; few-shot examples come only from `data/agnews/train_pool.jsonl`:
   - `v0_baseline.json`: zero-shot; list the 4 labels; require JSON only: `{"label": "<label>"}`.
   - `v1_definitions.json`: add one-line definitions for all four labels plus explicit boundary guidance for World vs Business and Business vs Sci/Tech; same output.
   - `v2_fewshot.json`: v1 plus 8 few-shot examples from `train_pool.jsonl` (2 per class, chosen to include boundary-ish cases); assistant turns are JSON only. List the 8 train ids in the report.
   - `v3_reasoning.json`: v2 plus a requested short `reasoning` field before the label: `{"reasoning": "...", "label": "<label>"}`; instruct one or two sentences of boundary checking. Parser reads `label` and ignores extra fields.
   - Validate each with `.venv/bin/python -m evalkit validate-prompt <path>`. Prompts must stay identical across examples except the input text.

3. **Run dev.** Run each variant on `dev`, in order: `.venv/bin/python -m evalkit run --prompt prompts/02-agnews/<variant>.json --split dev`. Show each real metrics summary (or `compare` table). Use one run per variant; do not change provider, model, or decoding. If a run fails, fix only harness/prompt-schema mistakes and rerun with cache; record what changed.

4. **Select on dev.** Pick the best variant by dev macro-F1; tie-break accuracy; if still tied, prefer the simpler variant (v0 simpler than v1, v1 simpler than v2, v2 simpler than v3). Record the selection and reason.

5. **Test once.** Run only the selected variant: `.venv/bin/python -m evalkit run --prompt prompts/02-agnews/<selected>.json --split test --allow-test`. Do not modify the prompt or rerun other variants on test after seeing test results.

6. **Report.** Write `reports/02-easy-agnews.md` with:
   - model/provider (requested + actual ID), decoding settings, date, prompt paths + hashes;
   - dev table for v0–v3: accuracy, macro-F1, 95% CIs, invalid rate, n, delta vs v0, live calls/cache hits;
   - best-dev-variant per-class precision/recall/F1/support and the 4×4 confusion matrix plus top confused pairs;
   - selected variant's test metrics (accuracy, macro-F1 + CI, per-class P/R, invalid rate, n);
   - 6–10 real error examples for the selected variant (short text, gold, prediction);
   - which lever helped on dev and which did not;
   - caveats: public benchmark, pretraining contamination unverifiable, single run, slice from official test split, CIs.
   - exact commands used.

7. Commit on `slot-02`; set slot 02 to `review` in `work/STATUS.md`; update handover notes; stop.

## Check

- `validate-prompt` passes for all four files.
- Dev run directories exist for v0–v3, each with n=400 and `metrics.json`; same provider, actual model ID, settings across all four.
- Exactly one test run exists for the selected variant with n=1,000 and `--allow-test`; no other test runs for this tier.
- `reports/02-easy-agnews.md` has every required section; numbers match the `metrics.json` files.
- `.venv/bin/python -m pytest -q` passes; `git status` is clean after the final commit.

**Replan point:** If preflight cannot pass on any candidate model, or v0 produces more than 20% invalid outputs, stop and report before running the full ladder; the provider/model may need a user decision.
