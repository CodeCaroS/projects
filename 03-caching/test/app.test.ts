import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { createCache, type Store } from '../src/cache.ts';
import type { Product } from '../src/db.ts';
import { createApp } from '../src/server.ts';

const rows = new Map<number, Product>([[1, { id: 1, name: 'Mug', priceCents: 900, updatedAt: '2026-12-03' }]]);
let queries = 0;
let deletes = 0;
const data = new Map<string, string>();
const store: Store = {
  get: async (key) => data.get(key) ?? null,
  set: async (key, value) => data.set(key, value),
  del: async (key) => (deletes++, data.delete(key)),
};
const cache = createCache<Product>({
  store,
  load: async (id) => (queries++, rows.get(id) ?? null),
  ttlMs: 60_000,
  missTtlMs: 5_000,
});
const server = createApp({
  cache,
  queries: () => queries,
  setPrice: async (id, priceCents) => {
    queries++;
    const row = rows.get(id);
    if (!row) return null;
    rows.set(id, { ...row, priceCents });
    return rows.get(id)!;
  },
});
let origin: string;

before(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => {
  server.close();
  server.closeAllConnections();
});

const put = (path: string, body: string) =>
  fetch(origin + path, { method: 'PUT', body, headers: { 'content-type': 'application/json' } });

test('serves a product, then from the cache, with a short browser lifetime', async () => {
  const first = await fetch(`${origin}/products/1`);
  assert.equal(first.status, 200);
  assert.equal(first.headers.get('x-cache'), 'MISS');
  assert.equal(first.headers.get('cache-control'), 'public, max-age=5');
  assert.equal((await first.json()).priceCents, 900);
  assert.equal((await fetch(`${origin}/products/1`)).headers.get('x-cache'), 'HIT');
});

test('a price change is visible on the next read', async () => {
  const res = await put('/products/1', '{"priceCents":700}');
  assert.equal(res.status, 200);
  const next = await fetch(`${origin}/products/1`);
  assert.equal(next.headers.get('x-cache'), 'MISS');
  assert.equal((await next.json()).priceCents, 700);
});

test('rejects bad input and unknown products', async () => {
  for (const body of ['{"priceCents":-1}', '{"priceCents":1.5}', '{"priceCents":"7"}', 'nope', `{"x":"${'a'.repeat(2000)}"}`]) {
    assert.equal((await put('/products/1', body)).status, 400, body.slice(0, 20));
  }
  assert.equal((await fetch(`${origin}/products/999`)).status, 404);
  assert.equal((await fetch(`${origin}/products/abc`)).status, 404);
  assert.equal((await fetch(`${origin}/products/0`)).status, 404);
  assert.equal((await put('/products/999', '{"priceCents":1}')).status, 404);
  assert.equal((await fetch(`${origin}/products/1`, { method: 'DELETE' })).status, 405);
});

test('reports hits, misses and database queries', async () => {
  const stats = await (await fetch(`${origin}/stats`)).json();
  assert.ok(stats.hits >= 1 && stats.misses >= 2 && stats.databaseQueries >= 3, JSON.stringify(stats));
});

test('a price change for an unknown product touches no cache entry', async () => {
  const before = deletes;
  assert.equal((await put('/products/12345', '{"priceCents":1}')).status, 404);
  assert.equal(deletes, before);
});
