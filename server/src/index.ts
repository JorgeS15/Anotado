import { accountPasswords, dispatch } from './accounts.ts';
import { serve } from '@hono/node-server';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createApp } from './app.ts';
import { generateSecret } from './auth.ts';
import { dailyBackup, listBackups } from './backup.ts';
import { Store } from './db.ts';
import { sendDueReminders } from './reminders.ts';
import { MIN_BACKUP_KEY } from './backup-crypto.ts';
import { WebDavUploader } from './remote.ts';
import { generateVapidKeys, type VapidKeys } from './webpush.ts';
import { UpdateChecker } from './updates.ts';
import { createLogger } from './log.ts';

const log = createLogger();

const port = Number(process.env.PORT ?? 4008);
const dataDir = resolve(process.env.DATA_DIR ?? './data');
const webDir = resolve(process.env.WEB_DIR ?? resolve(import.meta.dirname, '../../web/dist'));
const password = process.env.ANOTADO_PASSWORD ?? '';
const backupKeep = Number(process.env.BACKUP_KEEP ?? 30);
const trashDays = Number(process.env.TRASH_DAYS ?? 30);
const trustProxy = !/^(0|false|no)$/i.test(process.env.TRUST_PROXY ?? 'true');
const apiToken = process.env.ANOTADO_API_TOKEN || undefined;
// The official app's fingerprint is built into the image; ANDROID_CERT_FINGERPRINTS adds others (e.g. your own build).
const androidFingerprints = [
  ...new Set(
    [process.env.ANOTADO_ANDROID_FINGERPRINT ?? '', ...(process.env.ANDROID_CERT_FINGERPRINTS ?? '').split(',')]
      .map((f) => f.trim().toUpperCase())
      .filter((f) => /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(f)),
  ),
];
// Single sign-on through the reverse proxy: only with a trusted proxy in front.
const authHeader = process.env.AUTH_HEADER?.trim() || undefined;
const authUsers = (process.env.AUTH_USERS ?? '').split(',').map((u) => u.trim()).filter(Boolean);
if (authHeader && !trustProxy) {
  log.warn('AUTH_HEADER is ignored because TRUST_PROXY is off.');
}
const updateCheck = !/^(0|false|no)$/i.test(process.env.UPDATE_CHECK ?? 'true');
const { version } = JSON.parse(readFileSync(resolve(import.meta.dirname, '../package.json'), 'utf8'));

// The example value from docker-compose.yml / README must never protect a real server.
const EXAMPLE_PASSWORD = 'muda-esta-password';

if (!password) {
  console.error('ANOTADO_PASSWORD is not set. Define it to choose the login password.');
  process.exit(1);
}
if (password === EXAMPLE_PASSWORD) {
  console.error('ANOTADO_PASSWORD is still the example value. Choose your own password.');
  process.exit(1);
}
if (password.length < 8) {
  log.warn('ANOTADO_PASSWORD is shorter than 8 characters. Consider a longer password.');
}

if (!(trashDays >= 1)) {
  console.error('TRASH_DAYS must be a number of days, 1 or more.');
  process.exit(1);
}
if (apiToken && (apiToken.length < 24 || apiToken === password)) {
  console.error('ANOTADO_API_TOKEN must have at least 24 characters and differ from the password. Try: openssl rand -hex 24');
  process.exit(1);
}

const dbFile = resolve(dataDir, 'anotado.db');
const backupDir = resolve(process.env.BACKUP_DIR || resolve(dataDir, 'backups'));
const backupKey = process.env.BACKUP_ENCRYPTION_KEY || undefined;
if (backupKey && backupKey.length < MIN_BACKUP_KEY) {
  console.error(`BACKUP_ENCRYPTION_KEY must have at least ${MIN_BACKUP_KEY} characters. Try: openssl rand -base64 24`);
  process.exit(1);
}
const remote = process.env.BACKUP_WEBDAV_URL
  ? new WebDavUploader(
      process.env.BACKUP_WEBDAV_URL,
      process.env.BACKUP_WEBDAV_USER,
      process.env.BACKUP_WEBDAV_PASSWORD,
      fetch,
      backupKey,
    )
  : undefined;
const passwords = accountPasswords(process.env.ANOTADO_USERS);
if (passwords.size && authHeader && !authUsers.length)
  throw new Error('Set AUTH_USERS for the admin account before enabling multiple users');
