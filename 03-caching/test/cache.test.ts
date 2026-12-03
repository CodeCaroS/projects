import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCache, type Store } from '../src/cache.ts';

function memoryStore() {
  const data = new Map<string, { value: string; ttl: number }>();
  const store: Store = {
    get: async (key) => data.get(key)?.value ?? null,
    set: async (key, value, ttl) => data.set(key, { value, ttl }),
    del: async (key) => data.delete(key),
  };
  return { store, data };
}

const failingStore: Store = {
  get: () => Promise.reject(new Error('down')),
  set: () => Promise.reject(new Error('down')),
  del: () => Promise.reject(new Error('down')),
};

const deferred = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
};

const setup = (load: (id: number) => Promise<{ price: number } | null>, store = memoryStore()) => ({
  ...store,
  cache: createCache({ store: store.store, load, ttlMs: 60_000, missTtlMs: 5_000, random: () => 0.5 }),
});

test('a miss loads once and later reads hit the cache', async () => {
  let loads = 0;
  const { cache } = setup(async () => (loads++, { price: 10 }));
  assert.deepEqual(await cache.get(1), { value: { price: 10 }, source: 'database' });
  assert.deepEqual(await cache.get(1), { value: { price: 10 }, source: 'cache' });
  assert.equal(loads, 1);
  assert.equal(cache.stats.hits, 1);
});

test('expiry is spread: TTL plus up to 10 % jitter', async () => {
  const { cache, data } = setup(async () => ({ price: 10 }));
  await cache.get(1);
  assert.equal(data.get('product:1')?.ttl, 63_000);
});

test('missing products are remembered briefly', async () => {
  let loads = 0;
  const { cache, data } = setup(async () => (loads++, null));
  assert.equal((await cache.get(7)).value, null);
  assert.equal((await cache.get(7)).source, 'cache');
  assert.equal(loads, 1);
  assert.equal(data.get('product:7')?.ttl, 5_000);
});

test('a stampede on one missing key reads the database once', async () => {
  const gate = deferred<{ price: number }>();
  let loads = 0;
  const { cache } = setup(() => (loads++, gate.promise));
  const readers = Array.from({ length: 100 }, () => cache.get(1));
  gate.resolve({ price: 10 });
  const results = await Promise.all(readers);
  assert.equal(loads, 1);
  assert.ok(results.every((r) => r.value?.price === 10));
  assert.equal(cache.stats.joined, 99);
});

test('a write drops the entry, the next read sees the new price', async () => {
  let price = 10;
  const { cache } = setup(async () => ({ price }));
  await cache.get(1);
  price = 8;
  await cache.invalidate(1);
  assert.deepEqual(await cache.get(1), { value: { price: 8 }, source: 'database' });
});

test('a load that overlaps a write does not put the old price back', async () => {
  const slow = deferred<{ price: number }>();
  let call = 0;
  const { cache, data } = setup(() => (++call === 1 ? slow.promise : Promise.resolve({ price: 8 })));
  const reader = cache.get(1); // reads the old row ...
  await cache.invalidate(1); // ... while the price changes
  slow.resolve({ price: 10 });
  assert.equal((await reader).value?.price, 10);
  assert.equal(data.has('product:1'), false);
  assert.equal((await cache.get(1)).value?.price, 8);
});

test('without a working store every read goes to the database', async () => {
  let loads = 0;
  const cache = createCache({ store: failingStore, load: async () => (loads++, { price: 10 }), ttlMs: 1, missTtlMs: 1 });
  assert.equal((await cache.get(1)).value?.price, 10);
  await cache.get(1);
  await cache.invalidate(1);
  assert.equal(loads, 2);
  assert.equal(cache.stats.storeErrors, 3); // two reads and one delete; no writes after a failed read
});

test('a failed load is not cached and the next read retries', async () => {
  let call = 0;
  const { cache, data } = setup(async () => {
    if (++call === 1) throw new Error('database down');
    return { price: 10 };
  });
  await assert.rejects(cache.get(1), /database down/);
  assert.equal(data.size, 0);
  assert.equal((await cache.get(1)).value?.price, 10);
});
