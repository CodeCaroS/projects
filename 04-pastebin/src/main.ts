import { connectBlobs, connectRows } from './backends.ts';
import { createPastes } from './pastes.ts';
import { createApp } from './server.ts';

const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? '127.0.0.1';
const baseUrl = (process.env.BASE_URL ?? `http://localhost:${port}`).replace(/\/+$/, '');
const day = 24 * 60 * 60 * 1000;

// A real CDN has a purge API. The nginx stand-in refetches the URL instead: the fresh 404 replaces the copy.
async function purgeFromCdn(id: string) {
  const cdn = process.env.CDN_PURGE_URL;
  if (!cdn) return;
  const res = await fetch(`${cdn}/${id}`, { headers: { 'x-purge-token': process.env.PURGE_TOKEN ?? '' } });
  await res.arrayBuffer();
  if (res.status !== 404) throw new Error(`CDN answered ${res.status}`);
}

const rows = await connectRows(process.env.DATABASE_URL ?? 'postgres://paste:paste@localhost:5432/paste');
const blobs = await connectBlobs(process.env.S3_ENDPOINT ?? 'http://localhost:8333', process.env.S3_BUCKET ?? 'pastes');
const pastes = createPastes({
  rows,
  blobs,
  lifetimeMs: Number(process.env.LIFETIME_DAYS ?? 365) * day,
  hotBytes: Number(process.env.HOT_MB ?? 64) * 1024 * 1024,
  purge: purgeFromCdn,
});

// Expired pastes disappear for readers at once; the bytes are cleaned up every hour.
const sweep = () =>
  pastes
    .removeExpired()
    .then((count) => count && console.log(`Removed ${count} expired pastes`))
    .catch((error) => console.error('Cleanup failed:', error.message));
setInterval(sweep, 60 * 60 * 1000).unref();
sweep();

createApp(pastes, baseUrl).listen(port, host, () => console.log(`Pastebin on port ${port}, links ${baseUrl}/<id>`));
