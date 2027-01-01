import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.ts';
import { LegacySessions, SESSION_COOKIE, Sessions } from '../src/auth.ts';
import { encryptForTest } from '../src/colornote.ts';
import { Store } from '../src/db.ts';
import { makeNote } from './helpers.ts';

function setup(file = ':memory:') {
  const store = new Store(file);
  const { app } = createApp({ store, password: 'pw', secret: 'secret', version: '9.9.9' });
  let cookie = '';
  const call = (path: string, init: RequestInit = {}) =>
    app.request(path, { ...init, headers: { cookie, ...(init.headers as Record<string, string>) } });
  const json = (path: string, method: string, body: unknown, headers: Record<string, string> = {}) =>
    call(path, { method, body: JSON.stringify(body), headers: { 'content-type': 'application/json', ...headers } });
  const login = async () => {
    const res = await json('/api/login', 'POST', { password: 'pw' });
    cookie = res.headers.get('set-cookie')!.split(';')[0];
  };
  return { store, call, json, login };
}

test('requires login', async () => {
  const { call, json, login } = setup();
  assert.equal((await call('/api/notes')).status, 401);
  assert.equal((await json('/api/login', 'POST', { password: 'nope' })).status, 401);
  await login();
  assert.equal((await call('/api/notes')).status, 200);
});

test('session and health report version and server time', async () => {
  const { call } = setup();
  const session = await (await call('/api/session')).json();
  assert.equal(session.authenticated, false);
  assert.equal(session.version, '9.9.9');
  assert.ok(Math.abs(session.now - Date.now()) < 5000);
  assert.equal((await (await call('/api/health')).json()).version, '9.9.9');
});

test('PUT detects concurrent edits from different devices', async () => {
  const { json, login, store } = setup();
  await login();
  await json('/api/notes/n1', 'PUT', makeNote(), { 'x-client-id': 'phone' });
  await json('/api/notes/n1', 'PUT', { ...makeNote({ content: 'PC', updated_at: 2000 }), synced: 1000 }, { 'x-client-id': 'pc' });
  const res = await json(
    '/api/notes/n1',
    'PUT',
    { ...makeNote({ content: 'phone', updated_at: 3000 }), synced: 1000 },
    { 'x-client-id': 'phone' },
  );
  const body = await res.json();
  assert.equal(body.applied, true);
  assert.equal(body.conflict.content, 'PC');
  assert.equal(store.all().length, 2);
});

test('history can be listed and restored', async () => {
  const { json, call, login, store } = setup();
  await login();
  await json('/api/notes/n1', 'PUT', makeNote({ content: 'original' }));
  await json('/api/notes/n1', 'PUT', makeNote({ content: 'changed', updated_at: 2000 }));
  const { versions } = await (await call('/api/notes/n1/versions')).json();
  assert.equal(versions.length, 1);
  assert.equal(versions[0].note.content, 'original');

  const res = await call(`/api/notes/n1/versions/${versions[0].id}/restore`, { method: 'POST' });
  assert.equal((await res.json()).note.content, 'original');
  assert.equal(store.get('n1')?.content, 'original');
  // The overwritten content is itself kept in the history.
  assert.equal(store.versions('n1')[0].note.content, 'changed');
});

test('imports a ColorNote backup with a colour mapping', async () => {
  const { call, json, login, store } = setup();
  await login();
  const backup = new Uint8Array(encryptForTest(
    Buffer.from(
      JSON.stringify([
        { uuid: 'u1', title: 'Lista', note: '[ ] Pão', type: 16, color_index: 4, created_date: 1, modified_date: 2 },
        { uuid: 'u2', title: 'Texto', note: 'Olá', type: 0, color_index: 1, created_date: 1, modified_date: 2 },
      ]),
    ),
  ));
  const preview = await (
    await call('/api/colornote/preview', { method: 'POST', body: backup, headers: { 'x-backup-password': '0000' } })
  ).json();
  assert.equal(preview.records.length, 2);
  assert.deepEqual(
    preview.colors.map((c: { index: number; suggested: string }) => [c.index, c.suggested]),
    [
      [1, 'red'],
      [4, 'green'],
    ],
  );

  const result = await (await json('/api/colornote/import', 'POST', { records: preview.records, colors: { 4: 'blue' } })).json();
  assert.deepEqual(result, { imported: 2, total: 2 });
  assert.equal(store.get('cn-u1')?.color, 'blue');
  assert.equal(store.get('cn-u1')?.type, 'checklist');
  assert.equal(store.get('cn-u2')?.color, 'red');

  const bad = await call('/api/colornote/preview', { method: 'POST', body: backup, headers: { 'x-backup-password': 'x' } });
  assert.equal(bad.status, 400);
});

