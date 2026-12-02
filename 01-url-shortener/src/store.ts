import { randomInt } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

export type Link = {
  code: string;
  url: string;
  campaign: string;
  clicks: number;
  createdAt: string;
};

const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const CODE_LENGTH = 7; // 62^7 is about 3.5 trillion codes
const COLUMNS = 'code, url, campaign, clicks, created_at AS createdAt';

export function randomCode(): string {
  return Array.from({ length: CODE_LENGTH }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
}

export function createStore(path: string, generate = randomCode) {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS links (
      code TEXT PRIMARY KEY,
      url TEXT NOT NULL,
      campaign TEXT NOT NULL DEFAULT '',
      clicks INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
  `);
  const insert = db.prepare(
    'INSERT INTO links (code, url, campaign, created_at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING',
  );
  const select = db.prepare(`SELECT ${COLUMNS} FROM links WHERE code = ?`);
  const selectAll = db.prepare(`SELECT ${COLUMNS} FROM links ORDER BY rowid DESC LIMIT 100`);
  // Counting and lookup are one statement, so concurrent clicks are never lost.
  const click = db.prepare('UPDATE links SET clicks = clicks + 1 WHERE code = ? RETURNING url');

  return {
    create(url: string, campaign: string): Link {
      for (let attempt = 0; attempt < 5; attempt++) {
        const code = generate();
        const createdAt = new Date().toISOString();
        if (insert.run(code, url, campaign, createdAt).changes) {
          return { code, url, campaign, clicks: 0, createdAt };
        }
      }
      throw new Error('No free short code found');
    },
    get: (code: string) => select.get(code) as Link | undefined,
    list: () => selectAll.all() as Link[],
    visit: (code: string) => (click.get(code) as { url: string } | undefined)?.url,
    close: () => db.close(),
  };
}

export type Store = ReturnType<typeof createStore>;
