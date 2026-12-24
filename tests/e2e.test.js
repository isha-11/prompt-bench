import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { readJson, readJsonl, writeJson } from '../evalkit/io.js';
import { runCommand, preflightCommand, compareRuns, listErrors } from '../evalkit/commands.js';
import { resolveRequestSettings } from '../evalkit/config.js';
import { getProvider } from '../evalkit/providers.js';
import { main, HELP } from '../evalkit/cli.js';
import { makeProject, removeProject, fakeClient, lastUser, blockNetwork, AG_ROWS } from './helpers/fixtures.js';

let project;
let restoreFetch;
before(() => {
  project = makeProject();
  restoreFetch = blockNetwork();
});
after(() => {
  restoreFetch();
  removeProject(project.root);
});

const gold = new Map(AG_ROWS.map((r) => [r.text, r.label]));

const articleText = (messages) => lastUser(messages).replace(/^Article:\s*/, '');

// baseline: one wrong ("Bank profits" -> World), one invalid ("New chip" -> unknown label)
function baselineResponder(messages) {
  const text = articleText(messages);
  if (text.startsWith('Bank profits')) return '{"label": "World"}';
  if (text.startsWith('New chip')) return '{"label": "Science"}';
  return '```json\n{"label": "' + gold.get(text).toLowerCase() + '"}\n```';
}
const perfectResponder = (messages) => `{"reasoning": "ok", "label": "${gold.get(articleText(messages))}"}`;

function injected(client) {
  return (providerName) => ({ provider: getProvider(providerName), settings: resolveRequestSettings(providerName, {}), client });
}

const quiet = () => {};

test('mocked end-to-end: run -> score -> compare -> errors', async () => {
  const { root, paths } = project;
  const baseClient = fakeClient(baselineResponder);
  const r1 = await runCommand({ promptPath: path.join(root, 'prompts/agnews/baseline.json'), split: 'dev', paths, env: {}, makeClient: injected(baseClient), log: quiet });
  assert.equal(r1.outDir, path.join(root, 'runs', 'agnews', 'dev', 'baseline'));
  assert.equal(baseClient.calls.length, 6);
  assert.equal(baseClient.calls[0].temperature, 0);
  assert.equal(baseClient.calls[0].max_tokens, 256);
  assert.equal(baseClient.calls[0].model, 'vendor/model-a');

  const meta = readJson(path.join(r1.outDir, 'meta.json'));
  assert.equal(meta.provider, 'nvidia');
  assert.equal(meta.requested_model, 'vendor/model-a');
  assert.deepEqual(meta.actual_model_ids_returned, ['vendor/model-a']);
  assert.equal(meta.prompt_path, 'prompts/agnews/baseline.json');
  assert.match(meta.prompt_sha256, /^[0-9a-f]{64}$/);
  assert.equal(meta.n, 6);
  assert.equal(meta.live_calls, 6);
  assert.equal(meta.cache_hits, 0);
  assert.equal(meta.invalid_count, 1);
  assert.equal(meta.params.temperature, 0);
  assert.equal(meta.params.max_tokens, 256);

  const preds = readJsonl(path.join(r1.outDir, 'predictions.jsonl'));
  assert.equal(preds.length, 6);
  const invalid = preds.find((p) => !p.valid);
  assert.equal(invalid.raw, '{"label": "Science"}');
  assert.equal(invalid.prediction, null);
  assert.ok(preds.every((p) => 'id' in p && 'gold' in p && 'raw' in p && 'prediction' in p && 'valid' in p));

  const metrics = readJson(path.join(r1.outDir, 'metrics.json'));
  assert.equal(metrics.accuracy, 4 / 6);
  assert.equal(metrics.invalid_count, 1);

  // Re-running the same command resumes from cache: no new client calls.
  const again = fakeClient(() => {
    throw new Error('should be served from cache');
  });
  const r1b = await runCommand({ promptPath: path.join(root, 'prompts/agnews/baseline.json'), split: 'dev', paths, env: {}, makeClient: injected(again), log: quiet });
  assert.equal(again.calls.length, 0);
  assert.equal(r1b.meta.cache_hits, 6);
  assert.equal(r1b.meta.live_calls, 0);
  assert.deepEqual(readJson(path.join(r1.outDir, 'metrics.json')).accuracy, metrics.accuracy);

  const fewClient = fakeClient(perfectResponder);
  const r2 = await runCommand({ promptPath: path.join(root, 'prompts/agnews/fewshot.json'), split: 'dev', paths, env: {}, makeClient: injected(fewClient), log: quiet });
  assert.equal(fewClient.calls[0].messages.length, 4);
  assert.equal(r2.metrics.accuracy, 1);

  // score (offline) reproduces metrics.json
  const out = [];
  assert.equal(await main(['score', '--run', r1.outDir], { paths, log: (s) => out.push(s), env: {} }), 0);
  const rescored = readJson(path.join(r1.outDir, 'metrics.json'));
  assert.deepEqual(rescored.ci95, metrics.ci95);
  assert.equal(rescored.accuracy, metrics.accuracy);
  assert.match(out.join('\n'), /accuracy\s+66\.7/);

  // compare: deltas vs first run with paired CIs
  const cmp = compareRuns({ runDirs: [r1.outDir, r2.outDir], paths });
  assert.equal(cmp.rows.length, 2);
  assert.equal(cmp.rows[0].metrics.accuracy.delta, undefined);
  assert.ok(Math.abs(cmp.rows[1].metrics.accuracy.delta.delta - 2 / 6) < 1e-9);
  const cmpOut = [];
  assert.equal(await main(['compare', '--runs', r1.outDir, r2.outDir], { paths, log: (s) => cmpOut.push(s), env: {} }), 0);
  assert.match(cmpOut.join('\n'), /\| fewshot \| 6 \| 0\.0 \| 100\.0 .*\+33\.3/);

  // errors lists the wrong and invalid rows with text
  const errs = listErrors({ runDir: r1.outDir });
  assert.equal(errs.errorCount, 2);
  const errOut = [];
  assert.equal(await main(['errors', '--run', r1.outDir, '--limit', '1'], { paths, log: (s) => errOut.push(s), env: {} }), 0);
  assert.match(errOut.join('\n'), /2 of 6 rows misclassified \(showing 1\)/);
});

