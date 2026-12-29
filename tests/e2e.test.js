import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { readJson, readJsonl, writeJson } from '../evalkit/io.js';
import { runCommand, preflightCommand, compareRuns, listErrors, formatErrors, scoreRun } from '../evalkit/commands.js';
import { createHttpClient } from '../evalkit/client.js';
import { resolveRequestSettings, loadDecodingConfig } from '../evalkit/config.js';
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

function settingsFor(providerName, paths, env = {}, dataset = null) {
  const maxTokens = dataset ? loadDecodingConfig(paths.decodingPath).max_tokens[dataset] : undefined;
  return resolveRequestSettings(providerName, env, maxTokens ? { maxTokens } : {});
}

function injected(client) {
  return (providerName, paths, env, dataset) => ({ provider: getProvider(providerName), settings: settingsFor(providerName, paths, env, dataset), client });
}

const quiet = () => {};

test('mocked end-to-end: run -> score -> compare -> errors', async () => {
  const { root, paths } = project;
  const baseClient = fakeClient(baselineResponder);
  const r1 = await runCommand({ promptPath: path.join(root, 'prompts/agnews/baseline.json'), split: 'dev', paths, env: {}, makeClient: injected(baseClient), log: quiet });
  assert.equal(r1.outDir, path.join(root, 'runs', 'agnews', 'dev', 'baseline'));
  assert.equal(baseClient.calls.length, 6);
  assert.equal(baseClient.calls[0].temperature, 0);
  assert.equal(baseClient.calls[0].max_tokens, 1024);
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
  assert.equal(meta.params.max_tokens, 1024);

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
  // AG News text stays out of committed runs and is read back from data/ when present
  assert.ok(readJsonl(path.join(r1.outDir, 'predictions.jsonl')).every((p) => !('text' in p)));
  assert.match(formatErrors(listErrors({ runDir: r1.outDir, dataDir: path.join(root, 'no-data') })), /text: \(not committed; run: npm run build:slices -- agnews\)/);
  const errOut = [];
  assert.equal(await main(['errors', '--run', r1.outDir, '--limit', '1'], { paths, log: (s) => errOut.push(s), env: {} }), 0);
  assert.match(errOut.join('\n'), /2 of 6 rows misclassified \(showing 1\)/);
  assert.match(errOut.join('\n'), /text: (Bank profits|New chip)/);
});

test('multi-label run end-to-end', async () => {
  const { root, paths } = project;
  const client = fakeClient((messages) => (lastUser(messages).includes('furious') ? '{"labels": ["anger"]}' : '{"labels": ["joy"]}'));
  const r = await runCommand({ promptPath: path.join(root, 'prompts/goemotions/baseline.json'), split: 'dev', paths, env: {}, makeClient: injected(client), log: quiet });
  assert.equal(client.calls[0].max_tokens, 4096);
  assert.equal(readJson(path.join(r.outDir, 'meta.json')).params.max_tokens, 4096);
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

  // The wrong-model response was not cached: a healthy rerun completes and re-asks only that row.
  const healthy = fakeClient(perfectResponder);
  const r = await runCommand({ promptPath: path.join(root, 'prompts/agnews/mismatch.json'), split: 'dev', paths, env: {}, makeClient: injected(healthy), log: quiet });
  assert.equal(r.metrics.accuracy, 1);
  assert.deepEqual(r.meta.actual_model_ids_returned, ['vendor/model-a']);
  assert.equal(r.meta.live_calls + r.meta.cache_hits, 6);
  assert.ok(r.meta.live_calls >= 1 && r.meta.live_calls === healthy.calls.length);
});

function httpInjected(fetchImpl) {
  return (providerName, paths, env, dataset) => {
    const provider = getProvider(providerName);
    const settings = settingsFor(providerName, paths, env, dataset);
    return { provider, settings, client: createHttpClient({ baseUrl: provider.baseUrl, apiKey: 'test', rpm: 60_000, fetchImpl, sleep: async () => {} }) };
  };
}

function httpResponse(body) {
  return { ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify(body) };
}

