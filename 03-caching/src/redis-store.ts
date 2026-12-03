import { createClient } from 'redis';
import type { Store } from './cache.ts';

/** Redis as cache store. A slow or missing Redis turns into errors after timeoutMs, never a hang. */
export function connectRedisStore(url: string, timeoutMs = 50) {
  const client = createClient({
    url,
    disableOfflineQueue: true,
    commandOptions: { timeout: timeoutMs, rejectInFlight: true },
    socket: { connectTimeout: 1000, reconnectStrategy: (retries) => Math.min(100 * 2 ** retries, 2000) },
  });
  let down = false;
  const track = async <R>(command: () => Promise<R>) => {
    try {
      const result = await command();
      if (down) console.log('Redis available again');
      down = false;
      return result;
    } catch (error) {
      if (!down) console.error('Redis unavailable, reading the database directly:', (error as Error).message);
      down = true;
      throw error;
    }
  };
  client.on('error', () => {}); // reported once through track()
  client.connect().catch(() => {});

  const store: Store = {
    get: (key) => track(() => client.get(key)),
    set: (key, value, ttlMs) => track(() => client.set(key, value, { expiration: { type: 'PX', value: ttlMs } })),
    del: (key) => track(() => client.del(key)),
  };
  return { store, client };
}
