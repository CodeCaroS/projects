import { createServer } from 'node:http';
import type { Limiter } from './limiter.ts';

export function createApp(limiter: Limiter, apiKeys: ReadonlySet<string>) {
  return createServer((req, res) => {
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(body));
    };

    // Checking the key first keeps made-up keys from getting a fresh bucket each.
    const key = req.headers['x-api-key'];
    if (typeof key !== 'string' || !apiKeys.has(key)) return json(401, { error: 'Unknown API key' });

    const { allowed, remaining, retryAfterMs } = limiter.take(key);
    res.setHeader('x-ratelimit-limit', limiter.capacity);
    res.setHeader('x-ratelimit-remaining', remaining);
    if (!allowed) {
      res.setHeader('retry-after', Math.ceil(retryAfterMs / 1000));
      return json(429, { error: 'Too many requests' });
    }

    if (req.method === 'GET' && req.url === '/api/data') return json(200, { data: 'ok' });
    json(404, { error: 'Not found' });
  });
}
