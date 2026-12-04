import assert from 'node:assert/strict';
import { test } from 'node:test';
import { connectBlobs, connectRows } from '../src/backends.ts';
import { createPastes } from '../src/pastes.ts';

// Needs Postgres and object storage: `docker compose --profile test run --rm --build test`
const { DATABASE_URL, S3_ENDPOINT } = process.env;

test('with real Postgres and object storage', { skip: !DATABASE_URL || !S3_ENDPOINT }, async (t) => {
  const rows = await connectRows(DATABASE_URL!);
  const blobs = await connectBlobs(S3_ENDPOINT!, 'pastes-test');
  t.after(() => rows.close());
  let clock = Date.now();
  let gets = 0;
  const counted = { ...blobs, get: (key: string) => (gets++, blobs.get(key)) };
  const pastes = createPastes({ rows, blobs: counted, lifetimeMs: 60_000, hotBytes: 1 << 20, now: () => new Date(clock) });

  const text = Buffer.from('log line\n'.repeat(1000));
  const { id } = await pastes.create(text);

  await t.test('row and object exist', async () => {
    assert.equal((await rows.find(id))?.size, text.length);
    assert.deepEqual(await blobs.get(id), text);
  });

  await t.test('50 parallel reads, one storage read', async () => {
    gets = 0;
    const reads = await Promise.all(Array.from({ length: 50 }, () => pastes.read(id)));
    assert.ok(reads.every((r) => r?.text.equals(text)));
    assert.equal(gets, 1);
  });

  await t.test('after expiry: gone for readers, row and object deleted', async () => {
    clock += 60_000;
    assert.equal(await pastes.read(id), null);
    assert.ok((await pastes.removeExpired()) >= 1);
    assert.equal(await rows.find(id), null);
    assert.equal(await blobs.get(id), null);
  });
});