test('an error sent with HTTP 200 stops the run instead of scoring invalid answers, and is not cached', async () => {
  const { root, paths } = project;
  writeJson(path.join(root, 'prompts', 'agnews', 'http200.json'), { ...readJson(path.join(root, 'prompts/agnews/baseline.json')), name: 'http200', system: 'http200 system' });
  const promptPath = path.join(root, 'prompts/agnews/http200.json');
  let broken = 0;
  const brokenFetch = async () => {
    broken++;
    return httpResponse({ error: { message: 'upstream overloaded' } });
  };
  await assert.rejects(runCommand({ promptPath, split: 'dev', paths, env: {}, makeClient: httpInjected(brokenFetch), log: quiet }), /malformed chat response/);
  assert.equal(broken, 12, 'two concurrent rows, each first request plus 5 retries');
  assert.equal(fs.existsSync(path.join(root, 'runs', 'agnews', 'dev', 'http200')), false);

  const healthyFetch = async (url, init) => {
    const messages = JSON.parse(init.body).messages;
    return httpResponse({ model: 'vendor/model-a', choices: [{ message: { content: perfectResponder(messages) }, finish_reason: 'stop' }] });
  };
  const r = await runCommand({ promptPath, split: 'dev', paths, env: {}, makeClient: httpInjected(healthyFetch), log: quiet });
  assert.equal(r.meta.live_calls, 6);
  assert.equal(r.meta.invalid_count, 0);
  assert.equal(r.metrics.accuracy, 1);
});

test('compare refuses runs with different decoding settings or models', async () => {
  const { root, paths } = project;
  const base = path.join(root, 'runs', 'agnews', 'dev', 'baseline');
  const other = path.join(root, 'runs', 'agnews', 'dev', 'fewshot');
  const copy = path.join(root, 'runs', 'agnews', 'dev', 'fewshot_short');
  fs.cpSync(other, copy, { recursive: true });
  const meta = readJson(path.join(copy, 'meta.json'));
  writeJson(path.join(copy, 'meta.json'), { ...meta, params: { ...meta.params, max_tokens: 8, max_tokens_overridden: true } });
  assert.throws(() => compareRuns({ runDirs: [base, copy], paths }), /max_tokens is 8, first run has 1024/);
  writeJson(path.join(copy, 'meta.json'), { ...meta, requested_model: 'vendor/model-b' });
  assert.throws(() => compareRuns({ runDirs: [base, copy], paths }), /requested_model/);
  writeJson(path.join(copy, 'meta.json'), { ...meta, params: { ...meta.params, temperature: 0.7 } });
  assert.throws(() => compareRuns({ runDirs: [base, copy], paths }), /temperature/);
  assert.equal(compareRuns({ runDirs: [base, other], paths }).rows.length, 2);
});

test('score keeps meta.json invalid_count in step with metrics.json', async () => {
  const { root, paths } = project;
  const dir = path.join(root, 'runs', 'agnews', 'dev', 'baseline_rescore');
  fs.cpSync(path.join(root, 'runs', 'agnews', 'dev', 'baseline'), dir, { recursive: true });
  assert.equal(readJson(path.join(dir, 'meta.json')).invalid_count, 1);
  const preds = readJsonl(path.join(dir, 'predictions.jsonl')).map((p) => (p.valid ? p : { ...p, raw: `{"label": "${p.gold}"}` }));
  fs.writeFileSync(path.join(dir, 'predictions.jsonl'), preds.map((p) => JSON.stringify(p)).join('\n') + '\n');
  const { changed } = scoreRun({ runDir: dir, paths });
  assert.equal(changed, 1);
  assert.equal(readJson(path.join(dir, 'metrics.json')).invalid_count, 0);
  const meta = readJson(path.join(dir, 'meta.json'));
  assert.equal(meta.invalid_count, 0);
  assert.ok(meta.rescored_at);
});

test('CLI rejects mistyped options and extra arguments before doing any work', async () => {
  const { root, paths } = project;
  const prompt = path.join(root, 'prompts/agnews/baseline.json');
  await assert.rejects(main(['run', '--prompt', prompt, '--split', 'dev', '--limt', '5'], { paths, env: {}, log: quiet }), /run: unknown option\(s\) --limt/);
  await assert.rejects(main(['compare', '--runs', 'a', '--allow-test'], { paths, env: {}, log: quiet }), /compare: unknown option\(s\) --allow-test/);
  await assert.rejects(main(['preflight', '--provider', 'nvidia'], { paths, env: {}, log: quiet }), /preflight: unknown option/);
  await assert.rejects(main(['validate-prompt', prompt, 'extra.json'], { paths, env: {}, log: quiet }), /unexpected argument/);
  await assert.rejects(main(['bogus'], { paths, env: {}, log: quiet }), /unknown command "bogus"/);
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
  const noDecoding = makeProject({ decoding: null });
  try {
    await assert.rejects(
      runCommand({ promptPath: path.join(noDecoding.root, 'prompts/agnews/baseline.json'), split: 'dev', paths: noDecoding.paths, env: {}, makeClient: injected(fakeClient(perfectResponder)), log: quiet }),
      /config\/decoding\.json not found/,
    );
  } finally {
    removeProject(noDecoding.root);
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
