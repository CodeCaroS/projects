import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type AddressInfo, type Socket } from 'node:net';
import { test } from 'node:test';
import { connectDatabase } from '../src/db.ts';

test('a database that accepts but never answers fails after the timeout, not never', async (t) => {
  const sockets = new Set<Socket>();
  const silent = createServer((socket) => sockets.add(socket)).listen(0, '127.0.0.1');
  await once(silent, 'listening');
  t.after(() => {
    for (const socket of sockets) socket.destroy();
    silent.close();
  });
  const { port } = silent.address() as AddressInfo;
  const started = performance.now();
  await assert.rejects(connectDatabase(`postgres://shop:shop@127.0.0.1:${port}/shop`, 1, 200), /timeout/i);
  assert.ok(performance.now() - started < 2000);
});
