# prompt-bench

I wanted to know which prompt tricks are worth the effort, so I added them one at a time and measured what each one changed: a definition for every label, a few examples, and asking the model to reason first.

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/gains-dark.svg"><img width="560" src="docs/gains-light.svg" alt="Points each change added, with 95% ranges. Definitions for each label: BANKING77 up 7.2 (3.9 to 11.1), GoEmotions up 2.2 (minus 2.6 to 6.5), AG News up 0.1 (minus 2.6 to 2.9). Examples: AG News up 1.7 (minus 0.5 to 4.0), BANKING77 up 1.4 (minus 1.3 to 4.0), GoEmotions down 1.5 (minus 4.4 to 1.5). Reasoning first: AG News down 1.8 (minus 3.6 to minus 0.2)."></picture>

- **Definitions** were worth it when there were a lot of labels. They added 7.2 points on BANKING77, which has 77 kinds of bank questions, and did nothing for the four AG News topics.
- **Examples** never gave a clear gain, and on two of the datasets they led to more invalid answers.
- **Reasoning** made scores slightly worse on AG News, the only place I tried it. This model already reasons before it answers.

Here's how the best prompt did against the plain one I started with:

| | First | Best | New data |
|---|---|---|---|
| BANKING77 | 72.5 | 82.4 | 80.8 |
| GoEmotions | 37.2 | 43.2 | 43.0 |
| AG News | 85.2 | 87.1 | 80.5 |

The scores are macro-F1 out of 100, so a rare label counts as much as a common one. "New data" is the best prompt on examples I hadn't used before. AG News dropped there, and I can't tell if the first score was lucky or the new examples are harder.

More detail, with real mistakes: [BANKING77](reports/03-medium-banking77.md), [GoEmotions](reports/04-hard-goemotions.md) and [AG News](reports/02-easy-agnews.md).

## How it works

- **One change at a time:** each dataset has four prompts, and each one builds on the one before. Grouping similar labels and allowing several labels per answer were the other two changes, and neither was a clear gain.
- **Dev and test sets:** I picked prompts on 400 to 500 dev examples, then scored each winner once on 1,000 test examples. The test set won't run without an extra flag.
- **Scoring:** the model has to answer in JSON with a label from the list. Anything else counts as wrong. ([parser.js](evalkit/parser.js))
- **95% ranges:** a paired bootstrap with 1,000 resamples. Both prompts are scored on the same random samples, so the range is for the difference between them. ([metrics.js](evalkit/metrics.js))
- **One pinned model:** Nemotron 3 Nano Omni at temperature 0. If the API answers with a different model, the run stops.
- **Saved runs:** every answer is in [`runs/`](runs) with its settings and a hash of the prompt, so you can recheck the scores without calling the model again.

## Stack

- **Code:** Node.js and plain JavaScript, with node:test for the tests
- **Model:** NVIDIA's API, called with fetch, with retries, a rate limit and a cache
- **Data:** Hugging Face datasets, read with hyparquet

## Limits

- It's one model, and each prompt ran once.
- I didn't score the first prompts on the test set, so I can't say how much of each gain holds there.
- The datasets are public, so the model may have seen them in training.
- Some phrases in the GoEmotions prompts didn't come from the training data, which broke my own rule.

## Run it

You need Node 20 or newer, and no API key.

```
npm ci
npm test
node bin/evalkit.js compare --runs runs/banking77/dev/v0_baseline runs/banking77/dev/v3_fewshot
```

To test your own prompt, start with [the guide](docs/harness.md). AG News articles aren't in the repo because their license is unknown. Run `npm run build:slices -- agnews` to download them.
