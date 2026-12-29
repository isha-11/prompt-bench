import fs from 'node:fs';
import path from 'node:path';
import { loadLabels } from './labels.js';
import { readJsonl, sha256 } from './io.js';

const ALLOWED_KEYS = new Set(['name', 'dataset', 'output_schema', 'system', 'few_shot', 'user']);
const REQUIRED_KEYS = ['name', 'dataset', 'output_schema', 'system', 'user'];
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;

function countOccurrences(haystack, needle) {
  return haystack.split(needle).length - 1;
}

function assistantLabelErrors(content, labelsInfo, where) {
  let obj;
  try {
    obj = JSON.parse(content);
  } catch {
    return [`${where}: assistant content must be a JSON object string`];
  }
  if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) return [`${where}: assistant content must be a JSON object`];
  const canonical = new Set(labelsInfo.labels);
  if (labelsInfo.task === 'single') {
    if (typeof obj.label !== 'string') return [`${where}: assistant JSON needs a string "label"`];
    return canonical.has(obj.label) ? [] : [`${where}: label "${obj.label}" is not a canonical label`];
  }
  if (!Array.isArray(obj.labels) || obj.labels.length === 0) return [`${where}: assistant JSON needs a non-empty "labels" list`];
  const errors = [];
  for (const l of obj.labels) {
    if (typeof l !== 'string' || !canonical.has(l)) errors.push(`${where}: label ${JSON.stringify(l)} is not a canonical label`);
  }
  if (new Set(obj.labels).size !== obj.labels.length) errors.push(`${where}: duplicate labels`);
  return errors;
}

/** Validate a parsed prompt object. Returns a list of error strings (empty when valid). */
export function validatePromptObject(prompt, dataDir) {
  const errors = [];
  if (prompt === null || typeof prompt !== 'object' || Array.isArray(prompt)) return ['prompt file must contain a JSON object'];

  for (const key of Object.keys(prompt)) if (!ALLOWED_KEYS.has(key)) errors.push(`unknown key "${key}"`);
  for (const key of REQUIRED_KEYS) if (!(key in prompt)) errors.push(`missing required key "${key}"`);
  for (const key of ['name', 'dataset', 'output_schema', 'system', 'user']) {
    if (key in prompt && typeof prompt[key] !== 'string') errors.push(`"${key}" must be a string`);
  }
  if (typeof prompt.name === 'string' && !NAME_RE.test(prompt.name)) {
    errors.push('"name" must start with a letter or digit and contain only letters, digits, "_", "-", "."');
  }
  if (typeof prompt.user === 'string') {
    const n = countOccurrences(prompt.user, '{text}');
    if (n !== 1) errors.push(`"user" must contain {text} exactly once (found ${n})`);
  }

  let labelsInfo = null;
  if (typeof prompt.dataset === 'string') {
    try {
      labelsInfo = loadLabels(dataDir, prompt.dataset);
    } catch (err) {
      errors.push(err.message);
    }
  }
  if (labelsInfo && typeof prompt.output_schema === 'string' && prompt.output_schema !== labelsInfo.task) {
    errors.push(`"output_schema" is "${prompt.output_schema}" but dataset "${prompt.dataset}" is "${labelsInfo.task}"`);
  }
  if (typeof prompt.output_schema === 'string' && !['single', 'multi'].includes(prompt.output_schema)) {
    errors.push('"output_schema" must be "single" or "multi"');
  }

  if ('few_shot' in prompt) {
    if (!Array.isArray(prompt.few_shot)) {
      errors.push('"few_shot" must be a list');
    } else {
      prompt.few_shot.forEach((ex, i) => {
        const where = `few_shot[${i}]`;
        if (ex === null || typeof ex !== 'object' || Array.isArray(ex)) {
          errors.push(`${where} must be an object`);
          return;
        }
        for (const key of Object.keys(ex)) if (key !== 'user' && key !== 'assistant') errors.push(`${where}: unknown key "${key}"`);
        if (typeof ex.user !== 'string') errors.push(`${where}: "user" must be a string`);
        if (typeof ex.assistant !== 'string') errors.push(`${where}: "assistant" must be a string`);
        else if (labelsInfo) errors.push(...assistantLabelErrors(ex.assistant, labelsInfo, where));
      });
    }
  }
  return errors;
}

const POOL_REF_RE = /\{train_pool:(([a-z0-9]+)-train-\d+)\}/g;

/** Replace {train_pool:<id>} references with the row's text (JSON-escaped), so hashes match the full prompt. */
function expandPoolRefs(fileText, dataDir) {
  const pools = new Map();
  const errors = new Set();
  const text = fileText.replace(POOL_REF_RE, (ref, id, dataset) => {
    if (!pools.has(dataset)) {
      const file = path.join(dataDir, dataset, 'train_pool.jsonl');
      pools.set(dataset, fs.existsSync(file) ? new Map(readJsonl(file).map((r) => [r.id, r.text])) : null);
    }
    const pool = pools.get(dataset);
    if (pool === null) errors.add(`${dataset} text is not downloaded; run: npm run build:slices -- ${dataset}`);
    else if (!pool.has(id)) errors.add(`few-shot reference ${id} is not in the train pool`);
    else return JSON.stringify(pool.get(id)).slice(1, -1);
    return ref;
  });
  return { text, errors: [...errors] };
}

export function loadPrompt(file, dataDir) {
  if (!fs.existsSync(file)) throw new Error(`prompt file not found: ${file}`);
  const { text, errors: refErrors } = expandPoolRefs(fs.readFileSync(file, 'utf8'), dataDir);
  let prompt;
  try {
    prompt = JSON.parse(text);
  } catch (err) {
    return { prompt: null, hash: sha256(text), errors: [`invalid JSON: ${err.message}`] };
  }
  return { prompt, hash: sha256(text), errors: [...refErrors, ...validatePromptObject(prompt, dataDir)] };
}

export function buildMessages(prompt, text) {
  const messages = [{ role: 'system', content: prompt.system }];
  for (const ex of prompt.few_shot ?? []) {
    messages.push({ role: 'user', content: ex.user });
    messages.push({ role: 'assistant', content: ex.assistant });
  }
  messages.push({ role: 'user', content: prompt.user.replace('{text}', () => text) });
  return messages;
}
