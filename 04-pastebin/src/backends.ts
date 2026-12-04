import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  NoSuchKey,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import pg from 'pg';
import type { Blobs, Rows } from './pastes.ts';

export async function connectRows(url: string): Promise<Rows & { close(): Promise<void> }> {
  const pool = new pg.Pool({ connectionString: url, max: 10 });
  pool.on('error', (error) => console.error('Database connection lost:', error.message));
  await pool.query(`CREATE TABLE IF NOT EXISTS pastes (
    id text PRIMARY KEY,
    size integer NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL,
    delete_token_hash text NOT NULL
  )`);
  await pool.query('CREATE INDEX IF NOT EXISTS pastes_expires_at ON pastes (expires_at)');
  return {
    async insert({ id, size, expiresAt, deleteTokenHash }) {
      const result = await pool.query(
        'INSERT INTO pastes (id, size, expires_at, delete_token_hash) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING',
        [id, size, expiresAt, deleteTokenHash],
      );
      return result.rowCount === 1;
    },
    async find(id) {
      const { rows } = await pool.query('SELECT id, size, expires_at AS "expiresAt", delete_token_hash AS "deleteTokenHash" FROM pastes WHERE id = $1', [id]);
      return rows[0] ?? null;
    },
    async remove(id) {
      await pool.query('DELETE FROM pastes WHERE id = $1', [id]);
    },
    async expired(now, limit) {
      const { rows } = await pool.query('SELECT id FROM pastes WHERE expires_at <= $1 ORDER BY expires_at LIMIT $2', [now, limit]);
      return rows.map((row) => row.id);
    },
    close: () => pool.end(),
  };
}

export async function connectBlobs(endpoint: string, bucket: string): Promise<Blobs> {
  const s3 = new S3Client({
    endpoint,
    region: 'us-east-1',
    forcePathStyle: true,
    // Local trial storage without accounts; real object storage needs real credentials.
    credentials: {
      accessKeyId: process.env.S3_ACCESS_KEY ?? 'local',
      secretAccessKey: process.env.S3_SECRET_KEY ?? 'local',
    },
  });
  // Storage may still be starting: try for up to 30 s.
  for (let attempt = 1; ; attempt++) {
    try {
      await s3.send(new HeadBucketCommand({ Bucket: bucket }));
      break;
    } catch (error) {
      const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
      if (status === 404) {
        await s3.send(new CreateBucketCommand({ Bucket: bucket }));
        break;
      }
      if (attempt === 30) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
  return {
    async put(key, body) {
      await s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: 'text/plain; charset=utf-8' }));
    },
    async get(key) {
      try {
        const reply = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
        return Buffer.from(await reply.Body!.transformToByteArray());
      } catch (error) {
        if (error instanceof NoSuchKey || (error as { name?: string }).name === 'NoSuchKey') return null;
        throw error;
      }
    },
    async remove(key) {
      await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    },
  };
}
