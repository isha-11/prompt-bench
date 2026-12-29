import fs from 'node:fs';
import path from 'node:path';
import { readJsonl, writeJson, writeJsonl, toPosix } from './io.js';
import { loadLabels, buildLabelIndex } from './labels.js';
import { TEXT_NOT_COMMITTED } from './paths.js';
import { loadPrompt, buildMessages } from './prompt.js';
import { parseOutput } from './parser.js';
import { createCache, cachedChat } from './cache.js';
import { computeMetrics } from './metrics.js';

export class ModelMismatchError extends Error {
  constructor(expected, got, id) {
    super(`response model "${got}" for example ${id} differs from config/model.json actual_model "${expected}". Stopping; do not switch models.`);
    this.name = 'ModelMismatchError';
  }
}

export function loadSplit(dataDir, dataset, split) {
  const file = path.join(dataDir, dataset, `${split}.jsonl`);
  if (!fs.existsSync(file)) {
    const hint = TEXT_NOT_COMMITTED.has(dataset) ? `; its text is not committed, run: npm run build:slices -- ${dataset}` : '';
    throw new Error(`data file not found: ${file}${hint}`);
  }
  return readJsonl(file);
}

export function goldOf(row, task) {
  return task === 'single' ? row.label : row.labels;
}

export function runOutputDir(paths, dataset, split, name, limit) {
  if (limit != null) return path.join(paths.cacheDir, 'debug-runs', dataset, split, `${name}__limit${limit}`);
  return path.join(paths.runsDir, dataset, split, name);
}

async function pool(items, concurrency, worker) {
  let next = 0;
  let failure = null;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (failure === null && next < items.length) {
      const i = next++;
      try {
        await worker(items[i], i);
      } catch (err) {
        failure ??= err;
      }
    }
  });
  await Promise.all(runners);
  if (failure) throw failure;
}

/**
 * Run one prompt over a split. `client` must expose chat({model, messages, temperature, max_tokens})
 * returning { model, content, finish_reason }. Returns { outDir, meta, metrics }.
 */
export async function runEval({ promptPath, split, allowTest = false, limit = null, paths, config, client, provider, settings, log = () => {} }) {
  if (split !== 'dev' && split !== 'test') throw new Error(`--split must be "dev" or "test", got "${split}"`);
  if (split === 'test' && !allowTest) throw new Error('--split test requires --allow-test (score the selected variant on test exactly once)');
  if (limit != null && (!Number.isInteger(limit) || limit <= 0)) throw new Error('--limit must be a positive integer');
  if (!config.actual_model) throw new Error('config/model.json: "actual_model" is null; run needs a pinned actual model');

  const { prompt, hash, errors } = loadPrompt(promptPath, paths.dataDir);
  if (errors.length) throw new Error(`invalid prompt ${promptPath}:\n  - ${errors.join('\n  - ')}`);

  const labelsInfo = loadLabels(paths.dataDir, prompt.dataset);
  const labelIndex = buildLabelIndex(labelsInfo.labels);
  let rows = loadSplit(paths.dataDir, prompt.dataset, split);
  if (limit != null) rows = rows.slice(0, limit);

  const chat = cachedChat({
    client,
    cache: createCache(paths.cacheDir),
    baseUrl: provider.baseUrl,
    accept: (response) => response.model === config.actual_model,
  });
  const predictions = new Array(rows.length);
  const modelIds = new Set();
  let liveCalls = 0;
  let cacheHits = 0;
  let done = 0;

  await pool(rows, settings.concurrency, async (row, i) => {
    const messages = buildMessages(prompt, row.text);
    const { response, cached } = await chat({
      model: config.requested_model,
      messages,
      temperature: settings.temperature,
      max_tokens: settings.max_tokens,
    });
    if (cached) cacheHits++;
    else liveCalls++;
    if (response.model !== config.actual_model) throw new ModelMismatchError(config.actual_model, response.model, row.id);
    modelIds.add(response.model);
    const parsed = parseOutput(response.content, labelsInfo, labelIndex);
    predictions[i] = {
      id: row.id,
      gold: goldOf(row, labelsInfo.task),
      raw: response.content,
      prediction: parsed.prediction,
      valid: parsed.valid,
      error: parsed.error,
      finish_reason: response.finish_reason ?? null,
      ...(TEXT_NOT_COMMITTED.has(prompt.dataset) ? {} : { text: row.text }),
    };
    done++;
    if (done % 50 === 0 || done === rows.length) log(`  ${done}/${rows.length} (live ${liveCalls}, cached ${cacheHits})`);
  });

  const metrics = computeMetrics(
    labelsInfo.task,
    predictions.map((p) => ({ id: p.id, gold: p.gold, pred: p.valid ? p.prediction : null })),
    labelsInfo.labels,
  );
  const outDir = runOutputDir(paths, prompt.dataset, split, prompt.name, limit);
  const meta = {
    timestamp: new Date().toISOString(),
    provider: provider.name,
    base_url: provider.baseUrl,
    requested_model: config.requested_model,
    actual_model: config.actual_model,
    actual_model_ids_returned: [...modelIds].sort(),
    prompt_name: prompt.name,
    prompt_path: toPosix(path.relative(paths.root, path.resolve(promptPath))),
    prompt_sha256: hash,
    dataset: prompt.dataset,
    task: labelsInfo.task,
    split,
    n: rows.length,
    limit,
    params: {
      temperature: settings.temperature,
      max_tokens: settings.max_tokens,
      max_tokens_overridden: settings.max_tokens_overridden,
      concurrency: settings.concurrency,
      rpm: settings.rpm,
      rpm_overridden: settings.rpm_overridden,
      timeout_ms: settings.timeout_ms,
      max_retries: settings.max_retries,
    },
    live_calls: liveCalls,
    cache_hits: cacheHits,
    retries: client.stats?.retries ?? null,
    invalid_count: metrics.invalid_count,
  };
  writeJsonl(path.join(outDir, 'predictions.jsonl'), predictions);
  writeJson(path.join(outDir, 'metrics.json'), metrics);
  writeJson(path.join(outDir, 'meta.json'), meta);
  return { outDir, meta, metrics };
}
