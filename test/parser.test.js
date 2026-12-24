import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseOutput } from '../evalkit/parser.js';

const single = { task: 'single', labels: ['World', 'Sports', 'Business', 'Sci/Tech'] };
const multi = { task: 'multi', labels: ['joy', 'anger', 'sadness', 'neutral'] };

test('single: valid JSON object', () => {
  assert.deepEqual(parseOutput('{"label": "Sports"}', single), { valid: true, prediction: 'Sports', error: null });
});

test('single: surrounding whitespace and ```json fence', () => {
  const r = parseOutput('  \n```json\n{"label": "Business"}\n```\n ', single);
  assert.equal(r.valid, true);
  assert.equal(r.prediction, 'Business');
});

test('single: bare ``` fence', () => {
  assert.equal(parseOutput('```\n{"label":"World"}\n```', single).prediction, 'World');
});

test('single: case-insensitive mapping and quote/whitespace stripping', () => {
  assert.equal(parseOutput('{"label": "  sci/tech "}', single).prediction, 'Sci/Tech');
  assert.equal(parseOutput('{"label": "\'WORLD\'"}', single).prediction, 'World');
});

test('single: extra keys are ignored', () => {
  const r = parseOutput('{"reasoning": "about football", "group": "x", "label": "Sports"}', single);
  assert.equal(r.valid, true);
  assert.equal(r.prediction, 'Sports');
});

test('single: invalid JSON, prose around JSON, arrays and empty output are invalid', () => {
  for (const raw of ['{"label": "Sports"', 'The answer is {"label": "Sports"}', '["Sports"]', '', '   ', 'Sports']) {
    const r = parseOutput(raw, single);
    assert.equal(r.valid, false, raw);
    assert.equal(r.prediction, null);
    assert.ok(r.error);
  }
});

test('single: unknown label, near-miss label and wrong type are invalid (no fuzzy matching)', () => {
  assert.equal(parseOutput('{"label": "Science"}', single).valid, false);
  assert.equal(parseOutput('{"label": "Sport"}', single).valid, false);
  assert.equal(parseOutput('{"label": ["Sports"]}', single).valid, false);
  assert.equal(parseOutput('{"labels": ["Sports"]}', single).valid, false);
  assert.equal(parseOutput(null, single).valid, false);
});

test('multi: valid list, order ignored, duplicates removed, canonical order returned', () => {
  const r = parseOutput('{"labels": ["Sadness", "joy", "sadness"]}', multi);
  assert.deepEqual(r, { valid: true, prediction: ['joy', 'sadness'], error: null });
});

test('multi: fenced output with extra keys', () => {
  const r = parseOutput('```json\n{"reasoning": "r", "labels": ["neutral"]}\n```', multi);
  assert.deepEqual(r.prediction, ['neutral']);
});

test('multi: empty list, unknown label, non-string entry, missing field are invalid', () => {
  assert.equal(parseOutput('{"labels": []}', multi).valid, false);
  assert.equal(parseOutput('{"labels": ["joy", "happiness"]}', multi).valid, false);
  assert.equal(parseOutput('{"labels": ["joy", 3]}', multi).valid, false);
  assert.equal(parseOutput('{"label": "joy"}', multi).valid, false);
  assert.equal(parseOutput('{"labels": "joy"}', multi).valid, false);
});
