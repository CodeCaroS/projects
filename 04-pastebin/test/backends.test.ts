import assert from 'node:assert/strict';
import { createServer, type AddressInfo, type Socket } from 'node:net';
import { test } from 'node:test';
import { cdnPurge, connectRows } from '../src/backends.ts';

// Accepts connections and never answers: a database or CDN that hangs.
async function silentServer(t: { after(fn: () => void): void }) {
  const sockets: Socket[] = [];
  const server = createServer((socket) => void sockets.push(socket));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    for (const socket of sockets) socket.destroy();
    server.close();
  });
  return (server.address() as AddressInfo).port;
}

test('a database that hangs fails within seconds instead of never', async (t) => {
  const port = await silentServer(t);
  const started = Date.now();
  await assert.rejects(connectRows(`postgres://paste:paste@127.0.0.1:${port}/paste`), /timeout/i);
  assert.ok(Date.now() - started < 4000);
});

test('a CDN that hangs does not hold up the purge', async (t) => {
  const port = await silentServer(t);
  const started = Date.now();
  await assert.rejects(cdnPurge(`http://127.0.0.1:${port}`, 'token', 200)('AAAAAAAAAAAA'), /timeout|aborted/i);
  assert.ok(Date.now() - started < 1000);
});
