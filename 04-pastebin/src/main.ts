import { cdnPurge, connectBlobs, connectRows } from './backends.ts';
import { createPastes } from './pastes.ts';
import { createApp } from './server.ts';

const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? '127.0.0.1';
const baseUrl = (process.env.BASE_URL ?? `http://localhost:${port}`).replace(/\/+$/, '');
const day = 24 * 60 * 60 * 1000;

const rows = await connectRows(process.env.DATABASE_URL ?? 'postgres://paste:paste@localhost:5432/paste');
const blobs = await connectBlobs(process.env.S3_ENDPOINT ?? 'http://localhost:8333', process.env.S3_BUCKET ?? 'pastes');
const pastes = createPastes({
  rows,
  blobs,
  lifetimeMs: Number(process.env.LIFETIME_DAYS ?? 365) * day,
  hotBytes: Number(process.env.HOT_MB ?? 64) * 1024 * 1024,
  purge: process.env.CDN_PURGE_URL ? cdnPurge(process.env.CDN_PURGE_URL, process.env.PURGE_TOKEN ?? '') : undefined,
});

// Expired pastes disappear for readers at once; the bytes are cleaned up every hour.
const sweep = () =>
  pastes
    .removeExpired()
    .then((count) => count && console.log(`Removed ${count} expired pastes`))
    .catch((error) => console.error('Cleanup failed:', error.message));
setInterval(sweep, 60 * 60 * 1000).unref();
sweep();

const server = createApp(pastes, baseUrl).listen(port, host, () => console.log(`Pastebin on port ${port}, links ${baseUrl}/<id>`));

// docker stop: finish running requests (an upload cut off halfway leaves an empty row), then close the pool.
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    console.log(`${signal}: finishing open requests`);
    setTimeout(() => process.exit(1), 8000).unref(); // before Docker's 10 s kill
    server.close(() => rows.close().then(() => process.exit(0)));
    server.closeIdleConnections();
  });
}
