import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeSingleMetrics, computeMultiMetrics, bootstrapIndexSets, percentileInterval, pairedDeltaCI } from '../evalkit/metrics.js';

const close = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg ?? ''} expected ${b}, got ${a}`);

const singleLabels = ['A', 'B', 'C'];
const singleExamples = [
  { id: '1', gold: 'A', pred: 'A' },
  { id: '2', gold: 'A', pred: 'B' },
  { id: '3', gold: 'B', pred: 'B' },
  { id: '4', gold: 'C', pred: null },
  { id: '5', gold: 'C', pred: 'C' },
];

test('single-label metrics match hand-computed values, invalid counted wrong', () => {
  const m = computeSingleMetrics(singleExamples, singleLabels, { resamples: 50 });
  close(m.accuracy, 0.6, 'accuracy');
  // A: P 1/1 R 1/2; B: P 1/2 R 1/1; C: P 1/1 R 1/2 (invalid adds no predicted count)
  assert.deepEqual(m.per_label.A, { precision: 1, recall: 0.5, f1: 2 / 3, support: 2, predicted: 1 });
  assert.deepEqual(m.per_label.B, { precision: 0.5, recall: 1, f1: 2 / 3, support: 1, predicted: 2 });
  assert.deepEqual(m.per_label.C, { precision: 1, recall: 0.5, f1: 2 / 3, support: 2, predicted: 1 });
  close(m.macro_precision, 2.5 / 3);
  close(m.macro_recall, 2 / 3);
  close(m.macro_f1, 2 / 3);
  assert.equal(m.invalid_count, 1);
  close(m.invalid_rate, 0.2);
  assert.deepEqual(m.confusion_matrix.cols_pred, ['A', 'B', 'C', 'INVALID']);
  assert.deepEqual(m.confusion_matrix.matrix, [
    [1, 1, 0, 0],
    [0, 1, 0, 0],
    [0, 0, 1, 1],
  ]);
  assert.equal(m.per_example.length, 5);
});

test('single-label: labels never predicted or never gold give zero, not NaN', () => {
  const m = computeSingleMetrics([{ id: '1', gold: 'A', pred: 'A' }], ['A', 'B'], { resamples: 10 });
  assert.deepEqual(m.per_label.B, { precision: 0, recall: 0, f1: 0, support: 0, predicted: 0 });
  close(m.macro_f1, 0.5);
});

test('single-label rejects non-canonical gold or prediction', () => {
  assert.throws(() => computeSingleMetrics([{ id: '1', gold: 'Z', pred: 'A' }], singleLabels), /not in labels.json/);
  assert.throws(() => computeSingleMetrics([{ id: '1', gold: 'A', pred: 'a' }], singleLabels), /not canonical/);
});

const multiLabels = ['x', 'y', 'z', 'w'];
const multiExamples = [
  { id: '1', gold: ['x', 'y'], pred: ['x'] },
  { id: '2', gold: ['z'], pred: ['z', 'y'] },
  { id: '3', gold: ['x'], pred: null },
  { id: '4', gold: ['y'], pred: ['y'] },
];

test('multi-label metrics match hand-computed values, invalid scored as empty set', () => {
  const m = computeMultiMetrics(multiExamples, multiLabels, { resamples: 50 });
  // TP 3 (x, z, y), FP 1 (y in ex2), FN 2 (y in ex1, x in invalid ex3)
  close(m.micro_precision, 0.75);
  close(m.micro_recall, 0.6);
  close(m.micro_f1, (2 * 0.75 * 0.6) / 1.35);
  // macro over x, y, z only: w has no gold support
  assert.equal(m.macro_label_count, 3);
  close(m.macro_precision, 2.5 / 3);
  close(m.macro_recall, 2 / 3);
  close(m.macro_f1, (2 / 3 + 0.5 + 1) / 3);
  close(m.subset_accuracy, 0.25);
  close(m.mean_gold_labels, 1.25);
  close(m.mean_pred_labels, 1);
  assert.equal(m.invalid_count, 1);
  close(m.invalid_rate, 0.25);
  assert.deepEqual(m.per_label.y, { precision: 0.5, recall: 0.5, f1: 0.5, support: 2, predicted: 2 });
  assert.deepEqual(m.per_label.w, { precision: 0, recall: 0, f1: 0, support: 0, predicted: 0 });
});

test('bootstrap index sets are deterministic for the same n and seed', () => {
  const a = bootstrapIndexSets(20, 5, 42);
  const b = bootstrapIndexSets(20, 5, 42);
  assert.deepEqual(a.map((x) => [...x]), b.map((x) => [...x]));
  assert.notDeepEqual([...bootstrapIndexSets(20, 1, 7)[0]], [...a[0]]);
  for (const set of a) for (const i of set) assert.ok(i >= 0 && i < 20);
});

test('CIs are deterministic, within [0, 1] and bracket the point estimate', () => {
  const big = [];
  for (let i = 0; i < 200; i++) big.push({ id: String(i), gold: singleLabels[i % 3], pred: i % 5 === 0 ? null : singleLabels[(i * 7) % 3] });
  const m1 = computeSingleMetrics(big, singleLabels);
  const m2 = computeSingleMetrics(big, singleLabels);
  assert.deepEqual(m1.ci95, m2.ci95);
  assert.equal(m1.ci95.resamples, 1000);
  assert.equal(m1.ci95.seed, 42);
  for (const k of ['accuracy', 'macro_f1']) {
    const { low, high } = m1.ci95[k];
    assert.ok(low >= 0 && high <= 1 && low <= high, k);
    assert.ok(low <= m1[k] && m1[k] <= high, `${k} point inside CI`);
  }
  const mm = computeMultiMetrics(multiExamples, multiLabels);
  for (const k of ['micro_f1', 'macro_f1']) assert.ok(mm.ci95[k].low <= mm.ci95[k].high);
});

test('percentile interval uses positions floor(0.025B) and ceil(0.975B)-1', () => {
  const values = Array.from({ length: 1000 }, (_, i) => i);
  assert.deepEqual(percentileInterval(values), { low: 25, high: 974 });
});

test('paired delta CI is exactly zero for identical runs and positive for a strictly better run', () => {
  const zero = pairedDeltaCI('single', singleLabels, singleExamples, singleExamples, 'accuracy', { resamples: 100 });
  assert.deepEqual(zero, { delta: 0, low: 0, high: 0 });
  const better = singleExamples.map((e) => ({ ...e, pred: e.gold }));
  const d = pairedDeltaCI('single', singleLabels, singleExamples, better, 'accuracy', { resamples: 100 });
  close(d.delta, 0.4);
  assert.ok(d.low >= 0);
  assert.throws(() => pairedDeltaCI('single', singleLabels, singleExamples, better.slice(1), 'accuracy'), /same example ids/);
});
