import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp, type AppOptions } from '../src/app.ts';
import { Store } from '../src/db.ts';
import { UpdateChecker, compareVersions } from '../src/updates.ts';
import { makeNote } from './helpers.ts';

const TOKEN = 'a'.repeat(32);

function setup(options: Partial<AppOptions> = {}) {
  const store = new Store(':memory:');
  const backupDir = mkdtempSync(join(tmpdir(), 'anotado-test-'));
  const { app } = createApp({ store, password: 'pw', secret: 'secret', version: '1.0.0', backupDir, apiToken: TOKEN, ...options });
  let cookie = '';
  const call = (path: string, init: RequestInit = {}) =>
    app.request(path, { ...init, headers: { cookie, ...(init.headers as Record<string, string>) } });
  const json = (path: string, method: string, body: unknown, headers: Record<string, string> = {}) =>
    call(path, { method, body: JSON.stringify(body), headers: { 'content-type': 'application/json', ...headers } });
  const login = async () => {
    const res = await json('/api/login', 'POST', { password: 'pw' });
    cookie = res.headers.get('set-cookie')!.split(';')[0];
  };
  const bearer = { authorization: `Bearer ${TOKEN}` };
  return { store, backupDir, call, json, login, bearer };
}

test('the API token authenticates automations, a wrong one does not', async () => {
  const { call, bearer } = setup();
  assert.equal((await call('/api/notes', { headers: bearer })).status, 200);
  assert.equal((await call('/api/notes', { headers: { authorization: `Bearer ${'b'.repeat(32)}` } })).status, 401);
  const noToken = setup({ apiToken: undefined });
  assert.equal((await noToken.call('/api/notes', { headers: { authorization: 'Bearer ' } })).status, 401);
});

test('adds items to a list by name, creating it and not duplicating items', async () => {
  const { json, store, bearer } = setup();
  let res = await json('/api/lists/items', 'POST', { list: 'Compras', items: ['Leite', 'Pão'] }, bearer);
  let body = await res.json();
  assert.equal(body.created, true);
  assert.deepEqual(body.added, ['Leite', 'Pão']);

  // Same list with other case and accents; "leite" is already there (ticked), so it is unticked.
  const list = store.all()[0];
  store.upsert({ ...list, items: list.items.map((i) => ({ ...i, done: i.text === 'Leite' })), updated_at: list.updated_at + 1 });
  res = await json('/api/lists/items', 'POST', { list: ' compras', text: 'leite\nOvos' }, bearer);
  body = await res.json();
  assert.equal(body.created, false);
  assert.deepEqual(body.added, ['Ovos']);
  assert.deepEqual(body.existing, ['Leite']);
  const items = store.all()[0].items;
  assert.equal(store.all().length, 1);
  assert.deepEqual(
    items.map((i) => [i.text, i.done]),
    [
      ['Leite', false],
      ['Pão', false],
      ['Ovos', false],
    ],
  );

  assert.equal((await json('/api/lists/items', 'POST', { list: '', items: ['x'] }, bearer)).status, 400);
  assert.equal((await json('/api/lists/items', 'POST', { list: 'Compras', items: [] }, bearer)).status, 400);
});

test('creates text and checklist notes from a simple body', async () => {
  const { json, store, bearer } = setup();
  const text = await (await json('/api/notes', 'POST', { title: 'Ideia', content: 'Olá', color: 'blue' }, bearer)).json();
  assert.equal(text.note.type, 'text');
  assert.equal(text.note.color, 'blue');
  const list = await (await json('/api/notes', 'POST', { title: 'Mala', items: ['Escova', 'Carregador'] }, bearer)).json();
  assert.equal(list.note.type, 'checklist');
  assert.equal(list.note.items.length, 2);
  assert.equal(store.all().length, 2);
  assert.equal((await json('/api/notes', 'POST', { color: 'pink' }, bearer)).status, 400);
  assert.equal((await json('/api/notes', 'POST', { title: 'x', color: 'teal' }, bearer)).status, 400);
});

