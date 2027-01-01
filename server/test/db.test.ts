import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/db.ts';
import { validateNote } from '../src/notes.ts';
import { makeNote } from './helpers.ts';

test('last write wins', () => {
  const store = new Store(':memory:');
  store.upsert(makeNote({ updated_at: 2000, content: 'new' }));
  const stale = store.upsert(makeNote({ updated_at: 1500, content: 'old' }));
  assert.equal(stale.applied, false);
  assert.equal(store.get('n1')?.content, 'new');
});

test('keeps the original created_at', () => {
  const store = new Store(':memory:');
  store.upsert(makeNote({ created_at: 500 }));
  store.upsert(makeNote({ created_at: 900, updated_at: 2000 }));
  assert.equal(store.get('n1')?.created_at, 500);
});

test('concurrent edits from two devices keep a conflict copy', () => {
  const store = new Store(':memory:');
  store.upsert(makeNote({ updated_at: 1000 }), { client: 'phone' });
  // The PC edits on top of version 1000…
  store.upsert(makeNote({ updated_at: 2000, content: 'PC' }), { client: 'pc', base: 1000 });
  // …while the phone, offline, also edited on top of 1000.
  const result = store.upsert(makeNote({ updated_at: 3000, content: 'Telemóvel' }), { client: 'phone', base: 1000 }, 5000);
  assert.equal(result.applied, true);
  assert.equal(store.get('n1')?.content, 'Telemóvel');
  assert.ok(result.conflict);
  assert.equal(result.conflict.content, 'PC');
  assert.equal(result.conflict.title, 'Título (conflito)');
  assert.equal(store.all().length, 2);
});

test('the older side of a conflict becomes the copy', () => {
  const store = new Store(':memory:');
  store.upsert(makeNote({ updated_at: 1000 }), { client: 'phone' });
  store.upsert(makeNote({ updated_at: 3000, content: 'PC' }), { client: 'pc', base: 1000 });
  const result = store.upsert(makeNote({ updated_at: 2000, content: 'Telemóvel' }), { client: 'phone', base: 1000 });
  assert.equal(result.applied, false);
  assert.equal(store.get('n1')?.content, 'PC');
  assert.equal(result.conflict?.content, 'Telemóvel');
});

test('no conflict for consecutive edits from the same device', () => {
  const store = new Store(':memory:');
  store.upsert(makeNote({ updated_at: 1000 }), { client: 'pc', base: undefined });
  store.upsert(makeNote({ updated_at: 2000, content: 'a' }), { client: 'pc', base: 1000 });
  const result = store.upsert(makeNote({ updated_at: 3000, content: 'b' }), { client: 'pc', base: 1000 });
  assert.equal(result.conflict, undefined);
  assert.equal(store.all().length, 1);
});

test('no conflict when only metadata differs', () => {
  const store = new Store(':memory:');
  store.upsert(makeNote({ updated_at: 1000 }), { client: 'phone' });
  store.upsert(makeNote({ updated_at: 2000, color: 'blue' }), { client: 'pc', base: 1000 });
  const result = store.upsert(makeNote({ updated_at: 3000, pinned: true }), { client: 'phone', base: 1000 });
  assert.equal(result.conflict, undefined);
});

test('history keeps previous contents, throttled', () => {
  const store = new Store(':memory:');
  store.upsert(makeNote({ content: 'v1' }), {}, 0);
  store.upsert(makeNote({ content: 'v2', updated_at: 2000 }), {}, 1_000);
  store.upsert(makeNote({ content: 'v3', updated_at: 3000 }), {}, 2_000); // within 10 min: no snapshot
  store.upsert(makeNote({ content: 'v4', updated_at: 4000 }), {}, 20 * 60_000);
  assert.deepEqual(
    store.versions('n1').map((v) => v.note.content),
    ['v3', 'v1'],
  );
  store.upsert(makeNote({ content: 'v5', updated_at: 5000 }), { forceVersion: true }, 20 * 60_000 + 1);
  assert.equal(store.versions('n1')[0].note.content, 'v4');
});

test('metadata-only changes do not create versions', () => {
  const store = new Store(':memory:');
  store.upsert(makeNote());
  store.upsert(makeNote({ color: 'red', updated_at: 2000 }));
  assert.equal(store.versions('n1').length, 0);
});

