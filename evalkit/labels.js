import fs from 'node:fs';
import path from 'node:path';
import { readJson } from './io.js';

export function loadLabels(dataDir, dataset) {
  const file = path.join(dataDir, dataset, 'labels.json');
  if (!fs.existsSync(file)) throw new Error(`labels.json not found for dataset "${dataset}" at ${file}`);
  const info = readJson(file);
  if (info.dataset !== dataset) throw new Error(`${file}: dataset field is "${info.dataset}", expected "${dataset}"`);
  if (info.task !== 'single' && info.task !== 'multi') throw new Error(`${file}: task must be "single" or "multi"`);
  if (!Array.isArray(info.labels) || info.labels.length === 0) throw new Error(`${file}: labels must be a non-empty list`);
  return info;
}

// Case-insensitive exact lookup from a cleaned label string to its canonical form.
export function buildLabelIndex(labels) {
  const index = new Map();
  for (const label of labels) {
    const key = label.toLowerCase();
    if (index.has(key)) throw new Error(`labels collide case-insensitively: "${index.get(key)}" and "${label}"`);
    index.set(key, label);
  }
  return index;
}
