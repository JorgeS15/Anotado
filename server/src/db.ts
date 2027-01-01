import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { SESSION_MAX_AGE, type SessionRecord, type SessionStore } from './auth.ts';
import type { PasskeyRecord, PasskeyStore } from './passkeys.ts';
import { conflictTitle, repairTitle, type Note } from './notes.ts';

interface NoteRow {
  id: string;
  type: string;
  title: string;
  content: string;
  items: string;
  color: string;
  pinned: number;
  archived: number;
  deleted_at: number | null;
  created_at: number;
  updated_at: number;
  details: string | null;
  reminder_at: number | null;
}

export interface NoteVersion {
  id: number;
  note_id: string;
  saved_at: number;
  note: Note;
}

export interface UpsertOptions {
  /** The server `updated_at` the client based its edit on, if known. */
  base?: number;
  operation?: string;
  origin?: string;
  choice?: { revision: number; local: boolean };
  /** Which device made the edit. */
  client?: string;
  /** Always snapshot the previous version, ignoring the throttle. */
  forceVersion?: boolean;
}

export interface UpsertResult {
  note: Note;
  applied: boolean;
  /** A copy of the losing side, when two devices edited the same note concurrently. */
  conflict?: Note;
  metadataConflict?: boolean;
}

const REMINDER_GRACE = 24 * 60 * 60 * 1000;
/** Snapshot the previous content at most this often while a note is being edited. */
const VERSION_INTERVAL = 10 * 60 * 1000;
const MAX_VERSIONS = 50;

function fromRow(row: NoteRow): Note {
  return {
    id: row.id,
    type: row.type as Note['type'],
    title: repairTitle(row.title) as string,
    content: row.content,
    items: JSON.parse(row.items),
    color: row.color as Note['color'],
    pinned: row.pinned === 1,
    archived: row.archived === 1,
    deleted_at: row.deleted_at,
    created_at: row.created_at,
    updated_at: row.updated_at,
    ...(row.details && { details: JSON.parse(row.details) }),
    reminder_at: row.reminder_at ?? null,
  };
}

export interface StoredSubscription {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export function sameContent(a: Note, b: Note): boolean {
  return (
    a.type === b.type &&
    a.title === b.title &&
    a.content === b.content &&
    JSON.stringify(a.details) === JSON.stringify(b.details) &&
    JSON.stringify(a.items) === JSON.stringify(b.items)
  );
}

const metadataKeys = ['pinned', 'archived', 'color', 'deleted_at', 'reminder_at'] as const;
function revisionState(n: Note) {
  const digest = createHash('sha256').update(JSON.stringify([n.title, n.type, n.content, n.items, n.details])).digest('hex');
  return { digest, pinned: n.pinned, archived: n.archived, color: n.color,
    deleted_at: n.deleted_at, reminder_at: n.reminder_at ?? null };
}

export class Store implements SessionStore, PasskeyStore {
  private db: DatabaseSync;