test('settings are validated, stored and shared', async () => {
  const { call, json, login } = setup();
  await login();
  assert.deepEqual(await (await call('/api/settings')).json(), { color_names: {}, templates: [], order: [] });
  const template = { id: 't1', name: 'Mala', type: 'checklist', title: 'Mala', items: ['Escova'], color: 'blue', content: 'x' };
  const res = await json('/api/settings', 'PUT', { color_names: { green: ' Compras ', blue: '' }, templates: [template] });
  const expected = { color_names: { green: 'Compras' }, templates: [{ ...template, content: '' }], order: [] };
  assert.deepEqual(await res.json(), expected);
  assert.deepEqual(await (await call('/api/settings')).json(), expected);
  // A legacy replacement cannot silently discard newer templates.
  assert.equal((await json('/api/settings', 'PUT', { color_names: {} })).status, 409);
  assert.deepEqual(await (await call('/api/settings')).json(), expected);
  assert.equal((await json('/api/settings', 'PUT', { color_names: { teal: 'x' } })).status, 400);
  const ordered = await (await json('/api/settings', 'PUT', { ...expected, base: expected, order: ['b', 'a', 'b'] })).json();
  assert.deepEqual(ordered.order, ['b', 'a']);
  assert.equal((await json('/api/settings', 'PUT', { color_names: {}, order: ['../x'] })).status, 400);
  assert.equal((await json('/api/settings', 'PUT', { color_names: {}, templates: [{ ...template, name: ' ' }] })).status, 400);
});

test('lists, downloads and restores backups', async () => {
  const { call, login, store, backupDir } = setup();
  await login();
  const old = [makeNote({ id: 'a', content: 'antes' }), makeNote({ id: 'gone', content: 'apagada' })];
  writeFileSync(join(backupDir, 'anotado-2026-01-01.json'), JSON.stringify({ app: 'anotado', notes: old }));
  writeFileSync(join(backupDir, 'outro.json'), '{}');

  store.upsert(makeNote({ id: 'a', content: 'depois', updated_at: 5000 }));
  store.upsert(makeNote({ id: 'new', content: 'nova', updated_at: 5000 }));

  const status = await (await call('/api/status')).json();
  assert.deepEqual(
    status.backups.map((b: { name: string }) => b.name),
    ['anotado-2026-01-01.json'],
  );
  assert.equal(status.notes, 2);
  assert.equal(status.api_token, true);

  const download = await call('/api/backups/anotado-2026-01-01.json');
  assert.equal(download.status, 200);
  assert.equal((await download.json()).notes.length, 2);
  assert.equal((await call('/api/backups/outro.json')).status, 404);
  assert.equal((await call('/api/backups/..%2Fanotado.db')).status, 404);

  const res = await call('/api/backups/anotado-2026-01-01.json/restore', { method: 'POST' });
  assert.deepEqual(await res.json(), { restored: 2, total: 2 });
  assert.equal(store.get('a')?.content, 'antes');
  assert.equal(store.get('gone')?.content, 'apagada');
  assert.equal(store.get('new')?.content, 'nova');
  // The content it replaced stays in the history.
  assert.equal(store.versions('a')[0].note.content, 'depois');

  // Restoring again changes nothing.
  const again = await (await call('/api/backups/anotado-2026-01-01.json/restore', { method: 'POST' })).json();
  assert.equal(again.restored, 0);
});

test('the session tells a logged in device the trash period and available update', async () => {
  const updates = new UpdateChecker('1.0.0', (async () =>
    new Response(JSON.stringify({ tag_name: 'v1.2.0', html_url: 'https://example.com/r' }))) as typeof fetch);
  await updates.check();
  const { call, login } = setup({ trashDays: 7, updates });
  assert.equal((await (await call('/api/session')).json()).trash_days, undefined);
  await login();
  const session = await (await call('/api/session')).json();
  assert.equal(session.trash_days, 7);
  assert.deepEqual(session.update, { version: '1.2.0', url: 'https://example.com/r' });
});

test('the update check ignores older releases and failures', async () => {
  assert.ok(compareVersions('1.10.0', '1.9.9') > 0);
  assert.equal(compareVersions('v1.2.0', '1.2.0'), 0);
  const older = new UpdateChecker('2.0.0', (async () => new Response(JSON.stringify({ tag_name: 'v1.9.0' }))) as typeof fetch);
  await older.check();
  assert.equal(older.available(), null);
  const failing = new UpdateChecker('1.0.0', (async () => {
    throw new Error('offline');
  }) as typeof fetch);
  await failing.check();
  assert.equal(failing.available(), null);
});

test('forwarded addresses are ignored for the login limit unless the proxy is trusted', async () => {
  for (const trustProxy of [true, false]) {
    const { json } = setup({ trustProxy });
    for (let i = 0; i < 10; i++) await json('/api/login', 'POST', { password: 'x' }, { 'x-forwarded-for': `10.0.0.${i}` });
    const status = (await json('/api/login', 'POST', { password: 'x' }, { 'x-forwarded-for': '10.0.0.99' })).status;
    // Trusted: each address has its own limit. Untrusted: they are all the same client, now blocked.
    assert.equal(status, trustProxy ? 401 : 429);
  }
});

