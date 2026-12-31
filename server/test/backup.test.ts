import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dailyBackup } from '../src/backup.ts';
import { Store } from '../src/db.ts';
import { makeNote } from './helpers.ts';

test('writes one snapshot per day and prunes old ones', () => {
  const dir = mkdtempSync(join(tmpdir(), 'anotado-backup-'));
  const store = new Store(':memory:');
  store.upsert(makeNote());
  for (const day of ['2026-01-01', '2026-01-02', '2026-01-03']) writeFileSync(join(dir, `anotado-${day}.json`), '{}');

  const file = dailyBackup(store, dir, 3, new Date(2026, 0, 10, 12));
  assert.ok(file?.endsWith('anotado-2026-01-10.json'));
  assert.equal(JSON.parse(readFileSync(file!, 'utf8')).notes.length, 1);
  assert.deepEqual(readdirSync(dir).sort(), ['anotado-2026-01-02.json', 'anotado-2026-01-03.json', 'anotado-2026-01-10.json']);

  assert.equal(dailyBackup(store, dir, 3, new Date(2026, 0, 10, 18)), null);
});

test('copies a backup to WebDAV, keeping the error when it fails', async () => {
  const { WebDavUploader } = await import('../src/remote.ts');
  const { mkdtempSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'anotado-remote-'));
  const file = join(dir, 'anotado-2026-01-02.json');
  writeFileSync(file, '{"notes":[]}');

  const calls: { url: string; auth: string | null; body: string }[] = [];
  let status = 201;
  const fake = (async (url: string, init: RequestInit) => {
    calls.push({ url, auth: new Headers(init.headers).get('authorization'), body: Buffer.from(await new Response(init.body).arrayBuffer()).toString() });
    return new Response(null, { status });
  }) as unknown as typeof fetch;

  const up = new WebDavUploader('https://user:secret@cloud.example/dav/Anotado', 'jo', 'pw', fake);
  assert.equal(up.status.target, 'https://cloud.example/dav/Anotado/');
  assert.equal(up.pending('anotado-2026-01-02.json'), true);
  assert.equal(await up.upload(file, 10), true);
  assert.equal(calls[0].url, 'https://cloud.example/dav/Anotado/anotado-2026-01-02.json');
  assert.equal(calls[0].auth, `Basic ${Buffer.from('jo:pw').toString('base64')}`);
  assert.equal(calls[0].body, '{"notes":[]}');
  assert.equal(up.pending('anotado-2026-01-02.json'), false);

  // Credentials in the URL are used when no user is given.
  const fromUrl = new WebDavUploader('https://ana:s%40l@cloud.example/dav', undefined, undefined, fake);
  await fromUrl.upload(file);
  assert.equal(calls[1].auth, `Basic ${Buffer.from('ana:s@l').toString('base64')}`);

  status = 409;
  assert.equal(await up.upload(file, 20), false);
  assert.match(up.status.last_error!.message, /409/);
  assert.equal(up.status.last_ok?.at, 10);
});

test('WebDAV copies are encrypted when a key is set, and the script decrypts them', async () => {
  const { WebDavUploader } = await import('../src/remote.ts');
  const { decryptBackup, isEncryptedBackup } = await import('../src/backup-crypto.ts');
  const { execFileSync } = await import('node:child_process');
  const dir = mkdtempSync(join(tmpdir(), 'anotado-enc-'));
  const file = join(dir, 'anotado-2026-02-03.json');
  writeFileSync(file, '{"notes":["segredo"]}');
  const key = 'uma-frase-passe-comprida';

  let sent: { url: string; body: Buffer } | undefined;
  const fake = (async (url: string, init: RequestInit) => {
    sent = { url, body: Buffer.from(await new Response(init.body).arrayBuffer()) };
    assert.equal(new Headers(init.headers).get('Content-Length'), String(sent.body.length));
    return new Response(null, { status: 201 });
  }) as unknown as typeof fetch;
  const up = new WebDavUploader('https://cloud.example/dav', 'u', 'p', fake, key);
  assert.equal(up.status.encrypted, true);
  assert.equal(await up.upload(file), true);
  assert.equal(sent!.url, 'https://cloud.example/dav/anotado-2026-02-03.json.enc');
  assert.ok(isEncryptedBackup(sent!.body));
  assert.ok(!sent!.body.includes(Buffer.from('segredo')));
  assert.equal(decryptBackup(sent!.body, key).toString(), '{"notes":["segredo"]}');
  assert.throws(() => decryptBackup(sent!.body, 'outra-frase-passe-comprida'), /Wrong key/);
  // A tampered byte is detected.
  const tampered = Buffer.from(sent!.body);
  tampered[40] ^= 1;
  assert.throws(() => decryptBackup(tampered, key));

  const encFile = join(dir, 'copy.enc');
  writeFileSync(encFile, sent!.body);
  const out = execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/decrypt-backup.ts', encFile], {
    env: { ...process.env, BACKUP_ENCRYPTION_KEY: key },
  });
  assert.equal(out.toString(), '{"notes":["segredo"]}');
});

test('snapshots are written one note at a time and failures leave no partial file', async () => {
  const { exportStream, readBackup } = await import('../src/backup.ts');
  const dir = mkdtempSync(join(tmpdir(), 'anotado-stream-'));
  const store = new Store(':memory:');
  const details = { folder: '', tags: [], tint: '', files: [
    { name: 'café.txt', type: 'text/plain', data: Buffer.alloc(100000, 65).toString('base64') },
  ] };
  for (let i = 1; i <= 3; i++) store.upsert(makeNote({ id: String(i), details, updated_at: i }));
  const expected = store.all();
  store.all = () => { throw Error('unexpected full materialization'); };
  const iterate = store.backupNotes.bind(store);
  store.backupNotes = function* () {
    yield expected[0];
    throw Error('interrupted snapshot');
  };
  assert.throws(() => dailyBackup(store, dir, 2), /interrupted/);
  assert.deepEqual(readdirSync(dir), []);
  store.backupNotes = iterate;
  const file = dailyBackup(store, dir, 2)!;
  assert.deepEqual(readBackup(file), expected);
  const response = new Response(exportStream(store));
  store.delete('1');
  assert.deepEqual((await response.json()).notes, expected);
  store.close();
});

test('WebDAV transfers large snapshots in blocks with and without encryption', async t => {
  const { createServer } = await import('node:http');
  const { WebDavUploader } = await import('../src/remote.ts');
  const { decryptBackup } = await import('../src/backup-crypto.ts');
  const dir = mkdtempSync(join(tmpdir(), 'anotado-dav-'));
  const file = join(dir, 'snapshot.json');
  const original = Buffer.from(JSON.stringify({ notes: ['á'.repeat(150000)] }));
  writeFileSync(file, original);
  let received = Buffer.alloc(0);
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    received = Buffer.concat(chunks);
    res.writeHead(Number(req.headers['content-length']) === received.length ? 201 : 400).end();
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.close(); });
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  for (const key of [undefined, 'chave-temporaria-de-teste']) {
    const up = new WebDavUploader(`http://127.0.0.1:${addr.port}/`, undefined, undefined, fetch, key);
    assert.ok(await up.upload(file), up.status.last_error?.message);
    assert.deepEqual(key ? decryptBackup(received, key) : received, original);
  }
});
