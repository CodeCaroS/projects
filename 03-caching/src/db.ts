import pg from 'pg';

export type Product = { id: number; name: string; priceCents: number; updatedAt: string };

const COLUMNS = 'id, name, price_cents AS "priceCents", updated_at AS "updatedAt"';

/** A hanging database or a full pool turns into errors after timeoutMs, never a request that waits forever. */
export async function connectDatabase(url: string, products = 10_000, timeoutMs = 2000) {
  const pool = new pg.Pool({ connectionString: url, max: 10, connectionTimeoutMillis: timeoutMs, query_timeout: timeoutMs });
  pool.on('error', (error) => console.error('Database connection lost:', error.message));
  let queries = 0;

  await pool.query(`CREATE TABLE IF NOT EXISTS products (
    id integer PRIMARY KEY,
    name text NOT NULL,
    price_cents integer NOT NULL CHECK (price_cents >= 0),
    updated_at timestamptz NOT NULL DEFAULT now()
  )`);
  await pool.query(
    `INSERT INTO products (id, name, price_cents)
     SELECT n, 'Product ' || n, 100 + (n * 37) % 9900 FROM generate_series(1, $1) AS n
     ON CONFLICT (id) DO NOTHING`,
    [products],
  );

  return {
    get queries() {
      return queries;
    },
    async getProduct(id: number): Promise<Product | null> {
      queries++;
      const { rows } = await pool.query(`SELECT ${COLUMNS} FROM products WHERE id = $1`, [id]);
      return rows[0] ?? null;
    },
    async setPrice(id: number, priceCents: number): Promise<Product | null> {
      queries++;
      const { rows } = await pool.query(
        `UPDATE products SET price_cents = $2, updated_at = now() WHERE id = $1 RETURNING ${COLUMNS}`,
        [id, priceCents],
      );
      return rows[0] ?? null;
    },
    close: () => pool.end(),
  };
}

export type Database = Awaited<ReturnType<typeof connectDatabase>>;