test('multi-label run end-to-end', async () => {
  const { root, paths } = project;
  const client = fakeClient((messages) => (lastUser(messages).includes('furious') ? '{"labels": ["anger"]}' : '{"labels": ["joy"]}'));
  const r = await runCommand({ promptPath: path.join(root, 'prompts/goemotions/baseline.json'), split: 'dev', paths, env: {}, makeClient: injected(client), log: quiet });
  assert.equal(r.metrics.schema, 'multi');
  assert.equal(r.metrics.n, 4);
  assert.ok(r.metrics.micro_f1 > 0 && r.metrics.micro_f1 < 1);
  const errs = listErrors({ runDir: r.outDir });
  assert.equal(errs.errorCount, 3);
});

test('--split test requires --allow-test and never calls the client', async () => {
  const { root, paths } = project;
  const client = fakeClient(perfectResponder);
  await assert.rejects(
    runCommand({ promptPath: path.join(root, 'prompts/agnews/fewshot.json'), split: 'test', paths, env: {}, makeClient: injected(client), log: quiet }),
    /requires --allow-test/,
  );
  assert.equal(client.calls.length, 0);
  const r = await runCommand({ promptPath: path.join(root, 'prompts/agnews/fewshot.json'), split: 'test', allowTest: true, paths, env: {}, makeClient: injected(client), log: quiet });
  assert.equal(r.outDir, path.join(root, 'runs', 'agnews', 'test', 'fewshot'));
  assert.throws(() => compareRuns({ runDirs: [r.outDir], paths }), /dev runs/);
});