test('signing out other devices revokes their sessions but keeps this one and the API token', async () => {
  const { call, json, bearer, store } = setup();
  const loginCookie = async () => (await json('/api/login', 'POST', { password: 'pw' })).headers.get('set-cookie')!.split(';')[0];
  const phone = await loginCookie();
  const pc = await loginCookie();
  const res = await call('/api/logout-others', { method: 'POST', headers: { cookie: pc } });
  assert.equal(res.status, 200);
  // This device keeps its session (no new cookie needed).
  assert.equal(res.headers.get('set-cookie'), null);
  assert.equal((await call('/api/notes', { headers: { cookie: phone } })).status, 401);
  assert.equal((await call('/api/notes', { headers: { cookie: pc } })).status, 200);
  assert.equal((await call('/api/notes', { headers: bearer })).status, 200);
  assert.equal(store.getMeta('session_epoch'), '1');
});

test('serves the Android asset links only when a fingerprint is configured', async () => {
  const fingerprint = Array(32).fill('AB').join(':');
  const { call } = setup({ androidFingerprints: [fingerprint] });
  const res = await call('/.well-known/assetlinks.json');
  assert.equal(res.status, 200);
  const [statement] = await res.json();
  assert.equal(statement.target.package_name, 'io.github.jorges15.anotado');
  assert.deepEqual(statement.target.sha256_cert_fingerprints, [fingerprint]);
  assert.equal((await setup().call('/.well-known/assetlinks.json')).status, 404);
});

test('lists the open sessions and signs out one device', async () => {
  const { call, json } = setup();
  const login = async (ua: string) =>
    (await json('/api/login', 'POST', { password: 'pw' }, { 'user-agent': ua })).headers.get('set-cookie')!.split(';')[0];
  const phone = await login('Mozilla/5.0 (Linux; Android 15) Chrome/140');
  const pc = await login('Mozilla/5.0 (Windows NT 10.0) Firefox/140');

  const { sessions } = await (await call('/api/sessions', { headers: { cookie: pc } })).json();
  assert.equal(sessions.length, 2);
  const mine = sessions.find((s: { current: boolean }) => s.current);
  const other = sessions.find((s: { current: boolean }) => !s.current);
  assert.match(mine.user_agent, /Windows/);
  assert.match(other.user_agent, /Android/);

  assert.equal((await call(`/api/sessions/${other.id}`, { method: 'DELETE', headers: { cookie: pc } })).status, 200);
  assert.equal((await call('/api/notes', { headers: { cookie: phone } })).status, 401);
  assert.equal((await call('/api/notes', { headers: { cookie: pc } })).status, 200);
  assert.equal((await call(`/api/sessions/${other.id}`, { method: 'DELETE', headers: { cookie: pc } })).status, 404);

  // Signing out this device from the list clears its cookie.
  const self = await call(`/api/sessions/${mine.id}`, { method: 'DELETE', headers: { cookie: pc } });
  assert.match(self.headers.get('set-cookie') ?? '', /anotado_session=;/);
  assert.equal((await call('/api/notes', { headers: { cookie: pc } })).status, 401);
});

test('logging out removes the session from the list', async () => {
  const { call, json, store } = setup();
  const cookie = (await json('/api/login', 'POST', { password: 'pw' })).headers.get('set-cookie')!.split(';')[0];
  assert.equal(store.listSessions().length, 1);
  await call('/api/logout', { method: 'POST', headers: { cookie } });
  assert.equal(store.listSessions().length, 0);
  assert.equal((await call('/api/notes', { headers: { cookie } })).status, 401);
});

