import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { writeJson } from '../evalkit/io.js';
import { validatePromptObject, loadPrompt, buildMessages } from '../evalkit/prompt.js';
import { main } from '../evalkit/cli.js';
import { makeProject, removeProject } from './helpers/fixtures.js';

const { root, paths } = makeProject();
after(() => removeProject(root));

const base = {
  name: 'v1',
  dataset: 'agnews',
  output_schema: 'single',
  system: 'Classify.',
  user: 'Text: {text}',
};

test('valid prompt has no errors', () => {
  assert.deepEqual(validatePromptObject(base, paths.dataDir), []);
  assert.deepEqual(validatePromptObject({ ...base, few_shot: [{ user: 'u', assistant: '{"label": "World"}' }] }, paths.dataDir), []);
});

test('{text} must appear exactly once in user', () => {
  assert.match(validatePromptObject({ ...base, user: 'no placeholder' }, paths.dataDir).join(), /exactly once \(found 0\)/);
  assert.match(validatePromptObject({ ...base, user: '{text} and {text}' }, paths.dataDir).join(), /exactly once \(found 2\)/);
});

test('unknown keys, missing keys and wrong types are rejected', () => {
  assert.match(validatePromptObject({ ...base, temperature: 0 }, paths.dataDir).join(), /unknown key "temperature"/);
  const { system, ...noSystem } = base;
  assert.match(validatePromptObject(noSystem, paths.dataDir).join(), /missing required key "system"/);
  assert.match(validatePromptObject({ ...base, system: 3 }, paths.dataDir).join(), /"system" must be a string/);
  assert.match(validatePromptObject({ ...base, name: '../escape' }, paths.dataDir).join(), /"name" must start/);
});

test('dataset and output_schema must match labels.json', () => {
  assert.match(validatePromptObject({ ...base, output_schema: 'multi' }, paths.dataDir).join(), /dataset "agnews" is "single"/);
  assert.match(validatePromptObject({ ...base, dataset: 'nope' }, paths.dataDir).join(), /labels.json not found/);
});

test('few-shot assistant labels must be canonical (exact)', () => {
  const bad = (assistant) => validatePromptObject({ ...base, few_shot: [{ user: 'u', assistant }] }, paths.dataDir).join();
  assert.match(bad('{"label": "world"}'), /not a canonical label/);
  assert.match(bad('{"label": "Science"}'), /not a canonical label/);
  assert.match(bad('World'), /JSON object string/);
  assert.match(validatePromptObject({ ...base, few_shot: [{ user: 'u', assistant: '{"label":"World"}', note: 1 }] }, paths.dataDir).join(), /unknown key "note"/);
  const multi = { ...base, dataset: 'goemotions', output_schema: 'multi' };
  assert.deepEqual(validatePromptObject({ ...multi, few_shot: [{ user: 'u', assistant: '{"labels": ["joy", "anger"]}' }] }, paths.dataDir), []);
  assert.match(validatePromptObject({ ...multi, few_shot: [{ user: 'u', assistant: '{"labels": []}' }] }, paths.dataDir).join(), /non-empty/);
});

test('buildMessages: system, few-shot turns, then user with {text} substituted literally', () => {
  const prompt = { ...base, few_shot: [{ user: 'ex', assistant: '{"label": "World"}' }] };
  const messages = buildMessages(prompt, 'price is $& up');
  assert.deepEqual(messages, [
    { role: 'system', content: 'Classify.' },
    { role: 'user', content: 'ex' },
    { role: 'assistant', content: '{"label": "World"}' },
    { role: 'user', content: 'Text: price is $& up' },
  ]);
});

test('loadPrompt reports invalid JSON', () => {
  const file = path.join(root, 'prompts', 'broken.json');
  fs.writeFileSync(file, '{"name": "v1",');
  assert.match(loadPrompt(file, paths.dataDir).errors.join(), /invalid JSON/);
  const good = path.join(root, 'prompts', 'good.json');
  writeJson(good, base);
  const loaded = loadPrompt(good, paths.dataDir);
  assert.deepEqual(loaded.errors, []);
  assert.match(loaded.hash, /^[0-9a-f]{64}$/);
});

test('few-shot train_pool references expand to the row text and hash like the full prompt', () => {
  const pool = path.join(paths.dataDir, 'agnews', 'train_pool.jsonl');
  const text = 'He said "hi" \\ $& bye';
  const shot = (user) => ({ ...base, few_shot: [{ user, assistant: '{"label": "World"}' }] });
  const file = path.join(root, 'prompts', 'refs.json');
  const full = path.join(root, 'prompts', 'full.json');
  writeJson(file, shot('{train_pool:agnews-train-0001}'));
  writeJson(full, shot(text));
  assert.match(loadPrompt(file, paths.dataDir).errors.join(), /agnews text is not downloaded/);
  fs.writeFileSync(pool, JSON.stringify({ id: 'agnews-train-0001', text, label: 'World' }) + '\n');
  const loaded = loadPrompt(file, paths.dataDir);
  assert.deepEqual(loaded.errors, []);
  assert.equal(loaded.prompt.few_shot[0].user, text);
  assert.equal(loaded.hash, loadPrompt(full, paths.dataDir).hash);
  writeJson(file, shot('{train_pool:agnews-train-9999}'));
  assert.match(loadPrompt(file, paths.dataDir).errors.join(), /agnews-train-9999 is not in the train pool/);
  fs.rmSync(pool);
});

test('validate-prompt CLI exits 0 for valid and 1 for invalid prompts', async () => {
  const out = [];
  const log = (s) => out.push(s);
  assert.equal(await main(['validate-prompt', path.join(root, 'prompts', 'agnews', 'baseline.json')], { paths, log }), 0);
  const badFile = path.join(root, 'prompts', 'agnews', 'bad.json');
  writeJson(badFile, { ...base, user: 'missing placeholder', extra: true });
  assert.equal(await main(['validate-prompt', badFile], { paths, log }), 1);
  assert.match(out.join('\n'), /OK .*baseline\.json/);
  assert.match(out.join('\n'), /INVALID[\s\S]*unknown key "extra"[\s\S]*exactly once/);
});
