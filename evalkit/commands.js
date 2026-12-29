import fs from 'node:fs';
import path from 'node:path';
import { readJson, readJsonl, writeJson, writeJsonl } from './io.js';
import { loadLabels, buildLabelIndex } from './labels.js';
import { PROJECT_ROOT, TEXT_NOT_COMMITTED } from './paths.js';
import { loadPrompt, buildMessages } from './prompt.js';
import { parseOutput } from './parser.js';
import { computeMetrics, primaryMetricNames, pairedDeltaCI } from './metrics.js';
import { loadModelConfig, loadDecodingConfig, getApiKey, resolveRequestSettings } from './config.js';
import { getProvider } from './providers.js';
import { createHttpClient } from './client.js';
import { runEval, loadSplit } from './runner.js';

const pct = (x) => (x == null ? 'n/a' : (100 * x).toFixed(1));
const ci = (c) => (c && c.low != null ? `[${pct(c.low)}, ${pct(c.high)}]` : '');

function readRun(runDir) {
  for (const f of ['meta.json', 'predictions.jsonl']) {
    if (!fs.existsSync(path.join(runDir, f))) throw new Error(`${runDir} is not a run directory (missing ${f})`);
  }
  const meta = readJson(path.join(runDir, 'meta.json'));
  const metricsFile = path.join(runDir, 'metrics.json');
  const metrics = fs.existsSync(metricsFile) ? readJson(metricsFile) : null;
  return { meta, metrics, predictions: readJsonl(path.join(runDir, 'predictions.jsonl')) };
}

export function formatSummary(metrics, meta) {
  const lines = [];
  if (meta) lines.push(`${meta.dataset}/${meta.split} ${meta.prompt_name}  n=${metrics.n}  model=${meta.actual_model}`);
  if (metrics.schema === 'single') {
    lines.push(`  accuracy  ${pct(metrics.accuracy)}  95% CI ${ci(metrics.ci95.accuracy)}`);
    lines.push(`  macro-F1  ${pct(metrics.macro_f1)}  95% CI ${ci(metrics.ci95.macro_f1)}`);
    lines.push(`  macro-P   ${pct(metrics.macro_precision)}   macro-R ${pct(metrics.macro_recall)}`);
  } else {
    lines.push(`  micro-F1  ${pct(metrics.micro_f1)}  95% CI ${ci(metrics.ci95.micro_f1)}   (P ${pct(metrics.micro_precision)} / R ${pct(metrics.micro_recall)})`);
    lines.push(`  macro-F1  ${pct(metrics.macro_f1)}  95% CI ${ci(metrics.ci95.macro_f1)}   (P ${pct(metrics.macro_precision)} / R ${pct(metrics.macro_recall)}, ${metrics.macro_label_count} labels)`);
    lines.push(`  subset accuracy ${pct(metrics.subset_accuracy)}   mean labels gold ${metrics.mean_gold_labels.toFixed(2)} / pred ${metrics.mean_pred_labels.toFixed(2)}`);
  }
  lines.push(`  invalid   ${metrics.invalid_count} (${pct(metrics.invalid_rate)}%)`);
  return lines.join('\n');
}

export function validatePromptCommand({ promptPath, paths }) {
  const { errors } = loadPrompt(promptPath, paths.dataDir);
  return { ok: errors.length === 0, errors };
}

/** Re-parse raw outputs with the current parser and labels, recompute metrics, rewrite metrics.json. */
export function scoreRun({ runDir, paths }) {
  const { meta, predictions } = readRun(runDir);
  const labelsInfo = loadLabels(paths.dataDir, meta.dataset);
  const labelIndex = buildLabelIndex(labelsInfo.labels);
  let changed = 0;
  const updated = predictions.map((p) => {
    const parsed = parseOutput(p.raw, labelsInfo, labelIndex);
    if (parsed.valid !== p.valid || JSON.stringify(parsed.prediction) !== JSON.stringify(p.prediction)) changed++;
    return { ...p, prediction: parsed.prediction, valid: parsed.valid, error: parsed.error };
  });
  const metrics = computeMetrics(
    labelsInfo.task,
    updated.map((p) => ({ id: p.id, gold: p.gold, pred: p.valid ? p.prediction : null })),
    labelsInfo.labels,
  );
  if (changed) writeJsonl(path.join(runDir, 'predictions.jsonl'), updated);
  writeJson(path.join(runDir, 'metrics.json'), metrics);
  if (meta.invalid_count !== metrics.invalid_count) {
    meta.invalid_count = metrics.invalid_count;
    meta.rescored_at = new Date().toISOString();
    writeJson(path.join(runDir, 'meta.json'), meta);
  }
  return { meta, metrics, changed };
}

