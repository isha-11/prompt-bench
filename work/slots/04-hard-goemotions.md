# Slot 04: Hard — GoEmotions prompt ladder

**Goal:** Four pre-planned GoEmotions prompt variants evaluated on the 500-example dev slice, the best dev variant scored once on the 1,000-example test slice, and `reports/04-hard-goemotions.md`.
**Read:** `work/RULES.md`, `work/STATUS.md`, `README.md`, `docs/harness.md`, `data/DATASETS.md`, `data/goemotions/labels.json`, `config/model.json`, `config/decoding.json`, `work/slots/04-hard-goemotions.md`.
**Needs:** Slots 01 and 02 done, U1 done, and this slot running on the assigned builder machine in its own checkout, with `.env` holding the key for the provider in `config/model.json`. If missing, stop. Do not edit `.env`, `config/model.json`, or `config/decoding.json` in this slot.

## Do

1. **Preflight and model check.** Run `node bin/evalkit.js preflight`; show real output. The actual model ID returned must equal `actual_model` in `config/model.json`. That is the model pinned on `main` for this tier; it stays fixed for all four dev variants and the test run. If it differs or preflight fails, stop and report; do not choose another model or edit config.

2. **Write four prompt variants** in `prompts/goemotions/` (`dataset: "goemotions"`, `output_schema: "multi"`). Use only the 28 canonical labels from `labels.json` (27 emotions + `neutral`); never include dev/test examples; definitions and few-shot examples may be grounded only in `labels.json` and `data/goemotions/train_pool.jsonl`:
   - `v0_single_label.json`: zero-shot; list all 28 labels; tell the model to choose exactly one best label and return `{"labels": ["<label>"]}`. This is the single-label baseline; it is scored with the same multi-label scorer on the same dev slice.
   - `v1_multi_basic.json`: zero-shot; list all 28 labels; tell the model to return every emotion that clearly applies (one or more); `neutral` only when no emotion applies and never with other labels; return `{"labels": [...]}`.
   - `v2_definitions.json`: v1 plus a one-line definition or contrastive distinction for every label, emphasizing overlapping pairs such as annoyance/anger, admiration/approval, sadness/disappointment, love/caring, excitement/joy, disapproval/disgust, confusion/curiosity, realization/surprise, remorse/embarrassment, grief/sadness, nervousness/fear. Ground definitions in the label names and `train_pool` examples only.
   - `v3_fewshot.json`: v2 plus few-shot examples from `train_pool.jsonl`: about 20–30 examples, at least one for every label that has a train example, including several with 2+ gold labels and several rare-label examples; assistant turns use the multi-label JSON schema. List used train ids in the report.
   - Validate each with `node bin/evalkit.js validate-prompt`.

3. **Run dev.** Run v0–v3 on `dev` (n=500) in order. Show real metrics summaries or a `compare` table with micro-F1, macro-F1, subset accuracy, per-label P/R, invalid rate, and mean gold vs predicted label counts. Use one run per variant; same provider, actual model, settings. Do not use test in this step.

4. **Select on dev.** Pick the best variant by dev macro-F1; tie-break micro-F1; if still tied, prefer the simpler variant. Record the selection and reason.

5. **Test once.** Run only the selected variant: `node bin/evalkit.js run --prompt prompts/goemotions/<selected>.json --split test --allow-test`. Do not tune or rerun variants on test after seeing results.

6. **Report.** Write `reports/04-hard-goemotions.md` with:
   - model/provider (requested + actual ID), decoding settings, date, prompt paths + hashes;
   - dev table for v0–v3: micro-F1, macro-F1, 95% CIs, subset accuracy, invalid rate, mean gold vs predicted labels, n, delta vs v0; live calls/cache hits;
   - best-dev-variant per-label precision/recall/F1/support for all 28 labels, plus label-cardinality stats;
   - top missed labels and top extra (false-positive) labels for the selected variant;
   - selected variant's test metrics (micro-F1, macro-F1 + CI, subset accuracy, invalid rate, n);
   - 8–12 real error examples for the selected variant (short text, gold labels, predicted labels), including ambiguous or multi-label cases;
   - which lever helped on dev and which did not;
   - caveats: public benchmark, pretraining contamination unverifiable, single run, slice from official test split, CIs, annotator disagreement/ambiguity, rare-label support is small (show support).
   - exact commands used.

7. Commit prompts, `runs/`, and the report on `slot-04`; set slot 04 to `review` in `work/STATUS.md`; update handover notes; push the branch if `origin` exists; stop.

## Check

- `config/model.json` and `config/decoding.json` are unchanged from `main`; preflight's actual model ID equals its `actual_model`; all four dev runs and the test run use the same provider and actual model and `max_tokens: 4096` from `config/decoding.json` (recorded in `meta.json`).
- `validate-prompt` passes for all four files; few-shot examples come only from `train_pool.jsonl` (ids listed), with at least one example per covered label.
- Dev run directories exist for v0–v3 with n=500 each and `metrics.json`; same provider/actual model/settings.
- Exactly one test run exists for the selected variant with n=1,000 and `--allow-test`.
- Report has every required section and matches `metrics.json`; `npm test` passes; `git status` is clean after the final commit.

**Replan point:** If the pinned model is unavailable or changed, or v0 has more than 20% invalid outputs, or length truncation invalidates more than a couple of rows, stop and report before the full ladder.
