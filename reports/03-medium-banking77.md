# Slot 03: Medium — BANKING77 prompt ladder

## Summary

- **Dataset:** BANKING77 (77 single-label banking intents), dev slice n=400, test slice n=1,000 (`data/banking77/`).
- **Provider:** `nvidia` (`https://integrate.api.nvidia.com/v1`).
- **Requested model:** `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning` (`config/model.json`).
- **Actual model ID returned:** `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning` (preflight and every dev/test run; same ID as `reports/02-easy-agnews.md`).
- **Decoding:** `temperature: 0`, `max_tokens: 4096` (the `banking77` entry of `config/decoding.json`, not overridden), concurrency 2, RPM 35, timeout 60 s, max retries 5. Same provider, model and settings for every variant and the test run.
- **Date:** 2026-12-24 (runs logged 2026-12-25 01:41–03:15 UTC). Built on the grok machine, branch `slot-03`.
- **Selected on dev:** `v3_fewshot` (highest dev macro-F1, 82.4%).
- **Test (single run, n=1,000):** accuracy 80.8% [78.4, 83.2], macro-F1 80.8% [77.9, 82.6], invalid 11 (1.1%).

## Preflight

`node bin/evalkit.js preflight` (5 live AG News dev calls at the `agnews` ceiling of 1024): every response reported `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning`, all 5 outputs parsed, result **PASS**. This equals `actual_model` in `config/model.json`. `npm test`: 75 pass, 0 fail.

## Prompts

All four use `dataset: "banking77"`, `output_schema: "single"`, the 77 canonical labels from `labels.json`, and no dev/test text. Definitions and groups are grounded only in the intent names and up to 5 `train_pool.jsonl` examples per intent.

| Variant | Path | Lever | `prompt_sha256` |
|---|---|---|---|
| v0 | `prompts/banking77/v0_baseline.json` | Zero-shot; plain list of the 77 labels; JSON `{"label": ...}` | `0b3e3bcf26ef816b04925672e6837e88f92d31c7343a33b790f96baf00e3346f` |
| v1 | `prompts/banking77/v1_definitions.json` | Each label with a one-line definition | `aaeffa5dc0844b1ef7ebca578b55d5edc006a43a2f8695e97102ff8c0c445fc6` |
| v2 | `prompts/banking77/v2_grouped.json` | v1 definitions in 9 groups; find group first, then intent; JSON `{"group": ..., "label": ...}` | `aeaed3dd7156b71577392b3ece4bbaa4dd74ef78635a3d99c9a6431c2a85ec81` |
| v3 | `prompts/banking77/v3_fewshot.json` | v2 (better of v1/v2 on dev macro-F1) plus 12 `train_pool` few-shot examples aimed at the top v0/v1 confusions | `9d772e333a8588de5509eabe7451f2479aeddf3eaed11597c7c5feb5892afb9d` |

v2 groups (each of the 77 labels appears in exactly one): `card_ordering_and_delivery` (9), `virtual_cards` (4), `card_problems_and_security` (10), `card_payments_and_refunds` (11), `cash_and_atm` (7), `top_up` (13), `transfers` (11), `currency_exchange` (4), `identity_and_account` (8).

### v3 few-shot examples

Base: v2, because v2 dev macro-F1 81.0% > v1 79.7%. Target pairs come from the combined v0 + v1 dev confusion matrices and `errors --run` output (gold -> predicted, combined v0+v1 count). One example from the gold side of each pair. None of the 12 texts appears in the dev or test slice.

