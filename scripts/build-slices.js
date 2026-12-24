#!/usr/bin/env node
// Rebuilds data/<name>/{dev,test,train_pool}.jsonl, labels.json and slices_meta.json from the
// official Hugging Face parquet files. Downloads go to data/raw/ (gitignored). Network required.
import fs from 'node:fs';
import path from 'node:path';
import { parquetReadObjects, asyncBufferFromFile } from 'hyparquet';
import { PROJECT_ROOT, DATASETS } from '../evalkit/paths.js';
import { writeJson, writeJsonl } from '../evalkit/io.js';
import {
  SEED,
  SLICE_SPECS,
  buildEvalSlices,
  buildTrainPool,
  normalizeText,
  supportTable,
  overlapCount,
} from '../evalkit/slices.js';

const DATASETS_SERVER = 'https://datasets-server.huggingface.co';
const BANKING77_NORMALIZE = { Refund_not_showing_up: 'refund_not_showing_up', 'reverted_card_payment?': 'reverted_card_payment' };

const LABEL_NOTES = {
  agnews: 'Source news categories from the AG corpus (annotations_creators: found). Order follows the dataset ClassLabel ids 0-3.',
  banking77:
    'The 77 intent names from the dataset ClassLabel feature, in id order. Normalized only: "Refund_not_showing_up" -> "refund_not_showing_up" and "reverted_card_payment?" -> "reverted_card_payment".',
  goemotions:
    'The 28 names of the simplified config (27 emotions + neutral), in ClassLabel id order. Multi-label: a row can carry several labels.',
};

async function getJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`GET ${url} -> HTTP ${res.status}`);
  return res.json();
}

async function download(url, file) {
  if (fs.existsSync(file)) return;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`GET ${url} -> HTTP ${res.status}`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
}

async function readParquet(file, columns) {
  return parquetReadObjects({ file: await asyncBufferFromFile(file), columns });
}

