import { buildLabelIndex } from './labels.js';

const FENCE = /^```(?:json)?[ \t]*\r?\n?([\s\S]*?)\r?\n?[ \t]*```$/i;

function cleanLabel(value) {
  return value.trim().replace(/^["'`]+|["'`]+$/g, '').trim();
}

function invalid(error) {
  return { valid: false, prediction: null, error };
}

/**
 * Parse one model response into a prediction.
 * Returns { valid, prediction, error }: prediction is a canonical label string (single)
 * or a sorted, de-duplicated list of canonical labels (multi); null when invalid.
 */
export function parseOutput(raw, labelsInfo, labelIndex = buildLabelIndex(labelsInfo.labels)) {
  if (typeof raw !== 'string') return invalid('response content is not a string');
  let text = raw.trim();
  const fenced = text.match(FENCE);
  if (fenced) text = fenced[1].trim();
  if (text === '') return invalid('empty response');

  let obj;
  try {
    obj = JSON.parse(text);
  } catch {
    return invalid('not a single JSON object');
  }
  if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) return invalid('JSON value is not an object');

  const canonical = (value) => labelIndex.get(cleanLabel(value).toLowerCase()) ?? null;

  if (labelsInfo.task === 'single') {
    if (typeof obj.label !== 'string') return invalid('missing or non-string "label" field');
    const label = canonical(obj.label);
    if (!label) return invalid(`unknown label: ${JSON.stringify(obj.label)}`);
    return { valid: true, prediction: label, error: null };
  }

  if (!Array.isArray(obj.labels)) return invalid('missing or non-list "labels" field');
  if (obj.labels.length === 0) return invalid('empty "labels" list');
  const out = new Set();
  for (const value of obj.labels) {
    if (typeof value !== 'string') return invalid('non-string entry in "labels"');
    const label = canonical(value);
    if (!label) return invalid(`unknown label: ${JSON.stringify(value)}`);
    out.add(label);
  }
  const order = new Map(labelsInfo.labels.map((l, i) => [l, i]));
  return { valid: true, prediction: [...out].sort((a, b) => order.get(a) - order.get(b)), error: null };
}
