import { account, apiUrl, scoped as localStorage, suffix, switchAccount } from './account';
import { emptyDetails } from './details';
import { disablePush } from './push';
import { t, tn } from './i18n';
import { PasskeyCancelled, loginWithPasskey } from './passkeys';
import { uid } from './util';
import { clear, get, update, type UseStore, keys, promisifyRequest, createStore, delMany, entries, set, setMany, values } from 'idb-keyval';
import { clientId, now, syncClock } from './clock';
import { COLOR_LABELS, type Color, type ColorNotePreview, type Note, type NoteVersion, type PasskeyInfo, type ServerStatus, type SessionInfo, type Settings, type UpdateInfo } from './types';

/**
 * Offline-first note store.
 *
 * Every change is applied to memory and IndexedDB first, then queued in an
 * outbox that is pushed to the server whenever it is reachable. The server
 * resolves conflicts with last-write-wins on `updated_at` (keeping a
 * "(conflito)" copy when two devices edited the same note at once), and
 * pushes changes from other devices back over Server-Sent Events.
 */

type OutboxEntry = ({ kind: 'put'; note: Note } | { kind: 'delete'; id: string; base?: number }) & {
  revision?: string;
  origin?: string;
  editor?: string;
  fork?: { id: string; source?: string; revision: string };
  choice?: Choice;
  alternative?: Partial<Note>;
  remaining?: Partial<Note>[];
  rejection?: { status: number; reason: string; revision?: number };
};

type Choice = { revision: number; local: boolean };
const editor = uid();
const draftPrefix = 'anotado:draft:' + account + ':';
const draftKey = draftPrefix + editor;

function activeAccount() {
  return !localStorage.getItem(SIGNED_OUT) && (window.localStorage.getItem('anotado:account') || 'admin') === account;
}

const fields = ['pinned', 'archived', 'deleted_at', 'reminder_at', 'color'] as const;
function sameBody(a: Note, b: Note) {
  const details = (n: Note) => n.details && { ...n.details,
    files: n.details.files.map(({ name, type, data }) => ({ name, type, data })) };
  return a.title === b.title && a.type === b.type && a.content === b.content &&
    JSON.stringify(a.items) === JSON.stringify(b.items) &&
    JSON.stringify(details(a)) === JSON.stringify(details(b));
}

// Merge edits based on the same local snapshot. Only fork divergent bodies.
function mergeTabs(entry: OutboxEntry & { kind: 'put' }, prior: Note, base?: Note) {
  const incoming = entry.note;
  if (base?.updated_at !== incoming.synced || incoming.synced !== prior.synced) base = undefined;
  for (const key of fields) {
    const current = incoming[key] ?? null;
    const previous = prior[key] ?? null;
    if (previous === current || (base && previous === (base[key] ?? null))) continue;
    if (base && current === (base[key] ?? null)) Object.assign(incoming, { [key]: previous });
    else {
      entry.alternative ??= {};
      Object.assign(entry.alternative, { [key]: previous });
    }
  }
  if (sameBody(prior, incoming) || (base && sameBody(prior, base))) return true;
  if (!base || !sameBody(incoming, base)) return false;
  const { title, type, content, items, details } = prior;
  Object.assign(incoming, { title, type, content, items, details });
  return true;
}

// An ordinary edit is never a decision about a previous conflict. Preserve
// unresolved alternatives in the journal even when the editor has not seen them.
function preserveChoices(entry: OutboxEntry, prior?: OutboxEntry) {
  if (entry.kind !== 'put' || prior?.kind !== 'put') return;
  if (prior.rejection?.status === 410) entry.rejection = prior.rejection;
  if (!prior.alternative) return;
  const choices = [prior.alternative, ...(prior.remaining ?? [])];
  if (entry.alternative) choices.push(entry.alternative);
  const changed: Partial<Note> = {};
  for (const key of fields) {
    if (choices.some(choice => key in choice) && prior.note[key] !== entry.note[key]) {
      Object.assign(changed, { [key]: prior.note[key] });
    }
  }
  if (Object.keys(changed).length) choices.push(changed);
  const distinct = new Map(choices.map(choice => [JSON.stringify(choice), choice]));
  [entry.alternative, ...entry.remaining] = distinct.values();
}

// Read and replace atomically. An unseen branch must survive even if both tabs close offline.
async function journal(id: string, entry: OutboxEntry, expected?: string, base?: Note) {
  let fork: (OutboxEntry & { kind: 'put' }) | undefined;
  await outboxDb('readwrite', db => {
    const request = db.get(id);
    request.onsuccess = () => {
      try {
        const prior = request.result as OutboxEntry | undefined;
        if (entry.kind === 'put' && entry.note.synced == null) {
          // Carry the creation identity across debounce, offline restart and other tabs.
          entry.origin = prior?.kind === 'put' && prior.note.synced == null
            ? prior.origin ?? prior.revision ?? entry.revision : entry.revision;
        }
        if (prior?.kind === 'put' && prior.revision !== expected && prior.editor !== editor &&
            prior.revision !== entry.revision) {
          const merged = entry.kind === 'put' && mergeTabs(entry, prior.note, base);
          preserveChoices(entry, prior);
          if (merged) {
            db.put(entry, id);
            return;
          }
          const time = now();
          const title = (prior.note.title || 'Nota').slice(0, 989).replace(/[\uD800-\uDBFF]$/, '') + ' (conflito)';
          fork = { kind: 'put', editor, revision: uid(), note: { ...prior.note, id: uid(), title,
            synced: undefined, pinned: false, archived: false, deleted_at: null, reminder_at: null,
            created_at: time, updated_at: time } };
          const copy = fork;
          const commit = (key: string) => {
            copy.note.id = key;
            entry.fork = { id: key, source: prior.revision, revision: copy.revision! };
            db.put(copy, key);
            db.put(entry, id);
          };
          // Alternating edits can rotate the two pending versions in place.
          // Never reuse a copy that was uploaded or edited independently.
          const slot = prior.fork;
          if (slot && expected && slot.source === expected && !navigator.onLine) {
            const check = db.get(slot.id);
            check.onsuccess = () => {
              try { commit(check.result?.revision === slot.revision ? slot.id : copy.note.id); }
              catch { db.transaction.abort(); }
            };
          } else commit(copy.note.id);
          return;
        }
        preserveChoices(entry, prior);
        if (prior?.editor === editor) entry.fork = prior.fork;
        db.put(entry, id);
      } catch { db.transaction.abort(); }
    };
    return promisifyRequest(db.transaction);
  });
  return fork;
}

// Compare and delete inside one transaction, including when a second tab edits the same note.
function acknowledge(id: string, entry: OutboxEntry, rejection?: OutboxEntry['rejection']) {
  return outboxDb<boolean>('readwrite', (db) => {
    const request = db.get(id);
    let matched = false;
    request.onsuccess = () => {
      const current = request.result as OutboxEntry | undefined;
      // Entries written before 1.5.1 have no revision.
      matched = !current || (entry.revision ? current.revision === entry.revision
        : JSON.stringify(current) === JSON.stringify(entry));
      if (!matched || !current) return;
      if (rejection) db.put({ ...current, rejection }, id);
      else db.delete(id);
    };
    return promisifyRequest(db.transaction).then(() => matched);
  });
}

export class HttpError extends Error {
  status: number;
  payload?: { settings?: Settings; note?: Note; revision?: number };
  constructor(status: number, message?: string, payload?: HttpError['payload']) {

    super(message ?? `HTTP ${status}`);
    this.status = status;
    this.payload = payload;
  }
}

const historyDb = createStore('anotado-history' + suffix, 'history');
const filesDb = createStore('anotado-files' + suffix, 'files');
const compactHeaders = { 'X-Anotado-Sync': '2' };

// Only replace inline data after a durable copy exists. The outbox stays self-contained.
function compactNote(note: Note) {
  if (!note.details?.files.length) return note;
  return { ...note, details: { ...note.details, files: note.details.files.map(file =>
    file.blob ? { name: file.name, type: file.type, blob: file.blob } : file) } };
}

