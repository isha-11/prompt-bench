import fs from 'node:fs';
import dotenv from 'dotenv';
import { readJson } from './io.js';
import { getProvider } from './providers.js';

export const DEFAULT_MAX_TOKENS = 1024;
export const DEFAULT_CONCURRENCY = 2;
export const DEFAULT_TIMEOUT_MS = 60_000;
export const DEFAULT_MAX_RETRIES = 5;

/**
 * Read config/model.json. `need` lists fields that must be non-null for the calling command
 * ("requested_model" for preflight, "actual_model" for run).
 */
export function loadModelConfig(configPath, need = []) {
  if (!fs.existsSync(configPath)) {
    throw new Error(`config/model.json not found at ${configPath}. It is created in slot 02 (provider, requested_model, actual_model).`);
  }
  let config;
  try {
    config = readJson(configPath);
  } catch (err) {
    throw new Error(`config/model.json is not valid JSON: ${err.message}`);
  }
  if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error('config/model.json must be a JSON object');
  if (typeof config.provider !== 'string') throw new Error('config/model.json: "provider" must be "nvidia" or "gemini"');
  getProvider(config.provider);
  for (const field of ['requested_model', 'actual_model']) {
    if (!(field in config)) throw new Error(`config/model.json: missing "${field}"`);
    if (config[field] !== null && typeof config[field] !== 'string') throw new Error(`config/model.json: "${field}" must be a string or null`);
  }
  for (const field of need) {
    if (!config[field]) throw new Error(`config/model.json: "${field}" is null or empty; this command needs it`);
  }
  return { provider: config.provider, requested_model: config.requested_model, actual_model: config.actual_model };
}

// Loads .env (API keys only) into a plain object without printing anything and without touching process.env.
export function loadEnvFile(envPath) {
  if (!fs.existsSync(envPath)) return {};
  return dotenv.parse(fs.readFileSync(envPath));
}

export function getApiKey(providerName, { envPath, env = process.env } = {}) {
  const provider = getProvider(providerName);
  const fromFile = envPath ? loadEnvFile(envPath) : {};
  const key = env[provider.keyEnv] || fromFile[provider.keyEnv];
  if (!key) throw new Error(`${provider.keyEnv} is not set. Put it in .env in the project root on this machine.`);
  return key;
}

function positiveInt(value, name) {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw new Error(`${name} must be a positive integer, got "${value}"`);
  return n;
}

// Decoding and request settings. Env overrides are for debugging and are recorded in meta.json.
export function resolveRequestSettings(providerName, env = process.env) {
  const provider = getProvider(providerName);
  const maxTokensOverride = env.EVAL_MAX_TOKENS !== undefined && env.EVAL_MAX_TOKENS !== '';
  const rpmOverride = env.EVAL_RPM !== undefined && env.EVAL_RPM !== '';
  return {
    temperature: 0,
    max_tokens: maxTokensOverride ? positiveInt(env.EVAL_MAX_TOKENS, 'EVAL_MAX_TOKENS') : DEFAULT_MAX_TOKENS,
    max_tokens_overridden: maxTokensOverride,
    rpm: rpmOverride ? positiveInt(env.EVAL_RPM, 'EVAL_RPM') : provider.defaultRpm,
    rpm_overridden: rpmOverride,
    concurrency: DEFAULT_CONCURRENCY,
    timeout_ms: DEFAULT_TIMEOUT_MS,
    max_retries: DEFAULT_MAX_RETRIES,
  };
}