test('--limit writes a debug run outside runs/', async () => {
  const { root, paths } = project;
  const client = fakeClient(perfectResponder);
  const r = await runCommand({ promptPath: path.join(root, 'prompts/agnews/baseline.json'), split: 'dev', limit: 2, paths, env: {}, makeClient: injected(client), log: quiet });
  assert.equal(r.meta.n, 2);
  assert.ok(r.outDir.startsWith(path.join(root, 'cache', 'debug-runs')));
});

test('run stops when a response model differs from config actual_model', async () => {
  const { root, paths } = project;
  const client = fakeClient(perfectResponder, { model: (n) => (n === 3 ? 'vendor/other' : 'vendor/model-a') });
  writeJson(path.join(root, 'prompts', 'agnews', 'mismatch.json'), { ...readJson(path.join(root, 'prompts/agnews/baseline.json')), name: 'mismatch', system: 'different system' });
  await assert.rejects(
    runCommand({ promptPath: path.join(root, 'prompts/agnews/mismatch.json'), split: 'dev', paths, env: {}, makeClient: injected(client), log: quiet }),
    /differs from config\/model\.json actual_model/,
  );
  assert.equal(fs.existsSync(path.join(root, 'runs', 'agnews', 'dev', 'mismatch')), false);
});

test('run fails clearly without config/model.json or with null actual_model', async () => {
  const noConfig = makeProject({ config: null });
  try {
    await assert.rejects(
      runCommand({ promptPath: path.join(noConfig.root, 'prompts/agnews/baseline.json'), split: 'dev', paths: noConfig.paths, env: {}, makeClient: injected(fakeClient(perfectResponder)), log: quiet }),
      /config\/model\.json not found/,
    );
  } finally {
    removeProject(noConfig.root);
  }
  const nullActual = makeProject({ config: { provider: 'nvidia', requested_model: 'vendor/model-a', actual_model: null } });
  try {
    await assert.rejects(
      runCommand({ promptPath: path.join(nullActual.root, 'prompts/agnews/baseline.json'), split: 'dev', paths: nullActual.paths, env: {}, makeClient: injected(fakeClient(perfectResponder)), log: quiet }),
      /"actual_model" is null/,
    );
  } finally {
    removeProject(nullActual.root);
  }
});

test('preflight: PASS on consistent model IDs, FAIL on missing or mixed IDs', async () => {
  const p = makeProject({ config: { provider: 'gemini', requested_model: 'gemma-x', actual_model: null } });
  try {
    const okRun = await preflightCommand({ paths: p.paths, env: {}, makeClient: injected(fakeClient(perfectResponder, { model: 'models/gemma-x-001' })), log: quiet });
    assert.equal(okRun.pass, true);
    assert.deepEqual(okRun.modelIds, ['models/gemma-x-001']);
    const mixed = await preflightCommand({ paths: p.paths, env: {}, makeClient: injected(fakeClient(perfectResponder, { model: (n) => (n === 2 ? 'b' : 'a') })), log: quiet });
    assert.equal(mixed.pass, false);
    const missing = await preflightCommand({ paths: p.paths, env: {}, makeClient: injected(fakeClient(perfectResponder, { model: null })), log: quiet });
    assert.equal(missing.pass, false);
    assert.match(missing.problems.join(), /no model ID/);
    assert.equal(readJson(p.paths.configPath).actual_model, null, 'preflight never edits config');
  } finally {
    removeProject(p.root);
  }
});

test('CLI help lists every command', async () => {
  const out = [];
  assert.equal(await main(['--help'], { paths: project.paths, log: (s) => out.push(s) }), 0);
  for (const cmd of ['models', 'preflight', 'run', 'score', 'compare', 'errors', 'validate-prompt']) {
    assert.match(out.join('\n'), new RegExp(`^  ${cmd}\\b`, 'm'), cmd);
  }
  assert.equal(out.join('\n'), HELP);
});

test('models without a key fails before any network call', async () => {
  await assert.rejects(main(['models', '--provider', 'nvidia'], { paths: project.paths, env: {}, log: quiet }), /NVIDIA_API_KEY is not set/);
  await assert.rejects(main(['models'], { paths: project.paths, env: {}, log: quiet }), /--provider/);
});