async function buildOne(name) {
  const spec = SLICE_SPECS[name];
  const rawDir = path.join(PROJECT_ROOT, 'data', 'raw', name);
  const outDir = path.join(PROJECT_ROOT, 'data', name);
  const q = `dataset=${encodeURIComponent(spec.hfId)}&config=${encodeURIComponent(spec.config)}`;

  const info = await getJson(`${DATASETS_SERVER}/info?${q}`);
  const parquet = await getJson(`${DATASETS_SERVER}/parquet?${q}`);
  fs.mkdirSync(rawDir, { recursive: true });
  writeJson(path.join(rawDir, 'info.json'), info);

  const features = info.dataset_info.features;
  const labelFeature = spec.task === 'single' ? features.label : features.labels[0];
  const rawNames = labelFeature.names;
  const labels = rawNames.map((n) => (name === 'banking77' ? (BANKING77_NORMALIZE[n] ?? n) : n));

  const files = {};
  for (const split of ['test', 'train']) {
    const entries = parquet.parquet_files.filter((f) => f.config === spec.config && f.split === split);
    if (entries.length !== 1) throw new Error(`${name}: expected 1 parquet file for ${split}, found ${entries.length}`);
    files[split] = { url: entries[0].url, path: path.join(rawDir, `${split}.parquet`) };
    await download(files[split].url, files[split].path);
  }

  const labelColumn = spec.task === 'single' ? 'label' : 'labels';
  const toRow = (r) =>
    spec.task === 'single'
      ? { text: r.text, label: labels[Number(r.label)] }
      : { text: r.text, labels: [...new Set(Array.from(r.labels, (x) => labels[Number(x)]))] };
  const testRows = (await readParquet(files.test.path, ['text', labelColumn])).map(toRow);
  const trainRows = (await readParquet(files.train.path, ['text', labelColumn])).map(toRow);
  const expected = info.dataset_info.splits;
  if (testRows.length !== expected.test.num_examples) throw new Error(`${name}: test has ${testRows.length} rows, card says ${expected.test.num_examples}`);
  if (trainRows.length !== expected.train.num_examples) throw new Error(`${name}: train has ${trainRows.length} rows, card says ${expected.train.num_examples}`);

  const labelsInfo = { dataset: name, task: spec.task, labels, label_notes: LABEL_NOTES[name] };
  const { dev, test, stratification, duplicatesDroppedFromSource } = buildEvalSlices(testRows, labelsInfo, spec);

  const evalTexts = new Set([...dev, ...test].map((r) => normalizeText(r.text)));
  const pool = buildTrainPool(trainRows, labelsInfo, spec, evalTexts);

  const finalize = (rows, prefix, sourceSplit) =>
    rows.map((r, i) => {
      const id = `${prefix}${String(i + 1).padStart(4, '0')}`;
      return spec.task === 'single'
        ? { id, text: r.text, label: r.label, source: spec.hfId, source_split: sourceSplit }
        : { id, text: r.text, labels: r.labels, source: spec.hfId, source_split: sourceSplit };
    });
  const devOut = finalize(dev, `${name}-dev-`, 'test');
  const testOut = finalize(test, `${name}-test-`, 'test');
  const poolOut = finalize(pool.pool, `${name}-train-`, 'train');

  const trainTexts = new Set(trainRows.map((r) => normalizeText(r.text)));
  const poolTexts = new Set(poolOut.map((r) => normalizeText(r.text)));
  const testNorm = testRows.map((r) => normalizeText(r.text));
  const duplicatesWithin = (rows) => rows.length - new Set(rows.map((r) => normalizeText(r.text))).size;
  const devNorm = new Set(devOut.map((r) => normalizeText(r.text)));
  const devTestOverlap = testOut.filter((r) => devNorm.has(normalizeText(r.text))).length;

  const meta = {
    dataset: name,
    hf_id: spec.hfId,
    hf_config: spec.config,
    source: 'Hugging Face parquet export (refs/convert/parquet) listed by datasets-server /parquet; label names from datasets-server /info',
    source_files: { test: files.test.url, train: files.train.url },
    source_rows: { test: testRows.length, train: trainRows.length },
    seed: SEED,
    created_at: new Date().toISOString(),
    task: spec.task,
    sizes: { dev: devOut.length, test: testOut.length, train_pool: poolOut.length },
    label_mapping: name === 'banking77' ? BANKING77_NORMALIZE : {},
    stratification,
    support: {
      dev: supportTable(devOut, labels),
      test: supportTable(testOut, labels),
      train_pool: supportTable(poolOut, labels),
    },
    duplicates: {
      normalization: 'lowercase + collapse whitespace + trim',
      duplicate_rows_in_official_test: testNorm.length - new Set(testNorm).size,
      dropped_from_source_test: duplicatesDroppedFromSource,
      within_dev: duplicatesWithin(devOut),
      within_test: duplicatesWithin(testOut),
      dev_test_overlap: devTestOverlap,
    },
    leakage: {
      official_train_overlap: { dev: overlapCount(devOut, trainTexts), test: overlapCount(testOut, trainTexts) },
      train_pool_overlap: { dev: overlapCount(devOut, poolTexts), test: overlapCount(testOut, poolTexts) },
      note: 'Exact normalized-text matches. Source data is not edited for train overlap; train_pool excludes any text that appears in dev/test.',
    },
    train_pool: {
      rule:
        spec.task === 'single'
          ? `seeded shuffle of official train, first ${spec.trainPerLabel} unique rows per label`
          : `seeded shuffle of official train; add a row while any of its labels has < ${spec.trainTargetSupport} pool rows; then add 2+-label rows until ${spec.trainTargetMulti} such rows`,
      excluded_eval_text_matches: pool.excludedLeak,
      excluded_duplicates: pool.excludedDup,
      available_in_train: pool.availableInTrain,
      multi_label_rows: spec.task === 'multi' ? poolOut.filter((r) => r.labels.length >= 2).length : null,
    },
  };

  writeJson(path.join(outDir, 'labels.json'), labelsInfo);
  writeJsonl(path.join(outDir, 'dev.jsonl'), devOut);
  writeJsonl(path.join(outDir, 'test.jsonl'), testOut);
  writeJsonl(path.join(outDir, 'train_pool.jsonl'), poolOut);
  writeJson(path.join(outDir, 'slices_meta.json'), meta);
  console.log(`${name}: dev ${devOut.length}, test ${testOut.length}, train_pool ${poolOut.length}, dropped duplicates ${duplicatesDroppedFromSource}`);
}

const only = process.argv.slice(2);
for (const name of only.length ? only : DATASETS) await buildOne(name);
