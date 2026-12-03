import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { createCache } from '../src/cache.ts';
import { connectDatabase, type Product } from '../src/db.ts';
import { connectRedisStore } from '../src/redis-store.ts';
import { createApp } from '../src/server.ts';

// Needs Postgres and Redis: `docker compose --profile test run --rm --build test`
const { DATABASE_URL, REDIS_URL } = process.env;

test('with real Postgres and Redis', { skip: !DATABASE_URL || !REDIS_URL }, async (t) => {
  const db = await connectDatabase(DATABASE_URL!, 100);
  const { store, client } = connectRedisStore(REDIS_URL!, 2000);
  if (!client.isReady) await once(client, 'ready');
  const cache = createCache<Product>({ store, load: (id) => db.getProduct(id), ttlMs: 60_000, missTtlMs: 5_000 });
  const server = createApp({ cache, setPrice: (id, p) => db.setPrice(id, p), queries: () => db.queries });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  t.after(async () => {
    server.close();
    server.closeAllConnections();
    client.destroy();
    await db.close();
  });
  const id = 1 + (process.pid % 90);
  await client.del(`product:${id}`);

  await t.test('miss, then hit, with a TTL of 60 to 66 s in Redis', async () => {
    assert.equal((await fetch(`${origin}/products/${id}`)).headers.get('x-cache'), 'MISS');
    assert.equal((await fetch(`${origin}/products/${id}`)).headers.get('x-cache'), 'HIT');
    const ttl = await client.pTTL(`product:${id}`);
    assert.ok(ttl > 59_000 && ttl <= 66_000, `ttl ${ttl}`);
  });

  await t.test('200 parallel reads of a cold key cost one query', async () => {
    await client.del(`product:${id}`);
    const before = db.queries;
    const replies = await Promise.all(Array.from({ length: 200 }, () => fetch(`${origin}/products/${id}`)));
    assert.ok(replies.every((r) => r.status === 200));
    assert.equal(db.queries - before, 1);
  });

  await t.test('a price change is stored and served at once', async () => {
    const price = 1000 + (Date.now() % 1000);
    const res = await fetch(`${origin}/products/${id}`, { method: 'PUT', body: JSON.stringify({ priceCents: price }) });
    assert.equal(res.status, 200);
    assert.equal(await client.exists(`product:${id}`), 0);
    assert.equal((await (await fetch(`${origin}/products/${id}`)).json()).priceCents, price);
  });
});
