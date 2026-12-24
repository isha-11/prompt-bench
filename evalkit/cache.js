import fs from 'node:fs';
import path from 'node:path';
import { sha256, stableStringify } from './io.js';

export function cacheKey({ baseUrl, model, messages, params }) {
  return sha256(stableStringify({ base_url: baseUrl, model, messages, params }));
}

/** File cache of successful model responses: <dir>/responses/<aa>/<key>.json. */
export function createCache(dir) {
  const fileFor = (key) => path.join(dir, 'responses', key.slice(0, 2), `${key}.json`);
  return {
    get(key) {
      const file = fileFor(key);
      if (!fs.existsSync(file)) return null;
      try {
        return JSON.parse(fs.readFileSync(file, 'utf8'));
      } catch {
        return null;
      }
    },
    set(key, value) {
      const file = fileFor(key);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(value));
      fs.renameSync(tmp, file);
    },
  };
}

/**
 * Wraps a client so identical requests are served from cache. Returns { response, cached }.
 * Only responses that pass `accept` are stored, and stored entries that fail it are treated as misses,
 * so a rejected response (for example from the wrong model) never blocks later reruns.
 */
export function cachedChat({ client, cache, baseUrl, accept = () => true }) {
  return async function chat({ model, messages, temperature, max_tokens }) {
    const key = cacheKey({ baseUrl, model, messages, params: { temperature, max_tokens } });
    const hit = cache.get(key);
    if (hit && accept(hit)) return { response: hit, cached: true, key };
    const response = await client.chat({ model, messages, temperature, max_tokens });
    if (accept(response)) cache.set(key, { ...response, cached_at: new Date().toISOString() });
    return { response, cached: false, key };
  };
}
