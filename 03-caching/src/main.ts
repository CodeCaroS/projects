import { createCache } from './cache.ts';
import { connectDatabase, type Product } from './db.ts';
import { withLocalFallback } from './fallback-store.ts';
import { connectRedisStore } from './redis-store.ts';
import { createApp } from './server.ts';

const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? '127.0.0.1';
const db = await connectDatabase(process.env.DATABASE_URL ?? 'postgres://shop:shop@localhost:5432/shop');
const redis = connectRedisStore(process.env.REDIS_URL ?? 'redis://localhost:6379');
const { store, stats } = withLocalFallback(redis.store, {
  maxEntries: Number(process.env.LOCAL_CACHE_ENTRIES ?? 1000),
  ttlMs: Number(process.env.LOCAL_CACHE_TTL_SECONDS ?? 5) * 1000,
  retryAfterMs: 1000,
});
const cache = createCache<Product>({
  store,
  load: (id) => db.getProduct(id),
  ttlMs: Number(process.env.CACHE_TTL_SECONDS ?? 60) * 1000,
  missTtlMs: Number(process.env.MISS_TTL_SECONDS ?? 5) * 1000,
});

const server = createApp({ cache, setPrice: (id, price) => db.setPrice(id, price), queries: () => db.queries, moreStats: () => stats });
server.listen(port, host, () => console.log(`Shop on port ${port}`));

// docker stop: finish running requests, then close Redis and the database pool.
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.once(signal, () => {
    console.log('Shutting down');
    server.close(async () => {
      redis.client.destroy();
      await db.close();
    });
  });
}
