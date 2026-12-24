import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createHttpClient,
  withRetry,
  HttpError,
  MalformedResponseError,
  extractChat,
  parseRetryAfter,
  backoffMs,
  createRateLimiter,
} from '../evalkit/client.js';

function response(status, body, headers = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (k) => headers[k.toLowerCase()] ?? null },
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  };
}

function fakeFetch(sequence) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init });
    const next = sequence[Math.min(calls.length - 1, sequence.length - 1)];
    if (next instanceof Error) throw next;
    return next;
  };
  fn.calls = calls;
  return fn;
}

const ok = response(200, { model: 'vendor/model-a', choices: [{ message: { content: '{"label":"World"}' }, finish_reason: 'stop' }] });

test('retries 429 and 5xx, honoring Retry-After, then succeeds', async () => {
  const sleeps = [];
  const fetchImpl = fakeFetch([response(429, 'slow down', { 'retry-after': '7' }), response(503, 'busy'), ok]);
  const client = createHttpClient({ baseUrl: 'https://x.test/v1', apiKey: 'k', rpm: 60_000, fetchImpl, sleep: async (ms) => sleeps.push(ms) });
  const res = await client.chat({ model: 'vendor/model-a', messages: [{ role: 'user', content: 'hi' }], temperature: 0, max_tokens: 256 });
  assert.deepEqual(res, { model: 'vendor/model-a', content: '{"label":"World"}', finish_reason: 'stop' });
  assert.equal(fetchImpl.calls.length, 3);
  assert.equal(client.stats.retries, 2);
  // Retry-After 7s beats the 1s first backoff; second retry uses exponential 2s.
  assert.deepEqual(sleeps.filter((ms) => ms >= 1000), [7000, 2000]);
  const body = JSON.parse(fetchImpl.calls[0].init.body);
  assert.deepEqual(body, { model: 'vendor/model-a', messages: [{ role: 'user', content: 'hi' }], temperature: 0, max_tokens: 256 });
  assert.equal(fetchImpl.calls[0].url, 'https://x.test/v1/chat/completions');
  assert.equal(fetchImpl.calls[0].init.headers.Authorization, 'Bearer k');
});

test('gives up after 5 retries and reports the final error', async () => {
  const fetchImpl = fakeFetch([response(500, 'down')]);
  const client = createHttpClient({ baseUrl: 'https://x.test/v1', apiKey: 'k', rpm: 60_000, fetchImpl, sleep: async () => {} });
  await assert.rejects(client.chat({ model: 'm', messages: [], temperature: 0, max_tokens: 1 }), /HTTP 500: down/);
  assert.equal(fetchImpl.calls.length, 6);
});

test('does not retry other 4xx errors', async () => {
  const fetchImpl = fakeFetch([response(401, 'bad key')]);
  const client = createHttpClient({ baseUrl: 'https://x.test/v1', apiKey: 'k', rpm: 60_000, fetchImpl, sleep: async () => {} });
  await assert.rejects(client.chat({ model: 'm', messages: [], temperature: 0, max_tokens: 1 }), (err) => err instanceof HttpError && err.status === 401);
  assert.equal(fetchImpl.calls.length, 1);
});

test('HTTP 200 with an error body or no choices is retried, not returned as an empty answer', async () => {
  const fetchImpl = fakeFetch([response(200, { error: { message: 'overloaded' } }), response(200, { choices: [] }), response(200, { id: 'x' }), ok]);
  const client = createHttpClient({ baseUrl: 'https://x.test/v1', apiKey: 'k', rpm: 60_000, fetchImpl, sleep: async () => {} });
  const res = await client.chat({ model: 'm', messages: [], temperature: 0, max_tokens: 1 });
  assert.equal(res.content, '{"label":"World"}');
  assert.equal(fetchImpl.calls.length, 4);
  assert.equal(client.stats.retries, 3);
});

test('a persistent malformed HTTP 200 fails after 5 retries', async () => {
  const fetchImpl = fakeFetch([response(200, { choices: [{ finish_reason: 'stop' }] })]);
  const client = createHttpClient({ baseUrl: 'https://x.test/v1', apiKey: 'k', rpm: 60_000, fetchImpl, sleep: async () => {} });
  await assert.rejects(
    client.chat({ model: 'm', messages: [], temperature: 0, max_tokens: 1 }),
    (err) => err instanceof MalformedResponseError && /choice has no message/.test(err.message),
  );
  assert.equal(fetchImpl.calls.length, 6);
});

test('extractChat rejects bodies without a usable message', () => {
  assert.throws(() => extractChat(null), MalformedResponseError);
  assert.throws(() => extractChat({ error: 'quota' }), /error in body/);
  assert.throws(() => extractChat({ choices: [] }), /no choices/);
  assert.throws(() => extractChat({ choices: [{ message: { content: 5 } }] }), /not a string/);
  assert.deepEqual(extractChat({ model: 'a', choices: [{ message: { content: 'hi' }, finish_reason: 'length' }] }), {
    model: 'a',
    content: 'hi',
    finish_reason: 'length',
  });
});

test('missing model field is reported as null; null content becomes empty string', async () => {
  const fetchImpl = fakeFetch([response(200, { choices: [{ message: { content: null } }] })]);
  const client = createHttpClient({ baseUrl: 'https://x.test/v1', apiKey: 'k', rpm: 60_000, fetchImpl, sleep: async () => {} });
  assert.deepEqual(await client.chat({ model: 'm', messages: [], temperature: 0, max_tokens: 1 }), { model: null, content: '', finish_reason: null });
});

test('listModels returns sorted IDs from /models', async () => {
  const fetchImpl = fakeFetch([response(200, { data: [{ id: 'b' }, { id: 'a' }] })]);
  const client = createHttpClient({ baseUrl: 'https://x.test/v1', apiKey: 'k', rpm: 60_000, fetchImpl, sleep: async () => {} });
  assert.deepEqual(await client.listModels(), ['a', 'b']);
  assert.equal(fetchImpl.calls[0].url, 'https://x.test/v1/models');
  assert.equal(fetchImpl.calls[0].init.method, 'GET');
});

test('withRetry retries network errors and parseRetryAfter/backoff behave', async () => {
  let n = 0;
  const value = await withRetry(
    async () => {
      if (++n < 3) throw new TypeError('fetch failed');
      return 'done';
    },
    { sleep: async () => {} },
  );
  assert.equal(value, 'done');
  assert.equal(parseRetryAfter('3'), 3000);
  assert.equal(parseRetryAfter(new Date(10_000).toUTCString(), 4_000), 6000);
  assert.equal(parseRetryAfter('soon'), null);
  assert.equal(backoffMs(0, null), 1000);
  assert.equal(backoffMs(3, null), 8000);
  assert.equal(backoffMs(10, null), 60_000);
  assert.equal(backoffMs(0, 5000), 5000);
});

test('rate limiter spaces request starts by 60000/rpm ms', async () => {
  let clock = 0;
  const waits = [];
  const acquire = createRateLimiter(30, { now: () => clock, sleep: async (ms) => waits.push(ms) });
  await acquire();
  await acquire();
  await acquire();
  assert.deepEqual(waits, [2000, 4000]);
});