const downloads = new Map<string, Promise<string>>();
async function resolveFiles(note: Note, offline = false, uploaded?: Map<string, string>, signal?: AbortSignal) {
  for (const file of note.details?.files ?? []) {
    if (file.data || !file.blob) continue;
    if (!/^[a-f0-9]{64}$/.test(file.blob)) throw new Error('Invalid attachment');
    let data = await get<string>(file.blob, filesDb);
    if (!data) {
      if (offline) return false;
      const timeout = AbortSignal.timeout(25000);
      const transfer = signal && AbortSignal.any ? AbortSignal.any([signal, timeout]) : timeout;
      const key = file.blob;
      let pending = downloads.get(key);
      if (!pending) {
        pending = (async () => {
          const value = uploaded?.get(key) ?? (await api<{data: string}>(
            '/api/attachments/' + key, { redirect: 'error', signal: transfer })).data;
          if (!value) throw new Error('Missing attachment');
          await withCacheLock(async () => {
            if (signal?.aborted || !activeAccount() || !hadAuth()) throw new Error('Session ended');
            await set(key, value, filesDb);
          });
          return value;
        })().finally(() => { if (downloads.get(key) === pending) downloads.delete(key); });
        downloads.set(key, pending);
      }
      data = await pending;
    }
    file.data = data;
  }
  return true;
}

const notesDb = createStore('anotado-notes' + suffix, 'notes');
const outboxDb = createStore('anotado-outbox' + suffix, 'outbox');
// The foreground editor, other tabs and a cold Android worker share the same
// account databases. Never sweep between checking a file and committing its note.
let cacheQueue = Promise.resolve();
async function withCacheLock(job: () => Promise<void>): Promise<void> {
  if (navigator.locks) {
    await navigator.locks.request('anotado:cache' + suffix, job);
    return;
  }
  const next = cacheQueue.then(job);
  cacheQueue = next.catch(() => {});
  return next;
}

async function saveNotes(notes: Note[]) {
  if (!notes.length) return;
  await withCacheLock(async () => {
    if (!activeAccount()) return;
    for (const note of notes) {
      for (const file of note.details?.files ?? []) {
        if (!file.blob) continue;
        // A sweep may have run after the download or while an edit was pending.
        const key = file.blob;
        const present = await filesDb('readonly', db => promisifyRequest(db.getKey(key)));
        if (!present) {
          if (!file.data) throw new Error('Missing local attachment');
          await set(key, file.data, filesDb);
        }
      }
    }
    await setMany(notes.map(note => [note.id, compactNote(note)]), notesDb);
  });
}

// Read one record at a time. Outbox entries may include several MiB of inline data.
function scan<T>(store: UseStore, visit: (value: T) => void) {
  return store('readonly', db => {
    const cursor = db.openCursor();
    cursor.onsuccess = () => {
      if (!cursor.result) return;
      visit(cursor.result.value);
      cursor.result.continue();
    };
    return promisifyRequest(db.transaction);
  });
}

async function collectFiles() {
  const orphaned = new Set(await keys<string>(filesDb));
  if (!orphaned.size) return;
  function keep(note: Note) {
    for (const file of note.details?.files ?? []) if (file.blob) orphaned.delete(file.blob);
  }
  await scan<Note>(notesDb, keep);
  await scan<NoteVersion[]>(historyDb, list => list.forEach(v => keep(v.note)));
  await scan<OutboxEntry>(outboxDb, entry => { if (entry.kind === 'put') keep(entry.note); });
  if (orphaned.size) await delMany([...orphaned], filesDb);
}

async function removeNotes(ids: string[]) {
  if (!ids.length) return;
  await withCacheLock(async () => {
    await Promise.all([delMany(ids, notesDb), delMany(ids, historyDb)]);
    await collectFiles();
  });
}

const SIGNED_OUT = 'anotado:signed-out';
const AUTH_KEY = 'anotado:authed';
const SETTINGS_KEY = 'anotado:settings';
const SETTINGS_PENDING_KEY = 'anotado:settings-pending';
const SAVE_DELAY = 300;

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = { 'X-Client-Id': clientId };
  if (typeof init?.body === 'string') headers['Content-Type'] = 'application/json';
  const res = await fetch(apiUrl(path), {
    ...(import.meta.env.MODE === 'embedded' && init?.method && /^(\/api\/notes\/|\/api\/settings$)/.test(path)
      ? { redirect: 'error' as const, signal: AbortSignal.timeout(25000) } : {}),
    ...init,
    ...(import.meta.env.MODE === 'embedded' && path === '/api/session'
      ? { signal: AbortSignal.timeout(5000) } : {}),
    credentials: 'same-origin',
    headers: { ...headers, ...(init?.headers as Record<string, string>) },
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new HttpError(res.status, body.error, body);
  }
  return res.json() as Promise<T>;
}

function snapshot(note: Note): Note {
  return $state.snapshot(note) as Note;
}

function rememberAuth(value: boolean) {
  try {
    if (value) localStorage.setItem(AUTH_KEY, '1');
    else localStorage.removeItem(AUTH_KEY);
  } catch {
    /* ignore */
  }
}

function emptySettings(): Settings {
  return { color_names: {}, templates: [], order: [] };
}

function validSettings(value: Settings | undefined): value is Settings {
  return !!value?.color_names && typeof value.color_names === 'object' && !Array.isArray(value.color_names)
    && Array.isArray(value.templates) && Array.isArray(value.order);
}

// Keep the pending flag and the common base in the same write as the values.
// Old pending data without a baseline requires an explicit choice before upload.
function loadSettings() {
  try {
    const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? 'null');
    const pending = raw?.pending ?? (localStorage.getItem(SETTINGS_PENDING_KEY) === '1');
    if (!raw && !pending) return { value: emptySettings(), pending: false, base: emptySettings() };
    if (validSettings(raw)) {
      const { color_names, templates, order } = raw;
      const value = { color_names, templates, order };
      const { base, revision } = raw as Settings & { base?: Settings; revision?: string };
      return { value, revision, pending: !!pending, base: pending ? (validSettings(base) ? base : undefined) : value };
    }
  } catch { /* Never upload defaults on a read failure. */ }
  return { value: emptySettings(), pending: false, base: undefined, invalid: true };
}

function settingsPending() {
  return loadSettings().pending;
}

function hadAuth(): boolean | undefined {
  try {
    return !localStorage.getItem(SIGNED_OUT) && localStorage.getItem(AUTH_KEY) === '1';
  } catch {
    return undefined;
  }
}

class NoteStore {
  notes = $state<Record<string, Note>>({});
  auth = $state<'unknown' | 'yes' | 'no'>('unknown');
  online = $state(true);
  storageError = $state(false);
  readFailed = $state(false);
  logoutPending = $state(false);
  private cachedSettings = loadSettings();
  private settingsBase = this.cachedSettings.base;
  settingsDirty = $state(this.cachedSettings.pending);
  settingsConflict = $state<Settings>();
  invalidSettings = $state(!!this.cachedSettings.invalid);
  settingsError = $state(false);
  private settingsRevision = 0;
  private storedRevision = this.cachedSettings.revision;

