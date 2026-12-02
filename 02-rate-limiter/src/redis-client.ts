import { createClient } from 'redis';
import { SCRIPT } from './redis-limiter.ts';

export function connectRedis(url: string, timeoutMs = 50) {
  const client = createClient({
    url,
    disableOfflineQueue: true, // fail at once while disconnected
    commandOptions: { timeout: timeoutMs, rejectInFlight: true }, // also give up on a stalled server
    socket: { connectTimeout: 1000, reconnectStrategy: (retries) => Math.min(100 * 2 ** retries, 2000) },
  });
  let down = false;
  // Log a lasting outage once, not once per request or retry.
  const report = (error: Error) => {
    if (!down) console.error('Redis unavailable, using local limits:', error.message || error);
    down = true;
  };
  client.on('error', report);
  const recovered = () => {
    if (down) console.log('Redis available again');
    down = false;
  };
  // Not awaited: the gateway serves with local limits until Redis is there.
  client.connect().catch(() => {});
  return {
    async evaluate(key: string, args: string[]) {
      try {
        const reply = await client.eval(SCRIPT, { keys: [key], arguments: args });
        recovered();
        return reply;
      } catch (error) {
        report(error as Error);
        throw error;
      }
    },
    client,
  };
}