| Train id | Gold label | Target pair (v0+v1 dev errors) |
|---|---|---|
| `banking77-train-0056` | `getting_virtual_card` | `getting_virtual_card` -> INVALID `"get_virtual_card"` (7) |
| `banking77-train-0131` | `card_about_to_expire` | -> `order_physical_card` (6) |
| `banking77-train-0228` | `get_physical_card` | -> `change_pin` (6) / `passcode_forgotten` (3) |
| `banking77-train-0105` | `beneficiary_not_allowed` | -> `failed_transfer` (5) |
| `banking77-train-0169` | `exchange_via_app` | -> `exchange_rate` (5) |
| `banking77-train-0002` | `top_up_reverted` | -> `top_up_failed` (5) |
| `banking77-train-0079` | `balance_not_updated_after_bank_transfer` | -> `pending_transfer` (4) |
| `banking77-train-0018` | `card_delivery_estimate` | -> `card_arrival` (4) |
| `banking77-train-0034` | `declined_transfer` | -> `failed_transfer` (4) |
| `banking77-train-0048` | `supported_cards_and_currencies` | -> `fiat_currency_support` (4) |
| `banking77-train-0184` | `top_up_by_card_charge` | -> `top_up_by_bank_transfer_charge` (4) |
| `banking77-train-0207` | `extra_charge_on_statement` | -> `card_payment_fee_charged` (3) |

Few-shot user turns hold the raw train text and assistant turns hold `{"group": ..., "label": ...}`, matching v2's output schema.

## Dev results (n=400 each)

From `node bin/evalkit.js compare` (deltas vs v0 with paired-bootstrap 95% CIs; 1,000 resamples, seed 42):

| Variant | n | Invalid | Accuracy [95% CI] | Δ acc vs v0 [95% CI] | Macro-F1 [95% CI] | Δ macro-F1 vs v0 [95% CI] | Live calls / cache hits | Retries |
|---|---|---|---|---|---|---|---|---|
| v0_baseline | 400 | 8 (2.0%) | 74.0 [69.8, 78.3] | — | 72.5 [66.0, 74.5] | — | 400 / 0 | 2 |
| v1_definitions | 400 | 8 (2.0%) | 80.5 [76.5, 84.3] | +6.5 [3.0, 10.3] | 79.7 [73.8, 81.8] | +7.2 [3.9, 11.1] | 400 / 0 | 3 |
| v2_grouped | 400 | 2 (0.5%) | 81.3 [77.5, 85.0] | +7.3 [3.5, 11.0] | 81.0 [75.0, 83.1] | +8.5 [4.8, 12.7] | 400 / 0 | 5 |
| v3_fewshot | 400 | 7 (1.8%) | 82.0 [78.3, 85.8] | +8.0 [4.2, 12.0] | 82.4 [76.1, 84.2] | +9.9 [6.2, 13.8] | 400 / 0 | 0 |

Step-wise deltas (`compare` with the earlier variant first):

| Step | Δ accuracy [95% CI] | Δ macro-F1 [95% CI] |
|---|---|---|
| v1 -> v2 (grouping) | +0.7 [-2.2, 3.7] | +1.3 [-2.0, 4.3] |
| v2 -> v3 (few-shot) | +0.7 [-1.7, 3.2] | +1.4 [-1.3, 4.0] |

The macro-F1 point estimates sit near the top of their bootstrap intervals. With 5–6 dev examples per intent, many resamples drop or thin out classes, which pulls resampled macro-F1 down; read the macro-F1 intervals as conservative.

Invalid outputs by cause (dev):

