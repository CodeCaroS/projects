import { createLimiter } from './limiter.ts';
import { connectRedis } from './redis-client.ts';
import { createRedisLimiter } from './redis-limiter.ts';
import { createApp } from './server.ts';

const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? '127.0.0.1';
// The default keys are public and only meant for local trials.
const apiKeys = new Set((process.env.API_KEYS ?? 'demo-customer,demo-scraper').split(',').filter(Boolean));
const limit = {
  capacity: Number(process.env.CAPACITY ?? 60),
  refillPerSecond: Number(process.env.REFILL_PER_SECOND ?? 10),
};
const gateways = Number(process.env.GATEWAYS ?? 1);
// Alone, each gateway may only hand out its share, or the limit would multiply.
const local = createLimiter({
  capacity: limit.capacity / gateways,
  refillPerSecond: limit.refillPerSecond / gateways,
});
const redisUrl = process.env.REDIS_URL;
const redis = redisUrl ? connectRedis(redisUrl) : undefined;
const limiter = redis ? createRedisLimiter({ ...limit, evaluate: redis.evaluate, fallback: local }) : local;

const server = createApp(limiter, apiKeys).listen(port, host, () => {
  console.log(`Rate limiter on port ${port}, limits in ${redis ? 'Redis' : 'memory'}`);
});
// On `docker compose stop`: finish open requests, then let go of Redis so the process can end.
process.once('SIGTERM', () => server.close(() => redis?.client.destroy()));
