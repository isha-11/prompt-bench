# Datasets

Three real, public benchmarks of rising difficulty. Gold labels are the datasets' own labels: nothing is synthetic, model-generated or manually relabeled.

- Download date: 2026-12-24.
- Source: the official Hugging Face parquet export (`refs/convert/parquet`) listed by the datasets-server `/parquet` endpoint. Label names come from the datasets-server `/info` feature metadata (`ClassLabel.names`). Rebuild with `npm run build:slices` (network needed; raw files go to the gitignored `data/raw/`).
- Seed `42`. Slices are drawn only from the official `test` split; `train_pool.jsonl` only from the official `train` split.
- Duplicate check normalization: lowercase, collapse whitespace, trim.
- Text policy: AG News article text is not committed, because its license is `unknown` on the card. Runs, prompts and reports refer to AG News rows by ID. `npm run build:slices -- agnews` downloads the text. BANKING77 (CC-BY-4.0) and GoEmotions (Apache-2.0) slices are committed.

## Summary

| Dataset | HF id / config | Task | Labels | Dev | Test | Train pool | License |
|---|---|---|---|---|---|---|---|
| `agnews` (easy) | `fancyzhx/ag_news` / `default` | single | 4 | 400 | 1,000 | 400 | `unknown` on the card; original AG corpus: research / non-commercial use |
| `banking77` (medium) | `PolyAI/banking77` / `default` | single | 77 | 400 | 1,000 | 1,925 | CC-BY-4.0 |
| `goemotions` (hard) | `google-research-datasets/go_emotions` / `simplified` | multi | 28 | 500 | 1,000 | 742 | Apache-2.0 |

Source rows: AG News test 7,600 / train 120,000; BANKING77 test 3,080 / train 10,003; GoEmotions simplified test 5,427 / train 43,410.

## Provenance and label quality

- **AG News.** Labels are source news categories (card: `annotations_creators: found`), not per-item human annotation. The card reports no annotation guideline and no inter-annotator agreement. Paper: Zhang, Zhao, LeCun, "Character-level Convolutional Networks for Text Classification" (2015).
- **BANKING77.** 13,083 customer-service queries, 77 intents, expert-generated intent labels (card: `annotations_creators: expert-generated`). The card has no inter-annotator agreement statement. Paper: Casanueva et al., "Efficient Intent Detection with Dual Sentence Encoders" (2020).
- **GoEmotions.** Crowdsourced English Reddit comments; several raters per comment, aggregated into the `simplified` labels (27 emotions + `neutral`). The card notes rater and domain biases. Raw usernames exist in the `raw` config; `simplified` omits the author field, but comment text may still contain personal information. Paper: Demszky et al., "GoEmotions: A Dataset of Fine-Grained Emotions" (2020).

## Labels

Canonical lists live in `data/<name>/labels.json` in fixed order. The parser maps model output to these with a case-insensitive exact match only.

- `agnews`: `World`, `Sports`, `Business`, `Sci/Tech`.
- `banking77`: the 77 intent names from the dataset's `ClassLabel` feature, normalized in only two places:

  | Dataset value | Canonical label |
  |---|---|
  | `Refund_not_showing_up` | `refund_not_showing_up` |
  | `reverted_card_payment?` | `reverted_card_payment` |

- `goemotions` (`simplified`): the 28 names in id order, ending with `neutral`.

## Slice construction

1. Seeded shuffle of the official `test` rows; keep the first occurrence of each normalized text. Dropped duplicates are refilled from the remaining official test rows.
2. Stratified allocation (largest remainder, ties to the earlier label in `labels.json`), then dev takes the first rows of each stratum and test the next, so dev and test are disjoint.
   - AG News: exactly 100 / 250 per label in dev / test.
   - BANKING77: stratified by intent; every one of the 77 labels is present (dev 5-6, test 12-13 per label).
   - GoEmotions: stratified by each row's **rarest gold label** (rarity by official-test frequency, tie: earlier in `labels.json`), with at least 2 rows per stratum. All 28 labels have gold support in both slices. The per-label support table is printed by `npm run verify:slices` and stored in `slices_meta.json`.
3. Final order shuffled; IDs assigned in order: `agnews-dev-0001`, `banking77-test-0001`, and so on.
4. `train_pool.jsonl` (the only allowed source of few-shot examples): seeded shuffle of the official `train` split, excluding any text that appears in dev or test.
   - AG News: first 100 unique rows per label.
   - BANKING77: first 25 unique rows per label.
   - GoEmotions: add a row while any of its labels has fewer than 30 pool rows, then add rows with 2+ labels until there are 150 of them. Result: every label has at least 30 rows and 229 rows have 2+ labels.

## Quality and leakage results

| Check | AG News | BANKING77 | GoEmotions |
|---|---|---|---|
| Duplicate normalized texts in the official test split | 0 | 1 | 6 |
| Dropped and refilled | 0 | 1 | 6 |
| Duplicates within dev / within test / across dev-test | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 |
| Dev rows whose text also appears in the official `train` | 1 | 1 | 5 |
| Test rows whose text also appears in the official `train` | 3 | 2 | 5 |
| Dev / test rows whose text appears in `train_pool` | 0 / 0 | 0 / 0 | 0 / 0 |
| Train-pool candidates excluded for matching dev/test text | 4 | 3 | 31 |

Train overlap is reported, not repaired: source data and gold labels are never edited. The counts are small (at most 1% of any slice: 5 of 500 GoEmotions dev rows).

## Known caveats

- **Label ambiguity and ceilings.** AG News `Business` and `Sci/Tech` overlap on technology-company news. BANKING77 has many near-neighbor intents (for example the `top_up_*`, `card_payment_*`, `pending_*` and `declined_*` families), so some errors are label-boundary disagreements, not model failures. GoEmotions has 28 overlapping, subjective labels with rater disagreement, so no perfect score is expected. Do not relabel gold data to chase a score.
- **Contamination.** All three are public benchmarks. The model's pretraining exposure cannot be verified, so absolute scores may be inflated. Within-tier comparisons of prompt variants on the same slice and model are the signal. Repeat this caveat in every report.
- **Representativeness.** English only. The slices are random stratified draws from the official test splits, not production-sampled traffic. There are no domain, difficulty or subgroup fields, so error analysis is by gold label and, for GoEmotions, by gold label count.
- **Test-set discipline.** Iterate and select on dev. Score the one selected variant on test once with `--allow-test`. Never tune after seeing test.
