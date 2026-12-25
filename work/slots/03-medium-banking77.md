# Slot 03: Medium — BANKING77 prompt ladder

**Goal:** Four pre-planned BANKING77 prompt variants evaluated on the 400-example dev slice, the best dev variant scored once on the 1,000-example test slice, and `reports/03-medium-banking77.md`.
**Read:** `work/RULES.md`, `work/STATUS.md`, `README.md`, `docs/harness.md`, `data/DATASETS.md`, `data/banking77/labels.json`, `config/model.json`, `config/decoding.json`, `work/slots/03-medium-banking77.md`.
**Needs:** Slots 01 and 02 done, U1 done, and this slot running on the assigned builder machine in its own checkout, with `.env` holding the key for the provider in `config/model.json`. If missing, stop. Do not edit `.env`, `config/model.json`, or `config/decoding.json` in this slot.

## Do

1. **Preflight and model check.** Run `node bin/evalkit.js preflight`; show real output. The actual model ID returned must equal `actual_model` in `config/model.json`. That is the model pinned on `main` for this tier; it stays fixed for all four dev variants and the test run. If it differs or preflight fails, stop and report; do not choose another model or edit config.

2. **Write four prompt variants** in `prompts/banking77/` (`dataset: "banking77"`, `output_schema: "single"`). Use only the 77 canonical labels from `labels.json`; never include dev/test examples; definitions and few-shot examples may be grounded only in `labels.json` and `data/banking77/train_pool.jsonl`:
   - `v0_baseline.json`: zero-shot; list all 77 intent labels; require JSON only: `{"label": "<intent>"}`.
   - `v1_definitions.json`: list each intent with a one-line definition/clarification (grounded in the intent name and up to 5 `train_pool` examples per intent); same output.
   - `v2_grouped.json`: v1 definitions organized into 8–12 coarse groups (define the groups yourself from intent meaning/train_pool; every label appears in exactly one group, no missing/duplicate). Tell the model to first find the group, then the intent within it, and return JSON `{"group": "<group>", "label": "<intent>"}`. The parser reads `label`; extra fields are ignored and stored if available.
   - `v3_fewshot.json`: start from the better of v1 and v2 by dev macro-F1 (tie: v1). Add up to 12 few-shot examples from `train_pool.jsonl`, chosen to target the top confused intent pairs seen on dev in v0/v1 (use `errors --run` and the confusion matrix). List the chosen train ids and target pairs in the report. Same output schema as the base variant.
   - Validate each with `node bin/evalkit.js validate-prompt`.

3. **Run dev.** Run v0, v1, v2 on `dev` (n=400). Pick the base for v3 using the rule above, build v3, then run v3 on `dev`. Show real metrics summaries or a `compare` table. Use one run per variant; same provider, model, settings. Do not use test in this step.

4. **Select on dev.** Pick the best among v0–v3 by dev macro-F1; tie-break accuracy; if still tied, prefer the simpler variant. Record the selection and reason.

5. **Test once.** Run only the selected variant: `node bin/evalkit.js run --prompt prompts/banking77/<selected>.json --split test --allow-test`. Do not tune or rerun variants on test after seeing results.

6. **Report.** Write `reports/03-medium-banking77.md` with:
   - model/provider (requested + actual ID), decoding settings, date, prompt paths + hashes;
   - dev table for v0–v3: accuracy, macro-F1, 95% CIs, invalid rate, n, delta vs v0; live calls/cache hits;
   - best-dev-variant per-class precision/recall/F1/support for all 77 intents (table or separate CSV linked from the report) and top 15 confused intent pairs with counts;
   - selected variant's test metrics (accuracy, macro-F1 + CI, invalid rate, n; note per-class test support is about 13 on average so per-class precision/recall is descriptive);
   - 8–12 real error examples for the selected variant (short text, gold, prediction);
   - which lever helped on dev and which did not;
   - caveats: public benchmark, pretraining contamination unverifiable, single run, slice from official test split, CIs, 77-way granularity.
   - exact commands used.

7. Commit prompts, `runs/`, and the report on `slot-03`; set slot 03 to `review` in `work/STATUS.md`; update handover notes; push the branch if `origin` exists; stop.

## Check

- `config/model.json` and `config/decoding.json` are unchanged from `main`; preflight's actual model ID equals its `actual_model`; all four dev runs and the test run use the same provider and actual model and `max_tokens: 4096` from `config/decoding.json` (recorded in `meta.json`).
- `validate-prompt` passes for all four files; every label appears once in v1/v2/v3 prompts; few-shot examples come only from `train_pool.jsonl` (ids listed).
- Dev run directories exist for v0–v3 with n=400 each and `metrics.json`; same provider/actual model/settings.
- Exactly one test run exists for the selected variant with n=1,000 and `--allow-test`.
- Report has every required section and matches `metrics.json`; `npm test` passes; `git status` is clean after the final commit.

**Replan point:** If the pinned model is unavailable or changed, or v0 has more than 20% invalid outputs, or length truncation invalidates more than a couple of rows, stop and report before the full ladder.
