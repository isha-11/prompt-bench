import fs from 'node:fs';
import path from 'node:path';
import { createRng, shuffle } from './rng.js';
import { readJson, readJsonl } from './io.js';

export const SEED = 42;
export const TRAIN_POOL_MAX = 2000;
export const TRAIN_POOL_MIN_PER_LABEL = 20;
export const GOEMOTIONS_MIN_MULTI = 100;

export const SLICE_SPECS = {
  agnews: {
    hfId: 'fancyzhx/ag_news',
    config: 'default',
    task: 'single',
    dev: 400,
    test: 1000,
    minPerStratum: 0,
    trainPerLabel: 100,
  },
  banking77: {
    hfId: 'PolyAI/banking77',
    config: 'default',
    task: 'single',
    dev: 400,
    test: 1000,
    minPerStratum: 0,
    trainPerLabel: 25,
  },
  goemotions: {
    hfId: 'google-research-datasets/go_emotions',
    config: 'simplified',
    task: 'multi',
    dev: 500,
    test: 1000,
    minPerStratum: 2,
    trainTargetSupport: 30,
    trainTargetMulti: 150,
  },
};

export function normalizeText(text) {
  return text.toLowerCase().replace(/\s+/g, ' ').trim();
}

export const goldLabels = (row) => (Array.isArray(row.labels) ? row.labels : [row.label]);

/** Rarest gold label of a row by frequency; ties go to the label earlier in labels.json. */
export function rarestLabel(labels, frequency, order) {
  let best = null;
  for (const l of labels) {
    if (
      best === null ||
      frequency[l] < frequency[best] ||
      (frequency[l] === frequency[best] && order.get(l) < order.get(best))
    ) {
      best = l;
    }
  }
  return best;
}

export function stratumOf(row, task, frequency, order) {
  return task === 'single' ? row.label : rarestLabel(row.labels, frequency, order);
}

/**
 * Largest-remainder allocation of `total` across strata proportional to `available`,
 * with at least `minimum` per stratum (bounded by availability). Ties go to earlier strata.
 */
export function allocate(total, strata, minimum = 0) {
  const sumAvail = strata.reduce((s, x) => s + x.available, 0);
  if (sumAvail < total) throw new Error(`cannot allocate ${total} from ${sumAvail} available rows`);
  const rows = strata.map((s, i) => {
    const ideal = (total * s.available) / sumAvail;
    const count = Math.min(s.available, Math.max(minimum, Math.floor(ideal)));
    return { key: s.key, i, available: s.available, ideal, count, floor: Math.min(s.available, minimum) };
  });
  let sum = rows.reduce((s, r) => s + r.count, 0);
  const shortfall = (x) => x.ideal - x.count;
  while (sum < total) {
    const open = rows.filter((x) => x.count < x.available);
    open.sort((a, b) => shortfall(b) - shortfall(a) || a.i - b.i);
    open[0].count++;
    sum++;
  }
  while (sum > total) {
    const open = rows.filter((x) => x.count > x.floor);
    open.sort((a, b) => shortfall(a) - shortfall(b) || b.i - a.i);
    open[0].count--;
    sum--;
  }
  return Object.fromEntries(rows.map((r) => [r.key, r.count]));
}

/**
 * Build dev/test slices from official test rows ({text, label} or {text, labels}).
 * Steps: seeded shuffle; keep the first occurrence of each normalized text (duplicates are dropped
 * and later rows refill); stratified allocation; dev takes the first rows of each stratum, test the next.
 */
