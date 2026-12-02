import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { createLimiter } from '../src/limiter.ts';
import { createApp } from '../src/server.ts';

let time = 0;
const now = () => time;
const server = createApp(createLimiter({ capacity: 5, refillPerSecond: 2, now }), new Set(['scraper', 'customer']));
let origin: string;

before(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => {
  server.close();
  server.closeAllConnections();
});

const call = (key?: string) => fetch(`${origin}/api/data`, { headers: key ? { 'x-api-key': key } : {} });

test('allows a burst up to capacity, then blocks', () => {
  const limiter = createLimiter({ capacity: 3, refillPerSecond: 1, now });
  const results = Array.from({ length: 5 }, () => limiter.take('a').allowed);
  assert.deepEqual(results, [true, true, true, false, false]);
});

test('refills at the configured rate and never above capacity', () => {
  let clock = 0;
  const limiter = createLimiter({ capacity: 2, refillPerSecond: 4, now: () => clock });
  limiter.take('a');
  limiter.take('a');
  assert.deepEqual(limiter.take('a'), { allowed: false, remaining: 0, retryAfterMs: 250 });
  clock = 249;
  assert.equal(limiter.take('a').allowed, false);
  clock = 250;
  assert.equal(limiter.take('a').allowed, true);
  clock = 1_000_000;
  const results = Array.from({ length: 3 }, () => limiter.take('a').allowed);
  assert.deepEqual(results, [true, true, false]);
});

test('holds the sustained rate under constant pressure', () => {
  let clock = 0;
  const limiter = createLimiter({ capacity: 10, refillPerSecond: 5, now: () => clock });
  let allowed = 0;
  for (; clock < 10_000; clock += 10) if (limiter.take('a').allowed) allowed++;
  // 10 burst tokens plus just under 10 s of refill at 5/s.
  assert.ok(allowed >= 58 && allowed <= 60, `allowed ${allowed}`);
});

test('a hammering key does not slow down another key', async () => {
  const scraper = await Promise.all(Array.from({ length: 50 }, () => call('scraper')));
  assert.equal(scraper.filter((res) => res.status === 200).length, 5);
  const customer = await call('customer');
  assert.equal(customer.status, 200);
  assert.equal(customer.headers.get('x-ratelimit-remaining'), '4');
});

test('429 tells the client when to return, and waiting that long works', async () => {
  time = 60_000;
  for (let i = 0; i < 5; i++) assert.equal((await call('scraper')).status, 200);
  const blocked = await call('scraper');
  assert.equal(blocked.status, 429);
  assert.equal(blocked.headers.get('retry-after'), '1');
  assert.equal(blocked.headers.get('x-ratelimit-limit'), '5');
  time += Number(blocked.headers.get('retry-after')) * 1000;
  assert.equal((await call('scraper')).status, 200);
});

test('rejects missing and made-up keys', async () => {
  assert.equal((await call()).status, 401);
  assert.equal((await call('invented')).status, 401);
});

test('rejects unusable settings', () => {
  for (const [capacity, refillPerSecond] of [[0, 1], [NaN, 1], [1, 0], [1, NaN], [1, Infinity]]) {
    assert.throws(() => createLimiter({ capacity, refillPerSecond }));
  }
});
