import { Hono, type Context } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { streamSSE } from 'hono/streaming';
import { bodyLimit } from 'hono/body-limit';
import { getConnInfo } from '@hono/node-server/conninfo';
import { serveStatic } from '@hono/node-server/serve-static';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { LoginLimiter, SESSION_COOKIE, SESSION_MAX_AGE, Sessions, passwordMatches } from './auth.ts';
import { Credentials } from './credentials.ts';
import { otpauthUri } from './totp.ts';
import { addItems, createNote } from './automation.ts';
import { backupStream, exportStream, backupPath, listBackups, readBackup } from './backup.ts';
import { ColorNoteError, colorFor, noteIdFor, parseColorNote, type ColorNoteRecord } from './colornote.ts';
import { sameContent, type Store } from './db.ts';
import {
  DEFAULT_SETTINGS,
  mergeSettings,
  ValidationError,
  validateId,
  validateNote,
  validateSettings,
  type Note,
  type Settings,
} from './notes.ts';
import { PasskeyError, Passkeys } from './passkeys.ts';
import { notifyAll, type PushConfig } from './reminders.ts';
import type { WebDavUploader } from './remote.ts';
import type { UpdateChecker } from './updates.ts';
import { createLogger, shortAgent, type Logger } from './log.ts';

export type ServerEvent =
  | { type: 'upsert'; note: Note }
  | { type: 'delete'; id: string }
  | { type: 'reload' }
  | { type: 'settings'; settings: Settings }
  /** Sessions were revoked: live connections of signed-out devices close. */
  | { type: 'sessions' }
  /** A reminder is due: open devices show it too. */
  | { type: 'reminder'; id: string };

export interface AppOptions {
  store: Store;
  account?: string;
  multiUser?: boolean;
  password: string;
  secret: string;
  webDir?: string;
  version?: string;
  /** Days a note stays in the trash before it is deleted for good. */
  trashDays?: number;
  /** Trust the client address in X-Forwarded-For (true behind Caddy or another reverse proxy). */
  trustProxy?: boolean;
  /** Lets automations call the API with "Authorization: Bearer <token>" instead of logging in. */
  apiToken?: string;
  /** Where the daily backups are written. */
  backupDir?: string;
  /** The SQLite file, to report its size. */
  dbFile?: string;
  updates?: UpdateChecker;
  /** Copies backups to WebDAV, if configured. */
  remote?: WebDavUploader;
  /** Web Push for reminders. */
  push?: PushConfig;
  /**
   * Single sign-on through the reverse proxy (Authelia, Authentik…): the header that carries the
   * signed-in user, e.g. "Remote-User", and optionally which users may use Anotado.
   */
  authHeader?: string;
  authUsers?: string[];
  logger?: Logger;
  /** SHA-256 fingerprints of the Android app's signing certificates, for /.well-known/assetlinks.json. */
  androidFingerprints?: string[];
}

/** The Android app (a Trusted Web Activity that opens this server). */
export const ANDROID_PACKAGE = 'io.github.jorges15.anotado';

