import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { createApp } from '../src/server.ts';
import { createStore } from '../src/store.ts';

const store = createStore(':memory:');
const server = createApp(store, 'https://sho.rt');
let origin: string;

before(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => {
  server.close();
  server.closeAllConnections();
  store.close();
});

const post = (body: unknown, type = 'application/json') =>
  fetch(`${origin}/api/links`, {
    method: 'POST',
    headers: { 'content-type': type },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
const visit = (code: string, method = 'GET') => fetch(`${origin}/${code}`, { method, redirect: 'manual' });
const clicks = async (code: string) => (await (await fetch(`${origin}/api/links/${code}`)).json()).clicks;

test('creates a link and redirects to the target', async () => {
  const res = await post({ url: 'https://example.com/a?b=c', campaign: ' Xmas ' });
  assert.equal(res.status, 201);
  const link = await res.json();
  assert.match(link.code, /^[0-9A-Za-z]{7}$/);
  assert.equal(link.shortUrl, `https://sho.rt/${link.code}`);
  assert.equal(link.campaign, 'Xmas');

  const redirect = await visit(link.code);
  assert.equal(redirect.status, 302);
  assert.equal(redirect.headers.get('location'), 'https://example.com/a?b=c');
  assert.equal(redirect.headers.get('cache-control'), 'no-store');
});

test('counts every GET but not HEAD', async () => {
  const { code } = await (await post({ url: 'https://example.com' })).json();
  await Promise.all(Array.from({ length: 20 }, () => visit(code)));
  assert.equal((await visit(code, 'HEAD')).status, 302);
  assert.equal(await clicks(code), 20);
});

test('gives the same URL separate codes, so campaigns count separately', async () => {
  const one = await (await post({ url: 'https://example.com', campaign: 'a' })).json();
  const two = await (await post({ url: 'https://example.com', campaign: 'b' })).json();
  assert.notEqual(one.code, two.code);
  await visit(one.code);
  assert.equal(await clicks(one.code), 1);
  assert.equal(await clicks(two.code), 0);
});

test('rejects bad input', async () => {
  const tooLong = `https://e.com/${'x'.repeat(2048)}`;
  for (const url of [undefined, 42, '', 'nope', 'javascript:alert(1)', 'data:text/html,x', tooLong]) {
    assert.equal((await post({ url })).status, 400, String(url).slice(0, 30));
  }
  assert.equal((await post({ url: 'https://e.com', campaign: 'x'.repeat(101) })).status, 400);
  assert.equal((await post('{')).status, 400);
  assert.equal((await post('null')).status, 400);
  assert.equal((await post('x', 'text/plain')).status, 415);
  assert.equal((await post({ url: 'https://e.com', pad: 'x'.repeat(9000) })).status, 413);
});

test('returns 404 for unknown codes', async () => {
  assert.equal((await visit('unknown')).status, 404);
  assert.equal((await fetch(`${origin}/api/links/unknown`)).status, 404);
});

test('retries on a code collision and gives up cleanly', () => {
  const codes = ['same', 'same', 'other'];
  const colliding = createStore(':memory:', () => codes.shift() ?? 'same');
  assert.equal(colliding.create('https://a.example/', '').code, 'same');
  assert.equal(colliding.create('https://b.example/', '').code, 'other');
  assert.equal(colliding.get('same')?.url, 'https://a.example/');
  assert.throws(() => colliding.create('https://c.example/', ''), /No free short code/);
  colliding.close();
});

test('keeps the connection usable after an oversized body', async () => {
  for (let i = 0; i < 3; i++) {
    const res = await post({ url: 'https://e.com', pad: 'x'.repeat(100_000) });
    assert.equal(res.status, 413);
    assert.equal(res.headers.get('connection'), 'close');
    assert.equal((await fetch(`${origin}/api/links`)).status, 200);
    assert.equal((await fetch(`${origin}/api/links`)).status, 200);
  }
});

test('answers wrong methods with 405 and Allow', async () => {
  const cases = [
    ['/api/links', 'DELETE', 'GET, HEAD, POST'],
    ['/', 'POST', 'GET, HEAD'],
    ['/abc', 'DELETE', 'GET, HEAD'],
    ['/api/links/abc', 'PUT', 'GET, HEAD'],
  ];
  for (const [path, method, allow] of cases) {
    const res = await fetch(`${origin}${path}`, { method });
    assert.equal(res.status, 405, `${method} ${path}`);
    assert.equal(res.headers.get('allow'), allow);
  }
  assert.equal((await fetch(`${origin}/no/such/path`, { method: 'POST' })).status, 404);
});

test('sends security headers', async () => {
  const res = await fetch(origin);
  const csp = res.headers.get('content-security-policy') ?? '';
  assert.match(csp, /script-src 'sha256-[\w+/]+=*'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.doesNotMatch(csp, /unsafe-inline/);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal((await visit('unknown')).headers.get('x-content-type-options'), 'nosniff');
});

// Windows cannot deliver SIGTERM to a child process, it kills it right away.
test('shuts down cleanly on SIGTERM', { skip: process.platform === 'win32' }, async () => {
  const child = spawn(process.execPath, ['src/main.ts'], {
    cwd: new URL('..', import.meta.url),
    env: { ...process.env, PORT: '0', DB_PATH: ':memory:' },
  });
  await once(child.stdout, 'data');
  child.kill('SIGTERM');
  const [code] = await once(child, 'exit');
  assert.equal(code, 0);
});
