import { createHash, createPublicKey, randomBytes, timingSafeEqual, verify } from 'node:crypto';
import { ValidationError } from './notes.ts';

/**
 * Passkeys (WebAuthn) for one account, with no dependencies.
 *
 * The browser hands over the new credential's public key already in SPKI form
 * (AuthenticatorAttestationResponse.getPublicKey()), so no CBOR or attestation
 * parsing is needed: registration only checks the challenge, origin and
 * relying party, and sign-in verifies the assertion signature with node:crypto.
 */

export interface PasskeyRecord {
  id: string;
  name: string;
  /** SPKI DER, base64url. */
  public_key: string;
  /** COSE algorithm: -7 ES256, -257 RS256, -8 EdDSA. */
  alg: number;
  sign_count: number;
  created_at: number;
  last_used: number | null;
}

export interface PasskeyStore {
  insertPasskey(passkey: PasskeyRecord): void;
  getPasskey(id: string): PasskeyRecord | undefined;
  listPasskeys(): PasskeyRecord[];
  updatePasskeyUse(id: string, signCount: number, at: number): void;
  deletePasskey(id: string): boolean;
}

const ALGORITHMS = [-7, -257, -8];
const CHALLENGE_TTL = 5 * 60 * 1000;
/** WebAuthn's user handle: preserve the original handle for the owner. */
const USER_ID = Buffer.from('anotado-user').toString('base64url');

const b64 = (buf: Buffer) => buf.toString('base64url');
const unb64 = (text: unknown, field: string): Buffer => {
  if (typeof text !== 'string' || !/^[A-Za-z0-9_-]*$/.test(text) || text.length > 20_000) {
    throw new ValidationError(`${field} must be base64url`);
  }
  return Buffer.from(text, 'base64url');
};

export class PasskeyError extends Error {}

interface ClientData {
  type: string;
  challenge: string;
  origin: string;
}

/** The parts of authenticator data needed here (WebAuthn §6.1). */
function parseAuthData(data: Buffer) {
  if (data.length < 37) throw new PasskeyError('authenticator data is too short');
  return { rpIdHash: data.subarray(0, 32), flags: data[32], signCount: data.readUInt32BE(33) };
}

export class Passkeys {
  private store: PasskeyStore;
  /** Challenges handed out and not used yet, by value, with when they expire. */
  private challenges = new Map<string, { kind: 'create' | 'get'; expires: number }>();

  private account: string;
  constructor(store: PasskeyStore, account = '') {
    this.account = account;
    this.store = store;
  }

  private challenge(kind: 'create' | 'get', now: number): string {
    for (const [value, c] of this.challenges) if (c.expires < now) this.challenges.delete(value);
    const value = b64(randomBytes(32));
    this.challenges.set(value, { kind, expires: now + CHALLENGE_TTL });
    return value;
  }

  private takeChallenge(value: string, kind: 'create' | 'get', now: number) {
    const c = this.challenges.get(value);
    this.challenges.delete(value);
    if (!c || c.kind !== kind || c.expires < now) throw new PasskeyError('the request expired; try again');
  }

  /** Checks clientDataJSON and the relying party of a response for `origin`. */
  private check(clientDataJSON: Buffer, authData: Buffer, type: 'webauthn.create' | 'webauthn.get', origin: string, now: number) {
    let client: ClientData;
    try {
      client = JSON.parse(clientDataJSON.toString('utf8'));
    } catch {
      throw new PasskeyError('invalid client data');
    }
    if (client.type !== type) throw new PasskeyError('wrong ceremony');
    this.takeChallenge(client.challenge, type === 'webauthn.create' ? 'create' : 'get', now);
    if (client.origin !== origin) throw new PasskeyError('wrong origin');
    const auth = parseAuthData(authData);
    const rpIdHash = createHash('sha256').update(new URL(origin).hostname).digest();
    if (!timingSafeEqual(auth.rpIdHash, rpIdHash)) throw new PasskeyError('wrong relying party');
    // User present.
    if (!(auth.flags & 0x01)) throw new PasskeyError('user not present');
    return auth;
  }

