import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { writeJson, writeJsonl } from '../../evalkit/io.js';
import { resolvePaths } from '../../evalkit/paths.js';

export const AG_LABELS = ['World', 'Sports', 'Business', 'Sci/Tech'];
export const EMO_LABELS = ['joy', 'anger', 'sadness', 'neutral'];

export const AG_ROWS = [
  { text: 'Team wins the cup final', label: 'Sports' },
  { text: 'Stocks fall on rate fears', label: 'Business' },
  { text: 'New chip doubles battery life', label: 'Sci/Tech' },
  { text: 'Leaders meet for peace talks', label: 'World' },
  { text: 'Striker signs record transfer', label: 'Sports' },
  { text: 'Bank profits beat forecasts', label: 'Business' },
];

export const EMO_ROWS = [
  { text: 'I love this so much', labels: ['joy'] },
  { text: 'This makes me furious and sad', labels: ['anger', 'sadness'] },
  { text: 'It is a table', labels: ['neutral'] },
  { text: 'So happy yet a bit sad', labels: ['joy', 'sadness'] },
];

/** Temporary project root with tiny agnews (single) and goemotions (multi) datasets and prompts. */
export function makeProject({
  config = { provider: 'nvidia', requested_model: 'vendor/model-a', actual_model: 'vendor/model-a' },
  decoding = { max_tokens: { agnews: 1024, banking77: 4096, goemotions: 4096 } },
} = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'evalkit-test-'));
  const data = path.join(root, 'data');
  writeJson(path.join(data, 'agnews', 'labels.json'), { dataset: 'agnews', task: 'single', labels: AG_LABELS, label_notes: '' });
  writeJson(path.join(data, 'goemotions', 'labels.json'), { dataset: 'goemotions', task: 'multi', labels: EMO_LABELS, label_notes: '' });
  for (const split of ['dev', 'test']) {
    writeJsonl(
      path.join(data, 'agnews', `${split}.jsonl`),
      AG_ROWS.map((r, i) => ({ id: `agnews-${split}-${String(i + 1).padStart(4, '0')}`, ...r, source: 'fancyzhx/ag_news', source_split: 'test' })),
    );
    writeJsonl(
      path.join(data, 'goemotions', `${split}.jsonl`),
      EMO_ROWS.map((r, i) => ({ id: `goemotions-${split}-${String(i + 1).padStart(4, '0')}`, ...r, source: 'google-research-datasets/go_emotions', source_split: 'test' })),
    );
  }
  if (config) writeJson(path.join(root, 'config', 'model.json'), config);
  if (decoding) writeJson(path.join(root, 'config', 'decoding.json'), decoding);
  writeJson(path.join(root, 'prompts', 'agnews', 'baseline.json'), {
    name: 'baseline',
    dataset: 'agnews',
    output_schema: 'single',
    system: 'Classify the article as World, Sports, Business or Sci/Tech. Reply {"label": "..."}.',
    user: 'Article: {text}',
  });
  writeJson(path.join(root, 'prompts', 'agnews', 'fewshot.json'), {
    name: 'fewshot',
    dataset: 'agnews',
    output_schema: 'single',
    system: 'Classify the article as World, Sports, Business or Sci/Tech. Reply {"label": "..."}.',
    few_shot: [{ user: 'Article: Cup final tonight', assistant: '{"label": "Sports"}' }],
    user: 'Article: {text}',
  });
  writeJson(path.join(root, 'prompts', 'goemotions', 'baseline.json'), {
    name: 'baseline',
    dataset: 'goemotions',
    output_schema: 'multi',
    system: 'List the emotions. Reply {"labels": [...]}.',
    user: 'Comment: {text}',
  });
  return { root, paths: resolvePaths(root) };
}

export function removeProject(root) {
  fs.rmSync(root, { recursive: true, force: true });
}

/**
 * Fake chat client. `respond(messages)` returns the content string; the model ID defaults to model-a.
 * Records every call so tests can assert on call counts.
 */
export function fakeClient(respond, { model = 'vendor/model-a' } = {}) {
  const calls = [];
  return {
    calls,
    stats: { retries: 0 },
    async chat(req) {
      calls.push(req);
      const content = respond(req.messages);
      return { model: typeof model === 'function' ? model(calls.length) : model, content, finish_reason: 'stop' };
    },
    async listModels() {
      return ['vendor/model-a'];
    },
  };
}

export const lastUser = (messages) => messages[messages.length - 1].content;

/** Replace global fetch so any accidental network call fails the test. Returns a restore function. */
export function blockNetwork() {
  const original = globalThis.fetch;
  globalThis.fetch = () => {
    throw new Error('network access is not allowed in tests');
  };
  return () => {
    globalThis.fetch = original;
  };
}