test('an active session older than a day is renewed', async () => {
  const store = new Store(':memory:');
  const { app } = createApp({ store, password: 'pw', secret: 'secret' });
  const sessions = new Sessions('secret', 'pw', store);
  const day = 24 * 60 * 60 * 1000;
  const cookieOf = (res: Response) => res.headers.get('set-cookie')?.split(';')[0].split('=')[1];

  const fresh = await app.request('/api/session', { headers: { cookie: `${SESSION_COOKIE}=${sessions.create('UA')}` } });
  assert.equal((await fresh.json()).authenticated, true);
  assert.equal(fresh.headers.get('set-cookie'), null);

  // A cookie last sent two days ago is sent again, for the same session.
  const token = sessions.create('UA', Date.now() - 2 * day);
  const old = await app.request('/api/session', { headers: { cookie: `${SESSION_COOKIE}=${token}` } });
  assert.equal((await old.json()).authenticated, true);
  assert.equal(cookieOf(old), token);

  // Unused for more than 400 days: expired.
  const unused = sessions.create('UA', Date.now() - 401 * day);
  const expired = await app.request('/api/session', { headers: { cookie: `${SESSION_COOKIE}=${unused}` } });
  assert.equal((await expired.json()).authenticated, false);
  assert.equal(expired.headers.get('set-cookie'), null);
});

test('cookies from before 1.3 still work and are swapped for a recorded session', async () => {
  const store = new Store(':memory:');
  const { app } = createApp({ store, password: 'pw', secret: 'secret' });
  const legacy = new LegacySessions('secret', 'pw').create();
  assert.equal((await app.request('/api/notes', { headers: { cookie: `${SESSION_COOKIE}=${legacy}` } })).status, 200);
  const res = await app.request('/api/session', { headers: { cookie: `${SESSION_COOKIE}=${legacy}`, 'user-agent': 'Telemóvel' } });
  assert.equal((await res.json()).authenticated, true);
  const swapped = res.headers.get('set-cookie')!.split(';')[0].split('=')[1];
  assert.match(swapped, /^s\./);
  assert.equal(store.listSessions()[0].user_agent, 'Telemóvel');
});

test('legacy updates preserve attachments and history restores removed files', async () => {
  const { json, call, login, store } = setup();
  await login();
  const details = { folder: 'Work', tags: ['red'], tint: '', files: [{ name: 'a.txt', type: 'text/plain', data: 'YWJj' }] };
  await json('/api/notes/n1', 'PUT', makeNote({ details }));
  await json('/api/notes/n1', 'PUT', makeNote({ updated_at: 2000 }));
  assert.deepEqual(store.get('n1')?.details, details);
  await json('/api/notes/n1', 'PUT', makeNote({ details: { ...details, files: [] }, updated_at: 3000 }));
  assert.deepEqual(store.get('n1')?.details?.files, []);
  const version = store.versions('n1')[0];
  await call('/api/notes/n1/versions/' + version.id + '/restore', { method: 'POST' });
  assert.deepEqual(store.get('n1')?.details, details);
});

test('delete requires the exact trash revision, keeps restored history and rejects stale uploads', async () => {
  const { call, json, login, store } = setup();
  await login();
  const url = '/api/notes/n1';
  const remove = (revision?: number) => call(url, {
    method: 'DELETE', headers: revision ? { 'X-Note-Revision': String(revision) } : {},
  });
  const original = makeNote({ deleted_at: 1000 });
  await json(url, 'PUT', original);
  assert.equal((await remove()).status, 409);
  await json(url, 'PUT', makeNote({ content: 'Recovered', updated_at: 2000 }));
  assert.equal((await remove(1000)).status, 409);
  assert.equal((await remove(2000)).status, 409);
  assert.equal(store.get('n1')?.content, 'Recovered');
  assert.equal(store.versions('n1').length, 1);
  await json(url, 'PUT', makeNote({ deleted_at: 3000, updated_at: 3000 }));
  assert.equal((await remove(1000)).status, 409);
  assert.equal((await remove(3000)).status, 200);
  assert.equal((await remove(3000)).status, 200);
  assert.equal((await json(url, 'PUT', original)).status, 410);
  assert.equal(store.get('n1'), undefined);
  assert.equal(store.versions('n1').length, 0);
  await json('/api/import', 'POST', { notes: [original] });
  assert.equal(store.wasRemoved('n1'), false);
  store.purgeTrash(2000);
  assert.equal((await json(url, 'PUT', original)).status, 410);
});

