import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { passwordMatches } from './auth.ts';
import { ValidationError } from './notes.ts';
import { generateTotpSecret, matchCode } from './totp.ts';

interface StoredTotp {
  secret: string;
  env: string;
  /** The last time step used to sign in, so a code works once. */
  used: number;
}

/**
 * The login password. It starts as ANOTADO_PASSWORD; once changed in the app,
 * the new one is kept in the database (scrypt hash) and wins. Changing
 * ANOTADO_PASSWORD on the server makes it win again: the way back in when the
 * app password is forgotten.
 */

interface StoredPassword {
  hash: string;
  salt: string;
  /** Which ANOTADO_PASSWORD was set when this password was chosen. */
  env: string;
}

interface MetaStore {
  getMeta(key: string): string | undefined;
  setMeta(key: string, value: string): void;
  deleteMeta(key: string): void;
}

const KEY = 'password';
const TOTP_KEY = 'totp';
export const MIN_PASSWORD = 8;

const scrypt = (password: string, salt: Buffer) => scryptSync(password, salt, 32, { N: 16384, r: 8, p: 1 });

export class Credentials {
  private envPassword: string;
  private envTag: string;
  private store: MetaStore;

  constructor(envPassword: string, store: MetaStore) {
    this.envPassword = envPassword;
    this.envTag = createHash('sha256').update(`anotado-env:${envPassword}`).digest('base64url');
    this.store = store;
  }

  private stored(): StoredPassword | null {
    const raw = this.store.getMeta(KEY);
    if (!raw) return null;
    try {
      const value = JSON.parse(raw) as StoredPassword;
      // ANOTADO_PASSWORD changed since: it wins again.
      if (value.env === this.envTag) return value;
    } catch {
      /* fall through */
    }
    this.store.deleteMeta(KEY);
    return null;
  }

  /** True once the password was changed in the app. */
  get custom(): boolean {
    return this.stored() !== null;
  }

  check(input: string): boolean {
    const stored = this.stored();
    if (!stored) return passwordMatches(input, this.envPassword);
    const expected = Buffer.from(stored.hash, 'base64url');
    return timingSafeEqual(scrypt(input, Buffer.from(stored.salt, 'base64url')), expected);
  }

  /** What sessions are bound to: changing the password signs every device out. */
  sessionTag(): string {
    return this.stored()?.hash ?? this.envPassword;
  }

  // --- Two-step verification (TOTP) -----------------------------------------

  /** A secret shown to the user and not confirmed with a code yet. */
  private pendingTotp: { secret: string; expires: number } | null = null;

  private totp(): StoredTotp | null {
    const raw = this.store.getMeta(TOTP_KEY);
    if (!raw) return null;
    try {
      const value = JSON.parse(raw) as StoredTotp;
      // A new ANOTADO_PASSWORD turns it off: the way back in after losing the phone.
      if (value.env === this.envTag) return value;
    } catch {
      /* fall through */
    }
    this.store.deleteMeta(TOTP_KEY);
    return null;
  }

  get totpEnabled(): boolean {
    return this.totp() !== null;
  }

  /** Starts setting it up: the secret to add to an authenticator app, valid for 10 minutes. */
  beginTotp(now = Date.now()): string {
    this.pendingTotp = { secret: generateTotpSecret(), expires: now + 10 * 60 * 1000 };
    return this.pendingTotp.secret;
  }

  /** Turns it on once the app shows the right code for the pending secret. */
  enableTotp(code: string, now = Date.now()) {
    const pending = this.pendingTotp;
    if (!pending || pending.expires < now) throw new ValidationError('O pedido expirou. Começa outra vez.');
    const step = matchCode(pending.secret, code, now);
    if (step === null) throw new ValidationError('O código está errado. Confirma a hora do telemóvel.');
    this.store.setMeta(TOTP_KEY, JSON.stringify({ secret: pending.secret, env: this.envTag, used: step } satisfies StoredTotp));
    this.pendingTotp = null;
  }

  disableTotp(password: string) {
    if (!this.check(password)) throw new ValidationError('A password está errada.');
    this.store.deleteMeta(TOTP_KEY);
  }

  /** True if two-step verification is off, or the code is right (and not used before). */
  checkTotp(code: unknown, now = Date.now()): boolean {
    const stored = this.totp();
    if (!stored) return true;
    if (typeof code !== 'string') return false;
    const step = matchCode(stored.secret, code, now, stored.used);
    if (step === null) return false;
    this.store.setMeta(TOTP_KEY, JSON.stringify({ ...stored, used: step }));
    return true;
  }

  change(current: string, next: string) {
    if (!this.check(current)) throw new ValidationError('A password atual está errada.');
    if (typeof next !== 'string' || next.length < MIN_PASSWORD) {
      throw new ValidationError(`A password nova tem de ter pelo menos ${MIN_PASSWORD} caracteres.`);
    }
    if (next.length > 1000) throw new ValidationError('A password nova é demasiado longa.');
    const salt = randomBytes(16);
    const value: StoredPassword = { hash: scrypt(next, salt).toString('base64url'), salt: salt.toString('base64url'), env: this.envTag };
    this.store.setMeta(KEY, JSON.stringify(value));
  }
}
