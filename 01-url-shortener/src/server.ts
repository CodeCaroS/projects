import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { Link, Store } from './store.ts';

const MAX_BODY = 8 * 1024;
const MAX_URL = 2048;
const MAX_CAMPAIGN = 100;
const page = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');

// Only the page's own inline script and style may run, so injected markup could not execute.
const inlineHash = (tag: string) => {
  const content = page.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`))?.[1] ?? '';
  return `'sha256-${createHash('sha256').update(content).digest('base64')}'`;
};
const csp = [
  "default-src 'none'",
  `script-src ${inlineHash('script')}`,
  `style-src ${inlineHash('style')}`,
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

class HttpError extends Error {
  status: number;
  headers: Record<string, string>;
  constructor(status: number, message: string, headers: Record<string, string> = {}) {
    super(message);
    this.status = status;
    this.headers = headers;
  }
}

function json(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers });
  res.end(JSON.stringify(body));
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  // Requiring JSON also stops plain cross-site HTML forms from creating links.
  if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json') {
    throw new HttpError(415, 'Content-Type must be application/json');
  }
  // The unread rest of a large body would break the next request on this connection, so close it.
  const tooLarge = new HttpError(413, 'Request body too large', { connection: 'close' });
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw tooLarge;
    chunks.push(chunk);
  }
  let body: unknown;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'Invalid JSON');
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new HttpError(400, 'Body must be a JSON object');
  }
  return body as Record<string, unknown>;
}

function parseUrl(value: unknown): string {
  if (typeof value !== 'string' || !URL.canParse(value)) throw new HttpError(400, 'url is not valid');
  const { protocol, href } = new URL(value);
  // Blocks javascript:, data: and similar targets.
  if (protocol !== 'http:' && protocol !== 'https:') throw new HttpError(400, 'url must use http or https');
  if (href.length > MAX_URL) throw new HttpError(400, `url must not exceed ${MAX_URL} characters`);
  return href;
}

function parseCampaign(value: unknown = ''): string {
  if (typeof value !== 'string' || value.trim().length > MAX_CAMPAIGN) {
    throw new HttpError(400, `campaign must be text of at most ${MAX_CAMPAIGN} characters`);
  }
  return value.trim();
}

export function createApp(store: Store, baseUrl: string) {
  const present = (link: Link) => ({ ...link, shortUrl: `${baseUrl}/${link.code}` });

  async function route(req: IncomingMessage, res: ServerResponse) {
    const path = (req.url ?? '/').split('?')[0];
    const reading = req.method === 'GET' || req.method === 'HEAD';

    if (path === '/' && reading) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': csp });
      return res.end(page);
    }
    if (path === '/api/links' && req.method === 'POST') {
      const body = await readJson(req);
      const link = store.create(parseUrl(body.url), parseCampaign(body.campaign));
      return json(res, 201, present(link));
    }
    if (path === '/api/links' && reading) return json(res, 200, store.list().map(present));

    const stats = path.match(/^\/api\/links\/([0-9A-Za-z]+)$/);
    if (stats && reading) {
      const link = store.get(stats[1]);
      if (link) return json(res, 200, present(link));
    }
    const short = path.match(/^\/([0-9A-Za-z]+)$/);
    if (short && reading) {
      // HEAD comes from link checkers, so only GET counts as a click.
      const url = req.method === 'GET' ? store.visit(short[1]) : store.get(short[1])?.url;
      if (url) {
        // 302 and no-store: a cached 301 would hide repeat clicks from the counter.
        res.writeHead(302, { location: url, 'cache-control': 'no-store' });
        return res.end();
      }
    }
    if (path === '/api/links') throw new HttpError(405, 'Method not allowed', { allow: 'GET, HEAD, POST' });
    if (!reading && (path === '/' || stats || short)) {
      throw new HttpError(405, 'Method not allowed', { allow: 'GET, HEAD' });
    }
    throw new HttpError(404, 'Not found');
  }

  return createServer((req, res) => {
    res.setHeader('x-content-type-options', 'nosniff');
    route(req, res).catch((error: unknown) => {
      if (error instanceof HttpError) return json(res, error.status, { error: error.message }, error.headers);
      console.error(error);
      json(res, 500, { error: 'Internal server error' });
    });
  });
}
