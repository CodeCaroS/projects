import { createApp } from './server.ts';
import { createStore } from './store.ts';

const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? '127.0.0.1';
const baseUrl = (process.env.BASE_URL ?? `http://localhost:${port}`).replace(/\/+$/, '');

createApp(createStore(process.env.DB_PATH ?? 'links.db'), baseUrl).listen(port, host, () => {
  console.log(`URL shortener: ${baseUrl}`);
});
