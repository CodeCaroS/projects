// Sale start: many shoppers, most of them on a few products.
// Usage: npm run load -- [url] [requests] [concurrency]
const [base = 'http://localhost:3000', total = '5000', parallel = '50'] = process.argv.slice(2);
const requests = Number(total);
const stats = async () => (await fetch(`${base}/stats`)).json();

const before = await stats();
const times: number[] = [];
let next = 0;
let errors = 0;
const started = performance.now();
await Promise.all(
  Array.from({ length: Number(parallel) }, async () => {
    while (next++ < requests) {
      const hot = Math.random() < 0.9;
      const id = hot ? 1 + Math.floor(Math.random() * 20) : 1 + Math.floor(Math.random() * 10_000);
      const t = performance.now();
      const res = await fetch(`${base}/products/${id}`);
      await res.arrayBuffer();
      if (!res.ok) errors++;
      times.push(performance.now() - t);
    }
  }),
);
const seconds = (performance.now() - started) / 1000;
const after = await stats();
times.sort((a, b) => a - b);
const hits = after.hits - before.hits;
const misses = after.misses - before.misses;
console.log(`${requests} requests in ${seconds.toFixed(1)} s (${Math.round(requests / seconds)}/s), errors ${errors}`);
console.log(`p50 ${times[Math.floor(times.length * 0.5)].toFixed(1)} ms, p95 ${times[Math.floor(times.length * 0.95)].toFixed(1)} ms`);
console.log(`hit rate ${((100 * hits) / (hits + misses)).toFixed(1)} %, database queries ${after.databaseQueries - before.databaseQueries}`);
