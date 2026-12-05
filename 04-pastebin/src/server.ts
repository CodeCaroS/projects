import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { isId, type Pastes } from './pastes.ts';

export const MAX_BYTES = 1024 * 1024;

class TooLarge extends Error {}

async function readBody(req: IncomingMessage) {
  if (Number(req.headers['content-length'] ?? 0) > MAX_BYTES) throw new TooLarge();
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BYTES) throw new TooLarge();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

export function createApp(pastes: Pastes, baseUrl: string, now = () => Date.now()) {
  return createServer(async (req, res) => {
    try {
      const path = (req.url ?? '/').split('?')[0];
      if (path === '/pastes' && req.method === 'POST') {
        const text = await readBody(req);
        if (text.length === 0) return json(res, 400, { error: 'Paste is empty' });
        const { id, expiresAt, deleteToken } = await pastes.create(text);
        return json(res, 201, { id, url: `${baseUrl}/${id}`, expiresAt, deleteToken });
      }
      if (path === '/stats' && req.method === 'GET') return json(res, 200, pastes.stats);

      const id = path.slice(1);
      if (!isId(id)) return json(res, 404, { error: 'Not found' });
      if (req.method === 'DELETE') {
        const token = req.headers.authorization?.match(/^Bearer +(\S+)$/i)?.[1]; // the scheme name is case-insensitive
        if (!token) return json(res, 401, { error: 'Send the delete token as Authorization: Bearer <token>' });
        const result = await pastes.delete(id, token);
        if (result === 'missing') return json(res, 404, { error: 'No such paste' });
        if (result === 'forbidden') return json(res, 403, { error: 'Wrong delete token' });
        res.writeHead(204).end();
        return;
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { error: 'Method not allowed' });
      const paste = await pastes.read(id);
      if (!paste) {
        // The CDN keeps "gone" for a minute, so a deleted viral link does not flood the app.
        res.writeHead(404, { 'content-type': 'application/json', 'cache-control': 'public, max-age=60' });
        return res.end(JSON.stringify({ error: 'No such paste' }));
      }

      // Never changes: the CDN may keep it until it expires (it is purged on delete).
      // Browsers cannot be purged, so they keep it only a minute.
      const cdnAge = Math.max(0, Math.floor((paste.row.expiresAt.getTime() - now()) / 1000));
      res.writeHead(200, {
        'content-type': 'text/plain; charset=utf-8',
        'content-length': paste.text.length,
        'cache-control': `public, s-maxage=${cdnAge}, max-age=${Math.min(60, cdnAge)}`,
        etag: `"${id}"`,
        'x-content-type-options': 'nosniff', // never run a paste as HTML or script
        'content-security-policy': "default-src 'none'; sandbox",
        'x-app-cache': paste.hot ? 'HIT' : 'MISS',
      });
      res.end(req.method === 'HEAD' ? undefined : paste.text);
    } catch (error) {
      if (error instanceof TooLarge) return json(res, 413, { error: 'Paste is larger than 1 MB' });
      console.error(error);
      if (!res.headersSent) json(res, 503, { error: 'Storage unavailable' });
      else res.destroy();
    }
  });
}