test('unchanged reads skip attachments, edits and deletion invalidate the generation', async () => {
  const { call, login, store } = setup();
  await login();
  store.upsert(makeNote());
  const { generation } = await (await call('/api/notes')).json();
  const check = async (value: string) => (await call('/api/notes', { headers: { 'X-Notes-Generation': value } })).json();
  const cached = await check(generation);
  assert.equal(cached.unchanged, true);
  assert.equal(cached.notes, undefined);
  store.upsert(makeNote({ content: 'changed' }));
  const fresh = await check(generation);
  assert.equal(fresh.notes[0].content, 'changed');
  assert.ok(fresh.notes[0].updated_at > 1000);
  store.delete('n1');
  assert.deepEqual((await check(fresh.generation)).notes, []);
});

test('a conflict with a full Unicode title can be exported and restored, including old backups', async () => {
  const { call, json, login, store } = setup();
  await login();
  const title = '😀'.repeat(500);
  store.upsert(makeNote({ title, updated_at: 3000 }), { client: 'a' });
  const { conflict } = store.upsert(makeNote({ content: 'B', updated_at: 4000 }), { client: 'b', base: 1000 });
  assert.ok(conflict && conflict.title.length <= 1000 && Buffer.from(conflict.title).toString() === conflict.title);
  const data = await (await call('/api/export')).json();
  assert.equal((await json('/api/import', 'POST', data)).status, 200);
  const old = { notes: [makeNote({ id: 'legacy', title: title + ' (conflito)' })] };
  assert.equal((await json('/api/import/validate', 'POST', old)).status, 200);
  assert.equal(store.get('legacy'), undefined);
  assert.equal((await json('/api/import', 'POST', old)).status, 200);
  assert.equal(store.get('legacy')?.title, title);
  const invalid = await json('/api/import/validate', 'POST', { notes: [makeNote(), { id: 'x' }] });
  assert.equal(invalid.status, 400);
  assert.match((await invalid.json()).error, /Note 2/);
});

test('removing a recently added attachment bypasses the history interval', () => {
  const store = new Store(':memory:');
  const files = [{ type: 'text/plain', name: 'a.txt', data: 'YWJj' }];
  const details = { folder: '', tint: '', tags: [], files };
  store.upsert(makeNote());
  store.upsert(makeNote({ details, updated_at: 2000 }));
  store.upsert(makeNote({ details: { ...details, files: [] }, updated_at: 3000 }));
  assert.deepEqual(store.versions('n1')[0].note.details?.files, files);
});

test('merge unrelated offline settings edits and reject conflicting ones', async () => {
  const { call, json, login } = setup();
  await login();
  const base = { color_names: {}, templates: [], order: [] };
  const template = { id: 'a', name: 'A', title: '', color: 'blue', type: 'text', items: [], content: '' };
  const put = (changes: object) => json('/api/settings', 'PUT', { ...base, base, ...changes });
  await put({ color_names: { green: 'Work' }, templates: [template] });
  const merged = await put({ order: ['n1'], templates: [{ ...template, id: 'b' }] });
  assert.deepEqual(await merged.json(), {
    color_names: { green: 'Work' }, order: ['n1'], templates: [template, { ...template, id: 'b' }],
  });
  assert.equal((await put({ color_names: { green: 'Home' } })).status, 409);
  assert.equal((await put({ templates: [{ ...template, name: 'B' }] })).status, 409);
  assert.equal((await (await call('/api/settings')).json()).color_names.green, 'Work');
});

