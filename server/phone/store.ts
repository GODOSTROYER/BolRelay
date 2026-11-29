import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { PhoneSession } from '../../src/phone/types.ts';

const digest = (key: string) => createHash('sha256').update(key).digest();

/** One SQLite file, one server process. No caller numbers or provider credentials are stored. */
export class PhoneStore {
  private readonly db: DatabaseSync;

  constructor(path = process.env.BOLRELAY_PHONE_DB_PATH ?? '.bolrelay/phone.sqlite') {
    if (path !== ':memory:') mkdirSync(dirname(resolve(path)), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS phone_sessions (
        id TEXT PRIMARY KEY,
        key_hash TEXT NOT NULL,
        created_at TEXT NOT NULL,
        payload TEXT NOT NULL
      );`);
    // This testing channel deliberately retains records for only one day.
    this.db
      .prepare('DELETE FROM phone_sessions WHERE created_at < ?')
      .run(new Date(Date.now() - 86_400_000).toISOString());
    // WebSockets/call capabilities cannot survive a process restart. Preserve the
    // evidence, but never leave the dashboard claiming a connection still exists.
    for (const row of this.db.prepare('SELECT id, payload FROM phone_sessions').all() as {
      id: string;
      payload: string;
    }[]) {
      const session = JSON.parse(row.payload) as PhoneSession;
      if (session.mode === 'live' && ['calling', 'connected'].includes(session.status)) {
        session.status = 'failed';
        session.version++;
        session.lastError =
          'The server restarted during this call. Check the Vobiz call log before retrying. Regenerate any incoming-call Answer URL.';
        session.updatedAt = new Date().toISOString();
        this.db
          .prepare('UPDATE phone_sessions SET payload = ? WHERE id = ?')
          .run(JSON.stringify(session), row.id);
      }
    }
  }

  create(session: PhoneSession): string {
    this.db
      .prepare('DELETE FROM phone_sessions WHERE created_at < ?')
      .run(new Date(Date.now() - 86_400_000).toISOString());
    const count = this.db.prepare('SELECT COUNT(*) AS n FROM phone_sessions').get() as {
      n: number;
    };
    if (count.n >= 50)
      throw new Error('The phone test workspace is full. Remove a finished session first.');
    const key = randomBytes(32).toString('base64url');
    this.db
      .prepare('INSERT INTO phone_sessions (id, key_hash, created_at, payload) VALUES (?, ?, ?, ?)')
      .run(session.id, digest(key).toString('hex'), session.createdAt, JSON.stringify(session));
    return key;
  }

  authorized(id: string, key: string | undefined): boolean {
    if (!key || key.length > 200) return false;
    const row = this.db
      .prepare('SELECT key_hash FROM phone_sessions WHERE id = ? AND created_at >= ?')
      .get(id, new Date(Date.now() - 86_400_000).toISOString()) as { key_hash: string } | undefined;
    return !!row && timingSafeEqual(Buffer.from(row.key_hash, 'hex'), digest(key));
  }

  get(id: string): PhoneSession | undefined {
    const row = this.db
      .prepare('SELECT payload FROM phone_sessions WHERE id = ? AND created_at >= ?')
      .get(id, new Date(Date.now() - 86_400_000).toISOString()) as { payload: string } | undefined;
    return row ? (JSON.parse(row.payload) as PhoneSession) : undefined;
  }

  save(session: PhoneSession): void {
    const result = this.db
      .prepare('UPDATE phone_sessions SET payload = ? WHERE id = ?')
      .run(JSON.stringify(session), session.id);
    if (!result.changes) throw new Error('Phone session no longer exists.');
  }

  delete(id: string): void {
    this.db.prepare('DELETE FROM phone_sessions WHERE id = ?').run(id);
  }

  close(): void {
    this.db.close();
  }
}