test('purging the trash removes old trashed notes and their history', () => {
  const store = new Store(':memory:');
  store.upsert(makeNote({ id: 'a', deleted_at: 100 }));
  store.upsert(makeNote({ id: 'a', deleted_at: 100, content: 'x', updated_at: 2000 }));
  store.upsert(makeNote({ id: 'b', deleted_at: 5000 }));
  store.upsert(makeNote({ id: 'c' }));
  assert.deepEqual(store.purgeTrash(1000), ['a']);
  assert.equal(store.versions('a').length, 0);
  assert.deepEqual(store.all().map((n) => n.id).sort(), ['b', 'c']);
});

test('checklist sub-items keep their indent, other values are dropped', () => {
  const note = validateNote(
    makeNote({
      type: 'checklist',
      items: [
        { id: 'a', text: 'Talho', done: false },
        { id: 'b', text: 'Frango', done: false, indent: 1 },
        { id: 'c', text: 'x', done: false, indent: 7 as unknown as 1 },
      ],
    }),
  );
  assert.deepEqual(
    note.items.map((i) => i.indent),
    [undefined, 1, undefined],
  );
});

test('details round-trip, conflict copy and validation', () => {
  const store = new Store(':memory:');
  const file = { name: 'memo.txt', type: 'text/plain', data: 'YWJj' };
  const details = { folder: 'Work', tags: ['red'], tint: '#aa7722', files: [file] };
  const note = validateNote(makeNote({ details, updated_at: 1000 }));
  store.upsert(note, { client: 'a' });
  assert.deepEqual(store.all()[0].details, details);
  const edit = { ...note, updated_at: 2000, details: { ...details, files: [] } };
  const result = store.upsert(edit, { client: 'b', base: 500 });
  assert.deepEqual(result.conflict?.details, details);
  for (const bad of [{type:'text/html'}, {name:'../a'}, {data:'!'}, {data:'AAAA'.repeat(1400000)}]) {
    assert.throws(() => validateNote({ ...note, details: { ...details, files: [{ ...file, ...bad }] } }));
  }
});