test('incremental sync, deduplication, versions, collection and old clients', async () => {
  const { call, json, login, store } = setup();
  const headers = { 'X-Anotado-Sync': '2' };
  const sync = async (generation = '') => (await call('/api/notes', {
    headers: { ...headers, 'X-Notes-Generation': generation },
  })).json();
  assert.equal((await call('/api/attachments/unknown')).status, 401);
  await login();
  const first = await sync();
  const details = { folder: '', tags: [], tint: '', files: [{ name: 'one.txt', type: 'text/plain', data: 'YWJj' }] };
  const note = makeNote({ details });
  const reply = await (await json('/api/notes/n1', 'PUT', note, headers)).json();
  const file = reply.note.details.files[0];
  assert.equal(file.data, undefined);
  assert.match(file.blob, /^[0-9a-f]{64}$/);
  assert.equal((await (await call('/api/attachments/' + file.blob)).json()).data, 'YWJj');
  assert.equal((await sync(first.generation)).notes.length, 1);
  const second = await sync();
  assert.equal((await sync(second.generation)).unchanged, true);
  const edit = { ...reply.note, title: 'Edited', updated_at: 3000 };
  assert.equal((await json('/api/notes/n1', 'PUT', edit, headers)).status, 200);
  assert.equal(store.get('n1')?.details?.files[0].data, 'YWJj');
  store.upsert(makeNote({ id: 'n2', details }));
  store.delete('n1');
  const delta = await sync(second.generation);
  assert.deepEqual(delta.removed, ['n1']);
  assert.deepEqual(delta.notes.map((n: {id:string}) => n.id), ['n2']);
  assert.equal((await sync('expired')).removed, undefined);
  for (let i = 1; i <= 12; i++)
    store.upsert(makeNote({ id: 'n2', title: String(i), updated_at: 1000 + i }), { forceVersion: true });
  const page = async (suffix = '') => (await call('/api/notes/n2/versions' + suffix, { headers })).json();
  const versions = await page();
  assert.equal(versions.more, true);
  assert.equal(versions.retained.length, 12);
  assert.equal(versions.versions.length, 10);
  const last = await page('?before=' + versions.versions[9].id);
  assert.equal(last.versions.length, 2);
  assert.deepEqual(last.versions[1].note.details.files[0], file);
  store.collectAttachments();
  assert.equal(store.attachment(file.blob), 'YWJj');
  const id = last.versions[1].id;
  await json('/api/notes/n2/versions/' + id + '/restore', 'POST', {});
  assert.deepEqual((await (await call('/api/notes')).json()).notes[0].details, details);
  store.delete('n2');
  store.collectAttachments();
  assert.equal(store.attachment(file.blob), undefined);
  assert.equal((await json('/api/notes/n1', 'PUT', edit, headers)).status, 424);
});

test('disjoint metadata merges in either clock order, incompatible reminders require a choice', async () => {
  for (const [left, right] of [
    [{ reminder_at: 6000 }, { pinned: true }],
    [{ deleted_at: 1500 }, { pinned: true }],
    [{ archived: true }, { color: 'blue' as const }],
    [{ content: 'edited' }, { pinned: true }],
  ]) for (const reverse of [true, false]) {
    const { store, login, json } = setup();
    await login();
    store.upsert(makeNote());
    const changes = reverse ? [right, left] : [left, right];
    for (const [i, change] of changes.entries()) {
      const updated_at = reverse ? 3000 - i : 2000 + i;
      const res = await json('/api/notes/n1', 'PUT', { ...makeNote({ ...change, updated_at }), synced: 1000 },
        { 'x-client-id': String(i) });
      assert.equal(res.status, 200);
    }
    assert.equal(store.all().length, 1);
    const note = store.get('n1')!;
    assert.deepEqual(note, { ...note, ...left, ...right });
    store.close();
  }
  const { store, login, json } = setup();
  await login();
  store.upsert(makeNote());
  store.upsert(makeNote({ reminder_at: 6000, updated_at: 2000 }));
  const res = await json('/api/notes/n1', 'PUT', { ...makeNote({ reminder_at: 7000, updated_at: 3000 }), synced: 1000 });
  assert.equal(res.status, 409);
  assert.equal(store.get('n1')?.reminder_at, 6000);
  for (const local of [false, true]) {
    const answer = await json('/api/notes/n1', 'PUT', {
      ...makeNote({ reminder_at: 7000, updated_at: 3000 }), synced: 1000,
      choice: { revision: 2000, local },
    });
    assert.equal(answer.status, 200);
    assert.equal(store.get('n1')?.reminder_at, local ? 7000 : 6000);
  }
});

test('retrying a committed operation creates a single conflict copy', async () => {
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const dir = mkdtempSync(join(tmpdir(), 'anotado-receipts-'));
  const file = join(dir, 'notes.db');
  const initial = new Store(file);
  initial.upsert(makeNote());
  initial.upsert(makeNote({ content: 'A', updated_at: 3000 }), { client: 'a' });
  initial.close();
  for (let i = 0; i < 4; i++) {
    const { store, login, json } = setup(file);
    await login();
    const res = await json('/api/notes/n1', 'PUT', {
      ...makeNote({ content: 'B', updated_at: 2000 }), synced: 1000, operation: 'stable',
    }, { 'x-client-id': 'b' });
    assert.equal(res.status, 200);
    assert.deepEqual(store.all().map(n => n.content).sort(), ['A', 'B']);
    store.close();
  }
  rmSync(dir, { recursive: true, force: true });
});
