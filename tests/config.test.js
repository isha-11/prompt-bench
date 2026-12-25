import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { writeJson } from '../evalkit/io.js';
import { loadModelConfig, loadDecodingConfig, getApiKey, resolveRequestSettings } from '../evalkit/config.js';
import { makeProject, removeProject } from './helpers/fixtures.js';

const { root, paths } = makeProject();
after(() => removeProject(root));

test('reads provider and models from config/model.json', () => {
  assert.deepEqual(loadModelConfig(paths.configPath, ['requested_model', 'actual_model']), {
    provider: 'nvidia',
    requested_model: 'vendor/model-a',
    actual_model: 'vendor/model-a',
  });
});

test('missing config file fails with a clear message', () => {
  assert.throws(() => loadModelConfig(path.join(root, 'config', 'absent.json')), /config\/model\.json not found.*slot 02/);
});

test('null actual_model is allowed for preflight but not for run', () => {
  const file = path.join(root, 'config', 'pre.json');
  writeJson(file, { provider: 'gemini', requested_model: 'gemma-x', actual_model: null });
  assert.equal(loadModelConfig(file, ['requested_model']).provider, 'gemini');
  assert.throws(() => loadModelConfig(file, ['requested_model', 'actual_model']), /"actual_model" is null/);
});

test('bad provider, missing fields and wrong types are rejected', () => {
  const file = path.join(root, 'config', 'bad.json');
  writeJson(file, { provider: 'openai', requested_model: 'x', actual_model: 'x' });
  assert.throws(() => loadModelConfig(file), /unknown provider "openai"/);
  writeJson(file, { provider: 'nvidia', requested_model: 'x' });
  assert.throws(() => loadModelConfig(file), /missing "actual_model"/);
  writeJson(file, { provider: 'nvidia', requested_model: 5, actual_model: null });
  assert.throws(() => loadModelConfig(file), /must be a string or null/);
  fs.writeFileSync(file, '{oops');
  assert.throws(() => loadModelConfig(file), /not valid JSON/);
});

test('reads per-dataset max_tokens from config/decoding.json', () => {
  assert.deepEqual(loadDecodingConfig(paths.decodingPath), {
    max_tokens: { agnews: 1024, banking77: 4096, goemotions: 4096 },
  });
});

test('missing, invalid or incomplete decoding config fails clearly', () => {
  const dir = path.join(root, 'config');
  assert.throws(() => loadDecodingConfig(path.join(dir, 'absent-decoding.json')), /config\/decoding\.json not found/);
  const file = path.join(dir, 'bad-decoding.json');
  fs.writeFileSync(file, '{oops');
  assert.throws(() => loadDecodingConfig(file), /not valid JSON/);
  writeJson(file, { max_tokens: [] });
  assert.throws(() => loadDecodingConfig(file), /"max_tokens" must be an object/);
  writeJson(file, { max_tokens: { agnews: 1024, banking77: 4096 } });
  assert.throws(() => loadDecodingConfig(file), /max_tokens for "goemotions" must be a positive integer/);
  writeJson(file, { max_tokens: { agnews: 0, banking77: 4096, goemotions: 4096 } });
  assert.throws(() => loadDecodingConfig(file), /max_tokens for "agnews" must be a positive integer/);
  writeJson(file, { max_tokens: { agnews: 1024, banking77: 4096, goemotions: 4096, other: 1 } });
  assert.throws(() => loadDecodingConfig(file), /unknown dataset "other"/);
});

test('API key comes from env or .env and its absence names the variable, not a value', () => {
  assert.throws(() => getApiKey('nvidia', { envPath: paths.envPath, env: {} }), /NVIDIA_API_KEY is not set/);
  fs.writeFileSync(paths.envPath, 'GEMINI_API_KEY=from-file\n');
  assert.equal(getApiKey('gemini', { envPath: paths.envPath, env: {} }), 'from-file');
  assert.equal(getApiKey('gemini', { envPath: paths.envPath, env: { GEMINI_API_KEY: 'from-env' } }), 'from-env');
  fs.rmSync(paths.envPath);
});

test('request settings: temperature 0, max_tokens 1024, provider RPM; overrides are recorded', () => {
  assert.deepEqual(resolveRequestSettings('nvidia', {}), {
    temperature: 0,
    max_tokens: 1024,
    max_tokens_overridden: false,
    rpm: 35,
    rpm_overridden: false,
    concurrency: 2,
    timeout_ms: 60000,
    max_retries: 5,
  });
  assert.equal(resolveRequestSettings('gemini', {}).rpm, 25);
  assert.equal(resolveRequestSettings('nvidia', {}, { maxTokens: 4096 }).max_tokens, 4096);
  assert.equal(resolveRequestSettings('nvidia', { EVAL_MAX_TOKENS: '64' }, { maxTokens: 4096 }).max_tokens, 64);
  const o = resolveRequestSettings('nvidia', { EVAL_MAX_TOKENS: '64', EVAL_RPM: '10' });
  assert.equal(o.max_tokens, 64);
  assert.equal(o.max_tokens_overridden, true);
  assert.equal(o.rpm, 10);
  assert.equal(o.rpm_overridden, true);
  assert.throws(() => resolveRequestSettings('nvidia', { EVAL_RPM: 'fast' }), /positive integer/);
});