const updates = updateCheck ? new UpdateChecker(version) : undefined;

function openAccount(name: string, password: string, dbFile: string, backupDir: string, remote?: WebDavUploader) {
  const store = new Store(dbFile);

  let secret = (!name && process.env.SESSION_SECRET) || store.getMeta('session_secret');
  if (!secret) {
    secret = generateSecret();
    store.setMeta('session_secret', secret);
  }

  // Keys for Web Push, generated once and kept in the database.
  let vapid: VapidKeys;
  try {
    vapid = JSON.parse(store.getMeta('vapid') ?? '');
  } catch {
    vapid = generateVapidKeys();
    store.setMeta('vapid', JSON.stringify(vapid));
  }
  const push = { keys: vapid, subject: process.env.VAPID_SUBJECT || 'https://github.com/JorgeS15/Anotado' };


  const { app, broadcast } = createApp({
    store,
    password,
    secret,
    webDir,
    version,
    trashDays,
    trustProxy,
    account: name,
    multiUser: passwords.size > 0,
    apiToken: name ? undefined : apiToken,
    backupDir,
    dbFile,
    updates,
    remote,
    push,
    androidFingerprints,
    authHeader: name ? undefined : authHeader,
    authUsers,
    logger: log,
  });

  const purge = () => {
    for (const id of store.purgeTrash(Date.now() - trashDays * 24 * 60 * 60 * 1000)) broadcast({ type: 'delete', id });
    store.collectAttachments();
  };
  purge();
  setInterval(purge, 6 * 60 * 60 * 1000).unref();

  let sending = false;
  const reminders = async () => {
    if (sending) return;
    sending = true;
    try {
      await sendDueReminders(store, push, (note) => broadcast({ type: 'reminder', id: note.id }));
    } catch (err) {
      log.error('reminders failed', { error: err });
    } finally {
      sending = false;
    }
  };
  void reminders();
  setInterval(reminders, 20 * 1000).unref();

  const backup = () => {
    if (!(backupKeep > 0)) return;
    try {
      const file = dailyBackup(store, backupDir, backupKeep);
      if (file) log.info('backup written', { file });
      // Send the newest backup to WebDAV; a failed upload is retried on the next hourly run.
      const latest = listBackups(backupDir)[0];
      if (remote && latest && remote.pending(latest.name)) {
        void remote.upload(resolve(backupDir, latest.name)).then((ok) => {
          if (ok) log.info('backup copied', { to: remote.status.target, encrypted: remote.status.encrypted });
          else log.error('backup copy failed', { to: remote.status.target, reason: remote.status.last_error?.message });
        });
      }
    } catch (err) {
      log.error('backup failed', { error: err });
    }
  };
  backup();
  setInterval(backup, 60 * 60 * 1000).unref();

  return app;
}

const owner = openAccount('', password, dbFile, backupDir, remote);
const users = new Map<string, typeof owner>();
for (const [name, pass] of passwords) {
  users.set(name, openAccount(name, pass, resolve(dataDir, 'users', name, 'anotado.db'), resolve(backupDir, 'users', name)));
}

const server = serve({ port, fetch(request, env) {
  const route = dispatch(owner, users, request);
  return route ? route.app.fetch(route.request, env) : Response.json({ error: 'Password errada.' }, { status: 401 });
} }, (info) => {
  log.info(`Anotado ${version} listening on http://0.0.0.0:${info.port}`);
  // What is set up, without secrets: the first thing to look at when something does not work.
  log.info('configuration', {
    data: dataDir,
    log_level: process.env.LOG_LEVEL ?? 'info',
    trust_proxy: trustProxy,
    trash_days: trashDays,
    backups: backupKeep > 0 ? `${backupDir} (keep ${backupKeep})` : 'off',
    webdav: remote ? `${remote.status.target}${remote.status.encrypted ? ' (encrypted)' : ''}` : 'off',
    api_token: apiToken ? 'on' : 'off',
    sso: authHeader ? `${authHeader}${authUsers.length ? ` (${authUsers.join(',')})` : ''}` : 'off',
    android_fingerprints: androidFingerprints.length,
    update_check: updateCheck,
  });
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.close();
    process.exit(0);
  });
}
