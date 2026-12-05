import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { connectDatabase } from '../src/db.ts';
import { createLinks } from '../src/links.ts';
import { connectRedisStore } from '../src/redis-store.ts';

// Needs Postgres and Redis: `docker compose --profile test run --rm --build test`
const { DATABASE_URL, REDIS_URL } = process.env;

test('with real Postgres and Redis', { skip: !DATABASE_URL || !REDIS_URL }, async (t) => {
  const db = await connectDatabase(DATABASE_URL!);
  const { store, client } = connectRedisStore(REDIS_URL!, 2000);
  if (!client.isReady) await once(client, 'ready');
  t.after(async () => {
    client.destroy();
    await db.close();
  });
  const links = createLinks({ db, cache: store, linkTtlMs: 60_000, missTtlMs: 5_000 });
  const code = await links.create('https://example.com/launch');

  await t.test('2,000 parallel clicks: one database read, every click counted after one flush', async () => {
    const urls = await Promise.all(Array.from({ length: 2000 }, () => links.visit(code)));
    assert.ok(urls.every((u) => u === 'https://example.com/launch'));
    assert.equal(links.stats.dbLookups, 1);
    assert.equal(await links.flush(), 2000);
    assert.equal(await db.clicks(code), 2000);
  });

  await t.test('the link is cached in Redis', async () => {
    assert.equal(await client.get(`link:${code}`), 'https://example.com/launch');
    const ttl = await client.pTTL(`link:${code}`);
    assert.ok(ttl > 0 && ttl <= 60_000, `ttl ${ttl}`);
  });
});