/** Table of runs on the same dataset/split with deltas (and paired-bootstrap delta CIs) vs the first run. */
const SAME_SETTINGS = [
  ['provider', (m) => m.provider],
  ['requested_model', (m) => m.requested_model],
  ['actual_model', (m) => m.actual_model],
  ['temperature', (m) => m.params?.temperature],
  ['max_tokens', (m) => m.params?.max_tokens],
];

export function compareRuns({ runDirs, paths }) {
  if (runDirs.length === 0) throw new Error('compare needs at least one --runs directory');
  const runs = runDirs.map((dir) => ({ dir, ...readRun(dir) }));
  const { dataset, split, task } = runs[0].meta;
  for (const r of runs) {
    if (r.meta.dataset !== dataset || r.meta.split !== split) throw new Error(`cannot compare ${r.dir}: different dataset/split`);
    for (const [name, get] of SAME_SETTINGS) {
      if (get(r.meta) !== get(runs[0].meta)) {
        throw new Error(`cannot compare ${r.dir}: ${name} is ${JSON.stringify(get(r.meta))}, first run has ${JSON.stringify(get(runs[0].meta))}`);
      }
    }
    if (!r.metrics) throw new Error(`${r.dir} has no metrics.json; run score first`);
  }
  if (split !== 'dev') throw new Error('compare is for dev runs only; never tune on test');
  const labelsInfo = loadLabels(paths.dataDir, dataset);
  const names = primaryMetricNames(task);
  const base = runs[0];
  const rows = runs.map((r) => {
    const row = { name: r.meta.prompt_name, dir: r.dir, n: r.metrics.n, invalid_rate: r.metrics.invalid_rate, metrics: {} };
    for (const m of names) {
      const entry = { value: r.metrics[m], ci95: r.metrics.ci95[m] };
      if (r !== base) entry.delta = pairedDeltaCI(task, labelsInfo.labels, base.metrics.per_example, r.metrics.per_example, m);
      row.metrics[m] = entry;
    }
    return row;
  });
  return { dataset, split, task, metrics: names, rows };
}

export function formatCompare(result) {
  const header = ['variant', 'n', 'invalid%', ...result.metrics.flatMap((m) => [m, `Δ ${m} vs first [95% CI]`])];
  const body = result.rows.map((r) => [
    r.name,
    String(r.n),
    pct(r.invalid_rate),
    ...result.metrics.flatMap((m) => {
      const e = r.metrics[m];
      const d = e.delta ? `${e.delta.delta >= 0 ? '+' : ''}${pct(e.delta.delta)} ${ci(e.delta)}` : '—';
      return [`${pct(e.value)} ${ci(e.ci95)}`, d];
    }),
  ]);
  const lines = [`${result.dataset}/${result.split} (${result.task})`, `| ${header.join(' | ')} |`, `|${header.map(() => '---').join('|')}|`];
  for (const row of body) lines.push(`| ${row.join(' | ')} |`);
  return lines.join('\n');
}

/** Rows of datasets whose text is not committed get it back from data/ once it has been downloaded. */
function withText(rows, meta, dataDir) {
  if (!TEXT_NOT_COMMITTED.has(meta.dataset) || !fs.existsSync(path.join(dataDir, meta.dataset, `${meta.split}.jsonl`))) return rows;
  const texts = new Map(loadSplit(dataDir, meta.dataset, meta.split).map((r) => [r.id, r.text]));
  return rows.map((r) => ({ ...r, text: texts.get(r.id) }));
}

export function listErrors({ runDir, limit = null, dataDir = path.join(PROJECT_ROOT, 'data') }) {
  const { meta, predictions } = readRun(runDir);
  const wrong = predictions.filter((p) => {
    if (!p.valid) return true;
    if (meta.task === 'single') return p.prediction !== p.gold;
    const g = new Set(p.gold);
    return p.prediction.length !== g.size || p.prediction.some((l) => !g.has(l));
  });
  return { meta, total: predictions.length, errorCount: wrong.length, errors: withText(limit ? wrong.slice(0, limit) : wrong, meta, dataDir) };
}

export function formatErrors({ meta, total, errorCount, errors }) {
  const lines = [`${meta.dataset}/${meta.split} ${meta.prompt_name}: ${errorCount} of ${total} rows misclassified (showing ${errors.length})`];
  for (const e of errors) {
    const show = (v) => (Array.isArray(v) ? v.join(', ') : v);
    lines.push('');
    lines.push(`${e.id}  gold: ${show(e.gold)}  pred: ${e.valid ? show(e.prediction) : `INVALID (${e.error})`}`);
    lines.push(`  text: ${e.text ?? `(not committed; run: npm run build:slices -- ${meta.dataset})`}`);
    if (!e.valid) lines.push(`  raw: ${JSON.stringify(e.raw).slice(0, 300)}`);
  }
  return lines.join('\n');
}

