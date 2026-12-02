import { createLimiter } from './limiter.ts';
import { createApp } from './server.ts';

const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? '127.0.0.1';
// The default keys are public and only meant for local trials.
const apiKeys = new Set((process.env.API_KEYS ?? 'demo-customer,demo-scraper').split(',').filter(Boolean));
const limiter = createLimiter({
  capacity: Number(process.env.CAPACITY ?? 10),
  refillPerSecond: Number(process.env.REFILL_PER_SECOND ?? 5),
});

createApp(limiter, apiKeys).listen(port, host, () => {
  console.log(`Rate limiter: http://localhost:${port}/api/data`);
});