| Variant | `finish_reason: "length"` (empty content) | Unknown label | Not a single JSON object |
|---|---|---|---|
| v0 | 5 | 3 (`get_virtual_card` ×3) | 0 |
| v1 | 3 | 5 (`get_virtual_card` ×4, `top_up_by_card` ×1) | 0 |
| v2 | 1 | 1 (`top_up_by_card`) | 0 |
| v3 | 4 | 0 | 3 (valid JSON followed by a stray ```` ``` ````) |

## Selection

Rule: best dev macro-F1; tie-break accuracy; then the simpler variant. **Selected `v3_fewshot`** (dev macro-F1 82.4%, the highest; accuracy 82.0%, also the highest). Its lead over v2 is not distinguishable from noise (Δ macro-F1 +1.4 [-1.3, 4.0]), but the pre-set rule selects on the point estimate.

## Best dev variant (v3_fewshot): per-class results

Dev support is 5–6 per intent, so per-class numbers are coarse.

| intent | precision | recall | F1 | support | predicted |
|---|---|---|---|---|---|
| `activate_my_card` | 100.0 | 83.3 | 90.9 | 6 | 5 |
| `age_limit` | 100.0 | 100.0 | 100.0 | 6 | 6 |
| `apple_pay_or_google_pay` | 100.0 | 100.0 | 100.0 | 6 | 6 |
| `atm_support` | 100.0 | 100.0 | 100.0 | 5 | 5 |
| `automatic_top_up` | 100.0 | 83.3 | 90.9 | 6 | 5 |
| `balance_not_updated_after_bank_transfer` | 100.0 | 50.0 | 66.7 | 6 | 3 |
| `balance_not_updated_after_cheque_or_cash_deposit` | 75.0 | 100.0 | 85.7 | 6 | 8 |
| `beneficiary_not_allowed` | 100.0 | 50.0 | 66.7 | 6 | 3 |
| `cancel_transfer` | 100.0 | 66.7 | 80.0 | 6 | 4 |
| `card_about_to_expire` | 100.0 | 33.3 | 50.0 | 6 | 2 |
| `card_acceptance` | 66.7 | 100.0 | 80.0 | 6 | 9 |
| `card_arrival` | 57.1 | 66.7 | 61.5 | 6 | 7 |
| `card_delivery_estimate` | 83.3 | 83.3 | 83.3 | 6 | 6 |
| `card_linking` | 100.0 | 83.3 | 90.9 | 6 | 5 |
| `card_not_working` | 85.7 | 100.0 | 92.3 | 6 | 7 |
| `card_payment_fee_charged` | 71.4 | 83.3 | 76.9 | 6 | 7 |
| `card_payment_not_recognised` | 83.3 | 100.0 | 90.9 | 5 | 6 |
| `card_payment_wrong_exchange_rate` | 100.0 | 100.0 | 100.0 | 5 | 5 |
| `card_swallowed` | 100.0 | 100.0 | 100.0 | 5 | 5 |
| `cash_withdrawal_charge` | 100.0 | 80.0 | 88.9 | 5 | 4 |
| `cash_withdrawal_not_recognised` | 100.0 | 60.0 | 75.0 | 5 | 3 |
| `change_pin` | 100.0 | 100.0 | 100.0 | 5 | 5 |
| `compromised_card` | 100.0 | 80.0 | 88.9 | 5 | 4 |
| `contactless_not_working` | 100.0 | 100.0 | 100.0 | 5 | 5 |
| `country_support` | 60.0 | 60.0 | 60.0 | 5 | 5 |
| `declined_card_payment` | 57.1 | 80.0 | 66.7 | 5 | 7 |
| `declined_cash_withdrawal` | 83.3 | 100.0 | 90.9 | 5 | 6 |
| `declined_transfer` | 100.0 | 100.0 | 100.0 | 5 | 5 |
| `direct_debit_payment_not_recognised` | 75.0 | 60.0 | 66.7 | 5 | 4 |
| `disposable_card_limits` | 71.4 | 100.0 | 83.3 | 5 | 7 |
| `edit_personal_details` | 100.0 | 100.0 | 100.0 | 5 | 5 |
| `exchange_charge` | 83.3 | 100.0 | 90.9 | 5 | 6 |
| `exchange_rate` | 83.3 | 100.0 | 90.9 | 5 | 6 |
| `exchange_via_app` | 83.3 | 100.0 | 90.9 | 5 | 6 |
| `extra_charge_on_statement` | 100.0 | 60.0 | 75.0 | 5 | 3 |
| `failed_transfer` | 62.5 | 100.0 | 76.9 | 5 | 8 |
| `fiat_currency_support` | 100.0 | 100.0 | 100.0 | 5 | 5 |
| `get_disposable_virtual_card` | 100.0 | 80.0 | 88.9 | 5 | 4 |
| `get_physical_card` | 100.0 | 80.0 | 88.9 | 5 | 4 |
| `getting_spare_card` | 100.0 | 80.0 | 88.9 | 5 | 4 |
| `getting_virtual_card` | 100.0 | 100.0 | 100.0 | 5 | 5 |
| `lost_or_stolen_card` | 55.6 | 100.0 | 71.4 | 5 | 9 |
| `lost_or_stolen_phone` | 100.0 | 60.0 | 75.0 | 5 | 3 |
| `order_physical_card` | 37.5 | 60.0 | 46.2 | 5 | 8 |
| `passcode_forgotten` | 100.0 | 100.0 | 100.0 | 5 | 5 |
| `pending_card_payment` | 100.0 | 60.0 | 75.0 | 5 | 3 |
| `pending_cash_withdrawal` | 71.4 | 100.0 | 83.3 | 5 | 7 |
| `pending_top_up` | 80.0 | 80.0 | 80.0 | 5 | 5 |
| `pending_transfer` | 50.0 | 60.0 | 54.5 | 5 | 6 |
| `pin_blocked` | 100.0 | 100.0 | 100.0 | 5 | 5 |
| `receiving_money` | 100.0 | 80.0 | 88.9 | 5 | 4 |
| `refund_not_showing_up` | 100.0 | 100.0 | 100.0 | 5 | 5 |
| `request_refund` | 66.7 | 80.0 | 72.7 | 5 | 6 |
| `reverted_card_payment` | 75.0 | 60.0 | 66.7 | 5 | 4 |
| `supported_cards_and_currencies` | 100.0 | 40.0 | 57.1 | 5 | 2 |
| `terminate_account` | 80.0 | 80.0 | 80.0 | 5 | 5 |
| `top_up_by_bank_transfer_charge` | 75.0 | 60.0 | 66.7 | 5 | 4 |
| `top_up_by_card_charge` | 100.0 | 40.0 | 57.1 | 5 | 2 |
| `top_up_by_cash_or_cheque` | 100.0 | 100.0 | 100.0 | 5 | 5 |
| `top_up_failed` | 62.5 | 100.0 | 76.9 | 5 | 8 |
| `top_up_limits` | 83.3 | 100.0 | 90.9 | 5 | 6 |
| `top_up_reverted` | 100.0 | 40.0 | 57.1 | 5 | 2 |
| `topping_up_by_card` | 66.7 | 40.0 | 50.0 | 5 | 3 |
| `transaction_charged_twice` | 100.0 | 100.0 | 100.0 | 5 | 5 |
| `transfer_fee_charged` | 100.0 | 80.0 | 88.9 | 5 | 4 |
| `transfer_into_account` | 66.7 | 80.0 | 72.7 | 5 | 6 |
| `transfer_not_received_by_recipient` | 100.0 | 60.0 | 75.0 | 5 | 3 |
| `transfer_timing` | 45.5 | 100.0 | 62.5 | 5 | 11 |
| `unable_to_verify_identity` | 83.3 | 100.0 | 90.9 | 5 | 6 |
| `verify_my_identity` | 83.3 | 100.0 | 90.9 | 5 | 6 |
| `verify_source_of_funds` | 100.0 | 100.0 | 100.0 | 5 | 5 |
| `verify_top_up` | 100.0 | 60.0 | 75.0 | 5 | 3 |
| `virtual_card_not_working` | 100.0 | 60.0 | 75.0 | 5 | 3 |
| `visa_or_mastercard` | 100.0 | 100.0 | 100.0 | 5 | 5 |
| `why_verify_identity` | 83.3 | 100.0 | 90.9 | 5 | 6 |
| `wrong_amount_of_cash_received` | 100.0 | 80.0 | 88.9 | 5 | 4 |
| `wrong_exchange_rate_for_cash_withdrawal` | 75.0 | 60.0 | 66.7 | 5 | 4 |

### Top 15 confused intent pairs (v3_fewshot, dev)

Gold -> predicted, from `metrics.json` `confusion_matrix`, excluding INVALID predictions. Only 10 pairs have 2 or more errors; many pairs tie at 1, and the 5 shown are the first alphabetically.

| # | Gold | Predicted | Count |
|---|---|---|---|
| 1 | `card_about_to_expire` | `order_physical_card` | 4 |
| 2 | `top_up_reverted` | `top_up_failed` | 3 |
| 3 | `balance_not_updated_after_bank_transfer` | `pending_transfer` | 2 |
| 4 | `beneficiary_not_allowed` | `failed_transfer` | 2 |
| 5 | `cash_withdrawal_not_recognised` | `pending_cash_withdrawal` | 2 |
| 6 | `extra_charge_on_statement` | `card_payment_fee_charged` | 2 |
| 7 | `order_physical_card` | `country_support` | 2 |
| 8 | `pending_transfer` | `transfer_timing` | 2 |
| 9 | `reverted_card_payment` | `declined_card_payment` | 2 |
| 10 | `supported_cards_and_currencies` | `card_acceptance` | 2 |
| 11 | `activate_my_card` | `lost_or_stolen_card` | 1 |
| 12 | `balance_not_updated_after_bank_transfer` | `transfer_timing` | 1 |
| 13 | `beneficiary_not_allowed` | `exchange_via_app` | 1 |
| 14 | `cancel_transfer` | `request_refund` | 1 |
| 15 | `cancel_transfer` | `reverted_card_payment` | 1 |

## Test result (selected variant, single run)

`runs/banking77/test/v3_fewshot/` (n=1,000, `--allow-test`, live calls 1,000, cache hits 0, retries 2, `max_tokens: 4096`):

| Metric | Value |
|---|---|
| Accuracy | 80.8% [78.4, 83.2] |
| Macro-F1 | 80.8% [77.9, 82.6] |
| Macro precision / recall | 84.8% / 80.8% |
| Invalid | 11 (1.1%): 6 valid JSON followed by a stray ```` ``` ````, 4 `finish_reason: "length"` with empty content, 1 unknown label (`top_up_by_card`) |
| n | 1,000 |

Test macro-F1 is 1.6 points below v3's dev macro-F1 (82.4%) and inside the dev interval. Per-class test support is 12–13 (mean 13.0), so per-class test precision/recall in `metrics.json` is descriptive only. The most frequent test confusions were `direct_debit_payment_not_recognised` -> `card_payment_not_recognised` (7), then several pairs at 5: `balance_not_updated_after_bank_transfer` -> `transfer_timing`, `beneficiary_not_allowed` -> `declined_transfer`, `card_about_to_expire` -> `order_physical_card`, `card_payment_not_recognised` -> `compromised_card`, `pending_transfer` -> `transfer_timing`, `top_up_by_bank_transfer_charge` -> `transfer_fee_charged`.

### Error examples (v3_fewshot, test)

Real rows from `node bin/evalkit.js errors --run runs/banking77/test/v3_fewshot`:

| Id | Text | Gold | Prediction |
|---|---|---|---|
| test-0004 | How long can I expect a transfer to pend for? | `pending_transfer` | `transfer_timing` |
| test-0005 | There is a fee on my account. Why? | `card_payment_fee_charged` | `extra_charge_on_statement` |
| test-0027 | How do I retrieve my card from the machine? | `card_swallowed` | INVALID (raw `{"group":"card_problems_and_security","label":"card_swallowed"}` followed by a stray ```` ``` ````) |
| test-0034 | Top up on my Google Pay isn't working. | `apple_pay_or_google_pay` | `top_up_failed` |
| test-0042 | How come I don't see my deposit in my account yet? | `balance_not_updated_after_cheque_or_cash_deposit` | `balance_not_updated_after_bank_transfer` |
| test-0055 | I was unable to make a transfer to another account. | `beneficiary_not_allowed` | `declined_transfer` |
| test-0101 | I want to reverse my transaction from earlier | `cancel_transfer` | `reverted_card_payment` |
| test-0140 | Are PIN separately? | `get_physical_card` | INVALID (empty response, `finish_reason: "length"`) |
| test-0147 | going to need a new card what are the fees and time it takes | `card_about_to_expire` | `order_physical_card` |
| test-0154 | What do I do with my card PIN? | `get_physical_card` | `change_pin` |
| test-0161 | Can I use my account if the identity verification is not complete? | `why_verify_identity` | `unable_to_verify_identity` |
| test-0186 | Why was I overcharged a pound!? | `extra_charge_on_statement` | `card_payment_wrong_exchange_rate` |

Several of these are label-boundary cases where the text alone fits more than one intent (test-0005, test-0042, test-0147).

## Which levers helped on dev

- **Definitions (v0 -> v1): helped.** +7.2 macro-F1 [3.9, 11.1] and +6.5 accuracy [3.0, 10.3]; the only single step whose CI excludes zero.
- **Grouping (v1 -> v2): not distinguishable.** +1.3 macro-F1 [-2.0, 4.3]. It did cut invalid outputs from 8 to 2 and removed the invented `get_virtual_card` label (v2 got all 5 `getting_virtual_card` dev rows right; v1 got 0), but the overall gain is within noise.
- **Targeted few-shot (v2 -> v3): not distinguishable.** +1.4 macro-F1 [-1.3, 4.0]. Errors on the 12 targeted pairs fell from 19 (v2) to 14 (v3): `get_physical_card` -> `change_pin` 2 -> 0, `card_delivery_estimate` -> `card_arrival` 4 -> 0, `top_up_by_card_charge` -> `top_up_by_bank_transfer_charge` 2 -> 1. Some did not move or got worse: `card_about_to_expire` -> `order_physical_card` stayed at 4, `top_up_reverted` -> `top_up_failed` 2 -> 3, `extra_charge_on_statement` -> `card_payment_fee_charged` 1 -> 2. The few-shot assistant turns (compact JSON) were followed by a new failure mode: 3 dev and 6 test outputs appended a stray code fence after valid JSON, which the strict parser scores invalid.
- **All three levers together (v0 -> v3):** +9.9 macro-F1 [6.2, 13.8].

## Caveats

- **Public benchmark / contamination.** BANKING77 is public; the model's pretraining exposure cannot be verified, so absolute scores may be inflated. Within-tier comparisons on the same slice and model are the signal.
- **Single run.** One run per variant at temperature 0; no repeat runs, so run-to-run variance of the serving stack is not measured.
- **Slice source.** Dev (400) and test (1,000) are seed-42 stratified draws from the official BANKING77 test split, not production traffic. English only.
- **CIs.** All intervals are 95% paired percentile bootstrap (1,000 resamples, seed 42). Dev differences between v1, v2 and v3 are within noise; macro-F1 intervals are conservative at 5–6 examples per intent.
- **77-way granularity.** Many intents overlap by design (`pending_*`, `top_up_*`, `card_*`, `*_transfer` families), and some gold labels are hard to tell apart from the text alone, so part of the error is label-boundary disagreement rather than model failure. Gold labels were not edited.
- **Reasoning budget.** Even at `max_tokens: 4096`, 1–5 dev rows per variant and 4 test rows ended with `finish_reason: "length"` and empty content (scored invalid).
- **Selection margin.** v3 was selected by the pre-set rule on a point-estimate lead over v2 that is not significant.

## Commands

```sh
git fetch origin --prune && git switch main && git pull --ff-only && git switch -c slot-03
npm test
node bin/evalkit.js preflight
node bin/evalkit.js validate-prompt prompts/banking77/v0_baseline.json
node bin/evalkit.js validate-prompt prompts/banking77/v1_definitions.json
node bin/evalkit.js validate-prompt prompts/banking77/v2_grouped.json
node bin/evalkit.js run --prompt prompts/banking77/v0_baseline.json --split dev
node bin/evalkit.js run --prompt prompts/banking77/v1_definitions.json --split dev
node bin/evalkit.js run --prompt prompts/banking77/v2_grouped.json --split dev
node bin/evalkit.js errors --run runs/banking77/dev/v0_baseline --limit 200
node bin/evalkit.js errors --run runs/banking77/dev/v1_definitions --limit 200
node bin/evalkit.js validate-prompt prompts/banking77/v3_fewshot.json
node bin/evalkit.js run --prompt prompts/banking77/v3_fewshot.json --split dev
node bin/evalkit.js compare --runs runs/banking77/dev/v0_baseline runs/banking77/dev/v1_definitions runs/banking77/dev/v2_grouped runs/banking77/dev/v3_fewshot
node bin/evalkit.js compare --runs runs/banking77/dev/v1_definitions runs/banking77/dev/v2_grouped
node bin/evalkit.js compare --runs runs/banking77/dev/v2_grouped runs/banking77/dev/v3_fewshot
node bin/evalkit.js run --prompt prompts/banking77/v3_fewshot.json --split test --allow-test
node bin/evalkit.js errors --run runs/banking77/test/v3_fewshot --limit 300
```

Confusion-pair counts and the per-class table were read from each run's `metrics.json` (`confusion_matrix`, `per_label`).