test('changes the password in the app; changing ANOTADO_PASSWORD makes it win again', async () => {
  const store = new Store(':memory:');
  const make = (password: string) => {
    const { app } = createApp({ store, password, secret: 'secret' });
    const json = (path: string, body: unknown, cookie = '') =>
      app.request(path, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', cookie } });
    const login = async (pw: string) => {
      const res = await json('/api/login', { password: pw });
      return res.status === 200 ? res.headers.get('set-cookie')!.split(';')[0] : null;
    };
    return { app, json, login };
  };
  let server = make('password-do-env');
  const pc = (await server.login('password-do-env'))!;
  const phone = (await server.login('password-do-env'))!;

  assert.equal((await server.json('/api/password', { current: 'errada', password: 'nova-password' }, pc)).status, 400);
  assert.equal((await server.json('/api/password', { current: 'password-do-env', password: 'curta' }, pc)).status, 400);
  const changed = await server.json('/api/password', { current: 'password-do-env', password: 'nova-password' }, pc);
  assert.equal(changed.status, 200);
  const renewed = changed.headers.get('set-cookie')!.split(';')[0];

  // Every other device is signed out; this one has a new session.
  assert.equal((await server.app.request('/api/notes', { headers: { cookie: phone } })).status, 401);
  assert.equal((await server.app.request('/api/notes', { headers: { cookie: pc } })).status, 401);
  assert.equal((await server.app.request('/api/notes', { headers: { cookie: renewed } })).status, 200);
  assert.equal(await server.login('password-do-env'), null);
  assert.ok(await server.login('nova-password'));
  assert.deepEqual(await (await server.app.request('/api/password', { headers: { cookie: renewed } })).json(), { custom: true, totp: false });

  // After a restart with the same ANOTADO_PASSWORD, the app password still wins.
  server = make('password-do-env');
  assert.ok(await server.login('nova-password'));
  assert.equal(await server.login('password-do-env'), null);

  // A new ANOTADO_PASSWORD (the way back in) wins again.
  server = make('outra-do-env');
  assert.ok(await server.login('outra-do-env'));
  assert.equal(await server.login('nova-password'), null);
});

test('two-step verification: set up with a code, then required at sign in', async () => {
  const { codeAt, stepAt } = await import('../src/totp.ts');
  const { call, json, store } = setup();
  const cookie = (await json('/api/login', 'POST', { password: 'pw' })).headers.get('set-cookie')!.split(';')[0];
  const withCookie = (path: string, body: unknown) => json(path, 'POST', body, { cookie });

  const { secret, uri } = await (await withCookie('/api/totp/setup', {})).json();
  assert.match(uri, /^otpauth:\/\/totp\/Anotado%3A.+secret=/);
  assert.equal((await withCookie('/api/totp/enable', { code: '000000' })).status, 400);
  const now = Date.now();
  assert.equal((await withCookie('/api/totp/enable', { code: codeAt(secret, stepAt(now)) })).status, 200);
  assert.equal((await (await call('/api/password', { headers: { cookie } })).json()).totp, true);

  // The password alone no longer signs in.
  const noCode = await json('/api/login', 'POST', { password: 'pw' });
  assert.equal(noCode.status, 401);
  assert.equal((await noCode.json()).code_required, true);
  // The code used to turn it on cannot be used again; the next one works once.
  const next = codeAt(secret, stepAt(now) + 1);
  assert.equal((await json('/api/login', 'POST', { password: 'pw', code: codeAt(secret, stepAt(now)) })).status, 401);
  assert.equal((await json('/api/login', 'POST', { password: 'pw', code: next })).status, 200);
  assert.equal((await json('/api/login', 'POST', { password: 'pw', code: next })).status, 401);

  assert.equal((await withCookie('/api/totp/disable', { password: 'errada' })).status, 400);
  assert.equal((await withCookie('/api/totp/disable', { password: 'pw' })).status, 200);
  assert.equal((await json('/api/login', 'POST', { password: 'pw' })).status, 200);
  assert.equal(store.getMeta('totp'), undefined);
});

test('single sign-on: a trusted proxy header opens a session, only for the allowed users', async () => {
  const store = new Store(':memory:');
  const { app } = createApp({ store, password: 'pw', secret: 's', authHeader: 'Remote-User', authUsers: ['jorge'] });
  const session = (headers: Record<string, string>) => app.request('/api/session', { headers });

  const signedIn = await session({ 'Remote-User': 'jorge' });
  assert.equal((await signedIn.json()).authenticated, true);
  const cookie = signedIn.headers.get('set-cookie')!.split(';')[0];
  assert.equal((await app.request('/api/notes', { headers: { cookie } })).status, 200);
  assert.equal(store.listSessions().length, 1);

  assert.equal((await (await session({ 'Remote-User': 'outra' })).json()).authenticated, false);
  assert.equal((await (await session({})).json()).authenticated, false);

  // Without a trusted proxy the header is ignored: anyone could send it.
  const direct = createApp({ store: new Store(':memory:'), password: 'pw', secret: 's', authHeader: 'Remote-User', trustProxy: false });
  assert.equal((await (await direct.app.request('/api/session', { headers: { 'Remote-User': 'jorge' } })).json()).authenticated, false);
});

test('daily restore applies a reminder-only change exactly once', async () => {
  const { call, login, store, backupDir } = setup();
  await login();
  const reminder_at = Date.now() + 600000;
  store.upsert(makeNote());
  const file = 'anotado-2026-01-03.json';
  writeFileSync(join(backupDir, file), JSON.stringify({ notes: [makeNote({ reminder_at })] }));
  const restore = async () => (await call('/api/backups/' + file + '/restore', { method: 'POST' })).json();
  assert.equal((await restore()).restored, 1);
  assert.equal(store.get('n1')?.reminder_at, reminder_at);
  assert.equal((await restore()).restored, 0);
});
