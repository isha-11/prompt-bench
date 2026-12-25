# Slot 05: Final summary and quality checklist

**Goal:** `reports/00-summary.md` that ties the three tiers together and records what was learned and the quality limits of the benchmark.
**Read:** `work/RULES.md`, `work/STATUS.md`, `docs/harness.md`, `data/DATASETS.md`, `config/model.json`, `config/decoding.json`, `reports/02-easy-agnews.md`, `reports/03-medium-banking77.md`, `reports/04-hard-goemotions.md`, and the `metrics.json`/`meta.json` files those reports link to. Read `work/slots/05-final-summary.md` only from the slot files.
**Needs:** Slots 02, 03, and 04 done. If missing, stop. No `.env` or API key is needed; run offline in your own checkout.

## Do

1. **No API calls, no reruns.** Pull every number from the tier reports and their `metrics.json`/`meta.json` files. If a number is missing, read the run files; do not call models or change prompts/data/tests. Tiers may use different pinned models: take each tier's requested + actual model from its report/`meta.json`, not from the current `config/model.json` (which only holds the active tier's pin).

2. **Write `reports/00-summary.md`** containing:
   - One table across tiers: tier, dataset, labels, dev/test n, model pinned for that tier (requested/actual), baseline → selected variant, dev primary metrics (accuracy or micro-F1, macro-F1) with 95% CIs for baseline and selected, test primary metrics for selected, invalid rate, live calls vs cache hits.
   - For each tier: which prompt lever moved the dev metric and which did not (baseline vs definitions vs few-shot vs grouping/reasoning/multi-label as applicable), plus one or two concrete error patterns observed.
   - **Eval-dataset quality checklist** (state the status honestly for each):
     * Task match: prompt output schema matches `labels.json`; parser is exact + case-insensitive, invalid rate reported.
     * Real provenance: datasets are real and externally labeled; note AG News labels are source categories rather than per-item human annotation; BANKING77 is expert-generated; GoEmotions is crowdsourced/multi-rater.
     * Human label quality: what is known/missing (IAA not reported for AG News/BANKING77 in cards; GoEmotions annotator disagreement and rater bias); gold was not edited.
     * Representative distribution: random stratified slices of official test splits, English only, not production-sampled; limits.
     * Size and noise: dev 400/500, test 1,000; 95% bootstrap CIs; per-label support; do not treat small/CI-overlapping deltas as real wins.
     * Splits and leakage: dev used for iteration, test touched once per tier; no dev/test text duplicates; overlap with train reported in `data/DATASETS.md`.
     * Slicing metadata: none beyond gold label, and GoEmotions gold label count; error analysis was by label; note this limitation.
     * Contamination: all three datasets are public benchmarks; pretraining exposure is unverifiable; absolute scores may be inflated; within-tier variant comparisons are the signal.
     * License and PII: AG News license unknown on the card (original corpus: research/non-commercial); BANKING77 CC-BY-4.0; GoEmotions Apache-2.0; GoEmotions text may contain PII; keep data local and quote only short error excerpts.
     * Output format: JSONL with stable ids, `labels.json`; runner aligns by id.
   - A short "what to try next" list of 2–4 prompt levers not yet tried (for example, label-ordering effects, self-check, two-stage calls for GoEmotions, improved few-shot selection), with the rule that test stays untouched unless the user explicitly approves a fresh holdout.
   - Total live API calls used across tiers and whether any run was interrupted/resumed.

3. **Verify figures.** Check the summary's numbers against the tier reports/metrics files (script or grep). Confirm no run files changed during this slot (no new API calls).

4. Commit `reports/00-summary.md` on `slot-05`; set slot 05 to `review` in `work/STATUS.md`; update handover notes; push the branch if `origin` exists; stop.

## Check

- `reports/00-summary.md` exists and every number matches its source report or `metrics.json`.
- No new files under `runs/` and no API calls made in this slot.
- `npm test` passes; `git status` is clean after the final commit.

**Replan point:** None; this is the last slot.
