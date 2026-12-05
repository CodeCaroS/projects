import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { createLimiter } from '../src/limiter.ts';
import { connectRedis } from '../src/redis-client.ts';
import { createRedisLimiter } from '../src/redis-limiter.ts';

const settings = { capacity: 8, refillPerSecond: 8 };
const share = () => createLimiter({ capacity: 2, refillPerSecond: 2, now: () => 0 });
const count = (results: { allowed: boolean }[]) => results.filter((result) => result.allowed).length;

test('passes the Redis decision through', async () => {
  const limiter = createRedisLimiter({ ...settings, evaluate: async () => [0, 0, 125], fallback: share() });
  assert.deepEqual(await limiter.take('a'), { allowed: false, remaining: 0, retryAfterMs: 125 });
});

test('falls back to the local share when Redis fails', async () => {
  const evaluate = async () => {
    throw new Error('down');
  };
  const gateways = Array.from({ length: 4 }, () => createRedisLimiter({ ...settings, evaluate, fallback: share() }));
  const results = await Promise.all(gateways.flatMap((gateway) => Array.from({ length: 10 }, () => gateway.take('a'))));
  assert.equal(count(results), 8); // 4 gateways at 2 each: still the full limit, not four times it
});

test('an unreachable Redis is answered locally and quickly', async () => {
  const { client, evaluate } = connectRedis('redis://127.0.0.1:1');
  const limiter = createRedisLimiter({ ...settings, evaluate, fallback: share() });
  const start = performance.now();
  assert.equal((await limiter.take('a')).allowed, true);
  assert.ok(performance.now() - start < 500);
  client.destroy();
});

// Needs a real server: `docker compose --profile test run --rm test`
test('with a real Redis', { skip: !process.env.REDIS_URL }, async (t) => {
  const redis = connectRedis(process.env.REDIS_URL!, 2000);
  t.after(() => redis.client.destroy());
  if (!redis.client.isReady) await once(redis.client, 'ready');
  const key = `test-${process.pid}-${Date.now()}`;
  const gateway = () => createRedisLimiter({
    ...settings,
    evaluate: redis.evaluate,
    fallback: { capacity: 0, take: () => { throw new Error('unexpected fallback'); } },
  });

  await t.test('two gateways share one count, and the key expires', async () => {
    const gateways = [gateway(), gateway()];
    const results = await Promise.all(Array.from({ length: 40 }, (_, i) => gateways[i % 2].take(key)));
    const allowed = count(results);
    assert.ok(allowed >= 8 && allowed <= 10, `allowed ${allowed}`); // a little refill while running
    const ttl = await redis.client.pTTL(`rate:${key}`);
    assert.ok(ttl > 0 && ttl <= 1000, `ttl ${ttl}`);
  });

  await t.test('refills after the announced wait', async () => {
    let last = await gateway().take(key);
    while (last.allowed) last = await gateway().take(key);
    assert.ok(last.retryAfterMs > 0 && last.retryAfterMs <= 125);
    await new Promise((resolve) => setTimeout(resolve, last.retryAfterMs + 20));
    assert.equal((await gateway().take(key)).allowed, true);
  });

  await t.test('a stalled Redis is answered locally within the timeout', async () => {
    const stalled = connectRedis(process.env.REDIS_URL!);
    t.after(() => stalled.client.destroy());
    if (!stalled.client.isReady) await once(stalled.client, 'ready');
    await redis.client.sendCommand(['CLIENT', 'PAUSE', '300', 'WRITE']);
    const limiter = createRedisLimiter({ ...settings, evaluate: stalled.evaluate, fallback: share() });
    const start = performance.now();
    assert.equal((await limiter.take(key)).allowed, true);
    assert.ok(performance.now() - start < 200, `took ${performance.now() - start} ms`);
  });
});
