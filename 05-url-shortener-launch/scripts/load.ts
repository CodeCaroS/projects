// Launch morning: everyone clicks the few links in the launch post at once.
// Usage: npm run load -- [base] [clicks] [concurrency]
const [base = 'http://localhost:8080', total = '20000', parallel = '200'] = process.argv.slice(2);
const clicks = Number(total);

const codes: string[] = [];
for (let i = 0; i < 5; i++) {
  const res = await fetch(`${base}/api/links`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url: `https://example.com/launch/${i}` }),
  });
  codes.push((await res.json()).code);
}

const sent = new Map(codes.map((c) => [c, 0]));
const times: number[] = [];
let next = 0;
let errors = 0;
const started = performance.now();
await Promise.all(
  Array.from({ length: Number(parallel) }, async () => {
    while (next++ < clicks) {
      const code = codes[Math.floor(Math.random() ** 2 * codes.length)]; // the first link gets most clicks
      const t = performance.now();
      const res = await fetch(`${base}/${code}`, { redirect: 'manual' });
      await res.arrayBuffer();
      times.push(performance.now() - t);
      if (res.status === 302) sent.set(code, sent.get(code)! + 1);
      else errors++;
    }
  }),
);
const seconds = (performance.now() - started) / 1000;
times.sort((a, b) => a - b);
console.log(`${clicks} clicks in ${seconds.toFixed(1)} s (${Math.round(clicks / seconds)}/s), errors ${errors}`);
console.log(`p50 ${times[Math.floor(times.length * 0.5)].toFixed(1)} ms, p99 ${times[Math.floor(times.length * 0.99)].toFixed(1)} ms`);

await new Promise((resolve) => setTimeout(resolve, 2500)); // let every app instance flush
let counted = 0;
let expected = 0;
for (const code of codes) {
  const { clicks: stored } = await (await fetch(`${base}/api/links/${code}`)).json();
  counted += stored;
  expected += sent.get(code)!;
}
console.log(`clicks counted ${counted} of ${expected} (${((100 * counted) / expected).toFixed(2)} %)`);