test('migrates inline 1.6 notes and history once and keeps legacy exports readable', t => {
  const dir = mkdtempSync(join(tmpdir(), 'anotado-upgrade-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'anotado.db');
  const note = makeNote({ details: {
    tags: [], folder: '', tint: '', files: [{ name: 'file.txt', type: 'text/plain', data: 'YWJj' }],
  } });
  const old = new Store(path);
  old.upsert(makeNote());
  old.close();
  const db = new DatabaseSync(path);
  db.exec("DELETE FROM meta WHERE key='attachment-schema'; DROP TABLE attachments");
  db.prepare('UPDATE notes SET details=?').run(JSON.stringify(note.details));
  db.prepare('INSERT INTO note_versions(note_id, saved_at, data) VALUES (?,?,?)')
    .run(note.id, 1000, JSON.stringify(note));
  db.close();
  for (let i = 0; i < 2; i++) {
    const store = new Store(path);
    assert.deepEqual(store.all()[0].details, note.details);
    assert.equal(store.all()[0].updated_at, note.updated_at);
    assert.deepEqual(store.version(note.id, 1)?.note.details, note.details);
    assert.equal(store.all(false)[0].details?.files[0].data, undefined);
    store.close();
  }
  const check = new DatabaseSync(path);
  assert.equal(check.prepare('SELECT count(*) AS n FROM attachments').get()?.n, 1);
  check.close();
});

test('a conflict keeps independent flags and exactly one active reminder', () => {
  for (const updated_at of [2000, 4000]) {
    const store = new Store(':memory:');
    store.upsert(makeNote({ reminder_at: 6000 }));
    store.upsert(makeNote({ content: 'remote', updated_at: 3000, reminder_at: 6000 }), { client: 'a' });
    const result = store.upsert(makeNote({ content: 'local', updated_at, pinned: true, reminder_at: 8000 }),
      { client: 'b', base: 1000 });
    assert.equal(result.note.content, updated_at === 2000 ? 'remote' : 'local');
    assert.equal(result.note.pinned, true);
    assert.equal(result.note.reminder_at, 8000);
    assert.equal(result.conflict?.reminder_at, null);
    assert.deepEqual(store.dueReminders(9000).map(n => n.id), ['n1']);
    store.close();
  }
});

test('missing metadata bases require a decision instead of silently losing a pin', () => {
  for (const count of [64, 65]) {
    const store = new Store(':memory:');
    store.upsert(makeNote());
    for (let i = 1; i <= count; i++) {
      store.upsert(makeNote({ updated_at: 1000 + i, color: i % 2 ? 'blue' : 'yellow' }), { client: 'a' });
    }
    const edit = makeNote({ pinned: true, updated_at: 3000 });
    const options = { client: 'b', base: 1000, operation: 'pin' };
    const res = store.upsert(edit, options);
    if (count === 65) {
      assert.equal(res.metadataConflict, true);
      assert.equal(res.applied, false);
      store.upsert(edit, { ...options, choice: { revision: res.note.updated_at, local: true } });
    }
    assert.equal(store.get('n1')?.pinned, true);
    store.close();
  }
});

test('upgrading push ownership clears legacy deliveries once and keeps notes', t => {
  const dir = mkdtempSync(join(tmpdir(), 'anotado-subscriptions-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'notes.db');
  const db = new DatabaseSync(file);
  db.exec(`CREATE TABLE push_subscriptions (
    endpoint TEXT PRIMARY KEY, p256dh TEXT NOT NULL, auth TEXT NOT NULL, created_at INTEGER NOT NULL);
    INSERT INTO push_subscriptions VALUES ('old','public','auth',1);
    CREATE TABLE push_jobs (
      id TEXT, at INTEGER, endpoint TEXT, attempt INTEGER, next_at INTEGER, PRIMARY KEY(id,endpoint));
    INSERT INTO push_jobs VALUES ('n1',1,'old',1,2);`);
  db.close();
  const upgraded = new Store(file);
  assert.deepEqual(upgraded.subscriptions(), []);
  upgraded.upsert(makeNote());
  upgraded.addSubscription({ endpoint: 'new', keys: { p256dh: 'public', auth: 'auth' } }, 'current');
  upgraded.close();
  const reopened = new Store(file);
  assert.deepEqual(reopened.subscriptions().map(s => s.endpoint), ['new']);
  assert.equal(reopened.get('n1')?.title, makeNote().title);
  reopened.close();
  const check = new DatabaseSync(file);
  assert.equal(check.prepare('SELECT COUNT(*) AS n FROM push_jobs').get()?.n, 0);
  check.close();
});

test('a late creation reply preserves both bodies and independent metadata', () => {
  for (const updated_at of [2000, 4000]) {
    const db = new Store(':memory:');
    const first = { client: 'a', operation: 'create', origin: 'first' };
    db.upsert(makeNote(), first);
    db.upsert(makeNote({ content: 'remote', pinned: true, updated_at: 3000 }), { client: 'b', base: 1000 });
    const res = db.upsert(makeNote({ content: 'local', updated_at }), { ...first, operation: 'second' });
    assert.equal(res.note.pinned, true);
    assert.deepEqual(db.all().map(n => n.content).sort(), ['local', 'remote']);
    db.close();
  }
});

test('retry receipts survive restarts and more than 128 subsequent edits', t => {
  const dir = mkdtempSync(join(tmpdir(), 'anotado-retry-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'notes.db');
  let db = new Store(file);
  db.upsert(makeNote());
  const sent = makeNote({ content: 'once', updated_at: 1200 });
  const operation = { client: 'b', operation: 'original', base: 1000 };
  db.upsert(sent, operation);
  for (let i = 1; i <= 129; i++) {
    db.upsert(makeNote({ content: 'remote ' + i, updated_at: 1200 + i }),
      { client: 'a', operation: 'edit' + i, base: 1199 + i });
    if (i < 127) continue;
    db.close();
    db = new Store(file);
    const replay = db.upsert(sent, operation);
    assert.equal(replay.applied, false);
    assert.equal(replay.note.content, 'remote ' + i);
    assert.equal(db.all().length, 1);
  }
  db.upsert({ ...sent, content: 'different' }, { ...operation, operation: 'distinct' });
  assert.equal(db.all().length, 2);
  db.close();
});
