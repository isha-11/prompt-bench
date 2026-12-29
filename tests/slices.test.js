import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PROJECT_ROOT, DATASETS, TEXT_NOT_COMMITTED } from '../evalkit/paths.js';
import { readJsonl, readJson, writeJson } from '../evalkit/io.js';
import { allocate, buildEvalSlices, buildTrainPool, normalizeText, rarestLabel, verifyDataset, SLICE_SPECS } from '../evalkit/slices.js';

const dataDir = path.join(PROJECT_ROOT, 'data');
// AG News text is not committed; its checks run once `npm run build:slices -- agnews` has downloaded it.
const skipFor = (name) =>
  TEXT_NOT_COMMITTED.has(name) && !fs.existsSync(path.join(dataDir, name, 'dev.jsonl')) ? `${name} text is not downloaded` : false;

test('normalizeText lowercases and collapses whitespace', () => {
  assert.equal(normalizeText('  Hello\n\tWORLD  again '), 'hello world again');
});

test('allocate: exact total, largest remainder, minimum per stratum', () => {
  const equal = Array.from({ length: 77 }, (_, i) => ({ key: `l${i}`, available: 40 }));
  const dev = allocate(400, equal);
  assert.equal(Object.values(dev).reduce((s, x) => s + x, 0), 400);
  assert.ok(Object.values(dev).every((x) => x === 5 || x === 6));
  const skewed = allocate(10, [
    { key: 'big', available: 1000 },
    { key: 'tiny', available: 3 },
  ], 2);
  assert.deepEqual(skewed, { big: 8, tiny: 2 });
  assert.throws(() => allocate(10, [{ key: 'a', available: 5 }]), /cannot allocate/);
});

test('rarestLabel breaks ties by labels.json order', () => {
  const order = new Map(['a', 'b', 'c'].map((l, i) => [l, i]));
  assert.equal(rarestLabel(['c', 'a'], { a: 5, b: 1, c: 5 }, order), 'a');
  assert.equal(rarestLabel(['a', 'b'], { a: 5, b: 1, c: 5 }, order), 'b');
});

test('buildEvalSlices: deterministic, disjoint, stratified, duplicates dropped and refilled', () => {
  const labelsInfo = { task: 'single', labels: ['p', 'q'] };
  const rows = [];
  for (let i = 0; i < 30; i++) rows.push({ text: `row ${i}`, label: i % 2 ? 'q' : 'p' });
  rows.push({ text: 'ROW  0', label: 'p' }, { text: 'row 1 ', label: 'q' });
  const spec = { task: 'single', dev: 6, test: 10, minPerStratum: 0 };
  const a = buildEvalSlices(rows, labelsInfo, spec);
  const b = buildEvalSlices(rows, labelsInfo, spec);
  assert.deepEqual(a, b);
  assert.equal(a.dev.length, 6);
  assert.equal(a.test.length, 10);
  assert.equal(a.duplicatesDroppedFromSource, 2);
  assert.deepEqual(a.stratification.dev, { p: 3, q: 3 });
  const all = [...a.dev, ...a.test].map((r) => normalizeText(r.text));
  assert.equal(new Set(all).size, all.length);
});

test('buildTrainPool excludes eval texts and meets per-label targets', () => {
  const labelsInfo = { task: 'single', labels: ['p', 'q'] };
  const rows = Array.from({ length: 100 }, (_, i) => ({ text: `t ${i}`, label: i % 2 ? 'q' : 'p' }));
  const { pool, support, excludedLeak } = buildTrainPool(rows, labelsInfo, { task: 'single', trainPerLabel: 20 }, new Set(['t 0', 't 1']));
  assert.equal(pool.length, 40);
  assert.deepEqual(support, { p: 20, q: 20 });
  assert.equal(excludedLeak, 2);
  assert.ok(pool.every((r) => r.text !== 't 0' && r.text !== 't 1'));
});

for (const name of DATASETS) {
  test(`committed ${name} slices pass verification`, { skip: skipFor(name) }, () => {
    const { errors, report } = verifyDataset(dataDir, name);
    assert.deepEqual(errors, []);
    const spec = SLICE_SPECS[name];
    assert.equal(report.counts.dev, spec.dev);
    assert.equal(report.counts.test, spec.test);
    assert.ok(report.counts.train_pool <= 2000);
  });

  test(`committed ${name} slices: unique IDs, labels exist, no dev/test text duplicates`, { skip: skipFor(name) }, () => {
    const labels = new Set(readJson(path.join(dataDir, name, 'labels.json')).labels);
    const dev = readJsonl(path.join(dataDir, name, 'dev.jsonl'));
    const test_ = readJsonl(path.join(dataDir, name, 'test.jsonl'));
    const ids = [...dev, ...test_].map((r) => r.id);
    assert.equal(new Set(ids).size, ids.length);
    const texts = [...dev, ...test_].map((r) => normalizeText(r.text));
    assert.equal(new Set(texts).size, texts.length);
    for (const r of [...dev, ...test_]) for (const l of r.labels ?? [r.label]) assert.ok(labels.has(l), l);
    for (const l of labels) {
      assert.ok(dev.some((r) => (r.labels ?? [r.label]).includes(l)), `${l} in dev`);
      assert.ok(test_.some((r) => (r.labels ?? [r.label]).includes(l)), `${l} in test`);
    }
  });
}

test('verification flags recorded duplicate counts that disagree with the data', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'evalkit-slices-'));
  try {
    fs.cpSync(path.join(dataDir, 'banking77'), path.join(tmp, 'banking77'), { recursive: true });
    const metaFile = path.join(tmp, 'banking77', 'slices_meta.json');
    const meta = readJson(metaFile);
    assert.deepEqual(verifyDataset(tmp, 'banking77').errors, []);
    writeJson(metaFile, { ...meta, duplicates: { ...meta.duplicates, within_dev: 3 } });
    assert.match(verifyDataset(tmp, 'banking77').errors.join('\n'), /duplicates\.within_dev is 3, measured 0/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('label lists: AG News order, BANKING77 normalization, GoEmotions 28 labels', () => {
  assert.deepEqual(readJson(path.join(dataDir, 'agnews', 'labels.json')).labels, ['World', 'Sports', 'Business', 'Sci/Tech']);
  const banking = readJson(path.join(dataDir, 'banking77', 'labels.json')).labels;
  assert.equal(banking.length, 77);
  assert.ok(banking.includes('refund_not_showing_up') && banking.includes('reverted_card_payment'));
  assert.ok(!banking.includes('Refund_not_showing_up') && !banking.includes('reverted_card_payment?'));
  const emo = readJson(path.join(dataDir, 'goemotions', 'labels.json'));
  assert.equal(emo.task, 'multi');
  assert.equal(emo.labels.length, 28);
  assert.equal(emo.labels.at(-1), 'neutral');
});
