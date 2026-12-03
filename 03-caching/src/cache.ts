/** Key-value store with expiry, for example Redis. Every method may reject. */
export type Store = {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlMs: number): Promise<unknown>;
  del(key: string): Promise<unknown>;
};

type Options<T> = {
  store: Store;
  load: (id: number) => Promise<T | null>; // reads the database
  ttlMs: number;
  missTtlMs: number; // how long "does not exist" is remembered
  jitter?: number; // share of ttlMs added at random, so keys bought together do not expire together
  random?: () => number;
};

export type Lookup<T> = { value: T | null; source: 'cache' | 'database' };

/** Cache-aside: read the cache, on a miss load once and fill it; on a write, drop the entry. */
export function createCache<T>({ store, load, ttlMs, missTtlMs, jitter = 0.1, random = Math.random }: Options<T>) {
  const stats = { hits: 0, misses: 0, loads: 0, joined: 0, storeErrors: 0 };
  const inflight = new Map<number, Promise<T | null>>();
  const version = new Map<number, number>(); // bumped on every write
  const key = (id: number) => `product:${id}`;
  const quiet = <R>(promise: Promise<R>) =>
    promise.catch(() => {
      stats.storeErrors++;
      return null;
    });

  /** `seen` is the write count from before the cache was read, so no write slips in between. */
  async function loadAndFill(id: number, seen: number, storeWorks: boolean): Promise<T | null> {
    stats.loads++;
    const value = await load(id);
    // A write during the load makes this value possibly old: do not cache it.
    // After a failed read, skip the write too, so a stalled store costs one timeout, not two.
    if (storeWorks && (version.get(id) ?? 0) === seen) {
      const ttl = value === null ? missTtlMs : Math.round(ttlMs * (1 + jitter * random()));
      await quiet(store.set(key(id), JSON.stringify(value), ttl));
    }
    return value;
  }

  return {
    stats,
    async get(id: number): Promise<Lookup<T>> {
      const seen = version.get(id) ?? 0;
      const errorsBefore = stats.storeErrors;
      const cached = await quiet(store.get(key(id)));
      if (cached !== null) {
        stats.hits++;
        return { value: JSON.parse(cached) as T | null, source: 'cache' };
      }
      stats.misses++;
      // Many requests for the same missing key share one database read.
      // A load from before a write is not joined: it may return the old price.
      let pending = (version.get(id) ?? 0) === seen ? inflight.get(id) : undefined;
      if (pending) stats.joined++;
      else {
        const own: Promise<T | null> = loadAndFill(id, seen, stats.storeErrors === errorsBefore).finally(() => {
          if (inflight.get(id) === own) inflight.delete(id);
        });
        pending = own;
        if ((version.get(id) ?? 0) === seen) inflight.set(id, own);
      }
      return { value: await pending, source: 'database' };
    },
    /** Call after the database write has committed. */
    async invalidate(id: number) {
      version.set(id, (version.get(id) ?? 0) + 1);
      inflight.delete(id);
      await quiet(store.del(key(id)));
    },
  };
}

export type Cache<T> = ReturnType<typeof createCache<T>>;
