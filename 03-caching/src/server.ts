import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { Cache } from './cache.ts';
import type { Product } from './db.ts';

type Deps = {
  cache: Cache<Product>;
  setPrice: (id: number, priceCents: number) => Promise<Product | null>;
  queries: () => number;
  moreStats?: () => object;
  browserMaxAge?: number; // seconds a browser may reuse a product page
};

const MAX_BODY = 1024;

function json(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers });
  res.end(JSON.stringify(body));
}

async function readPrice(req: IncomingMessage): Promise<number | null> {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > MAX_BODY) return null;
  }
  try {
    const { priceCents } = JSON.parse(body);
    return Number.isSafeInteger(priceCents) && priceCents >= 0 ? priceCents : null;
  } catch {
    return null;
  }
}

export function createApp({ cache, setPrice, queries, moreStats = () => ({}), browserMaxAge = 5 }: Deps) {
  return createServer(async (req, res) => {
    try {
      const path = (req.url ?? '/').split('?')[0];
      if (path === '/stats' && req.method === 'GET') {
        return json(res, 200, { ...cache.stats, ...moreStats(), databaseQueries: queries() });
      }
      const match = path.match(/^\/products\/([1-9]\d{0,8})$/);
      if (!match) return json(res, 404, { error: 'Not found' });
      const id = Number(match[1]);

      if (req.method === 'GET') {
        const { value, source } = await cache.get(id);
        const headers = { 'x-cache': source === 'cache' ? 'HIT' : 'MISS' };
        if (!value) return json(res, 404, { error: 'No such product' }, headers);
        // Short, so a new price reaches shoppers within seconds.
        return json(res, 200, value, { ...headers, 'cache-control': `public, max-age=${browserMaxAge}` });
      }
      if (req.method === 'PUT') {
        const priceCents = await readPrice(req);
        if (priceCents === null) return json(res, 400, { error: 'priceCents must be a whole number of cents, 0 or more' });
        const product = await setPrice(id, priceCents);
        // Unknown id: nothing changed, so nothing to drop (and no write marker per made-up id).
        if (!product) return json(res, 404, { error: 'No such product' });
        await cache.invalidate(id); // after the write, so no reader can refill the old price
        return json(res, 200, product);
      }
      json(res, 405, { error: 'Method not allowed' }, { allow: 'GET, PUT' });
    } catch (error) {
      console.error(error);
      json(res, 503, { error: 'Database unavailable' });
    }
  });
}