  private storeSettings(settings: Settings, pending: boolean, base?: Settings) {
    try {
      const revision = uid();
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...settings, revision, pending, base: pending ? base : undefined }));
      this.storedRevision = revision;
      localStorage.removeItem(SETTINGS_PENDING_KEY);
      return true;
    } catch { return false; }
  }
  private sendingSettings = false;
  private epoch = 0;
  private transfers = new AbortController();
  private bases = new Map<string, Note>();
  tabConflicts = $state<Record<string, Partial<Note>>>({});
  private heads = new Map<string, string | undefined>();
  metadataConflicts = $state<Record<string, number>>({});
  private latestPull = 0;
  private writes = Promise.resolve();
  private unsaved = new Map<string, OutboxEntry>();

  private changed(id: string) {
    this.liveChanges.set(id, ++this.liveSeq);
  }

  lastRefresh = $state(0);
  refreshing = $state(false);

  async refreshNow() {
    if (this.refreshing || this.auth !== 'yes') return;
    if (this.storageError) {
      // Rebuild the local cache before clearing the persistent warning.
      try {
        for (const [id, entry] of this.unsaved) this.stage(id, entry);
        await this.writes;
        if (this.unsaved.size) return;
        await saveNotes(Object.values(this.notes).map(snapshot));
        if (!this.storeSettings(this.settings, this.settingsDirty, this.settingsBase)) return;
        this.storageError = false;
      } catch { return; }
    }
    this.refreshing = true;
    try {
      // Retry the network even if the last automatic attempt marked us offline.
      if (!this.online && !(await this.pull())) return;
      await this.sync();
    } finally {
      this.refreshing = false;
    }
  }
  pending = $state(0);
  loaded = $state(false);
  /** Notes the server refused (e.g. too large), by id. Kept locally and retried until fixed. */
  removedRemotely = $state<Record<string, boolean>>({});
  deleteConflict = $state(false);
  lastUpload = $state(0);
  lastFailure = $state(0);

  private stamp(field: 'lastUpload' | 'lastFailure') {
    this[field] = Date.now();
    try { localStorage.setItem('anotado:' + field, String(this[field])); } catch { /* optional */ }
  }

  rejected = $state<Record<string, string>>({});
  /** Shared by every device: colour names. Edited offline too, and sent on the next sync. */
  settings = $state<Settings>(this.cachedSettings.value);
  /** Days notes stay in the trash, as configured on the server. */
  trashDays = $state(30);
  /** A newer release the server knows about. */
  newVersion = $state<UpdateInfo | null>(null);
  /** The server has at least one passkey, so the login screen offers it. */
  passkeysAvailable = $state(false);
  /** Called when the server says a reminder is due, so an open app can show it. */
  onreminder: ((id: string) => void) | undefined;

  /** Bumped on every outbox write, so a finished request knows if it is stale. */
  private versions = new Map<string, number>();
  private outboxIds = new Set<string>();
  private dirty = new Set<string>();
  private saveTimer: ReturnType<typeof setTimeout> | undefined;
  private flushing: Promise<void> | undefined;
  private flushAgain = false;
  private events: EventSource | undefined;
  private retryTimer: ReturnType<typeof setInterval> | undefined;
  /** When each note last changed from a live event, so an older full sync does not undo it. */
  private liveSeq = 0;
  private liveChanges = new Map<string, number>();
  private pulls = 0;

  private backgroundOnly = false;
  private async loadLocal() {
    const [stored, outbox] = await Promise.all([values<Note>(notesDb), entries<string, OutboxEntry>(outboxDb)]);
    try {
      this.lastUpload = Number(localStorage.getItem('anotado:lastUpload')) || 0;
      this.lastFailure = Number(localStorage.getItem('anotado:lastFailure')) || 0;
      this.deleteConflict = localStorage.getItem('anotado:delete-conflict') === '1';
    } catch { /* optional */ }
    const map: Record<string, Note> = {};
    // A cold worker only needs timestamps and the agenda. Avoid decoding every cached file.
    const available = this.backgroundOnly ? new Set(await keys<string>(filesDb)) : undefined;
    for (const note of stored) {
      // A partial cache must invalidate the cursor and force a fresh download.
      if (available ? !note.details?.files.some(f => f.blob && !f.data && !available.has(f.blob))
                    : await resolveFiles(note, true)) map[note.id] = note;
    }
    for (const n of Object.values(map)) {
      if (n.synced === n.updated_at) this.bases.set(n.id, snapshot(n));
    }
    // The outbox is the write-ahead journal. Replay interrupted cache writes on startup.
    for (const [id, entry] of outbox) {
      this.heads.set(id, entry.revision);
      if (entry.alternative) this.showTabConflict(id, entry.alternative);
      this.outboxIds.add(id);
      if (entry.rejection) {
        this.rejected[id] = entry.rejection.reason;
        if (entry.rejection.revision != null) this.metadataConflicts[id] = entry.rejection.revision;
        if (entry.rejection.status === 410) this.removedRemotely[id] = true;
      }
      if (entry.kind === 'put') map[id] = entry.note;
      else delete map[id];
    }
    this.notes = map;
    this.pending = this.outboxIds.size;
    // Also reclaim orphaned files left behind by 1.7.0.
    if (!this.backgroundOnly) {
      try {
        if (!localStorage.getItem('anotado:files-cleaned')) {
          await withCacheLock(collectFiles);
          localStorage.setItem('anotado:files-cleaned', '1');
        }
      } catch { /* Retry optional maintenance on a later launch. */ }
    }
  }

  async init() {
    window.addEventListener('online', () => {
      if (this.logoutPending) void this.revoke();
    });
    window.addEventListener('storage', (event) => {
      if (event.key === SIGNED_OUT && event.newValue && this.auth === 'yes') location.reload();
    });
    try {
      if (localStorage.getItem(SIGNED_OUT)) {
        this.loaded = true;
        this.auth = 'no';
        this.logoutPending = localStorage.getItem(SIGNED_OUT) === 'pending';
        if (this.logoutPending) await this.revoke();
        // Do not probe /api/session here: some reverse proxies automatically issue a session.
        this.passkeysAvailable = localStorage.getItem('anotado:offer-passkey') === '1';
        return;
      }
    } catch { this.readFailed = true; return; }
    try { this.lastRefresh = Number(localStorage.getItem('anotado:last-refresh')) || 0; } catch { /* private mode */ }
    try {
      await this.loadLocal();
    } catch (err) {
      console.warn('IndexedDB indisponível', err);
      this.readFailed = true;
      return;
    }
    this.loaded = true;
    // Ask the browser not to evict the offline copy when storage runs low.
    navigator.storage?.persist?.().catch(() => {});

    window.addEventListener('online', () => this.sync());
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') this.sync();
      else this.persistNow();
    });
    window.addEventListener('pagehide', () => this.persistNow());

    await this.checkSession();
  }

  // --- Auth ------------------------------------------------------------------

  async checkSession() {
    const epoch = this.epoch;
    try {
      const sentAt = Date.now();
      const session = await api<{
        authenticated: boolean;
        now: number;
        multiUser?: boolean;
        passkeys?: boolean;
        trash_days?: number;
        update?: UpdateInfo | null;
      }>('/api/session');
      if (epoch !== this.epoch) return;
      this.multiUser = !!session.multiUser || account !== 'admin';
      try { window.localStorage.setItem('anotado:multi', String(this.multiUser)); } catch { /* optional */ }
      this.passkeysAvailable = session.passkeys === true;
      const { authenticated, now: serverNow } = session;
      syncClock(serverNow, sentAt, Date.now());
      if (session.trash_days) this.trashDays = session.trash_days;
      this.newVersion = session.update ?? null;
      this.online = true;
      this.setAuth(authenticated);
    } catch (error) {
      if (epoch !== this.epoch) return;
      if (error instanceof HttpError && error.status === 401) {
        this.setAuth(false);
        return;
      }
      // Offline: trust the last known state so the notes stay usable.
      this.online = false;
      const cached = hadAuth();
      if (cached === undefined) { this.readFailed = true; return; }
      this.auth = cached ? 'yes' : 'no';
      this.startRetry();
    }
  }

  /** True after a login attempt the server answered with "two-step code needed". */
  codeRequired = $state(false);

  multiUser = $state(account !== 'admin' || (() => {
    try { return window.localStorage.getItem('anotado:multi') === 'true'; } catch { return false; }
  })());

  async login(password: string, code?: string, user = account): Promise<string | null> {
    try {
      const res = await fetch(apiUrl('/api/login', user), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password, ...(code && { code }) }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        if (body.code_required) {
          this.codeRequired = true;
          // Asking for the code the first time is not an error.
          if (!code) return null;
        }
        return t(body.error ?? 'Não foi possível entrar.');
      }
      this.codeRequired = false;
      if (switchAccount(user) || this.resumeAfterLogin()) return null;
      this.online = true;
      this.setAuth(true);
      return null;
    } catch {
      return t('Sem ligação ao servidor.');
    }
  }

  /** Signs in with a passkey. Returns an error to show, or null (also when the user gave up). */
  async loginWithPasskey(user = account): Promise<string | null> {
    try {
      await loginWithPasskey(user);
    } catch (err) {
      if (err instanceof PasskeyCancelled) return null;
      return err instanceof TypeError ? t('Sem ligação ao servidor.') : t('Não foi possível entrar com esta passkey.');
    }
    if (switchAccount(user) || this.resumeAfterLogin()) return null;
    this.online = true;
    this.setAuth(true);
    return null;
  }

  async sessions(): Promise<SessionInfo[]> {
    return (await api<{ sessions: SessionInfo[] }>('/api/sessions')).sessions;
  }

  async endSession(id: string): Promise<void> {
    await api(`/api/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  async passwordInfo(): Promise<{ custom: boolean; totp: boolean }> {
    return api<{ custom: boolean; totp: boolean }>('/api/password');
  }

  async totpSetup(): Promise<{ secret: string; uri: string }> {
    return api<{ secret: string; uri: string }>('/api/totp/setup', { method: 'POST', body: '{}' });
  }

  /** Returns an error to show, or null. */
  async totpEnable(code: string): Promise<string | null> {
    try {
      await api('/api/totp/enable', { method: 'POST', body: JSON.stringify({ code }) });
      return null;
    } catch (err) {
      return err instanceof HttpError && err.status === 400 ? t(err.message) : t('Não foi possível (sem ligação ao servidor?).');
    }
  }

  async totpDisable(password: string): Promise<string | null> {
    try {
      await api('/api/totp/disable', { method: 'POST', body: JSON.stringify({ password }) });
      return null;
    } catch (err) {
      return err instanceof HttpError && (err.status === 400 || err.status === 429)
        ? t(err.message)
        : t('Não foi possível (sem ligação ao servidor?).');
    }
  }

  /** Changes the password. Returns an error to show, or null. Other devices are signed out. */
  async changePassword(current: string, password: string): Promise<string | null> {
    try {
      await api('/api/password', { method: 'POST', body: JSON.stringify({ current, password }) });
      return null;
    } catch (err) {
      if (err instanceof HttpError && (err.status === 400 || err.status === 429)) return t(err.message);
      return t('Não foi possível (sem ligação ao servidor?).');
    }
  }

  async passkeys(): Promise<PasskeyInfo[]> {
    return (await api<{ passkeys: PasskeyInfo[] }>('/api/passkeys')).passkeys;
  }

  async removePasskey(id: string): Promise<void> {
    await api(`/api/passkeys/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  private resumeAfterLogin() {
    if (!localStorage.getItem(SIGNED_OUT)) return false;
    localStorage.removeItem(SIGNED_OUT);
    localStorage.removeItem('anotado:offer-passkey');
    location.reload();
    return true;
  }

  revoking = $state(false);
  private revocation?: Promise<void>;
  revoke() {
    if (this.revocation) return this.revocation;
    this.revoking = true;
    this.revocation = (async () => {
      try {
        const response = await fetch(apiUrl('/api/logout'), { method: 'POST', signal: AbortSignal.timeout(8000) });
        if (!response.ok) return;
        localStorage.setItem(SIGNED_OUT, 'done');
        this.logoutPending = false;
      } catch { /* Keep the local lock across restarts. */ }
    })().finally(() => { this.revocation = undefined; this.revoking = false; });
    return this.revocation;
  }

  async logout() {
    this.persistNow();
    await this.writes;
    let proceed = false;
    try {
      await withCacheLock(async () => {
        if (!activeAccount()) return;
        // The journal is shared by every tab. Include drafts still inside the debounce window.
        const queued = await keys(outboxDb);
        const drafts = Object.keys(window.localStorage).some(k => k.startsWith(draftPrefix));
        if ((queued.length || drafts || this.pending || this.dirty.size || settingsPending() ||
            this.settingsDirty || this.storageError) &&
            !confirm(t('Há alterações por sincronizar que se vão perder. Terminar sessão mesmo assim?'))) return;
        localStorage.setItem(SIGNED_OUT, 'pending');
        for (const key of Object.keys(window.localStorage)) {
          if (key.startsWith(draftPrefix)) window.localStorage.removeItem(key);
        }
        proceed = true;
      });
    } catch { this.storageError = true; }
    if (!proceed) return;
    try { localStorage.setItem('anotado:offer-passkey', this.passkeysAvailable ? '1' : '0'); }
    catch { /* Optional display hint only. */ }
    this.logoutPending = true;
    this.setAuth(false);
    this.stopRetry();
    this.resumeImport = undefined;
    this.importError = '';
    clearTimeout(this.saveTimer);
    this.dirty.clear();
    this.unsaved.clear();
    this.heads.clear();
    this.bases.clear();
    this.tabConflicts = {};
    this.metadataConflicts = {};
    this.lastRefresh = 0;
    localStorage.removeItem('anotado:last-refresh');
    for (const key of ['lastUpload', 'lastFailure', 'delete-conflict', 'generation']) localStorage.removeItem('anotado:' + key);
    this.lastUpload = this.lastFailure = 0;
    this.deleteConflict = false;
    this.removedRemotely = {};
    this.notes = {};
    this.rejected = {};
    this.settings = { color_names: {}, templates: [], order: [] };
    this.settingsBase = emptySettings();
    this.invalidSettings = false;
    this.settingsConflict = undefined;
    this.storeSettings(this.settings, false);
    this.settingsDirty = false;
    this.outboxIds.clear();
    this.pending = 0;
    this.revoking = true;
    if (import.meta.env.MODE !== 'embedded') await disablePush().catch(() => {});
    const remote = this.revoke();
    await this.writes;
    await withCacheLock(async () => {
      await Promise.all([clear(notesDb), clear(outboxDb), clear(filesDb), clear(historyDb)]);
    }).catch(() => { this.storageError = true; });
    await remote;
  }

  /** Signs out every other device (e.g. a lost phone). This one stays signed in. */
  async logoutOthers(): Promise<string> {
    try {
      await api('/api/logout-others', { method: 'POST' });
      return t('Sessão terminada nos outros dispositivos.');
    } catch {
      return t('Não foi possível (sem ligação ao servidor?).');
    }
  }

  private setAuth(authenticated: boolean) {
    if (!authenticated) {
      this.epoch++;
      this.transfers.abort();
      downloads.clear();
      this.transfers = new AbortController();
    }
    rememberAuth(authenticated);
    this.auth = authenticated ? 'yes' : 'no';
    if (authenticated) {
      this.connectEvents();
      this.sync();
    } else {
      this.events?.close();
      this.events = undefined;
    }
  }

  // --- Local mutations --------------------------------------------------------

  /** Saves a note (new or changed). Stamps `updated_at` unless `touch` is false. */
  put(note: Note, touch = true) {
    if (touch) note.updated_at = Math.max(now(), note.updated_at + 1);
    this.changed(note.id);
    this.notes[note.id] = note;
    this.dirty.add(note.id);
    try { window.localStorage.setItem(draftKey, '1'); } catch { this.storageError = true; }
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.persistNow(), SAVE_DELAY);
  }

  update(id: string, patch: Partial<Note>) {
    const note = this.notes[id];
    if (note) this.put(Object.assign(note, patch));
  }

  /** Permanently deletes a note on every device. */
  dismissDeleteConflict() {
    this.deleteConflict = false;
    try { localStorage.removeItem('anotado:delete-conflict'); } catch { /* optional */ }
  }

  private showTabConflict(id: string, alternative: Partial<Note>) {
    this.tabConflicts[id] = alternative;
    this.rejected[id] = t('Alterações incompatíveis em dois separadores. Escolhe os valores a manter.');
  }

  async resolveTab(id: string, other: boolean) {
    const expected = this.heads.get(id);
    if (!expected || !this.tabConflicts[id] || !this.notes[id]) return;
    const epoch = this.epoch;
    this.persistNow();
    await this.writes;
    let resolved: Note | undefined;
    try {
      await withCacheLock(async () => {
        if (epoch !== this.epoch || !activeAccount() || this.dirty.has(id) || this.unsaved.has(id)) return;
        let latest: OutboxEntry | undefined;
        await outboxDb('readwrite', db => {
          const request = db.get(id);
          request.onsuccess = () => {
            try {
              latest = request.result;
              if (latest?.kind !== 'put' || !latest.alternative || latest.revision !== expected) return;
              if (other) Object.assign(latest.note, latest.alternative);
              latest.note.updated_at = Math.max(now(), latest.note.updated_at + 1);
              latest.alternative = latest.remaining?.shift();
              latest.revision = uid();
              latest.editor = editor;
              db.put(latest, id);
            } catch { db.transaction.abort(); }
          };
          return promisifyRequest(db.transaction);
        });
        if (epoch !== this.epoch || latest?.kind !== 'put' || this.dirty.has(id) || this.unsaved.has(id)) return;
        this.heads.set(id, latest.revision);
        this.notes[id] = latest.note;
        resolved = snapshot(latest.note);
        if (latest.alternative) this.showTabConflict(id, latest.alternative);
        else {
          delete this.tabConflicts[id];
          delete this.rejected[id];
        }
      });
      if (resolved) await saveNotes([resolved]);
      if (epoch === this.epoch) await this.sync();
    } catch { this.storageError = true; }
  }

  resolveMetadata(id: string, local: boolean) {
    const revision = this.metadataConflicts[id];
    if (revision == null || !this.notes[id]) return;
    this.dirty.delete(id);
    delete this.metadataConflicts[id];
    this.queue({ kind: 'put', note: snapshot(this.notes[id]), choice: { revision, local } });
  }

  async recoverCopy(id: string) {
    const source = this.notes[id];
    if (!source || !this.removedRemotely[id]) return;
    const revision = source.updated_at;
    const copy = { ...snapshot(source), id: uid(), synced: undefined, deleted_at: null, reminder_at: null };
    this.put(copy);
    this.persistNow();
    await this.writes;
    if (this.storageError || this.unsaved.has(copy.id) || !this.removedRemotely[id]) return;
    // The copy is durable before retiring the rejected revision.
    if (this.notes[id] === source && source.updated_at === revision) this.purge(id);
  }

  purge(id: string) {
    const base = this.notes[id]?.synced;
    delete this.removedRemotely[id];
    this.dirty.delete(id);
    delete this.rejected[id];
    delete this.notes[id];
    this.bases.delete(id);
    delete this.tabConflicts[id];
    this.changed(id);
    this.queue({ kind: 'delete', id, base });
  }

  persistNow() {
    clearTimeout(this.saveTimer);
    if (!this.dirty.size) return;
    const ids = [...this.dirty];
    this.dirty.clear();
    const snapshots = ids.map((id) => this.notes[id]).filter(Boolean).map(snapshot);
    for (const note of snapshots) this.queue({ kind: 'put', note }, false);
    this.flush();
  }

  private queue(entry: OutboxEntry, flush = true) {
    const id = entry.kind === 'put' ? entry.note.id : entry.id;
    entry.revision = uid();
    entry.editor = editor;
    if (entry.kind === 'put' && this.removedRemotely[id]) {
      entry.rejection = { status: 410, reason: this.rejected[id] };
    }
    this.versions.set(id, (this.versions.get(id) ?? 0) + 1);
    this.outboxIds.add(id);
    this.pending = this.outboxIds.size;
    this.unsaved.set(id, entry);
    this.stage(id, entry);
    if (flush) this.flush();
  }

  private stage(id: string, entry: OutboxEntry) {
    this.writes = this.writes.then(async () => {
      if (this.unsaved.get(id) !== entry) return;
      const epoch = this.epoch;
      await withCacheLock(async () => {
        if (epoch !== this.epoch || !activeAccount()) return;
        const before = entry.kind === 'put' ? { ...entry.note } : undefined;
        const fork = await journal(id, entry, this.heads.get(id), this.bases.get(id));
        if (epoch !== this.epoch) return;
        this.heads.set(id, entry.revision);
        if (entry.rejection?.status === 410) {
          this.removedRemotely[id] = true;
          this.rejected[id] = entry.rejection.reason;
        }
        if (entry.alternative) this.showTabConflict(id, entry.alternative);
        if (before && entry.kind === 'put' && this.notes[id]) {
          const local = this.notes[id];
          for (const key of fields) {
            if (local[key] === before[key] && entry.note[key] !== before[key])
              Object.assign(local, { [key]: entry.note[key] });
          }
          if (this.unsaved.get(id) === entry && !this.dirty.has(id) && !sameBody(before, entry.note))
            this.notes[id] = snapshot(entry.note);
        }
        if (fork) {
          const key = fork.note.id;
          this.notes[key] = fork.note;
          this.heads.set(key, fork.revision);
          this.outboxIds.add(key);
          this.pending = this.outboxIds.size;
        }
      });
      if (epoch !== this.epoch || !activeAccount()) return;
      if (entry.kind === 'put') await saveNotes([entry.note]);
      else await removeNotes([id]);
      if (this.unsaved.get(id) === entry) this.unsaved.delete(id);
      if (!this.unsaved.size && !this.dirty.size) window.localStorage.removeItem(draftKey);
    }).catch(() => { this.storageError = true; });
  }

  private hasPending(id: string) {
    return this.outboxIds.has(id) || this.dirty.has(id);
  }

  // --- Sync -------------------------------------------------------------------

  async sync() {
    if (this.auth !== 'yes') return;
    this.connectEvents();
    for (const [id, entry] of this.unsaved) this.stage(id, entry);
    this.persistNow();
    await this.flush();
    if (this.online) await Promise.all([this.pull(), this.syncSettings()]);
  }

  // --- Settings ---------------------------------------------------------------

  saveSettings(settings: Settings) {
    if (this.invalidSettings) { this.settingsError = true; return; }
    this.settings = settings;
    this.settingsRevision++;
    this.settingsDirty = true;
    const epoch = this.epoch;
    const revision = this.settingsRevision;
    // Serialize local persistence and the final compare-and-write, never a network request.
    this.writes = this.writes.then(() => withCacheLock(async () => {
      if (epoch !== this.epoch || revision !== this.settingsRevision || !activeAccount()) return;
      if (!this.storeSettings(settings, true, this.settingsBase)) this.storageError = true;
    })).catch(() => { this.storageError = true; });
    void this.syncSettings();
  }

  /** Sends local settings changes, or fetches the server's when there are none. */
  private supportsDetails?: boolean;
  private guardedDeletes?: boolean;

  resolveSettings(useLocal: boolean) {
    const remote = this.settingsConflict;
    if (!remote) return;
    this.settingsConflict = undefined;
    this.settingsBase = $state.snapshot(remote);
    if (useLocal) this.saveSettings(this.settings);
    else {
      this.settingsDirty = false;
      this.settingsError = false;
      this.settingsRevision++;
      this.settings = remote;
      if (!this.storeSettings(remote, false)) this.storageError = true;
    }
  }

  private async syncSettings() {
    await this.writes;
    if (this.auth !== 'yes') return;
    if (this.settingsConflict || this.sendingSettings || (settingsPending() && !this.settingsDirty)) return;
    const epoch = this.epoch;
    const revision = this.settingsRevision;
    this.sendingSettings = true;
    try {
      const pending = this.settingsDirty;
      const shared = loadSettings().revision;
      // A stale tab must not send its old settings on behalf of another writer.
      if (pending && shared !== this.storedRevision) return;
      if (pending && !this.settingsBase) {
        const remote = await api<Settings>('/api/settings', { cache: 'no-store', signal: AbortSignal.timeout(15000) });
        if (epoch === this.epoch && revision === this.settingsRevision && validSettings(remote) &&
            shared === loadSettings().revision) {
          this.settingsConflict = remote;
          this.settingsError = true;
        }
        return;
      }
      const sent = pending ? { ...$state.snapshot(this.settings), base: this.settingsBase } : undefined;
      const result = await api<Settings>('/api/settings', {
        cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(25000),
        ...(pending && { method: 'PUT', body: JSON.stringify(sent) }),
      });
      if (!validSettings(result)) throw new Error('Invalid settings');
      await withCacheLock(async () => {
        if (epoch !== this.epoch || !activeAccount()) return;
        if (pending && revision !== this.settingsRevision) {
          this.settingsBase = sent && { color_names: sent.color_names, order: sent.order, templates: sent.templates };
          if (loadSettings().revision === this.storedRevision &&
              !this.storeSettings(this.settings, true, this.settingsBase)) this.storageError = true;
          return;
        }
        if (revision !== this.settingsRevision || shared !== loadSettings().revision) return;
        if (pending) this.stamp('lastUpload');
        this.settingsError = false;
        this.settingsDirty = false;
        this.invalidSettings = false;
        this.settingsBase = result;
        this.settings = result;
        if (!this.storeSettings(result, false)) this.storageError = true;
      });
    } catch (err) {
      if (epoch === this.epoch) {
        this.stamp('lastFailure');
        this.settingsError = true;
        if (err instanceof HttpError && err.status === 409 && validSettings(err.payload?.settings)) {
          this.settingsConflict = err.payload.settings;
        }
        if (err instanceof HttpError && err.status === 401) this.setAuth(false);
      }
    } finally {
      this.sendingSettings = false;
      if (epoch === this.epoch && this.settingsDirty && revision !== this.settingsRevision) void this.syncSettings();
    }
  }

  private applySettings(settings: Settings) {
    const epoch = this.epoch;
    void withCacheLock(async () => {
      if (epoch !== this.epoch || !activeAccount() || this.settingsDirty || settingsPending()) return;
      this.settingsRevision++;
      this.settingsBase = settings;
      this.invalidSettings = false;
      this.settings = settings;
      if (!this.storeSettings(settings, false)) this.storageError = true;
    }).catch(() => { this.storageError = true; });
  }

  /** Pushes the outbox to the server, in order. Safe to call any time. */
  flush(cold = false): Promise<void> {
    if (this.auth !== 'yes') return Promise.resolve();
    if (this.flushing) {
      this.flushAgain = true;
      return this.flushing;
    }
    const epoch = this.epoch;
    this.flushing = (async () => {
      do {
        this.flushAgain = false;
        await this.writes;
        const versions = new Map(this.versions);
        const outbox = await entries<string, OutboxEntry>(outboxDb);
        if (epoch !== this.epoch) return;
        // A second tab or the background worker may already have acknowledged these edits.
        const pending = new Set(outbox.map(([id]) => id));
        for (const id of this.outboxIds) {
          if (pending.has(id) || this.unsaved.has(id) || this.dirty.has(id) ||
              this.versions.get(id) !== versions.get(id)) continue;
          this.outboxIds.delete(id);
          delete this.tabConflicts[id];
          delete this.rejected[id];
          delete this.metadataConflicts[id];
          delete this.removedRemotely[id];
        }
        for (const [id, entry] of outbox) {
          if (epoch !== this.epoch) return;
          const version = versions.get(id) ?? 0;
          if (this.unsaved.has(id) || this.dirty.has(id) || (this.versions.get(id) ?? 0) !== version) continue;
          if (entry.alternative) {
            // Decisions always apply to the exact pair saved in the journal, including
            // when a different tab or the background worker reads it first.
            if (entry.kind === 'put') this.notes[id] = snapshot(entry.note);
            this.heads.set(id, entry.revision);
            this.outboxIds.add(id);
            this.showTabConflict(id, entry.alternative);
            continue;
          }
          delete this.tabConflicts[id];
          if (entry.rejection?.status === 410) {
            this.removedRemotely[id] = true;
            this.rejected[id] = entry.rejection.reason;
          }
          if (entry.rejection && !this.refreshing) continue;
          let keep = false;
          try {
            if (entry.kind === 'put') {
              if (entry.note.details && !this.supportsDetails) {
                if (this.supportsDetails === undefined && !await this.pull(true)) return;
                if (!this.supportsDetails) {
                  this.rejected[id] = t('Atualiza o servidor para a v1.6.0 para sincronizar esta nota.');
                  continue;
                }
              }
              // A newer acknowledgement in memory is not the base of an already staged edit.
              const own = !!entry.revision && this.heads.get(id) === entry.revision;
              const synced = entry.note.synced;
              const send = (refs: boolean) => api<{ note: Note; applied: boolean; conflict?: Note; uploadedBlobs?: string[] }>(
                `/api/notes/${encodeURIComponent(id)}`,
                { method: 'PUT', headers: { ...compactHeaders, 'X-Client-Id': entry.editor ?? clientId }, body: JSON.stringify({
                  ...(refs ? compactNote(entry.note) : entry.note), synced, operation: entry.revision, origin: entry.origin, choice: entry.choice,
                }) },
              );
              const res = await send(this.attachmentRefs).catch(err => {
                if (err instanceof HttpError && err.status === 424) return send(false);
                throw err;
              });
              if (epoch !== this.epoch) return;
              const signal = this.transfers.signal;
              const uploaded = new Map<string, string>();
              res.uploadedBlobs?.forEach((blob, i) => {
                const data = entry.note.details?.files[i]?.data;
                if (blob && data) uploaded.set(blob, data);
              });
              await resolveFiles(res.note, false, uploaded, signal);
              if (res.conflict) await resolveFiles(res.conflict, false, undefined, signal);
              const local = this.notes[id];
              if (res.applied && local?.updated_at === entry.note.updated_at && local.details) {
                for (const [i, file] of local.details.files.entries()) {
                  const ack = res.note.details?.files[i];
                  if (ack?.blob && file.data === ack.data) file.blob = ack.blob;
                }
              }
              if (epoch !== this.epoch) return;
              if (res.conflict) await this.applyRemote(res.conflict, true);
              delete this.rejected[id];
              delete this.metadataConflicts[id];
              if ((this.versions.get(id) ?? 0) === version && !this.dirty.has(id)) {
                await this.applyRemote(res.note, true, own && res.applied ? entry.note : undefined);
              } else if (own && res.applied && local) {
                for (const key of ['pinned', 'archived', 'deleted_at', 'reminder_at', 'color'] as const) {
                  if (local[key] === entry.note[key]) Object.assign(local, { [key]: res.note[key] });
                }
                // A merged body may include unseen remote edits. Never advance the local
                // base until the canonical body has actually been incorporated.
                if (sameBody(entry.note, res.note)) await this.markSynced(id, res.note.updated_at);
              }
            } else {
              if (this.guardedDeletes === undefined && !await this.pull(true)) return;
              if (!this.guardedDeletes) {
                this.rejected[id] = t('Atualiza o servidor para a v1.6.1 para eliminar notas em segurança.');
                continue;
              }
              await api(`/api/notes/${encodeURIComponent(id)}`, {
                method: 'DELETE', headers: { 'X-Note-Revision': String(entry.base ?? 'unknown') },
              });
            }
            if (epoch !== this.epoch) return;
            this.stamp('lastUpload');
            this.changed(id);
            this.online = true;
          } catch (err) {
            if (epoch !== this.epoch) return;
            if (err instanceof HttpError && err.status === 401) {
              this.setAuth(false);
              return;
            }
            this.stamp('lastFailure');
            if (err instanceof HttpError && err.status === 409 && entry.kind === 'delete' && err.payload?.note?.id === id) {
              if ((this.versions.get(id) ?? 0) !== version || this.dirty.has(id)) continue;
              await this.applyRemote(err.payload.note, true);
              this.deleteConflict = true;
              try { localStorage.setItem('anotado:delete-conflict', '1'); } catch { /* optional */ }
            } else if (err instanceof HttpError && err.status >= 400 && err.status < 500 &&
                       ![408, 425, 429].includes(err.status)) {
              if ((this.versions.get(id) ?? 0) !== version || this.dirty.has(id)) continue;
              const revision = err.status === 409 ? err.payload?.revision : undefined;
              const reason = revision != null ? t('Conflito nos dados da nota. Escolhe os valores a manter.')
                : entry.kind === 'delete' ? t('O servidor recusou a eliminação.')
                : err.status === 410 ? t('Nota eliminada noutro dispositivo. Podes guardar uma cópia com um novo identificador.')
                : /too long|too many/.test(err.message)
                  ? t('A nota é demasiado grande para guardar no servidor. Encurta-a para voltar a sincronizar.')
                  : t('O servidor recusou esta nota ({error}). Fica guardada só neste dispositivo.', { error: err.message });
              if (await acknowledge(id, entry, { status: err.status, reason, revision })) {
                if (revision != null) this.metadataConflicts[id] = revision;
                this.rejected[id] = reason;
                if (err.status === 410) this.removedRemotely[id] = true;
              }
              keep = true;
            } else {
              this.online = false;
              if (!cold) this.startRetry();
              return;
            }
          }
          if (!keep && !this.storageError && epoch === this.epoch && (this.versions.get(id) ?? 0) === version) {
            if (await acknowledge(id, entry) && (this.versions.get(id) ?? 0) === version) {
              this.outboxIds.delete(id);
              delete this.rejected[id];
              delete this.removedRemotely[id];
            }
          }
        }
        this.pending = this.outboxIds.size;
      } while (this.flushAgain);
    })().catch(() => { this.storageError = true; }).finally(() => {
      this.flushing = undefined;
      this.pending = this.outboxIds.size;
    });
    return this.flushing;
  }

  private attachmentRefs = false;

  private manifest() {
    return JSON.stringify(Object.values(this.notes).map(n => [n.id, n.updated_at, n.synced]).sort());
  }

  // Local writes and SSE may advance revisions beyond the last validated cursor.
  // Missing or older local records require a full snapshot to repair the cache.
  private covers(manifest: string) {
    const saved: [string, number, number][] = JSON.parse(manifest);
    const ids = new Set(saved.map(([id]) => id));
    return saved.every(([id, revision, synced]) => {
      const current = this.notes[id];
      return this.hasPending(id) || (current && revision === synced && (current.synced ?? 0) >= synced);
    }) && Object.values(this.notes).every(n => this.hasPending(n.id) || (ids.has(n.id) && n.synced === n.updated_at));
  }

  /** Reconcile a delta, with a snapshot fallback for new, expired or damaged caches. */
  async pull(background = false) {
    const epoch = this.epoch;
    const request = ++this.latestPull;
    const startedAt = this.liveSeq;
    // Changed by a live event after the request started: the response is older than what we have.
    const newer = (id: string) => (this.liveChanges.get(id) ?? 0) > startedAt;
    let serverNotes: Note[];
    const deferred = new Set<string>();
    let generation: string | undefined;
    let deleted: Set<string> | undefined;
    let validator: string | undefined;
    try {
      const cache = JSON.parse(localStorage.getItem('anotado:generation') ?? 'null');
      if (cache?.schema === 2 && cache.generation && !this.storageError &&
          this.covers(cache.manifest)) validator = cache.generation;
    } catch { /* Fetch everything if the cache cannot be verified. */ }
    this.pulls++;
    try {
      const response = await api<{ notes: Note[]; noteDetails?: boolean; guardedDeletes?: boolean;
        attachmentRefs?: boolean; removed?: string[]; generation?: string; unchanged?: boolean }>('/api/notes', {
        headers: { ...compactHeaders, ...(validator && { 'X-Notes-Generation': validator }) },
        cache: 'no-store', ...(background && { redirect: 'error', signal: AbortSignal.timeout(25000) }),
      });
      if (request !== this.latestPull || epoch !== this.epoch) return false;
      if (background && (this.auth !== 'yes' || !hadAuth())) return false;
      this.attachmentRefs = !!response.attachmentRefs;
      generation = response.generation;
      this.guardedDeletes = response.guardedDeletes === true;
      if (response.unchanged && validator && generation === validator) {
        this.supportsDetails = response.noteDetails === true;
        this.online = true;
        this.recordRefresh();
        return true;
      }
      serverNotes = response.notes;
      if (!Array.isArray(serverNotes) || serverNotes.some((n) => !n || typeof n.id !== 'string'
          || !Number.isFinite(n.updated_at) || typeof n.title !== 'string')) throw new Error('Invalid notes');
      if (response.removed) {
        if (!validator || !Array.isArray(response.removed)) throw new Error('Invalid delta');
        deleted = new Set(response.removed);
      }
      for (const note of serverNotes) {
        if (note.details?.files.length) {
          if (this.hasPending(note.id)) { deferred.add(note.id); continue; }
          await resolveFiles(note, false, undefined, this.transfers.signal);
          if (this.backgroundOnly && this.attachmentRefs) {
            for (const file of note.details.files) if (file.blob) file.data = '';
          }
        }
        if (request !== this.latestPull || epoch !== this.epoch) return false;
      }
      this.supportsDetails = response.noteDetails === true;
      this.online = true;
    } catch (err) {
      if (epoch !== this.epoch || request !== this.latestPull) return false;
      this.stamp('lastFailure');
      if (err instanceof HttpError && err.status === 401) this.setAuth(false);
      else this.online = false;
      return false;
    } finally {
      this.pulls--;
    }
    const seen = new Set<string>();
    const toStore: Note[] = [];
    for (const note of serverNotes) {
      seen.add(note.id);
      if (deferred.has(note.id) || this.hasPending(note.id) || newer(note.id)) continue;
      const local = this.notes[note.id];
      if (!local || local.updated_at !== note.updated_at || local.synced !== note.updated_at ||
          (this.attachmentRefs && local.details?.files.some(f => !f.blob))) {
        note.synced = note.updated_at;
        this.bases.set(note.id, snapshot(note));
        this.notes[note.id] = note;
        toStore.push(note);
      }
    }
    // Notes deleted on another device.
    const removed = Object.keys(this.notes).filter((id) => (!deleted || deleted.has(id)) && !seen.has(id) && !this.hasPending(id) && !newer(id));
    // Forget live changes no running sync still needs.
    if (!this.pulls) this.liveChanges.clear();
    for (const id of removed) {
      delete this.notes[id];
      this.bases.delete(id);
    }
    await saveNotes(toStore).then(() => removeNotes(removed)).catch((err) => {
      this.storageError = true;
      if (background) throw err;
    });
    if (epoch !== this.epoch || request !== this.latestPull || this.storageError) return false;
    if (this.auth === 'yes') {
      this.recordRefresh();
      if (!deferred.size && generation && startedAt === this.liveSeq && !this.dirty.size && !this.outboxIds.size) {
        try {
          localStorage.setItem('anotado:generation', JSON.stringify({ schema: 2, generation, manifest: this.manifest() }));
        } catch { /* The next pull falls back to the full response. */ }
      }
    }
    return true;
  }

  private recordRefresh() {
    this.lastRefresh = Date.now();
    try { localStorage.setItem('anotado:last-refresh', String(this.lastRefresh)); } catch { /* private mode */ }
  }

  /** Confirm the cookie with a read before sending queued edits. No SSE or session renewal. */
  async backgroundPull(cold: boolean): Promise<'ok' | 'partial' | 'blocked' | 'retry' | 'logout'> {
    const cached = hadAuth();
    if (cached === undefined) return 'retry';
    if (cold) {
      this.backgroundOnly = true;
      if (!cached) return 'logout';
      const cachedSettings = loadSettings();
      this.storedRevision = cachedSettings.revision;
      this.settings = cachedSettings.value;
      this.settingsBase = cachedSettings.base;
      this.settingsDirty = cachedSettings.pending;
      this.invalidSettings = !!cachedSettings.invalid;
      await this.loadLocal();
      this.auth = 'yes';
    }
    if (this.auth === 'unknown' || this.readFailed || this.storageError) return 'retry';
    if (this.auth !== 'yes' || !cached) return 'logout';
    if (!(await this.pull(true))) return hadAuth() === false ? 'logout' : 'retry';
    if (!cold) this.persistNow();
    await this.flush(cold);
    if (this.auth === 'yes' && this.online) await this.syncSettings();
    if (!hadAuth() || this.auth !== 'yes') return hadAuth() === false ? 'logout' : 'retry';
    const retryNotes = [...this.outboxIds].some(id => !this.rejected[id]);
    const retrySettings = !this.settingsConflict && (this.settingsDirty || this.settingsError);
    if (retryNotes || retrySettings || this.storageError || !this.online) return 'partial';
    return this.pending || this.settingsConflict ? 'blocked' : 'ok';
  }

  private applyRemote(note: Note, force = false, sent?: Note) {
    // A pending local edit is pushed later; the server then decides, keeping a copy on conflict.
    if (!force && this.hasPending(note.id)) return;
    const local = this.notes[note.id];
    if (!force && local && local.updated_at > note.updated_at) return;
    note.synced = note.updated_at;
    this.bases.set(note.id, snapshot(note));
    // The checklist mutates its order during a drag and commits on pointerup.
    // Keep the live item references when the server only echoes the submitted list.
    if (local && sent && note.type === 'checklist' && sent.type === note.type &&
        JSON.stringify(sent.items) === JSON.stringify(note.items)) {
      Object.assign(local, { ...note, items: local.items, details: note.details });
    } else {
      this.notes[note.id] = note;
    }
    this.changed(note.id);
    return saveNotes([snapshot(note)]).catch(() => { this.storageError = true; });
  }

  private markSynced(id: string, updatedAt: number) {
    const note = this.notes[id];
    if (!note || (note.synced ?? 0) >= updatedAt) return;
    note.synced = updatedAt;
    if (!this.dirty.has(id)) return saveNotes([snapshot(note)]).catch(() => { this.storageError = true; });
  }

  private connectEvents() {
    if (this.events) return;
    const source = new EventSource(apiUrl('/api/events?sync=2'));
    this.events = source;
    const epoch = this.epoch;
    source.addEventListener('ready', () => {
      if (epoch !== this.epoch) return;
      // (Re)connected: catch up on anything missed while disconnected.
      this.online = true;
      this.stopRetry();
      this.sync();
    });
    source.addEventListener('change', (e) => {
      if (epoch !== this.epoch) return;
      const event = JSON.parse((e as MessageEvent).data);
      if (event.type === 'upsert') this.applyRemote(event.note);
      else if (event.type === 'delete' && !this.hasPending(event.id)) {
        this.changed(event.id);
        delete this.notes[event.id];
        this.bases.delete(event.id);
        removeNotes([event.id]).catch(() => { this.storageError = true; });
      } else if (event.type === 'reload') this.pull();
      else if (event.type === 'settings') this.applySettings(event.settings);
      else if (event.type === 'reminder') this.onreminder?.(event.id);
    });
    source.addEventListener('error', () => {
      if (epoch !== this.epoch) return;
      if (source.readyState === EventSource.CLOSED) {
        // The browser gave up (e.g. 401 or server down). If the session was revoked, show the
        // login screen now; otherwise retry later (never reconnect at once, to avoid a loop).
        this.events = undefined;
        this.online = false;
        api<{ authenticated: boolean }>('/api/session')
          .then(({ authenticated }) => {
            if (epoch !== this.epoch) return;
            if (!authenticated) this.setAuth(false);
            else this.startRetry();
          })
          .catch(() => this.startRetry());
      }
    });
  }

  private startRetry() {
    if (this.retryTimer) return;
    const epoch = this.epoch;
    this.retryTimer = setInterval(async () => {
      if (this.auth === 'no' || epoch !== this.epoch) return this.stopRetry();
      try {
        const { authenticated } = await api<{ authenticated: boolean }>('/api/session');
        if (epoch !== this.epoch) return;
        this.stopRetry();
        this.online = true;
        this.setAuth(authenticated);
      } catch {
        /* still offline */
      }
    }, 15_000);
  }

  private stopRetry() {
    clearInterval(this.retryTimer);
    this.retryTimer = undefined;
  }

  // --- History ----------------------------------------------------------------

  async noteVersions(id: string, before?: number) {
    await this.sync();
    const url = `/api/notes/${encodeURIComponent(id)}/versions` + (before ? '?before=' + before : '');
    const epoch = this.epoch;
    try {
      const page = await api<{ versions: NoteVersion[]; more?: boolean; retained?: number[] }>(url, { headers: compactHeaders });
      if (epoch === this.epoch && this.notes[id] && this.attachmentRefs) {
        await withCacheLock(async () => {
          if (epoch !== this.epoch || !this.notes[id] || !activeAccount()) return;
          const retained = page.retained && new Set(page.retained);
          let droppedFiles = false;
          await update<NoteVersion[]>(id, previous => {
            const byId = new Map<number, NoteVersion>();
            for (const version of previous ?? []) {
              // Older servers only confirm the range covered by this page.
              const withinPage = version.id < (before ?? Infinity) &&
                (!page.more || version.id >= (page.versions.at(-1)?.id ?? Infinity));
              if (retained ? retained.has(version.id) : !withinPage) byId.set(version.id, version);
            }
            for (const version of page.versions) byId.set(version.id, version);
            const merged = [...byId.values()].sort((a, b) => b.id - a.id).slice(0, 50);
            const kept = new Set(merged.map(version => version.id));
            droppedFiles = !!previous?.some(v => !kept.has(v.id) && v.note.details?.files.length);
            return merged;
          }, historyDb);
          if (droppedFiles) await collectFiles();
        }).catch(() => { /* An optional cache failure must not hide online history. */ });
      }
      return { ...page, cached: false };
    } catch (error) {
      if (error instanceof HttpError || epoch !== this.epoch || before) throw error;
      const versions = await get<NoteVersion[]>(id, historyDb);
      if (!versions?.length) throw error;
      return { versions, more: false, cached: true };
    }
  }

  async copyVersion(id: string, version: NoteVersion) {
    if (!this.notes[id] || version.note_id !== id) return false;
    const epoch = this.epoch;
    const time = now();
    const copy: Note = { ...snapshot(version.note), id: uid(), synced: undefined,
      pinned: false, deleted_at: null, archived: false, reminder_at: null,
      created_at: time, updated_at: time };
    await resolveFiles(copy, false, undefined, this.transfers.signal);
    if (epoch !== this.epoch || !activeAccount()) return false;
    this.put(copy, false);
    this.persistNow();
    await this.writes;
    return epoch === this.epoch && !this.storageError && !this.unsaved.has(copy.id);
  }

  async restoreCachedVersion(id: string, version: NoteVersion) {
    const current = this.notes[id];
    if (!current || version.note_id !== id) throw new Error('Missing note');
    const revision = current.updated_at;
    const { type, title, content, items, details } = snapshot(version.note);
    if (!await resolveFiles({ ...current, details }, true)) return false;
    if (current !== this.notes[id] || current.updated_at !== revision) throw new Error('Changed note');
    this.put({ ...current, type, title, content, items, details: details ?? emptyDetails() });
    this.persistNow();
    return true;
  }

  async restoreVersion(id: string, versionId: number): Promise<boolean> {
    const epoch = this.epoch;
    await this.sync();
    const blocked = async () => {
      const queued = await get<OutboxEntry>(id, outboxDb);
      return !!queued || this.hasPending(id) || this.unsaved.has(id) || this.storageError ||
        epoch !== this.epoch || !this.notes[id] || !activeAccount();
    };
    if (await blocked()) return false;
    const revision = this.notes[id].synced;
    const res = await api<{ note: Note }>(`/api/notes/${encodeURIComponent(id)}/versions/${versionId}/restore`, {
      method: 'POST', headers: { 'X-Note-Revision': String(revision) },
    });
    if (await blocked() || (this.notes[id].synced ?? 0) > res.note.updated_at) return false;
    await this.applyRemote(res.note, true);
    return !this.storageError;
  }

  // --- Server status and backups -------------------------------------------------

  async status(): Promise<ServerStatus> {
    const status = await api<ServerStatus>('/api/status');
    this.newVersion = status.update;
    this.trashDays = status.trash_days;
    return status;
  }

  async restoreBackup(name: string): Promise<string> {
    await this.sync();
    const res = await api<{ restored: number; total: number }>(`/api/backups/${encodeURIComponent(name)}/restore`, {
      method: 'POST',
    });
    await this.pull();
    if (!res.restored) return t('As notas já estavam iguais a este backup.');
    return tn(res.restored, '{n} nota restaurada do backup.', '{n} notas restauradas do backup.');
  }

  // --- Backup -----------------------------------------------------------------

  async previewColorNote(file: File, password: string): Promise<ColorNotePreview> {
    return api<ColorNotePreview>('/api/colornote/preview', {
      method: 'POST',
      body: file,
      headers: { 'Content-Type': 'application/octet-stream', 'X-Backup-Password': encodeURIComponent(password) },
    });
  }

  async importColorNote(preview: ColorNotePreview, colors: Record<number, string>): Promise<string> {
    const res = await api<{ imported: number; total: number }>('/api/colornote/import', {
      method: 'POST',
      body: JSON.stringify({ records: preview.records, colors }),
    });
    await this.pull();
    return t('{imported} de {total} notas importadas do ColorNote.', { imported: res.imported, total: res.total });
  }

  importProgress = $state('');
  importError = $state('');
  resumeImport = $state<(() => Promise<string>)>();

  async importBackup(file: File, start = 0, imported = 0): Promise<string> {
    if (this.importProgress) return this.importProgress;
    const epoch = this.epoch;
    this.resumeImport = undefined;
    this.importError = '';
    this.importProgress = t('A ler o backup…');
    let batch = start;
    let writing = false;
    try {
      let data: unknown;
      try { data = JSON.parse(await file.text()); }
      catch { return t('O ficheiro não é um JSON válido.'); }
      const notes = Array.isArray(data) ? data : (data as { notes?: unknown })?.notes;
      if (!Array.isArray(notes)) return t('O ficheiro não parece ser um backup do Anotado.');
      if (notes.some(note => note?.details) && !this.supportsDetails) {
        if (!await this.pull()) throw new Error('Offline');
        if (!this.supportsDetails) return t('Atualiza o servidor para a v1.6.0 para sincronizar esta nota.');
      }
      // Only retain ranges, not a second serialized copy of the entire backup.
      const ranges: [number, number][] = [];
      let first = 0;
      let size = 0;
      for (let i = 0; i < notes.length; i++) {
        const bytes = new Blob([JSON.stringify(notes[i])]).size + 1;
        if (bytes > 20 * 1024 * 1024 - 20) return t('A nota {n} excede o limite de importação.', { n: i + 1 });
        if (i > first && size + bytes > 19 * 1024 * 1024) {
          ranges.push([first, i]);
          first = i;
          size = 0;
        }
        size += bytes;
      }
      if (first < notes.length) ranges.push([first, notes.length]);
      // One batch is already atomic. Preflight every batch before committing larger imports.
      for (const validate of ranges.length > 1 ? [true, false] : [false]) {
        writing = !validate;
        for (batch = start; batch < ranges.length; batch++) {
          if (epoch !== this.epoch || this.auth !== 'yes') return '';
          const [from, to] = ranges[batch];
          const counts = { n: batch + 1, total: ranges.length };
          this.importProgress = validate ? t('A validar lote {n} de {total}', counts) : t('A importar lote {n} de {total}', counts);
          const result = await api<{ imported: number; validated: number }>(validate ? '/api/import/validate' : '/api/import', {
            method: 'POST', body: JSON.stringify({ notes: notes.slice(from, to) }), signal: AbortSignal.timeout(60000),
          });
          if (validate && result.validated !== to - from) throw new Error('Validation failed');
          if (!validate) imported += result.imported;
        }
      }
      if (epoch === this.epoch) await this.pull();
      return t('{imported} de {total} notas importadas.', { imported, total: notes.length });
    } catch (err) {
      if (epoch !== this.epoch) return '';
      const reason = err instanceof HttpError ? err.message : t('Não foi possível importar (sem ligação?).');
      const next = writing ? batch : start;
      this.importError = t('Importação interrompida no lote {n}. Notas importadas confirmadas — {count}. {reason}',
        { n: batch + 1, count: imported, reason });
      if (!(err instanceof HttpError && [400, 413].includes(err.status)))
        this.resumeImport = () => this.importBackup(file, next, imported);
      if (imported) await this.pull();
      return this.importError;
    } finally {
      this.importProgress = '';
    }
  }

}

export const store = new NoteStore();

/** The user's name for a colour, or its plain name. */
export function colorLabel(color: Color): string {
  return store.settings.color_names[color] || COLOR_LABELS[color];
}
