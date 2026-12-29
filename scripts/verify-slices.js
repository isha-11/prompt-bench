#!/usr/bin/env node
// Offline verification of the committed slices in data/. Exits non-zero on any failure.
import fs from 'node:fs';
import path from 'node:path';
import { PROJECT_ROOT, DATASETS, TEXT_NOT_COMMITTED } from '../evalkit/paths.js';
import { verifyDataset } from '../evalkit/slices.js';

const dataDir = path.join(PROJECT_ROOT, 'data');
let failed = 0;
let skipped = 0;

for (const name of DATASETS) {
  if (TEXT_NOT_COMMITTED.has(name) && !['dev', 'test', 'train_pool'].some((s) => fs.existsSync(path.join(dataDir, name, `${s}.jsonl`)))) {
    skipped++;
    console.log(`\n=== ${name} ===\nSKIPPED: text is not committed; run: npm run build:slices -- ${name}`);
    continue;
  }
  const { errors, report } = verifyDataset(dataDir, name);
  console.log(`\n=== ${name} ===`);
  if (report) {
    const { counts, support } = report;
    console.log(`counts: dev ${counts.dev}, test ${counts.test}, train_pool ${counts.train_pool}`);
    for (const s of ['dev', 'test', 'train_pool']) {
      const values = Object.values(support[s]);
      const zero = Object.entries(support[s]).filter(([, v]) => v === 0).map(([k]) => k);
      console.log(`  ${s.padEnd(10)} labels ${values.length}, support min ${Math.min(...values)} / max ${Math.max(...values)}, labels with 0 support: ${zero.length ? zero.join(', ') : 'none'}`);
    }
    if (name === 'goemotions') {
      console.log('  per-label support (dev / test / train_pool):');
      for (const l of Object.keys(support.dev)) {
        console.log(`    ${l.padEnd(15)} ${String(support.dev[l]).padStart(4)} / ${String(support.test[l]).padStart(4)} / ${String(support.train_pool[l]).padStart(4)}`);
      }
      console.log(`  train_pool rows with 2+ labels: ${report.train_pool_multi_label_rows}`);
    }
    console.log(`duplicates (normalized text): within dev ${report.duplicates_within.dev}, within test ${report.duplicates_within.test}, dev/test overlap ${report.dev_test_overlap}; dropped+refilled from source ${report.duplicates_dropped_from_source}`);
    const tr = report.official_train_overlap;
    console.log(`leakage: official train overlap dev ${tr?.dev} / test ${tr?.test}; train_pool overlap dev ${report.train_pool_overlap.dev} / test ${report.train_pool_overlap.test}`);
  }
  if (errors.length) {
    failed++;
    console.log(`FAIL (${errors.length} problems)`);
    for (const e of errors.slice(0, 50)) console.log(`  - ${e}`);
  } else {
    console.log('PASS');
  }
}

console.log(failed ? `\n${failed} dataset(s) failed verification` : (skipped ? `\nCommitted slices verified; ${skipped} dataset(s) not downloaded.` : '\nAll slices verified.'));
process.exitCode = failed ? 1 : 0;
