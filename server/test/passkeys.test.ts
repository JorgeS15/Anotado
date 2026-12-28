import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { createApp } from '../src/app.ts';
import { Store } from '../src/db.ts';

const ORIGIN = 'http://localhost';
const b64 = (buf: Buffer) => buf.toString('base64url');

/** A software authenticator, as a phone would act for WebAuthn. */
function authenticator(kind: 'ec' | 'ed25519' = 'ec') {
  const { publicKey, privateKey } =
    kind === 'ec' ? generateKeyPairSync('ec', { namedCurve: 'P-256' }) : generateKeyPairSync('ed25519');
  const id = b64(Buffer.from(`cred-${Math.random()}`));
  let counter = 0;
  const authData = (rpId: string) => {
    const data = Buffer.alloc(37);
    createHash('sha256').update(rpId).digest().copy(data, 0);
    data[32] = 0x05; // user present + verified
    data.writeUInt32BE(++counter, 33);
    return data;
  };
  const clientData = (type: string, challenge: string, origin = ORIGIN) =>
    Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
  return {
    id,
    create(challenge: string, origin = ORIGIN) {
      return {
        id,
        clientDataJSON: b64(clientData('webauthn.create', challenge, origin)),
        authenticatorData: b64(authData(new URL(origin).hostname)),
        publicKey: b64(publicKey.export({ format: 'der', type: 'spki' }) as Buffer),
        publicKeyAlgorithm: kind === 'ec' ? -7 : -8,
        name: 'Telemóvel',
      };
    },
    get(challenge: string, origin = ORIGIN, key: KeyObject = privateKey) {
      const cd = clientData('webauthn.get', challenge, origin);
      const ad = authData(new URL(origin).hostname);
      const signed = Buffer.concat([ad, createHash('sha256').update(cd).digest()]);
      return {
        id,
        clientDataJSON: b64(cd),
        authenticatorData: b64(ad),
        signature: b64(sign(kind === 'ec' ? 'sha256' : null, signed, key)),
      };
    },
  };
}

function setup() {
  const store = new Store(':memory:');
  const { app } = createApp({ store, password: 'pw', secret: 'secret' });
  const json = (path: string, body: unknown, cookie = '') =>
    app.request(ORIGIN + path, {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'content-type': 'application/json', cookie },
    });
  const login = async () => (await json('/api/login', { password: 'pw' })).headers.get('set-cookie')!.split(';')[0];
  return { store, app, json, login };
}

for (const kind of ['ec', 'ed25519'] as const) {
  test(`registers a passkey and signs in with it (${kind})`, async () => {
    const { app, json, login, store } = setup();
    const cookie = await login();
    const device = authenticator(kind);

    const options = await (await json('/api/passkeys/options', {}, cookie)).json();
    assert.equal(options.rp.id, 'localhost');
    const created = await json('/api/passkeys', device.create(options.challenge), cookie);
    assert.equal(created.status, 201);
    assert.equal((await created.json()).passkey.name, 'Telemóvel');

    assert.equal((await (await app.request(ORIGIN + '/api/session')).json()).passkeys, true);
    const { challenge } = await (await json('/api/passkeys/login/options', {})).json();
    const res = await json('/api/passkeys/login', device.get(challenge));
    assert.equal(res.status, 200);
    const session = res.headers.get('set-cookie')!.split(';')[0];
    assert.equal((await app.request(ORIGIN + '/api/notes', { headers: { cookie: session } })).status, 200);
    assert.ok(store.listPasskeys()[0].last_used);
  });
}

test('refuses replayed challenges, other origins, wrong keys and unauthenticated registration', async () => {
  const { json, login } = setup();
  const cookie = await login();
  const device = authenticator();
  const options = await (await json('/api/passkeys/options', {}, cookie)).json();

  // Registration needs a signed-in device.
  assert.equal((await json('/api/passkeys', device.create(options.challenge))).status, 401);
  assert.equal((await json('/api/passkeys', device.create(options.challenge), cookie)).status, 201);
  // A challenge serves once.
  assert.equal((await json('/api/passkeys', authenticator().create(options.challenge), cookie)).status, 400);

  const ask = async () => (await (await json('/api/passkeys/login/options', {})).json()).challenge;
  // Signed for another site.
  assert.equal((await json('/api/passkeys/login', device.get(await ask(), 'https://phishing.example'))).status, 401);
  // Signed by another key.
  const forged = device.get(await ask(), ORIGIN, generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey);
  assert.equal((await json('/api/passkeys/login', forged)).status, 401);
  // Same challenge twice.
  const challenge = await ask();
  assert.equal((await json('/api/passkeys/login', device.get(challenge))).status, 200);
  assert.equal((await json('/api/passkeys/login', device.get(challenge))).status, 401);
  // A challenge that was never handed out.
  assert.equal((await json('/api/passkeys/login', device.get('inventado'))).status, 401);
});

test('lists and removes passkeys without exposing their keys', async () => {
  const { app, json, login } = setup();
  const cookie = await login();
  const device = authenticator();
  const options = await (await json('/api/passkeys/options', {}, cookie)).json();
  await json('/api/passkeys', device.create(options.challenge), cookie);
  const { passkeys } = await (await app.request(ORIGIN + '/api/passkeys', { headers: { cookie } })).json();
  assert.equal(passkeys.length, 1);
  assert.equal(passkeys[0].public_key, undefined);
  const del = await app.request(ORIGIN + `/api/passkeys/${passkeys[0].id}`, { method: 'DELETE', headers: { cookie } });
  assert.equal(del.status, 200);
  assert.equal((await (await app.request(ORIGIN + '/api/session')).json()).passkeys, false);
});