function liveClient(providerName, paths, env, dataset = null) {
  const provider = getProvider(providerName);
  const apiKey = getApiKey(providerName, { envPath: paths.envPath, env });
  const decoding = dataset ? loadDecodingConfig(paths.decodingPath) : null;
  const settings = resolveRequestSettings(providerName, env, decoding ? { maxTokens: decoding.max_tokens[dataset] } : {});
  const client = createHttpClient({
    baseUrl: provider.baseUrl,
    apiKey,
    rpm: settings.rpm,
    timeoutMs: settings.timeout_ms,
    maxRetries: settings.max_retries,
  });
  return { provider, settings, client };
}

export async function modelsCommand({ providerName, paths, env = process.env, makeClient = liveClient }) {
  if (!providerName) throw new Error('models needs --provider nvidia|gemini');
  const { client } = makeClient(providerName, paths, env);
  return client.listModels();
}

const PREFLIGHT_PROMPT = {
  name: 'preflight',
  dataset: 'agnews',
  output_schema: 'single',
  system: 'Classify the news article into exactly one topic: World, Sports, Business, Sci/Tech. Reply with only a JSON object like {"label": "World"}.',
  user: 'Article:\n{text}',
};

/** Five live AG News dev calls (no cache). PASS needs every call to return the same model ID and a valid parse. */
export async function preflightCommand({ paths, env = process.env, makeClient = liveClient, log = console.log }) {
  const config = loadModelConfig(paths.configPath, ['requested_model']);
  const { provider, settings, client } = makeClient(config.provider, paths, env, 'agnews');
  const labelsInfo = loadLabels(paths.dataDir, 'agnews');
  const rows = loadSplit(paths.dataDir, 'agnews', 'dev').slice(0, 5);
  log(`provider ${provider.name} (${provider.baseUrl})  requested_model ${config.requested_model}  temperature ${settings.temperature}  max_tokens ${settings.max_tokens}`);
  const ids = [];
  let validCount = 0;
  for (const row of rows) {
    const res = await client.chat({
      model: config.requested_model,
      messages: buildMessages(PREFLIGHT_PROMPT, row.text),
      temperature: settings.temperature,
      max_tokens: settings.max_tokens,
    });
    const parsed = parseOutput(res.content, labelsInfo);
    if (parsed.valid) validCount++;
    ids.push(res.model);
    log(`\n${row.id}  gold ${row.label}`);
    log(`  model:  ${res.model ?? '(missing)'}`);
    log(`  raw:    ${JSON.stringify(res.content)}`);
    log(`  parsed: ${parsed.valid ? parsed.prediction : `INVALID (${parsed.error})`}`);
  }
  const problems = [];
  if (ids.some((id) => !id)) problems.push('a response had no model ID');
  const unique = [...new Set(ids.filter(Boolean))];
  if (unique.length > 1) problems.push(`responses returned different model IDs: ${unique.join(', ')}`);
  if (config.actual_model && unique.length === 1 && unique[0] !== config.actual_model) {
    problems.push(`returned model "${unique[0]}" differs from config actual_model "${config.actual_model}"`);
  }
  if (validCount !== rows.length) problems.push(`${rows.length - validCount} of ${rows.length} responses did not parse`);
  const pass = problems.length === 0;
  log(`\nactual model ID(s): ${unique.join(', ') || '(none)'}`);
  log(pass ? 'PASS' : `FAIL: ${problems.join('; ')}`);
  return { pass, modelIds: unique, problems };
}

export async function runCommand({ promptPath, split, allowTest, limit, paths, env = process.env, makeClient = liveClient, log = console.log }) {
  if (split === 'test' && !allowTest) throw new Error('--split test requires --allow-test (score the selected variant on test exactly once)');
  const config = loadModelConfig(paths.configPath, ['requested_model', 'actual_model']);
  const { prompt, errors } = loadPrompt(promptPath, paths.dataDir);
  if (errors.length) throw new Error(`invalid prompt ${promptPath}:\n  - ${errors.join('\n  - ')}`);
  const { provider, settings, client } = makeClient(config.provider, paths, env, prompt.dataset);
  return runEval({ promptPath, split, allowTest, limit, paths, config, client, provider, settings, log });
}