export function createApp({
  store,
  password,
  secret,
  webDir,
  account = '',
  multiUser = false,
  version = 'dev',
  trashDays = 30,
  trustProxy = true,
  apiToken,
  backupDir,
  dbFile,
  updates,
  remote,
  push,
  androidFingerprints = [],
  authHeader,
  authUsers = [],
  logger = createLogger(),
}: AppOptions) {
  const log = logger;
  const app = new Hono();
  const passkeys = new Passkeys(store, account);
  const credentials = new Credentials(password, store);
  const sessions = new Sessions(secret, credentials.sessionTag(), store, Number(store.getMeta('session_epoch') ?? 0) || 0);
  const limiter = new LoginLimiter();
  const listeners = new Set<(event: ServerEvent) => void>();

  const broadcast = (event: ServerEvent) => {
    for (const listener of listeners) listener(event);
  };

  const clientKey = (c: Context) => {
    // Behind Caddy the real client is the last hop Caddy appended. Without a proxy
    // the header could be forged to dodge the login limit, so it is ignored.
    const forwarded = trustProxy ? c.req.header('x-forwarded-for') : undefined;
    if (forwarded) return forwarded.split(',').at(-1)!.trim();
    try {
      return getConnInfo(c).remote.address ?? 'unknown';
    } catch {
      return 'unknown';
    }
  };

  const clientId = (c: Context) => {
    const id = c.req.header('x-client-id');
    return id && /^[A-Za-z0-9_-]{1,64}$/.test(id) ? id : undefined;
  };

  const isHttps = (c: Context) =>
    c.req.header('x-forwarded-proto') === 'https' || new URL(c.req.url).protocol === 'https:';

  app.onError((err, c) => {
    const where = { method: c.req.method, path: c.req.path };
    if (err instanceof ValidationError || err instanceof ColorNoteError || err instanceof PasskeyError) {
      log.info('request refused', { ...where, reason: err.message });
      return c.json({ error: err.message }, 400);
    }
    if (err instanceof SyntaxError) {
      log.info('request refused', { ...where, reason: 'invalid JSON' });
      return c.json({ error: 'invalid JSON' }, 400);
    }
    log.error('request failed', { ...where, error: err });
    return c.json({ error: 'internal error' }, 500);
  });

  // One line per request. Health checks (every 30 s), the live connection and static files only with LOG_LEVEL=debug.
  app.use('*', async (c, next) => {
    const started = performance.now();
    await next();
    const path = c.req.path;
    const quiet = !path.startsWith('/api/') || path === '/api/health' || path === '/api/events';
    if (quiet && !log.enabled('debug')) return;
    const status = c.res.status;
    const fields = {
      ms: Math.round(performance.now() - started),
      ip: clientKey(c),
      agent: shortAgent(c.req.header('user-agent')),
    };
    const line = `${c.req.method} ${path} ${status}`;
    if (status >= 500) log.error(line, fields);
    else if (quiet) log.debug(line, fields);
    else log.info(line, fields);
  });

  app.use('/api/*', bodyLimit({ maxSize: 20 * 1024 * 1024 }));
  app.use('/api/*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    await next();
  });

  // --- Public endpoints ---------------------------------------------------

  app.get('/api/health', (c) => c.json({ ok: true, version }));

  const sendCookie = (c: Context, token: string) =>
    setCookie(c, SESSION_COOKIE, token, {
      httpOnly: true,
      secure: isHttps(c),
      sameSite: 'Lax',
      path: '/',
      maxAge: SESSION_MAX_AGE,
    });

  const issueSession = (c: Context) => sendCookie(c, sessions.create(c.req.header('user-agent') ?? ''));

  /** This app's address as the browser sees it (behind Caddy too): what passkeys are bound to. */
  const originOf = (c: Context) => {
    const forwarded = trustProxy ? c.req.header('x-forwarded-host') : undefined;
    const host = forwarded ?? c.req.header('host') ?? new URL(c.req.url).host;
    return `${isHttps(c) ? 'https' : 'http'}://${host}`;
  };

  /** The session of this request's cookie, if it is valid. */
  const currentSession = (c: Context) => sessions.verify(getCookie(c, SESSION_COOKIE));

  /** The user the reverse proxy says signed in, if single sign-on is set up and allows them. */
  const proxyUser = (c: Context) => {
    if (!authHeader || !trustProxy) return null;
    const user = c.req.header(authHeader)?.trim();
    if (!user) return null;
    return !authUsers.length || authUsers.includes(user) ? user : null;
  };

  // Called whenever the app opens: renews the session of devices that keep using it, and
  // swaps cookies from before 1.3 for recorded sessions.
  app.get('/api/session', (c) => {
    const verified = currentSession(c);
    let authenticated = verified !== null;
    if (sessions.needsCookie(verified)) {
      if (verified!.kind === 'legacy') issueSession(c);
      else sendCookie(c, sessions.renew(verified!.session));
    } else if (!verified && proxyUser(c)) {
      // Signed in at the proxy (Authelia, Authentik…): open a session without the password.
      issueSession(c);
      authenticated = true;
      log.info('signed in through the proxy', { user: proxyUser(c), ip: clientKey(c) });
    }
    return c.json({
      authenticated,
      ...(multiUser && { multiUser }),
      now: Date.now(),
      version,
      // Lets the login screen offer "Entrar com passkey" only when one exists.
      passkeys: passkeys.any,
      ...(authenticated && { trash_days: trashDays, update: updates?.available() ?? null }),
    });
  });

  app.post('/api/login', async (c) => {
    const key = clientKey(c);
    if (limiter.blocked(key)) {
      return c.json({ error: 'Demasiadas tentativas. Tenta novamente mais tarde.' }, 429);
    }
    const body = await c.req.json().catch(() => ({}));
    const input = typeof body?.password === 'string' ? body.password : '';
    if (!credentials.check(input)) {
      limiter.fail(key);
      log.warn('login failed: wrong password', { ip: key, agent: shortAgent(c.req.header('user-agent')) });
      return c.json({ error: 'Password errada.' }, 401);
    }
    // With two-step verification on, the password alone is not enough.
    if (credentials.totpEnabled) {
      if (!body?.code) return c.json({ error: 'Escreve o código da app autenticadora.', code_required: true }, 401);
      if (!credentials.checkTotp(body.code)) {
        limiter.fail(key);
        log.warn('login failed: wrong two-step code', { ip: key });
        return c.json({ error: 'O código está errado.', code_required: true }, 401);
      }
    }
    limiter.reset(key);
    issueSession(c);
    log.info('signed in with password', { ip: key, agent: shortAgent(c.req.header('user-agent')) });
    return c.json({ ok: true });
  });

  app.post('/api/passkeys/login/options', (c) => c.json(passkeys.loginOptions(originOf(c))));

  app.post('/api/passkeys/login', async (c) => {
    const key = clientKey(c);
    if (limiter.blocked(key)) {
      return c.json({ error: 'Demasiadas tentativas. Tenta novamente mais tarde.' }, 429);
    }
    try {
      passkeys.login(await c.req.json(), originOf(c));
    } catch (err) {
      if (!(err instanceof PasskeyError || err instanceof ValidationError)) throw err;
      limiter.fail(key);
      log.warn('passkey sign in failed', { ip: key, reason: err.message, origin: originOf(c) });
      return c.json({ error: 'Não foi possível entrar com esta passkey.' }, 401);
    }
    limiter.reset(key);
    issueSession(c);
    log.info('signed in with passkey', { ip: key, agent: shortAgent(c.req.header('user-agent')) });
    return c.json({ ok: true });
  });

  app.post('/api/logout', (c) => {
    const verified = currentSession(c);
    if (verified?.kind === 'session') sessions.revoke(verified.session.id);
    deleteCookie(c, SESSION_COOKIE, { path: '/' });
    log.info('signed out', { ip: clientKey(c) });
    return c.json({ ok: true });
  });

  // --- Authenticated endpoints --------------------------------------------

  const tokenMatches = (c: Context) => {
    if (!apiToken) return false;
    const header = c.req.header('authorization') ?? '';
    return header.startsWith('Bearer ') && passwordMatches(header.slice(7).trim(), apiToken);
  };

  app.use('/api/*', async (c, next) => {
    if (!currentSession(c) && !tokenMatches(c)) {
      return c.json({ error: 'unauthorized' }, 401);
    }
    await next();
  });

  /** Signs out every other device: their sessions stop working; this one gets a new session. */
  app.post('/api/logout-others', (c) => {
    const verified = currentSession(c);
    const keep = verified?.kind === 'session' ? verified.session.id : null;
    const epoch = (Number(store.getMeta('session_epoch') ?? 0) || 0) + 1;
    store.setMeta('session_epoch', String(epoch));
    const ended = sessions.revokeOthers(keep, epoch);
    log.info('signed out the other devices', { sessions: ended });
    // An old-style cookie was just invalidated too: give this device a recorded session.
    if (!keep) issueSession(c);
    broadcast({ type: 'sessions' });
    return c.json({ ok: true });
  });

  // --- Passkeys (managed by a signed-in device) ---------------------------------

  app.get('/api/passkeys', (c) => c.json({ passkeys: passkeys.list() }));
  app.post('/api/passkeys/options', (c) => c.json(passkeys.registrationOptions(originOf(c))));
  app.post('/api/passkeys', async (c) => {
    const { public_key: _, ...passkey } = passkeys.register(await c.req.json(), originOf(c));
    log.info('passkey created', { name: passkey.name });
    return c.json({ passkey }, 201);
  });
  app.delete('/api/passkeys/:id', (c) => {
    if (!passkeys.remove(c.req.param('id'))) return c.json({ error: 'not found' }, 404);
    log.info('passkey deleted');
    return c.json({ ok: true });
  });

  /**
   * Changes the login password. Every device is signed out, this one gets a new session.
   * Changing ANOTADO_PASSWORD on the server later makes that one win again.
   */
  app.get('/api/password', (c) => c.json({ custom: credentials.custom, totp: credentials.totpEnabled }));

  // --- Two-step verification ------------------------------------------------------

  app.post('/api/totp/setup', (c) => {
    const secret = credentials.beginTotp();
    const host = new URL(originOf(c)).host;
    return c.json({ secret, uri: otpauthUri(secret, host) });
  });

  app.post('/api/totp/enable', async (c) => {
    const body = await c.req.json();
    credentials.enableTotp(typeof body?.code === 'string' ? body.code : '');
    log.info('two-step verification turned on');
    return c.json({ ok: true });
  });

  app.post('/api/totp/disable', async (c) => {
    const key = clientKey(c);
    if (limiter.blocked(key)) return c.json({ error: 'Demasiadas tentativas. Tenta novamente mais tarde.' }, 429);
    const body = await c.req.json();
    try {
      credentials.disableTotp(typeof body?.password === 'string' ? body.password : '');
    } catch (err) {
      limiter.fail(key);
      throw err;
    }
    log.info('two-step verification turned off');
    return c.json({ ok: true });
  });

  app.post('/api/password', async (c) => {
    const key = clientKey(c);
    if (limiter.blocked(key)) return c.json({ error: 'Demasiadas tentativas. Tenta novamente mais tarde.' }, 429);
    const body = await c.req.json();
    const current = typeof body?.current === 'string' ? body.current : '';
    if (!credentials.check(current)) {
      limiter.fail(key);
      return c.json({ error: 'A password atual está errada.' }, 400);
    }
    credentials.change(current, body?.password);
    sessions.setPassword(credentials.sessionTag());
    log.info('password changed in the app; every device signed out');
    issueSession(c);
    broadcast({ type: 'sessions' });
    return c.json({ ok: true });
  });

  /** Devices with an open session, most recent first. */
  app.get('/api/sessions', (c) => {
    const verified = currentSession(c);
    const current = verified?.kind === 'session' ? verified.session.id : null;
    return c.json({
      sessions: sessions.list().map((s) => ({
        id: s.id,
        created_at: s.created_at,
        last_seen: s.last_seen,
        user_agent: s.user_agent,
        current: s.id === current,
      })),
    });
  });

  /** Signs out one device. */
  app.delete('/api/sessions/:id', (c) => {
    const id = c.req.param('id');
    if (!sessions.revoke(id)) return c.json({ error: 'not found' }, 404);
    log.info('session ended from the list', { session: id.slice(0, 6) });
    const verified = currentSession(c);
    if (verified === null) deleteCookie(c, SESSION_COOKIE, { path: '/' });
    broadcast({ type: 'sessions' });
    return c.json({ ok: true });
  });

  app.get('/api/attachments/:id', (c) => {
    const data = store.attachment(c.req.param('id'));
    c.header('Cache-Control', 'private, no-store');
    return data ? c.json({ data }) : c.json({ error: 'not found' }, 404);
  });

  app.get('/api/notes', (c) => {
    const generation = store.getMeta('notes-generation');
    const unchanged = !!generation && c.req.header('X-Notes-Generation') === generation;
    c.header('Cache-Control', 'no-store');
    return c.json({
      ...(unchanged ? { unchanged: true } : c.req.header('X-Anotado-Sync') === '2'
        ? store.syncSince(c.req.header('X-Notes-Generation')) : { notes: store.all() }),
      attachmentRefs: true,
      generation, guardedDeletes: true, noteDetails: true, now: Date.now(),
    });
  });

  app.put('/api/notes/:id', async (c) => {
    const body = await c.req.json();
    const compact = c.req.header('X-Anotado-Sync') === '2';
    if (compact && Array.isArray(body?.details?.files) && body.details.files.length <= 10) {
      for (const file of body.details.files) {
        if (file?.data || typeof file?.blob !== 'string') continue;
        file.data = store.attachment(file.blob);
        if (!file.data) return c.json({ error: 'missing attachment' }, 424);
      }
    }
    const note = validateNote(body);
    if (note.id !== c.req.param('id')) throw new ValidationError('id mismatch');
    if (store.wasRemoved(note.id)) return c.json({ error: 'note removed' }, 410);
    // Devices on an older version don't send reminders: keep the one the note has.
    if (!('details' in body)) note.details = store.get(note.id)?.details;
    if (!('reminder_at' in body)) note.reminder_at = store.get(note.id)?.reminder_at ?? null;
    // `synced` is the server version this edit started from, used to detect concurrent edits.
    const base = typeof body.synced === 'number' ? body.synced : undefined;
    const operation = body.operation;
    if (operation !== undefined && (typeof operation !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(operation)))
      throw new ValidationError('invalid operation');
    const choice = typeof body.choice?.local === 'boolean' ? body.choice : undefined;
    const origin = body.origin;
    if (origin !== undefined && (typeof origin !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(origin)))
      throw new ValidationError('invalid origin');
    const result = store.upsert(note, { base, client: clientId(c), operation, choice, origin });
    if (result.metadataConflict) return c.json({ error: 'metadata conflict', revision: result.note.updated_at }, 409);
    if (result.applied) broadcast({ type: 'upsert', note: result.note });
    if (result.conflict) broadcast({ type: 'upsert', note: result.conflict });
    if (compact) {
      const stored = store.get(note.id, false);
      // Only attest the request's file order if the stored body is identical.
      const uploadedBlobs = sameContent(note, result.note)
        ? stored?.details?.files.map(file => 'blob' in file ? file.blob : null) : undefined;
      return c.json({ ...result, note: stored, uploadedBlobs,
        ...(result.conflict && { conflict: store.get(result.conflict.id, false) }),
      });
    }
    return c.json(result);
  });

  app.get('/api/notes/:id/versions', (c) => {
    const id = validateId(c.req.param('id'));
    if (c.req.header('X-Anotado-Sync') === '2') {
      const before = Number(c.req.query('before') ?? Number.MAX_SAFE_INTEGER);
      if (!Number.isSafeInteger(before)) throw new ValidationError('invalid cursor');
      const versions = store.versions(id, before, 11, false);
      return c.json({ versions: versions.slice(0, 10), more: versions.length > 10, retained: store.versionIds(id) });
    }
    return c.json({ versions: store.versions(id) });
  });

  app.post('/api/notes/:id/versions/:version/restore', (c) => {
    const id = validateId(c.req.param('id'));
    const current = store.get(id);
    const version = store.version(id, Number(c.req.param('version')));
    if (!current || !version) return c.json({ error: 'not found' }, 404);
    const expected = c.req.header('X-Note-Revision');
    if (expected !== undefined && expected !== String(current.updated_at)) {
      return c.json({ error: 'note changed' }, 409);
    }
    const { type, title, content, items, details } = version.note;
    const restored = { ...current, type, title, content, items, details, updated_at: Math.max(Date.now(), current.updated_at + 1) };
    const result = store.upsert(restored, { client: clientId(c), forceVersion: true });
    broadcast({ type: 'upsert', note: result.note });
    return c.json(result);
  });

  app.delete('/api/notes/:id', (c) => {
    const id = validateId(c.req.param('id'));
    const base = c.req.header('X-Note-Revision');
    const current = store.transaction(() => {
      const note = store.get(id);
      if (note && (note.deleted_at === null || base !== String(note.updated_at))) return note;
      store.delete(id);
      return null;
    });
    if (current) return c.json({ error: 'note changed', note: current }, 409);
    broadcast({ type: 'delete', id });
    return c.json({ ok: true });
  });

  // --- Automations (token or session) --------------------------------------

  /** Creates a note: `{ title, content }` or `{ title, items: [...] }`. */
  app.post('/api/notes', async (c) => {
    const result = createNote(store, await c.req.json(), clientId(c) ?? 'api');
    broadcast({ type: 'upsert', note: result.note });
    return c.json(result, 201);
  });

  /** Adds items to a checklist by name, e.g. `{ "list": "Compras", "items": ["Leite"] }`. */
  app.post('/api/lists/items', async (c) => {
    const result = addItems(store, await c.req.json(), clientId(c) ?? 'api');
    broadcast({ type: 'upsert', note: result.note });
    return c.json(result);
  });

  // --- Push notifications ---------------------------------------------------------

  app.get('/api/push/key', (c) => c.json({ publicKey: push?.keys.publicKey ?? null }));

  const subscription = (body: unknown) => {
    const b = (body ?? {}) as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
    const ok =
      typeof b.endpoint === 'string' &&
      b.endpoint.length <= 1000 &&
      /^https:\/\//.test(b.endpoint) &&
      typeof b.keys?.p256dh === 'string' &&
      b.keys.p256dh.length <= 200 &&
      typeof b.keys?.auth === 'string' &&
      b.keys.auth.length <= 100;
    if (!ok) throw new ValidationError('invalid push subscription');
    return { endpoint: b.endpoint as string, keys: { p256dh: b.keys!.p256dh as string, auth: b.keys!.auth as string } };
  };

  app.post('/api/push/subscribe', async (c) => {
    const sub = subscription(await c.req.json());
    const verified = currentSession(c);
    if (verified?.kind !== 'session') return c.json({ error: 'session required' }, 401);
    store.addSubscription(sub, verified.session.id);
    return c.json({ ok: true });
  });

  app.post('/api/push/unsubscribe', async (c) => {
    const body = await c.req.json();
    if (typeof body?.endpoint === 'string') store.removeSubscription(body.endpoint);
    return c.json({ ok: true });
  });

  app.post('/api/push/test', async (c) => {
    if (!push) return c.json({ error: 'push is not configured' }, 400);
    const pt = /^pt\b/i.test(c.req.header('accept-language') ?? 'pt');
    const sent = await notifyAll(store, push, {
      title: 'Anotado',
      body: pt ? 'As notificações estão a funcionar.' : 'Notifications are working.',
      id: '',
    });
    return c.json({ sent });
  });

  // --- Settings (shared by every device) --------------------------------------

  const readSettings = (): Settings => {
    const raw = store.getMeta('settings');
    try {
      return raw ? validateSettings(JSON.parse(raw)) : DEFAULT_SETTINGS;
    } catch {
      return DEFAULT_SETTINGS;
    }
  };

  app.get('/api/settings', (c) => c.json(readSettings()));

  app.put('/api/settings', async (c) => {
    const body = await c.req.json();
    const local = validateSettings(body);
    const current = readSettings();
    // Older clients cannot establish which fields changed. Refuse ambiguous replacements.
    const settings = body.base === undefined
      ? (!store.getMeta('settings') || JSON.stringify(local) === JSON.stringify(current) ? local : null)
      : mergeSettings(validateSettings(body.base), local, current);
    if (!settings) return c.json({ error: 'settings conflict', settings: current }, 409);
    store.setMeta('settings', JSON.stringify(settings));
    broadcast({ type: 'settings', settings });
    return c.json(settings);
  });

  // --- Server status and backups ----------------------------------------------

  app.get('/api/status', (c) => {
    const notes = store.all(false);
    const backups = backupDir ? listBackups(backupDir) : [];
    let dbSize = 0;
    for (const file of dbFile ? [dbFile, `${dbFile}-wal`] : []) {
      try {
        dbSize += statSync(file).size;
      } catch {
        /* no WAL file yet */
      }
    }
    return c.json({
      version,
      update: updates?.available() ?? null,
      notes: notes.filter((n) => n.deleted_at === null && !n.archived).length,
      archived: notes.filter((n) => n.deleted_at === null && n.archived).length,
      trashed: notes.filter((n) => n.deleted_at !== null).length,
      db_size: dbSize,
      trash_days: trashDays,
      api_token: Boolean(apiToken),
      remote: remote?.status ?? null,
      backups,
    });
  });

  app.get('/api/backups/:name', (c) => {
    const file = backupDir ? backupPath(backupDir, c.req.param('name')) : null;
    if (!file) return c.json({ error: 'not found' }, 404);
    c.header('Content-Disposition', `attachment; filename="${c.req.param('name')}"`);
    c.header('Content-Type', 'application/json');
    return c.body(backupStream(file));
  });

  /**
   * Brings back every note as it was in a backup. Notes changed since then get the
   * backup's content as a new edit (the current one stays in their history);
   * notes created after the backup are left alone.
   */
  app.post('/api/backups/:name/restore', (c) => {
    const file = backupDir ? backupPath(backupDir, c.req.param('name')) : null;
    if (!file) return c.json({ error: 'not found' }, 404);
    let raw: unknown[];
    try {
      raw = readBackup(file);
    } catch {
      throw new ValidationError('O backup está danificado.');
    }
    const notes = raw.map(validateNote);
    const now = Date.now();
    const restored = store.transaction(() => {
      let count = 0;
      for (const note of notes) {
        const current = store.get(note.id);
        const same =
          current &&
          sameContent(current, note) &&
          current.color === note.color &&
          current.pinned === note.pinned &&
          current.archived === note.archived &&
          current.deleted_at === note.deleted_at &&
          (current.reminder_at ?? null) === (note.reminder_at ?? null);
        if (same) continue;
        const updated_at = Math.max(now, (current?.updated_at ?? 0) + 1);
        store.upsert({ ...note, updated_at }, { client: 'restore', forceVersion: true }, now);
        count++;
      }
      return count;
    });
    broadcast({ type: 'reload' });
    return c.json({ restored, total: notes.length });
  });

  app.get('/api/export', (c) => {
    const date = new Date().toISOString().slice(0, 10);
    c.header('Content-Disposition', `attachment; filename="anotado-${date}.json"`);
    c.header('Content-Type', 'application/json');
    return c.body(exportStream(store));
  });

  app.on('POST', ['/api/import', '/api/import/validate'], async (c) => {
    const body = await c.req.json();
    if (!body || !Array.isArray(body.notes)) throw new ValidationError('expected { notes: [...] }');
    const notes = body.notes.map((raw: unknown, index: number) => {
      try { return validateNote(raw); }
      catch (err) {
        if (err instanceof ValidationError) throw new ValidationError('Note ' + (index + 1) + ': ' + err.message);
        throw err;
      }
    });
    if (c.req.path === '/api/import/validate') return c.json({ validated: notes.length });
    const imported = store.transaction(
      () => notes.filter((n: Note) => store.upsert(n, { client: 'import' }).applied).length,
    );
    broadcast({ type: 'reload' });
    return c.json({ imported, total: notes.length });
  });

  app.post('/api/colornote/preview', async (c) => {
    const password = decodeURIComponent(c.req.header('x-backup-password') ?? '') || '0000';
    const records = parseColorNote(Buffer.from(await c.req.arrayBuffer()), password);
    const colors = new Map<number, { index: number; count: number; samples: string[]; suggested: string }>();
    for (const r of records) {
      const entry = colors.get(r.color_index) ?? {
        index: r.color_index,
        count: 0,
        samples: [],
        suggested: colorFor(r.color_index),
      };
      entry.count++;
      const label = (r.title || r.content || r.items[0]?.text || '').trim().slice(0, 40);
      if (label && entry.samples.length < 3) entry.samples.push(label);
      colors.set(r.color_index, entry);
    }
    return c.json({ records, colors: [...colors.values()].sort((a, b) => a.index - b.index) });
  });

  app.post('/api/colornote/import', async (c) => {
    const body = await c.req.json();
    if (!body || !Array.isArray(body.records)) throw new ValidationError('expected { records: [...] }');
    const map = body.colors && typeof body.colors === 'object' ? body.colors : {};
    const notes = (body.records as ColorNoteRecord[]).map((r) =>
      validateNote({
        id: noteIdFor(String(r.source_id)),
        type: r.type,
        title: r.title,
        content: r.content,
        items: r.items,
        color: colorFor(Number(r.color_index), map),
        pinned: false,
        archived: r.archived === true,
        deleted_at: null,
        created_at: r.created_at,
        updated_at: r.updated_at,
      }),
    );
    const imported = store.transaction(
      () => notes.filter((n) => store.upsert(n, { client: 'import' }).applied).length,
    );
    broadcast({ type: 'reload' });
    return c.json({ imported, total: notes.length });
  });

  app.get('/api/events', (c) =>
    streamSSE(c, async (stream) => {
      const queue: ServerEvent[] = [];
      let wake: (() => void) | undefined;
      const cookie = getCookie(c, SESSION_COOKIE);
      const viaToken = !sessions.verify(cookie);
      const listener = (event: ServerEvent) => {
        if (event.type === 'sessions') {
          // A device whose session was revoked must not keep receiving notes.
          if (!viaToken && !sessions.verify(cookie)) {
            listeners.delete(listener);
            stream.abort();
            wake?.();
          }
          return;
        }
        queue.push(event.type === 'upsert' && event.note.details?.files.length && c.req.query('sync') === '2'
          ? { type: 'reload' } : event);
        wake?.();
      };
      listeners.add(listener);
      stream.onAbort(() => {
        listeners.delete(listener);
        wake?.();
      });

      await stream.writeSSE({ event: 'ready', data: '{}' });
      while (!stream.aborted) {
        const event = queue.shift();
        if (event) {
          await stream.writeSSE({ event: 'change', data: JSON.stringify(event) });
          continue;
        }
        // Wait for the next event, or send a keep-alive every 25s so proxies keep the connection open.
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, 25_000);
          wake = () => {
            clearTimeout(timer);
            resolve();
          };
        });
        wake = undefined;
        if (!queue.length && !stream.aborted) await stream.write(': ping\n\n');
      }
      listeners.delete(listener);
    }),
  );

  app.all('/api/*', (c) => c.json({ error: 'not found' }, 404));

  // Lets the Android app open this server full screen, without the browser's address bar.
  app.get('/.well-known/assetlinks.json', (c) => {
    if (!androidFingerprints.length) return c.json([], 404);
    c.header('Cache-Control', 'public, max-age=3600');
    return c.json([
      {
        relation: ['delegate_permission/common.handle_all_urls'],
        target: { namespace: 'android_app', package_name: ANDROID_PACKAGE, sha256_cert_fingerprints: androidFingerprints },
      },
    ]);
  });

  // --- Frontend -----------------------------------------------------------

  if (webDir && existsSync(join(webDir, 'index.html'))) {
    const indexHtml = readFileSync(join(webDir, 'index.html'), 'utf8');

    app.use('/assets/*', async (c, next) => {
      await next();
      if (c.res.ok) c.header('Cache-Control', 'public, max-age=31536000, immutable');
    });
    app.use('*', async (c, next) => {
      await next();
      if (!c.res.headers.has('Cache-Control')) c.header('Cache-Control', 'no-cache');
    });
    app.use('*', serveStatic({ root: webDir }));
    // SPA fallback.
    app.get('*', (c) => c.html(indexHtml));
  }

  return { app, broadcast };
}