  constructor(file: string) {
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      CREATE TABLE IF NOT EXISTS notes (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL DEFAULT 'text',
        title TEXT NOT NULL DEFAULT '',
        content TEXT NOT NULL DEFAULT '',
        items TEXT NOT NULL DEFAULT '[]',
        color TEXT NOT NULL DEFAULT 'yellow',
        pinned INTEGER NOT NULL DEFAULT 0,
        archived INTEGER NOT NULL DEFAULT 0,
        deleted_at INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS note_bases (
        id TEXT, revision INTEGER, state TEXT NOT NULL, PRIMARY KEY(id,revision));
      CREATE TABLE IF NOT EXISTS note_origins (
        id TEXT PRIMARY KEY, origin TEXT NOT NULL, revision INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS write_receipts (
        id TEXT, client TEXT, operation TEXT, conflict INTEGER DEFAULT 0, PRIMARY KEY(id,client,operation));
      CREATE TABLE IF NOT EXISTS push_jobs (
        id TEXT, at INTEGER, endpoint TEXT, attempt INTEGER, next_at INTEGER, PRIMARY KEY(id,endpoint));
      CREATE INDEX IF NOT EXISTS push_due ON push_jobs(next_at);
      CREATE TABLE IF NOT EXISTS removed_notes (id TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS note_versions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        note_id TEXT NOT NULL,
        saved_at INTEGER NOT NULL,
        data TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS note_versions_note ON note_versions (note_id, saved_at);
    `);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS attachments (id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS changes (seq INTEGER PRIMARY KEY AUTOINCREMENT, generation TEXT UNIQUE, id TEXT);
    `);
    if (!this.getMeta('notes-generation')) this.setMeta('notes-generation', randomUUID());
    const columns = this.db.prepare('PRAGMA table_info(notes)').all() as { name: string }[];
    if (!columns.some((c) => c.name === 'details')) this.db.exec('ALTER TABLE notes ADD COLUMN details TEXT');
    if (!columns.some((c) => c.name === 'last_client')) {
      this.db.exec('ALTER TABLE notes ADD COLUMN last_client TEXT');
    }
    if (!columns.some((c) => c.name === 'reminder_at')) {
      // reminded_at: the reminder_at a notification was last sent for.
      this.db.exec('ALTER TABLE notes ADD COLUMN reminder_at INTEGER; ALTER TABLE notes ADD COLUMN reminded_at INTEGER;');
    }
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        created_at INTEGER NOT NULL,
        last_seen INTEGER NOT NULL,
        cookie_at INTEGER NOT NULL,
        user_agent TEXT NOT NULL DEFAULT ''
      );
      CREATE TABLE IF NOT EXISTS passkeys (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        public_key TEXT NOT NULL,
        alg INTEGER NOT NULL,
        sign_count INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        last_used INTEGER
      );
      CREATE TABLE IF NOT EXISTS push_subscriptions (
        endpoint TEXT PRIMARY KEY,
        p256dh TEXT NOT NULL,
        auth TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
    `);
    this.transaction(() => {
      // Old endpoints have no owner. Authenticated browsers refresh their subscription on startup.
      if (!this.db.prepare("PRAGMA table_info(push_subscriptions)").all().some(c => c.name === 'session_id')) {
        this.db.exec(`ALTER TABLE push_subscriptions ADD COLUMN session_id TEXT;
          DELETE FROM push_jobs;
          DELETE FROM push_subscriptions;`);
      }
      this.db.exec(`CREATE TRIGGER IF NOT EXISTS revoke_push AFTER DELETE ON sessions BEGIN
        DELETE FROM push_jobs WHERE endpoint IN (SELECT endpoint FROM push_subscriptions WHERE session_id=OLD.id);
        DELETE FROM push_subscriptions WHERE session_id=OLD.id;
      END;`);
      if (!this.getMeta('attachment-schema')) {
        // Keep migration bounded by one note, without creating history or changing timestamps.
        for (const table of ['notes', 'note_versions']) {
          const field = table === 'notes' ? 'details' : 'data';
          const ids = this.db.prepare(`SELECT id FROM ${table} WHERE ${field} LIKE '%"data":%'`).all();
          const query = this.db.prepare(`SELECT ${field} AS payload FROM ${table} WHERE id=?`);
          const update = this.db.prepare(`UPDATE ${table} SET ${field}=? WHERE id=?`);
          for (const { id } of ids) {
            const value = JSON.parse(query.get(id)!.payload as string);
            const packed = this.pack(table === 'notes' ? { details: value } as Note : value);
            update.run(JSON.stringify(table === 'notes' ? packed.details : packed), id);
          }
        }
        this.setMeta('attachment-schema', '1');
      }
      for (const op of ['INSERT', 'UPDATE', 'DELETE']) {
        this.db.exec(`DROP TRIGGER IF EXISTS generation_${op};
          CREATE TRIGGER generation_${op} AFTER ${op} ON notes BEGIN
            INSERT INTO meta(key,value) VALUES ('notes-generation',hex(randomblob(16)))
              ON CONFLICT(key) DO UPDATE SET value=excluded.value;
            INSERT INTO changes(generation,id) SELECT value,${op === 'DELETE' ? 'OLD' : 'NEW'}.id
              FROM meta WHERE key='notes-generation';
            DELETE FROM changes WHERE seq <= last_insert_rowid()-4096;
          END`);
      }
      this.db.prepare("INSERT OR IGNORE INTO changes(generation) SELECT value FROM meta WHERE key='notes-generation'").run();
    });
  }

  private pack(note: Note) {
    if (!note.details?.files.length) return note;
    const files = note.details.files.map(({ name, type, data }) => {
      const blob = createHash('sha256').update(data, 'base64').digest('hex');
      this.db.prepare('INSERT OR IGNORE INTO attachments VALUES (?,?)').run(blob, data);
      return { name, type, blob };
    });
    return { ...note, details: { ...note.details, files } };
  }

  attachment(id: string) {
    return this.db.prepare('SELECT data FROM attachments WHERE id=?').get(id)?.data as string | undefined;
  }

  private expand(note: Note) {
    for (const file of note.details?.files ?? []) {
      if ('blob' in file) {
        const data = this.attachment(String(file.blob));
        if (!data) throw new Error('Missing attachment');
        delete file.blob;
        file.data = data;
      }
    }
    return note;
  }

  collectAttachments() {
    this.db.exec(`DELETE FROM attachments WHERE id NOT IN (
      SELECT files.value ->> 'blob' FROM notes, json_each(notes.details,'$.files') files
      UNION SELECT files.value ->> 'blob' FROM note_versions, json_each(note_versions.data,'$.details.files') files
    )`);
  }

  syncSince(generation?: string) {
    const cursor = generation && this.db.prepare('SELECT seq FROM changes WHERE generation=?').get(generation);
    if (!cursor) return { notes: this.all(false) };
    const ids = this.db.prepare('SELECT DISTINCT id FROM changes WHERE seq>? AND id IS NOT NULL').all(cursor.seq);
    const notes: Note[] = [];
    const removed: string[] = [];
    for (const { id } of ids) {
      const note = this.get(id as string, false);
      if (note) notes.push(note);
      else removed.push(id as string);
    }
    return { notes, removed };
  }

  *backupNotes(): Generator<Note> {
    const rows = this.db.prepare('SELECT * FROM notes ORDER BY updated_at DESC').iterate();
    for (const row of rows) yield this.expand(fromRow(row as unknown as NoteRow));
  }

  all(inline = true): Note[] {
    const rows = this.db.prepare('SELECT * FROM notes ORDER BY updated_at DESC').all() as unknown as NoteRow[];
    return rows.map(row => inline ? this.expand(fromRow(row)) : fromRow(row));
  }

  get(id: string, inline = true): Note | undefined {
    const row = this.db.prepare('SELECT * FROM notes WHERE id = ?').get(id) as unknown as NoteRow | undefined;
    if (row) return inline ? this.expand(fromRow(row)) : fromRow(row);
  }

  private lastClient(id: string): string | null {
    const row = this.db.prepare('SELECT last_client FROM notes WHERE id = ?').get(id) as
      | { last_client: string | null }
      | undefined;
    return row?.last_client ?? null;
  }

  private write(note: Note, client: string | null) {
    this.db
      .prepare(
        `INSERT INTO notes (id, type, title, content, items, color, pinned, archived, deleted_at, created_at, updated_at, last_client, reminder_at, details)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           type = excluded.type, title = excluded.title, content = excluded.content, items = excluded.items,
           color = excluded.color, pinned = excluded.pinned, archived = excluded.archived,
           deleted_at = excluded.deleted_at, created_at = excluded.created_at, updated_at = excluded.updated_at,
           last_client = excluded.last_client, reminder_at = excluded.reminder_at, details = excluded.details`,
      )
      .run(
        note.id,
        note.type,
        note.title,
        note.content,
        JSON.stringify(note.items),
        note.color,
        note.pinned ? 1 : 0,
        note.archived ? 1 : 0,
        note.deleted_at,
        note.created_at,
        note.updated_at,
        client,
        note.reminder_at ?? null,
        note.details ? JSON.stringify(this.pack(note).details) : null,
      );
  }

  /**
   * Last-write-wins upsert with conflict detection: when the stored note was
   * changed by another device after the version this edit was based on, and
   * the contents differ, the losing side is kept as a separate "(conflito)" note.
   */
  upsert(note: Note, options: UpsertOptions = {}, now = Date.now()): UpsertResult {
    const client = options.client ?? null;
    return this.transaction(() => {
      const existing = this.get(note.id);
      if (client && options.operation) {
        const receipt = this.db.prepare('INSERT OR IGNORE INTO write_receipts(id,client,operation) VALUES (?,?,?)')
          .run(note.id, client, options.operation);
        if (!receipt.changes && existing) return { note: existing, applied: false };
        // A disconnected device may retry any accepted edit. Keep its receipt
        // (never the note contents) until permanent deletion, just like conflicts.
      }
      if (!existing) {
        this.db.prepare('DELETE FROM removed_notes WHERE id = ?').run(note.id);
        this.write(note, client);
        if (options.origin) {
          this.db.prepare('INSERT OR REPLACE INTO note_origins VALUES (?,?,?)')
            .run(note.id, options.origin, note.updated_at);
        }
        return { note, applied: true };
      }

      // A second edit may be staged before the creation reply. Only the matching
      // creation token proves which revision it descends from. Zero means unknown.
      if (options.operation && options.base === undefined) {
        const created = this.db.prepare('SELECT revision FROM note_origins WHERE id=? AND origin=?')
          .get(note.id, options.origin ?? null);
        options = { ...options, base: created ? Number(created.revision) : 0 };
      }
      const incoming = { ...note, created_at: Math.min(existing.created_at, note.created_at) };
      const before = revisionState(existing);
      let independent = false;
      if (options.base !== undefined && existing.updated_at > options.base) {
        const row = this.db.prepare('SELECT state FROM note_bases WHERE id=? AND revision=?')
          .get(note.id, options.base);
        const base: typeof before | undefined = row && JSON.parse(String(row.state));
        for (const key of metadataKeys) {
          const value = incoming[key] ?? null;
          if (value === before[key]) continue;
          if (base && value === base[key]) Object.assign(incoming, { [key]: before[key] });
          else if (!base || before[key] !== base[key]) {
            if (!base || key === 'deleted_at' || key === 'reminder_at') {
              if (options.choice?.revision === existing.updated_at) {
                if (!options.choice.local) Object.assign(incoming, { [key]: before[key] });
                continue;
              }
              this.db.prepare('DELETE FROM write_receipts WHERE id=? AND client=? AND operation=?')
                .run(note.id, client, options.operation ?? null);
              return { note: existing, applied: false, metadataConflict: true };
            }
            if (incoming.updated_at < existing.updated_at) Object.assign(incoming, { [key]: before[key] });
          }
        }
        // Only one side touched the body: keep it independently of clock order.
        if (base && revisionState(note).digest === base.digest) {
          const { type, title, content, items, details } = existing;
          Object.assign(incoming, { type, title, content, items, details });
          if (metadataKeys.every(k => (incoming[k] ?? null) === before[k])) return { note: existing, applied: false };
          independent = true;
        } else if (base && before.digest === base.digest) independent = true;
        if (independent) incoming.updated_at = Math.max(existing.updated_at, incoming.updated_at);
      }
      const concurrent = !independent &&
        options.base !== undefined &&
        existing.updated_at > options.base &&
        (options.base === 0 || this.lastClient(note.id) !== client) &&
        !sameContent(existing, incoming);

      const applied = incoming.updated_at >= existing.updated_at;
      let conflict: Note | undefined;
      if (concurrent) {
        const loser = applied ? existing : incoming;
        conflict = {
          ...loser,
          id: randomUUID(),
          title: conflictTitle(loser.title),
          reminder_at: null,
          pinned: false,
          archived: false,
          deleted_at: null,
          created_at: now,
          updated_at: now,
        };
        this.write(conflict, 'conflict');
        if (client && options.operation) {
          this.db.prepare('UPDATE write_receipts SET conflict=1 WHERE id=? AND client=? AND operation=?')
            .run(note.id, client, options.operation);
        }
      }
      if (!applied) {
        // A losing body can still carry independent metadata changes.
        if (options.base === undefined || options.base >= existing.updated_at ||
            metadataKeys.every(k => (incoming[k] ?? null) === before[k])) {
          return { note: existing, applied: false, conflict };
        }
        const { type, title, content, items, details, updated_at } = existing;
        Object.assign(incoming, { type, title, content, items, details, updated_at });
      }

      // Restoring and trashing in the same millisecond must invalidate a pending delete.
      if (incoming.updated_at === existing.updated_at && (incoming.deleted_at !== existing.deleted_at ||
          incoming.reminder_at !== existing.reminder_at || incoming.color !== existing.color ||
          incoming.archived !== existing.archived || incoming.pinned !== existing.pinned ||
          !sameContent(existing, incoming))) incoming.updated_at++;
      const removedFile = existing.details?.files.some(old =>
        !incoming.details?.files.some(file => file.name === old.name && file.data === old.data));
      if (!sameContent(existing, incoming)) this.saveVersion(existing, now, options.forceVersion || removedFile);
      if (incoming.updated_at !== existing.updated_at) {
        this.db.prepare('INSERT OR REPLACE INTO note_bases VALUES (?,?,?)')
          .run(note.id, existing.updated_at, JSON.stringify(before));
        this.db.prepare(`DELETE FROM note_bases WHERE id=? AND revision <= (
          SELECT revision FROM note_bases WHERE id=? ORDER BY revision DESC LIMIT 1 OFFSET 64
        )`).run(note.id, note.id);
        this.db.prepare('DELETE FROM push_jobs WHERE id=?').run(note.id);
      }
      // A metadata-only merge does not make this client the author of the remote body.
      this.write(incoming, sameContent(existing, incoming) ? this.lastClient(note.id) : client);
      return { note: incoming, applied: true, conflict };
    });
  }

  wasRemoved(id: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM removed_notes WHERE id = ?').get(id);
  }

  delete(id: string): boolean {
    return this.transaction(() => {
      this.db.prepare('INSERT OR IGNORE INTO removed_notes(id) VALUES (?)').run(id);
      this.db.prepare('DELETE FROM note_bases WHERE id=?').run(id);
      this.db.prepare('DELETE FROM note_origins WHERE id=?').run(id);
      this.db.prepare('DELETE FROM write_receipts WHERE id=?').run(id);
      this.db.prepare('DELETE FROM push_jobs WHERE id=?').run(id);
      this.db.prepare('DELETE FROM note_versions WHERE note_id = ?').run(id);
      return this.db.prepare('DELETE FROM notes WHERE id = ?').run(id).changes > 0;
    });
  }

  /** Permanently removes notes that have been in the trash since before `before`. */
  purgeTrash(before: number): string[] {
    return this.transaction(() => {
      const rows = this.db.prepare('SELECT id FROM notes WHERE deleted_at IS NOT NULL AND deleted_at < ?')
        .all(before) as unknown as { id: string }[];
      for (const { id } of rows) this.delete(id);
      return rows.map(row => row.id);
    });
  }

  // --- Reminders -------------------------------------------------------------

  /** Notes whose reminder is due and was not sent yet (not in the trash). */
  dueReminders(now: number): Note[] {
    this.expireSessions(now);
    const rows = this.db
      .prepare(
        `SELECT * FROM notes WHERE reminder_at BETWEEN ? AND ? AND deleted_at IS NULL
           AND (reminded_at IS NULL OR reminded_at <> reminder_at)`,
      )
      .all(now - REMINDER_GRACE, now) as unknown as NoteRow[];
    return rows.map(fromRow);
  }

  markReminded(id: string, reminderAt: number) {
    this.db.prepare('UPDATE notes SET reminded_at = ? WHERE id = ?').run(reminderAt, id);
  }

  queueReminder(id: string, at: number, now: number, push: boolean) {
    this.transaction(() => {
      this.markReminded(id, at);
      if (push) this.db.prepare(`INSERT OR IGNORE INTO push_jobs
        SELECT ?, ?, endpoint, 0, ? FROM push_subscriptions`).run(id, at, now);
    });
  }

  duePush(now: number) {
    this.expireSessions(now);
    this.db.prepare('DELETE FROM push_jobs WHERE at < ?').run(now - REMINDER_GRACE);
    return this.db.prepare(`SELECT j.*, s.p256dh, s.auth FROM push_jobs j
      JOIN push_subscriptions s USING(endpoint) WHERE j.next_at <= ?`).all(now) as unknown as
      { id: string; at: number; endpoint: string; attempt: number; p256dh: string; auth: string }[];
  }

  claimPush(id: string, at: number, endpoint: string, attempt: number, now: number) {
    const next = now + Math.min(3600000, 60000 * 2 ** attempt);
    return this.db.prepare(`UPDATE push_jobs SET attempt=attempt+1, next_at=?
      WHERE id=? AND at=? AND endpoint=? AND attempt=? AND next_at<=?`)
      .run(next, id, at, endpoint, attempt, now).changes > 0;
  }

  finishPush(id: string, at: number, endpoint: string) {
    this.db.prepare('DELETE FROM push_jobs WHERE id=? AND at=? AND endpoint=?').run(id, at, endpoint);
  }

  private expireSessions(now: number) {
    // Deleting the session also revokes its endpoints and outstanding retries.
    this.db.prepare('DELETE FROM sessions WHERE last_seen < ?').run(now - SESSION_MAX_AGE * 1000);
  }

  subscriptions(now = Date.now()): StoredSubscription[] {
    this.expireSessions(now);
    const rows = this.db.prepare('SELECT endpoint, p256dh, auth FROM push_subscriptions').all() as unknown as {
      endpoint: string;
      p256dh: string;
      auth: string;
    }[];
    return rows.map((r) => ({ endpoint: r.endpoint, keys: { p256dh: r.p256dh, auth: r.auth } }));
  }

  addSubscription(sub: StoredSubscription, sessionId: string | null = null, now = Date.now()) {
    this.db
      .prepare(
        `INSERT INTO push_subscriptions (endpoint, p256dh, auth, created_at, session_id) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth,
           session_id = excluded.session_id`,
      )
      .run(sub.endpoint, sub.keys.p256dh, sub.keys.auth, now, sessionId);
  }

  removeSubscription(endpoint: string) {
    this.db.prepare('DELETE FROM push_jobs WHERE endpoint = ?').run(endpoint);
    this.db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(endpoint);
  }

  // --- Sessions --------------------------------------------------------------

  insertSession(session: SessionRecord) {
    this.db
      .prepare('INSERT INTO sessions (id, created_at, last_seen, cookie_at, user_agent) VALUES (?, ?, ?, ?, ?)')
      .run(session.id, session.created_at, session.last_seen, session.cookie_at, session.user_agent);
  }

  getSession(id: string): SessionRecord | undefined {
    return this.db.prepare('SELECT * FROM sessions WHERE id = ?').get(id) as unknown as SessionRecord | undefined;
  }

  touchSession(id: string, fields: Partial<Pick<SessionRecord, 'last_seen' | 'cookie_at'>>) {
    if (fields.last_seen !== undefined) this.db.prepare('UPDATE sessions SET last_seen = ? WHERE id = ?').run(fields.last_seen, id);
    if (fields.cookie_at !== undefined) this.db.prepare('UPDATE sessions SET cookie_at = ? WHERE id = ?').run(fields.cookie_at, id);
  }

  deleteSession(id: string): boolean {
    return this.db.prepare('DELETE FROM sessions WHERE id = ?').run(id).changes > 0;
  }

  deleteSessionsExcept(id: string | null): number {
    return Number(this.db.prepare('DELETE FROM sessions WHERE id IS NOT ?').run(id).changes);
  }

  listSessions(): SessionRecord[] {
    return this.db.prepare('SELECT * FROM sessions ORDER BY last_seen DESC').all() as unknown as SessionRecord[];
  }

  // --- Passkeys --------------------------------------------------------------

  insertPasskey(p: PasskeyRecord) {
    this.db
      .prepare('INSERT INTO passkeys (id, name, public_key, alg, sign_count, created_at, last_used) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(p.id, p.name, p.public_key, p.alg, p.sign_count, p.created_at, p.last_used);
  }

  getPasskey(id: string): PasskeyRecord | undefined {
    return this.db.prepare('SELECT * FROM passkeys WHERE id = ?').get(id) as unknown as PasskeyRecord | undefined;
  }

  listPasskeys(): PasskeyRecord[] {
    return this.db.prepare('SELECT * FROM passkeys ORDER BY created_at').all() as unknown as PasskeyRecord[];
  }

  updatePasskeyUse(id: string, signCount: number, at: number) {
    this.db.prepare('UPDATE passkeys SET sign_count = ?, last_used = ? WHERE id = ?').run(signCount, at, id);
  }

  deletePasskey(id: string): boolean {
    return this.db.prepare('DELETE FROM passkeys WHERE id = ?').run(id).changes > 0;
  }

  // --- History ---------------------------------------------------------------

  private saveVersion(note: Note, now: number, force = false) {
    const last = this.db
      .prepare('SELECT saved_at FROM note_versions WHERE note_id = ? ORDER BY saved_at DESC, id DESC LIMIT 1')
      .get(note.id) as { saved_at: number } | undefined;
    if (!force && last && now - last.saved_at < VERSION_INTERVAL) return;
    this.db
      .prepare('INSERT INTO note_versions (note_id, saved_at, data) VALUES (?, ?, ?)')
      .run(note.id, now, JSON.stringify(this.pack(note)));
    this.db
      .prepare(
        `DELETE FROM note_versions WHERE note_id = ? AND id NOT IN
           (SELECT id FROM note_versions WHERE note_id = ? ORDER BY saved_at DESC, id DESC LIMIT ?)`,
      )
      .run(note.id, note.id, MAX_VERSIONS);
  }

  versionIds(noteId: string) {
    return this.db.prepare('SELECT id FROM note_versions WHERE note_id = ? ORDER BY id DESC')
      .all(noteId).map(row => Number(row.id));
  }

  versions(noteId: string, before = Number.MAX_SAFE_INTEGER, limit = MAX_VERSIONS, inline = true): NoteVersion[] {
    const rows = this.db
      .prepare('SELECT id, note_id, saved_at, data FROM note_versions WHERE note_id = ? AND id < ? ORDER BY id DESC LIMIT ?')
      .all(noteId, before, limit) as unknown as { id: number; note_id: string; saved_at: number; data: string }[];
    return rows.map(({ data, ...row }) => {
      const note = JSON.parse(data, (key, value) => key === 'title' ? repairTitle(value) : value);
      return { ...row, note: inline ? this.expand(note) : note };
    });
  }

  version(noteId: string, versionId: number): NoteVersion | undefined {
    return this.versions(noteId, versionId + 1, 1).find((v) => v.id === versionId);
  }

  // --- Meta ------------------------------------------------------------------

  getMeta(key: string): string | undefined {
    const row = this.db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined;
    return row?.value;
  }

  deleteMeta(key: string): void {
    this.db.prepare('DELETE FROM meta WHERE key = ?').run(key);
  }

  setMeta(key: string, value: string): void {
    this.db
      .prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, value);
  }

  private depth = 0;

  transaction<T>(fn: () => T): T {
    // Nested calls join the outer transaction.
    if (this.depth > 0) return fn();
    this.depth++;
    this.db.exec('BEGIN');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    } finally {
      this.depth--;
    }
  }

  close() {
    this.db.close();
  }
}
