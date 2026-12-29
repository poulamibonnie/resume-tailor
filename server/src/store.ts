import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Account, Application, Profile } from './types.ts';

type Table = 'profiles' | 'applications';

/** One JSON record per profile or application. A store only sees the records of its own user. */
export class Store {
  private db: DatabaseSync;
  readonly userId: string;

  constructor(source: string | DatabaseSync, userId = 'me') {
    this.userId = userId;
    if (typeof source !== 'string') {
      this.db = source;
      return;
    }
    if (source !== ':memory:') mkdirSync(dirname(source), { recursive: true });
    this.db = new DatabaseSync(source);
    this.db.exec(`
      PRAGMA busy_timeout = 3000;
      PRAGMA journal_mode = WAL;
      PRAGMA secure_delete = ON;
      CREATE TABLE IF NOT EXISTS profiles (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at TEXT NOT NULL, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS applications (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at TEXT NOT NULL, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS ai_calls (
        user_id TEXT NOT NULL, created_at TEXT NOT NULL, stage TEXT NOT NULL, model TEXT NOT NULL, prompt_version TEXT NOT NULL,
        input_tokens INTEGER NOT NULL, output_tokens INTEGER NOT NULL, cost_usd REAL NOT NULL, ms INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS google_accounts (google_id TEXT PRIMARY KEY, user_id TEXT NOT NULL UNIQUE);
    `);
  }

  /** The same database, seen as another user. */
  forUser(userId: string) { return new Store(this.db, userId); }
  /** Everyone who has saved data. */
  userIds(): string[] {
    return this.db.prepare('SELECT user_id FROM profiles UNION SELECT user_id FROM applications').all().map(r => r.user_id as string);
  }

  // ---------- Accounts ----------

  /** Returns null if the email is taken. An empty hash means the account has no password. The first account gets the data saved before accounts existed, which belongs to 'me'. */
  addUser(email: string, passwordHash: string): { id: string; email: string } | null {
    if (this.userByEmail(email)) return null;
    const id = this.db.prepare('SELECT 1 FROM users LIMIT 1').get() ? randomUUID() : 'me';
    this.db.prepare('INSERT INTO users VALUES (?, ?, ?, ?)').run(id, email, passwordHash, new Date().toISOString());
    return { id, email };
  }
  userByEmail(email: string): { id: string; email: string; passwordHash: string } | null {
    const row = this.db.prepare('SELECT id, email, password_hash FROM users WHERE email = ?').get(email);
    return row ? { id: row.id as string, email: row.email as string, passwordHash: row.password_hash as string } : null;
  }
  account(): Account | null {
    const row = this.db.prepare('SELECT email, EXISTS (SELECT 1 FROM google_accounts WHERE user_id = users.id) AS google FROM users WHERE id = ?').get(this.userId);
    return row ? { email: row.email as string, google: !!row.google } : null;
  }
  userByGoogle(googleId: string): { id: string; email: string } | null {
    const row = this.db.prepare('SELECT id, email FROM users JOIN google_accounts ON user_id = id WHERE google_id = ?').get(googleId);
    return row ? { id: row.id as string, email: row.email as string } : null;
  }
  /** Returns false if either side is already connected. */
  linkGoogle(googleId: string, userId: string): boolean {
    return this.db.prepare('INSERT OR IGNORE INTO google_accounts VALUES (?, ?)').run(googleId, userId).changes === 1;
  }
  setPassword(email: string, passwordHash: string): boolean {
    const user = this.userByEmail(email);
    if (!user) return false;
    this.db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(passwordHash, user.id);
    this.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
    this.db.prepare('DELETE FROM google_accounts WHERE user_id = ?').run(user.id);
    return true;
  }
  addSession(tokenHash: string, userId: string, expiresAt: string) {
    this.db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(new Date().toISOString());
    this.db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(tokenHash, userId, expiresAt);
  }
  sessionUser(tokenHash: string): string | null {
    const row = this.db.prepare('SELECT user_id FROM sessions WHERE token_hash = ? AND expires_at > ?').get(tokenHash, new Date().toISOString());
    return row ? (row.user_id as string) : null;
  }
  deleteSession(tokenHash: string) { this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash); }

  // ---------- Records ----------

  private insert(table: Table, item: { id: string }) {
    this.db.prepare(`INSERT INTO ${table} VALUES (?, ?, ?, ?)`).run(item.id, this.userId, new Date().toISOString(), JSON.stringify(item));
  }
  /** Updates only. A record deleted while the AI was working is never brought back. */
  private update(table: Table, item: { id: string }) {
    this.db.prepare(`UPDATE ${table} SET data = ? WHERE id = ? AND user_id = ?`).run(JSON.stringify(item), item.id, this.userId);
  }
  private get<T>(table: Table, id: string): T | null {
    const row = this.db.prepare(`SELECT data FROM ${table} WHERE id = ? AND user_id = ?`).get(id, this.userId);
    return row ? JSON.parse(row.data as string) : null;
  }

  profile(): Profile | null {
    const row = this.db.prepare('SELECT data FROM profiles WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1').get(this.userId);
    return row ? JSON.parse(row.data as string) : null;
  }
  profileById(id: string) { return this.get<Profile>('profiles', id); }
  /** A person has one master profile, so a new one replaces the old. */
  replaceProfile(p: Profile) {
    this.db.prepare('DELETE FROM profiles WHERE user_id = ?').run(this.userId);
    this.insert('profiles', p);
  }
  updateProfile(p: Profile) { this.update('profiles', p); }

  application(id: string) { return this.get<Application>('applications', id); }
  applications(): Application[] {
    return this.db.prepare('SELECT data FROM applications WHERE user_id = ? ORDER BY created_at DESC, rowid DESC').all(this.userId)
      .map(r => JSON.parse(r.data as string));
  }
  addApplication(a: Application) { this.insert('applications', a); }
  updateApplication(a: Application) { this.update('applications', a); }
  deleteApplication(id: string) {
    this.db.prepare('DELETE FROM applications WHERE id = ? AND user_id = ?').run(id, this.userId);
  }

  deleteEverything() {
    this.db.prepare('DELETE FROM profiles WHERE user_id = ?').run(this.userId);
    this.db.prepare('DELETE FROM applications WHERE user_id = ?').run(this.userId);
    this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  }

  logCall(c: { stage: string; model: string; promptVersion: string; input: number; output: number; cost: number; ms: number }) {
    this.db.prepare('INSERT INTO ai_calls VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(this.userId, new Date().toISOString(), c.stage, c.model, c.promptVersion, c.input, c.output, c.cost, c.ms);
  }
  /** Counts every user, because they all share one AI bill. */
  spentThisMonth(): number {
    const row = this.db.prepare('SELECT COALESCE(SUM(cost_usd), 0) AS total FROM ai_calls WHERE created_at LIKE ?')
      .get(`${new Date().toISOString().slice(0, 7)}%`);
    return Number(row!.total);
  }
  close() { this.db.close(); }
}