export function buildEvalSlices(sourceRows, labelsInfo, spec, seed = SEED) {
  const rng = createRng(seed);
  const order = new Map(labelsInfo.labels.map((l, i) => [l, i]));
  const frequency = Object.fromEntries(labelsInfo.labels.map((l) => [l, 0]));
  for (const row of sourceRows) for (const l of goldLabels(row)) frequency[l]++;

  const shuffled = shuffle(sourceRows, rng);
  const seen = new Set();
  const unique = [];
  let duplicatesDropped = 0;
  for (const row of shuffled) {
    const key = normalizeText(row.text);
    if (seen.has(key)) {
      duplicatesDropped++;
      continue;
    }
    seen.add(key);
    unique.push(row);
  }

  const byStratum = new Map(labelsInfo.labels.map((l) => [l, []]));
  for (const row of unique) byStratum.get(stratumOf(row, spec.task, frequency, order)).push(row);
  const strata = labelsInfo.labels.map((l) => ({ key: l, available: byStratum.get(l).length })).filter((s) => s.available > 0);

  const devAlloc = allocate(spec.dev, strata, spec.minPerStratum);
  const testAlloc = allocate(
    spec.test,
    strata.map((s) => ({ key: s.key, available: s.available - devAlloc[s.key] })),
    spec.minPerStratum,
  );

  let dev = [];
  let test = [];
  for (const s of strata) {
    const rows = byStratum.get(s.key);
    dev.push(...rows.slice(0, devAlloc[s.key]));
    test.push(...rows.slice(devAlloc[s.key], devAlloc[s.key] + testAlloc[s.key]));
  }
  dev = shuffle(dev, rng);
  test = shuffle(test, rng);
  return {
    dev,
    test,
    stratification: {
      method: spec.task === 'single' ? 'gold label' : 'rarest gold label (by official test frequency; tie: earlier in labels.json)',
      dev: devAlloc,
      test: testAlloc,
      available_after_dedup: Object.fromEntries(strata.map((s) => [s.key, s.available])),
      label_frequency_official_test: frequency,
    },
    duplicatesDroppedFromSource: duplicatesDropped,
  };
}

/** Deterministic few-shot pool from official train rows, excluding any text seen in dev/test. */
export function buildTrainPool(trainRows, labelsInfo, spec, excludedTexts, seed = SEED) {
  const rng = createRng(seed);
  const shuffled = shuffle(trainRows, rng);
  const seen = new Set();
  const candidates = [];
  let excludedLeak = 0;
  let excludedDup = 0;
  for (const row of shuffled) {
    const key = normalizeText(row.text);
    if (excludedTexts.has(key)) {
      excludedLeak++;
      continue;
    }
    if (seen.has(key)) {
      excludedDup++;
      continue;
    }
    seen.add(key);
    candidates.push(row);
  }

  const support = Object.fromEntries(labelsInfo.labels.map((l) => [l, 0]));
  const pool = [];
  const taken = new Set();
  const add = (row, i) => {
    pool.push(row);
    taken.add(i);
    for (const l of goldLabels(row)) support[l]++;
  };

  if (spec.task === 'single') {
    candidates.forEach((row, i) => {
      if (support[row.label] < spec.trainPerLabel) add(row, i);
    });
  } else {
    candidates.forEach((row, i) => {
      if (row.labels.some((l) => support[l] < spec.trainTargetSupport)) add(row, i);
    });
    let multi = pool.filter((r) => r.labels.length >= 2).length;
    candidates.forEach((row, i) => {
      if (multi < spec.trainTargetMulti && !taken.has(i) && row.labels.length >= 2) {
        add(row, i);
        multi++;
      }
    });
  }
  if (pool.length > TRAIN_POOL_MAX) throw new Error(`train pool has ${pool.length} rows (max ${TRAIN_POOL_MAX})`);

  const availableInTrain = Object.fromEntries(labelsInfo.labels.map((l) => [l, 0]));
  for (const row of candidates) for (const l of goldLabels(row)) availableInTrain[l]++;
  return { pool, support, availableInTrain, excludedLeak, excludedDup };
}

export function supportTable(rows, labels) {
  const counts = Object.fromEntries(labels.map((l) => [l, 0]));
  for (const row of rows) for (const l of goldLabels(row)) counts[l]++;
  return counts;
}

export function overlapCount(rows, textSet) {
  return rows.filter((r) => textSet.has(normalizeText(r.text))).length;
}

// ---------- verification of committed slices ----------