  /** Options for navigator.credentials.create(), as JSON (binary fields in base64url). */
  registrationOptions(origin: string, now = Date.now()) {
    return {
      challenge: this.challenge('create', now),
      rp: { name: 'Anotado', id: new URL(origin).hostname },
      user: {
        id: this.account ? b64(Buffer.from('user:' + this.account)) : USER_ID,
        name: this.account || 'Anotado', displayName: this.account || 'Anotado',
      },
      pubKeyCredParams: ALGORITHMS.map((alg) => ({ type: 'public-key', alg })),
      authenticatorSelection: { residentKey: 'required', userVerification: 'preferred' },
      excludeCredentials: this.store.listPasskeys().map((p) => ({ type: 'public-key', id: p.id })),
      timeout: CHALLENGE_TTL,
    };
  }

  register(body: Record<string, unknown>, origin: string, now = Date.now()): PasskeyRecord {
    const id = typeof body.id === 'string' && /^[A-Za-z0-9_-]{8,1400}$/.test(body.id) ? body.id : null;
    if (!id) throw new ValidationError('invalid credential id');
    const alg = Number(body.publicKeyAlgorithm);
    if (!ALGORITHMS.includes(alg)) throw new PasskeyError('unsupported key type');
    const publicKey = unb64(body.publicKey, 'publicKey');
    try {
      createPublicKey({ key: publicKey, format: 'der', type: 'spki' });
    } catch {
      throw new PasskeyError('invalid public key');
    }
    const auth = this.check(unb64(body.clientDataJSON, 'clientDataJSON'), unb64(body.authenticatorData, 'authenticatorData'), 'webauthn.create', origin, now);
    if (this.store.getPasskey(id)) throw new PasskeyError('this passkey is already registered');
    const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 60) : 'Passkey';
    const record: PasskeyRecord = {
      id,
      name,
      public_key: b64(publicKey),
      alg,
      sign_count: auth.signCount,
      created_at: now,
      last_used: null,
    };
    this.store.insertPasskey(record);
    return record;
  }

  /** Options for navigator.credentials.get(): any passkey of this site (discoverable). */
  loginOptions(origin: string, now = Date.now()) {
    return {
      challenge: this.challenge('get', now),
      rpId: new URL(origin).hostname,
      userVerification: 'preferred',
      timeout: CHALLENGE_TTL,
    };
  }

  /** Verifies a sign-in. Returns the passkey used, or throws. */
  login(body: Record<string, unknown>, origin: string, now = Date.now()): PasskeyRecord {
    const passkey = typeof body.id === 'string' ? this.store.getPasskey(body.id) : undefined;
    if (!passkey) throw new PasskeyError('unknown passkey');
    const clientDataJSON = unb64(body.clientDataJSON, 'clientDataJSON');
    const authData = unb64(body.authenticatorData, 'authenticatorData');
    const signature = unb64(body.signature, 'signature');
    const auth = this.check(clientDataJSON, authData, 'webauthn.get', origin, now);

    const key = createPublicKey({ key: Buffer.from(passkey.public_key, 'base64url'), format: 'der', type: 'spki' });
    const signed = Buffer.concat([authData, createHash('sha256').update(clientDataJSON).digest()]);
    // ES256 signatures come DER encoded, which is node's default for ECDSA.
    const ok = verify(passkey.alg === -8 ? null : 'sha256', signed, key, signature);
    if (!ok) throw new PasskeyError('invalid signature');
    // A counter that goes backwards means a cloned authenticator (0 means the authenticator has none).
    if (auth.signCount !== 0 && auth.signCount <= passkey.sign_count) throw new PasskeyError('invalid signature counter');
    this.store.updatePasskeyUse(passkey.id, auth.signCount, now);
    return passkey;
  }

  list(): Omit<PasskeyRecord, 'public_key'>[] {
    return this.store.listPasskeys().map(({ public_key: _, ...rest }) => rest);
  }

  remove(id: string): boolean {
    return this.store.deletePasskey(id);
  }

  get any(): boolean {
    return this.store.listPasskeys().length > 0;
  }
}
