export class HttpError extends Error {
  constructor(status, body, retryAfterMs) {
    super(`HTTP ${status}: ${String(body).slice(0, 500)}`);
    this.name = 'HttpError';
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Spaces request starts at least 60000/rpm ms apart; shared by all workers. */
export function createRateLimiter(rpm, { now = () => Date.now(), sleep = defaultSleep } = {}) {
  const interval = 60_000 / rpm;
  let next = 0;
  return async function acquire() {
    const t = now();
    const start = Math.max(t, next);
    next = start + interval;
    if (start > t) await sleep(start - t);
  };
}

/** HTTP 200 whose body is an error or has no usable choice: not a model answer, never cached. */
export class MalformedResponseError extends Error {
  constructor(detail) {
    super(`malformed chat response: ${detail}`);
    this.name = 'MalformedResponseError';
  }
}

export function extractChat(data) {
  if (!data || typeof data !== 'object') throw new MalformedResponseError('body is not a JSON object');
  if (data.error) throw new MalformedResponseError(`error in body: ${JSON.stringify(data.error).slice(0, 300)}`);
  const choice = Array.isArray(data.choices) ? data.choices[0] : undefined;
  if (!choice || typeof choice !== 'object') throw new MalformedResponseError('no choices');
  const message = choice.message;
  if (!message || typeof message !== 'object') throw new MalformedResponseError('choice has no message');
  if (message.content !== null && message.content !== undefined && typeof message.content !== 'string') {
    throw new MalformedResponseError('message content is not a string');
  }
  return {
    model: typeof data.model === 'string' && data.model !== '' ? data.model : null,
    content: message.content ?? '',
    finish_reason: choice.finish_reason ?? null,
  };
}

export function parseRetryAfter(value, now = Date.now()) {
  if (value === null || value === undefined || value === '') return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const date = Date.parse(value);
  if (!Number.isNaN(date)) return Math.max(0, date - now);
  return null;
}

export function isRetryable(err) {
  if (err instanceof HttpError) return err.status === 429 || err.status >= 500;
  if (err instanceof MalformedResponseError) return true;
  // Network failures and timeouts from fetch.
  return err?.name === 'TimeoutError' || err?.name === 'AbortError' || err?.name === 'TypeError';
}

export function backoffMs(attempt, retryAfterMs) {
  const exp = Math.min(60_000, 1000 * 2 ** attempt);
  return retryAfterMs != null ? Math.max(retryAfterMs, exp) : exp;
}

/** Call fn(); on 429/5xx/network errors retry up to maxRetries times with exponential backoff. */
export async function withRetry(fn, { maxRetries = 5, sleep = defaultSleep, onRetry = () => {} } = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (attempt >= maxRetries || !isRetryable(err)) throw err;
      const wait = backoffMs(attempt, err.retryAfterMs ?? null);
      onRetry({ attempt: attempt + 1, wait, error: err });
      await sleep(wait);
    }
  }
}

/**
 * OpenAI-compatible HTTP client. chat() returns { model, content, finish_reason }.
 * Model/provider are never switched here: the request uses exactly `model`.
 */
export function createHttpClient({ baseUrl, apiKey, rpm, timeoutMs = 60_000, maxRetries = 5, fetchImpl = fetch, sleep = defaultSleep }) {
  const acquire = createRateLimiter(rpm, { sleep });
  const stats = { requests: 0, retries: 0 };

  async function request(method, path, body) {
    await acquire();
    stats.requests++;
    const res = await fetchImpl(`${baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text();
    if (!res.ok) throw new HttpError(res.status, text, parseRetryAfter(res.headers.get('retry-after')));
    try {
      return JSON.parse(text);
    } catch {
      throw new Error(`non-JSON response from ${path}: ${text.slice(0, 200)}`);
    }
  }

  const retrying = (fn) => withRetry(fn, { maxRetries, sleep, onRetry: () => stats.retries++ });

  return {
    stats,
    async chat({ model, messages, temperature, max_tokens }) {
      return retrying(async () => extractChat(await request('POST', '/chat/completions', { model, messages, temperature, max_tokens })));
    },
    async listModels() {
      const data = await retrying(() => request('GET', '/models'));
      return (data?.data ?? []).map((m) => m.id).filter(Boolean).sort();
    },
  };
}