const SINGLE_KEYS = ['id', 'label', 'source', 'source_split', 'text'];
const MULTI_KEYS = ['id', 'labels', 'source', 'source_split', 'text'];

/** Verify committed files for one dataset. Returns { errors, report }. */
export function verifyDataset(dataDir, name) {
  const spec = SLICE_SPECS[name];
  const dir = path.join(dataDir, name);
  const errors = [];
  const files = ['labels.json', 'slices_meta.json', 'dev.jsonl', 'test.jsonl', 'train_pool.jsonl'];
  for (const f of files) if (!fs.existsSync(path.join(dir, f))) errors.push(`${name}: missing ${f}`);
  if (errors.length) return { errors, report: null };

  const labelsInfo = readJson(path.join(dir, 'labels.json'));
  const meta = readJson(path.join(dir, 'slices_meta.json'));
  const labels = labelsInfo.labels;
  const labelSet = new Set(labels);
  const order = new Map(labels.map((l, i) => [l, i]));
  const split = Object.fromEntries(['dev', 'test', 'train_pool'].map((s) => [s, readJsonl(path.join(dir, `${s}.jsonl`))]));

  if (labelsInfo.dataset !== name) errors.push(`${name}: labels.json dataset is "${labelsInfo.dataset}"`);
  if (labelsInfo.task !== spec.task) errors.push(`${name}: labels.json task is "${labelsInfo.task}", expected "${spec.task}"`);
  if (new Set(labels).size !== labels.length) errors.push(`${name}: duplicate labels in labels.json`);

  const expectedKeys = (spec.task === 'single' ? SINGLE_KEYS : MULTI_KEYS).join(',');
  for (const [s, rows] of Object.entries(split)) {
    const sourceSplit = s === 'train_pool' ? 'train' : 'test';
    const idPrefix = s === 'train_pool' ? `${name}-train-` : `${name}-${s}-`;
    const ids = new Set();
    rows.forEach((row, i) => {
      const where = `${name}/${s}.jsonl row ${i + 1}`;
      if (Object.keys(row).sort().join(',') !== expectedKeys) errors.push(`${where}: keys are ${Object.keys(row).join(',')}`);
      const wantId = `${idPrefix}${String(i + 1).padStart(4, '0')}`;
      if (row.id !== wantId) errors.push(`${where}: id "${row.id}", expected "${wantId}"`);
      if (ids.has(row.id)) errors.push(`${where}: duplicate id ${row.id}`);
      ids.add(row.id);
      if (typeof row.text !== 'string' || row.text.trim() === '') errors.push(`${where}: empty text`);
      if (row.source !== spec.hfId) errors.push(`${where}: source "${row.source}"`);
      if (row.source_split !== sourceSplit) errors.push(`${where}: source_split "${row.source_split}"`);
      const gl = goldLabels(row);
      if (spec.task === 'multi' && (!Array.isArray(row.labels) || row.labels.length === 0)) errors.push(`${where}: labels must be a non-empty list`);
      for (const l of gl) if (!labelSet.has(l)) errors.push(`${where}: unknown label "${l}"`);
      if (new Set(gl).size !== gl.length) errors.push(`${where}: duplicate labels`);
    });
  }

  if (split.dev.length !== spec.dev) errors.push(`${name}: dev has ${split.dev.length} rows, expected ${spec.dev}`);
  if (split.test.length !== spec.test) errors.push(`${name}: test has ${split.test.length} rows, expected ${spec.test}`);

  // Duplicates within and across dev/test.
  const dupWithin = {};
  for (const s of ['dev', 'test']) {
    const texts = split[s].map((r) => normalizeText(r.text));
    dupWithin[s] = texts.length - new Set(texts).size;
    if (dupWithin[s]) errors.push(`${name}: ${dupWithin[s]} duplicate normalized texts within ${s}`);
  }
  const devTexts = new Set(split.dev.map((r) => normalizeText(r.text)));
  const testTexts = new Set(split.test.map((r) => normalizeText(r.text)));
  const devTestOverlap = [...testTexts].filter((t) => devTexts.has(t)).length;
  if (devTestOverlap) errors.push(`${name}: ${devTestOverlap} normalized texts appear in both dev and test`);
  const recorded = meta.duplicates ?? {};
  const measured = { within_dev: dupWithin.dev, within_test: dupWithin.test, dev_test_overlap: devTestOverlap };
  for (const [k, v] of Object.entries(measured)) {
    if (recorded[k] !== v) errors.push(`${name}: slices_meta.json duplicates.${k} is ${recorded[k]}, measured ${v}`);
  }

  // Label support and exact stratification.
  const support = { dev: supportTable(split.dev, labels), test: supportTable(split.test, labels), train_pool: supportTable(split.train_pool, labels) };
  for (const s of ['dev', 'test']) {
    const missing = labels.filter((l) => support[s][l] === 0);
    if (missing.length) errors.push(`${name}: labels without ${s} support: ${missing.join(', ')}`);
  }
  const frequency = meta.stratification?.label_frequency_official_test;
  if (!frequency) {
    errors.push(`${name}: slices_meta.json lacks stratification.label_frequency_official_test`);
  } else {
    for (const s of ['dev', 'test']) {
      const counts = {};
      for (const row of split[s]) {
        const k = stratumOf(row, spec.task, frequency, order);
        counts[k] = (counts[k] ?? 0) + 1;
      }
      const planned = meta.stratification[s] ?? {};
      for (const k of new Set([...Object.keys(planned), ...Object.keys(counts)])) {
        if ((planned[k] ?? 0) !== (counts[k] ?? 0)) errors.push(`${name}: ${s} stratum "${k}" has ${counts[k] ?? 0} rows, planned ${planned[k] ?? 0}`);
      }
    }
  }
  if (name === 'agnews') {
    for (const l of labels) {
      if (support.dev[l] !== spec.dev / labels.length) errors.push(`agnews: dev ${l} has ${support.dev[l]}, expected ${spec.dev / labels.length}`);
      if (support.test[l] !== spec.test / labels.length) errors.push(`agnews: test ${l} has ${support.test[l]}, expected ${spec.test / labels.length}`);
    }
  }

  // Train pool rules.
  const pool = split.train_pool;
  if (pool.length > TRAIN_POOL_MAX) errors.push(`${name}: train_pool has ${pool.length} rows (max ${TRAIN_POOL_MAX})`);
  const available = meta.train_pool?.available_in_train ?? {};
  for (const l of labels) {
    const need = Math.min(TRAIN_POOL_MIN_PER_LABEL, available[l] ?? TRAIN_POOL_MIN_PER_LABEL);
    if (support.train_pool[l] < need) errors.push(`${name}: train_pool ${l} has ${support.train_pool[l]} rows, needs ${need}`);
  }
  const poolMulti = spec.task === 'multi' ? pool.filter((r) => r.labels.length >= 2).length : null;
  if (spec.task === 'multi' && poolMulti < GOEMOTIONS_MIN_MULTI) errors.push(`${name}: train_pool has ${poolMulti} rows with 2+ labels (min ${GOEMOTIONS_MIN_MULTI})`);
  const poolTexts = new Set(pool.map((r) => normalizeText(r.text)));
  const poolOverlap = { dev: overlapCount(split.dev, poolTexts), test: overlapCount(split.test, poolTexts) };
  if (poolOverlap.dev || poolOverlap.test) errors.push(`${name}: train_pool shares texts with dev (${poolOverlap.dev}) / test (${poolOverlap.test})`);

  const report = {
    name,
    counts: { dev: split.dev.length, test: split.test.length, train_pool: pool.length },
    support,
    duplicates_within: dupWithin,
    dev_test_overlap: devTestOverlap,
    train_pool_overlap: poolOverlap,
    official_train_overlap: meta.leakage?.official_train_overlap ?? null,
    train_pool_multi_label_rows: poolMulti,
    duplicates_dropped_from_source: meta.duplicates?.dropped_from_source_test ?? null,
  };
  return { errors, report };
}
