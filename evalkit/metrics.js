import { createRng } from './rng.js';

export const BOOTSTRAP_RESAMPLES = 1000;
export const BOOTSTRAP_SEED = 42;
export const INVALID = 'INVALID';

const div = (a, b) => (b === 0 ? 0 : a / b);
const f1 = (p, r) => (p + r === 0 ? 0 : (2 * p * r) / (p + r));
const mean = (xs) => (xs.length === 0 ? 0 : xs.reduce((s, x) => s + x, 0) / xs.length);

/** Deterministic bootstrap index sets: same (n, resamples, seed) gives identical draws, which makes CIs paired. */
export function bootstrapIndexSets(n, resamples = BOOTSTRAP_RESAMPLES, seed = BOOTSTRAP_SEED) {
  const rng = createRng(seed);
  const sets = [];
  for (let b = 0; b < resamples; b++) {
    const idx = new Uint32Array(n);
    for (let i = 0; i < n; i++) idx[i] = Math.floor(rng() * n);
    sets.push(idx);
  }
  return sets;
}

/** 95% percentile interval: sorted values at positions floor(0.025*B) and ceil(0.975*B)-1. */
export function percentileInterval(values) {
  const sorted = Float64Array.from(values).sort();
  const B = sorted.length;
  if (B === 0) return { low: null, high: null };
  return { low: sorted[Math.floor(0.025 * B)], high: sorted[Math.ceil(0.975 * B) - 1] };
}

// ---------- single-label ----------

function singleCore(examples, labels, indices) {
  const L = labels.length;
  const pos = new Map(labels.map((l, i) => [l, i]));
  const tp = new Float64Array(L);
  const goldCount = new Float64Array(L);
  const predCount = new Float64Array(L);
  let correct = 0;
  const n = indices ? indices.length : examples.length;
  for (let k = 0; k < n; k++) {
    const ex = examples[indices ? indices[k] : k];
    const g = pos.get(ex.gold);
    goldCount[g]++;
    if (ex.pred === null) continue;
    const p = pos.get(ex.pred);
    predCount[p]++;
    if (p === g) {
      tp[g]++;
      correct++;
    }
  }
  const perLabel = labels.map((label, i) => {
    const precision = div(tp[i], predCount[i]);
    const recall = div(tp[i], goldCount[i]);
    return { label, precision, recall, f1: f1(precision, recall), support: goldCount[i], predicted: predCount[i] };
  });
  return {
    accuracy: div(correct, n),
    macro_precision: mean(perLabel.map((x) => x.precision)),
    macro_recall: mean(perLabel.map((x) => x.recall)),
    macro_f1: mean(perLabel.map((x) => x.f1)),
    perLabel,
  };
}

/** examples: [{ id, gold: string, pred: string|null }] where null means invalid. */
export function computeSingleMetrics(examples, labels, { resamples = BOOTSTRAP_RESAMPLES, seed = BOOTSTRAP_SEED } = {}) {
  const known = new Set(labels);
  for (const ex of examples) {
    if (!known.has(ex.gold)) throw new Error(`gold label "${ex.gold}" (id ${ex.id}) is not in labels.json`);
    if (ex.pred !== null && !known.has(ex.pred)) throw new Error(`prediction "${ex.pred}" (id ${ex.id}) is not canonical`);
  }
  const core = singleCore(examples, labels);
  const cols = [...labels, INVALID];
  const colPos = new Map(cols.map((l, i) => [l, i]));
  const matrix = labels.map(() => cols.map(() => 0));
  const rowPos = new Map(labels.map((l, i) => [l, i]));
  for (const ex of examples) matrix[rowPos.get(ex.gold)][colPos.get(ex.pred ?? INVALID)]++;

  const accs = [];
  const f1s = [];
  for (const idx of bootstrapIndexSets(examples.length, resamples, seed)) {
    const c = singleCore(examples, labels, idx);
    accs.push(c.accuracy);
    f1s.push(c.macro_f1);
  }
  const invalidCount = examples.filter((e) => e.pred === null).length;
  return {
    schema: 'single',
    n: examples.length,
    accuracy: core.accuracy,
    macro_precision: core.macro_precision,
    macro_recall: core.macro_recall,
    macro_f1: core.macro_f1,
    invalid_count: invalidCount,
    invalid_rate: div(invalidCount, examples.length),
    ci95: {
      method: 'paired percentile bootstrap over examples',
      resamples,
      seed,
      accuracy: percentileInterval(accs),
      macro_f1: percentileInterval(f1s),
    },
    per_label: Object.fromEntries(core.perLabel.map(({ label, ...rest }) => [label, rest])),
    confusion_matrix: { rows_gold: labels, cols_pred: cols, matrix },
    per_example: examples.map((e) => ({ id: e.id, gold: e.gold, pred: e.pred })),
  };
}

// ---------- multi-label ----------

