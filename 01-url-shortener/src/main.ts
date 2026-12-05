import { createApp } from './server.ts';
import { createStore } from './store.ts';

const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? '127.0.0.1';
const baseUrl = (process.env.BASE_URL ?? `http://localhost:${port}`).replace(/\/+$/, '');

const store = createStore(process.env.DB_PATH ?? 'links.db');
const server = createApp(store, baseUrl).listen(port, host, () => {
  console.log(`URL shortener: ${baseUrl}`);
});

// docker stop sends SIGTERM: finish open requests, then close the database cleanly.
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.once(signal, () => server.close(() => store.close()));
}
