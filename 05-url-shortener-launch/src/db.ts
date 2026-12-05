import pg from 'pg';
import type { Database } from './links.ts';

export async function connectDatabase(url: string): Promise<Database & { pruneBatches(): Promise<void>; close(): Promise<void> }> {
  const pool = new pg.Pool({
    connectionString: url,
    max: 10,
    // A frozen database must not freeze redirects, flushes or shutdown: give up after 2 s.
    connectionTimeoutMillis: 1000,
    query_timeout: 2000,
  });
  pool.on('error', (error) => console.error('Database connection lost:', error.message));
  // All replicas start at once, and two parallel CREATE TABLE IF NOT EXISTS can still collide
  // ("duplicate key ... pg_type_typname_nsp_index"). One query string runs as one transaction,
  // so the advisory lock lets the replicas create the tables one after the other.
  await pool.query(`SELECT pg_advisory_xact_lock(hashtext('url-shortener schema'));
  CREATE TABLE IF NOT EXISTS links (
    code text PRIMARY KEY,
    url text NOT NULL,
    clicks bigint NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE TABLE IF NOT EXISTS click_batches (
    id uuid PRIMARY KEY,
    written_at timestamptz NOT NULL DEFAULT now()
  )`);
  return {
    async insert(code, target) {
      const result = await pool.query('INSERT INTO links (code, url) VALUES ($1, $2) ON CONFLICT DO NOTHING', [code, target]);
      return result.rowCount === 1;
    },
    async find(code) {
      const { rows } = await pool.query('SELECT url FROM links WHERE code = $1', [code]);
      return rows[0]?.url ?? null;
    },
    async addClicks(batchId, counts) {
      // One statement for every link clicked since the last flush. The batch id is recorded in the
      // same statement, so a batch that is sent again after a timeout changes nothing the second time.
      await pool.query(
        `WITH fresh AS (
           INSERT INTO click_batches (id) VALUES ($1) ON CONFLICT DO NOTHING RETURNING id
         )
         UPDATE links SET clicks = links.clicks + batch.n
         FROM unnest($2::text[], $3::bigint[]) AS batch(code, n), fresh
         WHERE links.code = batch.code`,
        [batchId, [...counts.keys()], [...counts.values()]],
      );
    },
    async clicks(code) {
      const { rows } = await pool.query('SELECT clicks FROM links WHERE code = $1', [code]);
      return rows[0] ? Number(rows[0].clicks) : null;
    },
    /** Batch ids are only needed while a retry is possible; a day is plenty. */
    async pruneBatches() {
      await pool.query("DELETE FROM click_batches WHERE written_at < now() - interval '1 day'");
    },
    close: () => pool.end(),
  };
}