function multiCore(examples, labels, macroLabels, indices) {
  const L = labels.length;
  const pos = new Map(labels.map((l, i) => [l, i]));
  const tp = new Float64Array(L);
  const fp = new Float64Array(L);
  const fn = new Float64Array(L);
  let exact = 0;
  let goldTotal = 0;
  let predTotal = 0;
  const n = indices ? indices.length : examples.length;
  for (let k = 0; k < n; k++) {
    const ex = examples[indices ? indices[k] : k];
    const gold = new Set(ex.gold);
    const pred = new Set(ex.pred ?? []);
    goldTotal += gold.size;
    predTotal += pred.size;
    for (const l of pred) (gold.has(l) ? tp : fp)[pos.get(l)]++;
    for (const l of gold) if (!pred.has(l)) fn[pos.get(l)]++;
    if (gold.size === pred.size && [...gold].every((l) => pred.has(l))) exact++;
  }
  const sum = (a) => a.reduce((s, x) => s + x, 0);
  const microP = div(sum(tp), sum(tp) + sum(fp));
  const microR = div(sum(tp), sum(tp) + sum(fn));
  const perLabel = labels.map((label, i) => {
    const precision = div(tp[i], tp[i] + fp[i]);
    const recall = div(tp[i], tp[i] + fn[i]);
    return { label, precision, recall, f1: f1(precision, recall), support: tp[i] + fn[i], predicted: tp[i] + fp[i] };
  });
  const macroSet = perLabel.filter((x) => macroLabels.has(x.label));
  return {
    micro_precision: microP,
    micro_recall: microR,
    micro_f1: f1(microP, microR),
    macro_precision: mean(macroSet.map((x) => x.precision)),
    macro_recall: mean(macroSet.map((x) => x.recall)),
    macro_f1: mean(macroSet.map((x) => x.f1)),
    subset_accuracy: div(exact, n),
    mean_gold_labels: div(goldTotal, n),
    mean_pred_labels: div(predTotal, n),
    perLabel,
  };
}

/** examples: [{ id, gold: string[], pred: string[]|null }] where null means invalid (scored as the empty set). */
export function computeMultiMetrics(examples, labels, { resamples = BOOTSTRAP_RESAMPLES, seed = BOOTSTRAP_SEED } = {}) {
  const known = new Set(labels);
  for (const ex of examples) {
    for (const l of ex.gold) if (!known.has(l)) throw new Error(`gold label "${l}" (id ${ex.id}) is not in labels.json`);
    for (const l of ex.pred ?? []) if (!known.has(l)) throw new Error(`prediction "${l}" (id ${ex.id}) is not canonical`);
  }
  // Macro averages use the labels with gold support > 0 in the full split; the set stays fixed for bootstrap resamples.
  const macroLabels = new Set(examples.flatMap((e) => e.gold));
  const core = multiCore(examples, labels, macroLabels);
  const micro = [];
  const macro = [];
  for (const idx of bootstrapIndexSets(examples.length, resamples, seed)) {
    const c = multiCore(examples, labels, macroLabels, idx);
    micro.push(c.micro_f1);
    macro.push(c.macro_f1);
  }
  const invalidCount = examples.filter((e) => e.pred === null).length;
  const { perLabel, ...summary } = core;
  return {
    schema: 'multi',
    n: examples.length,
    ...summary,
    macro_label_count: macroLabels.size,
    invalid_count: invalidCount,
    invalid_rate: div(invalidCount, examples.length),
    ci95: {
      method: 'paired percentile bootstrap over examples',
      resamples,
      seed,
      micro_f1: percentileInterval(micro),
      macro_f1: percentileInterval(macro),
    },
    per_label: Object.fromEntries(perLabel.map(({ label, ...rest }) => [label, rest])),
    per_example: examples.map((e) => ({ id: e.id, gold: e.gold, pred: e.pred })),
  };
}

export function computeMetrics(task, examples, labels, opts) {
  return task === 'single' ? computeSingleMetrics(examples, labels, opts) : computeMultiMetrics(examples, labels, opts);
}

export function primaryMetricNames(task) {
  return task === 'single' ? ['accuracy', 'macro_f1'] : ['micro_f1', 'macro_f1'];
}

/** Paired bootstrap CI of (b - a) for one metric, over examples matched by id. */
export function pairedDeltaCI(task, labels, examplesA, examplesB, metric, { resamples = BOOTSTRAP_RESAMPLES, seed = BOOTSTRAP_SEED } = {}) {
  const byId = new Map(examplesB.map((e) => [e.id, e]));
  if (examplesA.length !== examplesB.length || examplesA.some((e) => !byId.has(e.id))) {
    throw new Error('runs do not cover the same example ids; paired comparison is not possible');
  }
  const b = examplesA.map((e) => byId.get(e.id));
  const a = examplesA;
  const macroLabels = new Set(a.flatMap((e) => (task === 'multi' ? e.gold : [])));
  const stat = (exs, idx) => (task === 'single' ? singleCore(exs, labels, idx)[metric] : multiCore(exs, labels, macroLabels, idx)[metric]);
  const deltas = bootstrapIndexSets(a.length, resamples, seed).map((idx) => stat(b, idx) - stat(a, idx));
  return { delta: stat(b) - stat(a), ...percentileInterval(deltas) };
}
