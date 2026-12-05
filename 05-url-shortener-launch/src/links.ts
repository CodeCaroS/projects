import { randomInt, randomUUID } from 'node:crypto';

/** Key-value cache with expiry, for example Redis. Every method may reject. */
export type Store = {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlMs: number): Promise<unknown>;
  del(key: string): Promise<unknown>;
};

export type Database = {
  /** Stores a new link; false if the code is taken. */
  insert(code: string, url: string): Promise<boolean>;
  find(code: string): Promise<string | null>;
  /** Adds many click counts in one statement, at most once per batch id. */
  addClicks(batchId: string, counts: Map<string, number>): Promise<void>;
  clicks(code: string): Promise<number | null>;
};

const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
export const randomCode = () => Array.from({ length: 7 }, () => ALPHABET[randomInt(62)]).join('');
export const isCode = (value: string) => /^[0-9A-Za-z]{7}$/.test(value);

type Options = {
  db: Database;
  cache: Store;
  linkTtlMs: number; // links never change, so this only frees memory
  missTtlMs: number; // unknown codes are remembered briefly
  newCode?: () => string;
};

/**
 * Launch-day shortener: redirects read Redis first and Postgres only on a miss,
 * and clicks are added up in memory and written in one statement per flush.
 */
export function createLinks({ db, cache, linkTtlMs, missTtlMs, newCode = randomCode }: Options) {
  let pending = new Map<string, number>();
  // Batches whose write failed or timed out. They keep their id: if the database did apply one
  // after all, the retry is ignored there, so no click is counted twice.
  const unsure: { id: string; counts: Map<string, number> }[] = [];
  const inflight = new Map<string, Promise<string | null>>();
  let flushing: Promise<number> | null = null; // one write at a time, or two could take the same batch
  const stats = { redirects: 0, cacheHits: 0, dbLookups: 0, cacheErrors: 0, flushedClicks: 0, flushFailures: 0 };
  const quiet = <R>(promise: Promise<R>) =>
    promise.catch(() => {
      stats.cacheErrors++;
      return null;
    });

  async function lookup(code: string): Promise<string | null> {
    const cached = await quiet(cache.get(`link:${code}`));
    if (cached !== null) {
      stats.cacheHits++;
      return cached === '' ? null : cached;
    }
    // A launch link that is not cached yet costs one database read per app instance, not thousands.
    let loading = inflight.get(code);
    if (!loading) {
      loading = (async () => {
        stats.dbLookups++;
        const url = await db.find(code);
        await quiet(cache.set(`link:${code}`, url ?? '', url ? linkTtlMs : missTtlMs));
        return url;
      })().finally(() => inflight.delete(code));
      inflight.set(code, loading);
    }
    return loading;
  }

  return {
    stats,
    pendingClicks: () =>
      [pending, ...unsure.map((b) => b.counts)].reduce((sum, m) => sum + [...m.values()].reduce((a, b) => a + b, 0), 0),

    async create(url: string) {
      for (let attempt = 0; attempt < 5; attempt++) {
        const code = newCode();
        if (await db.insert(code, url)) {
          await quiet(cache.del(`link:${code}`)); // drop a cached "unknown" for this code
          return code;
        }
      }
      throw new Error('No free short code found');
    },

    /** Returns the target and counts the click, or null for an unknown code. */
    async visit(code: string) {
      const url = await lookup(code);
      if (url) {
        stats.redirects++;
        pending.set(code, (pending.get(code) ?? 0) + 1);
      }
      return url;
    },

    async clicks(code: string) {
      const stored = await db.clicks(code);
      if (stored === null) return null;
      const unwritten = [pending, ...unsure.map((b) => b.counts)].reduce((sum, m) => sum + (m.get(code) ?? 0), 0);
      return stored + unwritten;
    },

    /** Writes the counted clicks. A failed batch is kept and retried with the same id, never dropped. */
    flush(): Promise<number> {
      flushing ??= writeAll().finally(() => (flushing = null));
      return flushing;
    },
  };

  async function writeAll() {
    if (pending.size > 0) {
      unsure.push({ id: randomUUID(), counts: pending });
      pending = new Map();
    }
    let written = 0;
    while (unsure.length > 0) {
      const batch = unsure[0];
      try {
        await db.addClicks(batch.id, batch.counts);
      } catch (error) {
        stats.flushFailures++;
        throw error;
      }
      unsure.shift();
      written += [...batch.counts.values()].reduce((a, b) => a + b, 0);
    }
    stats.flushedClicks += written;
    return written;
  }
}

export type Links = ReturnType<typeof createLinks>;
