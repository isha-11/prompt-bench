import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cacheKey, createCache, cachedChat } from '../evalkit/cache.js';
import { fakeClient } from './helpers/fixtures.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'evalkit-cache-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const req = {
  baseUrl: 'https://example.test/v1',
  model: 'm',
  messages: [{ role: 'user', content: 'hi' }],
  params: { temperature: 0, max_tokens: 256 },
};

test('cache key is deterministic and independent of object key order', () => {
  const a = cacheKey(req);
  const b = cacheKey({ params: { max_tokens: 256, temperature: 0 }, messages: [{ content: 'hi', role: 'user' }], model: 'm', baseUrl: 'https://example.test/v1' });
  assert.equal(a, b);
  assert.match(a, /^[0-9a-f]{64}$/);
});

test('cache key changes with base URL, model, messages or decoding params', () => {
  const k = cacheKey(req);
  assert.notEqual(cacheKey({ ...req, baseUrl: 'https://other.test/v1' }), k);
  assert.notEqual(cacheKey({ ...req, model: 'n' }), k);
  assert.notEqual(cacheKey({ ...req, messages: [{ role: 'user', content: 'hi!' }] }), k);
  assert.notEqual(cacheKey({ ...req, params: { temperature: 0, max_tokens: 64 } }), k);
});

test('a cache hit avoids a client call', async () => {
  const client = fakeClient(() => '{"label": "World"}');
  const chat = cachedChat({ client, cache: createCache(dir), baseUrl: req.baseUrl });
  const call = { model: 'm', messages: req.messages, temperature: 0, max_tokens: 256 };
  const first = await chat(call);
  const second = await chat(call);
  assert.equal(first.cached, false);
  assert.equal(second.cached, true);
  assert.equal(second.response.content, '{"label": "World"}');
  assert.equal(second.response.model, 'vendor/model-a');
  assert.equal(client.calls.length, 1);
});

test('failed calls are not cached', async () => {
  let n = 0;
  const client = {
    async chat() {
      n++;
      throw new Error('boom');
    },
  };
  const chat = cachedChat({ client, cache: createCache(dir), baseUrl: req.baseUrl });
  const call = { model: 'x', messages: [{ role: 'user', content: 'fail' }], temperature: 0, max_tokens: 256 };
  await assert.rejects(chat(call), /boom/);
  await assert.rejects(chat(call), /boom/);
  assert.equal(n, 2);
});
