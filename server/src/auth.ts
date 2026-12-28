import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const SESSION_COOKIE = 'anotado_session';
// Browsers cap cookie lifetime at 400 days.
export const SESSION_MAX_AGE = 400 * 24 * 60 * 60;

function sha256(value: string): Buffer {
  return createHash('sha256').update(value).digest();
}

export function passwordMatches(input: string, expected: string): boolean {
  // Hash both sides so the comparison is constant-time regardless of length.
  return timingSafeEqual(sha256(input), sha256(expected));
}

export function generateSecret(): string {
  return randomBytes(32).toString('hex');
}

/**
 * Signed cookies of versions before 1.3, which the server kept no record of.
 * Still accepted so upgrading signs no one out; each is swapped for a
 * recorded session (below) the next time its app opens.
 */
export class LegacySessions {
  private secret: string;
  // Tied to the password, so changing it logs out every device.
  private passwordTag: string;
  /** Raised by "sign out everywhere": sessions issued before no longer verify. */
  private epoch: number;

  constructor(secret: string, password: string, epoch = 0) {
    this.secret = secret;
    this.passwordTag = sha256(`anotado:${password}`).toString('hex').slice(0, 16);
    this.epoch = epoch;
  }

  setEpoch(epoch: number) {
    this.epoch = epoch;
  }

  setPassword(password: string) {
    this.passwordTag = sha256(`anotado:${password}`).toString('hex').slice(0, 16);
  }

  private sign(issued: number): string {
    // Epoch 0 keeps the signature of older versions, so upgrading does not sign anyone out.
    const data = this.epoch ? `${issued}:${this.passwordTag}:${this.epoch}` : `${issued}:${this.passwordTag}`;
    return createHmac('sha256', this.secret).update(data).digest('base64url');
  }

  create(now = Date.now()): string {
    return `${now}.${this.sign(now)}`;
  }

  /** A valid session older than a day gets a fresh cookie, so active devices never hit the expiry. */
  needsRenewal(token: string | undefined, now = Date.now()): boolean {
    if (!this.verify(token, now)) return false;
    return now - Number(token!.split('.')[0]) > 24 * 60 * 60 * 1000;
  }

  verify(token: string | undefined, now = Date.now()): boolean {
    if (!token) return false;
    const [issuedRaw, signature] = token.split('.');
    const issued = Number(issuedRaw);
    if (!Number.isSafeInteger(issued) || !signature) return false;
    if (issued > now + 60_000 || now - issued > SESSION_MAX_AGE * 1000) return false;
    const expected = Buffer.from(this.sign(issued));
    const actual = Buffer.from(signature);
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  }
}

/** Best-effort brute-force protection for the login endpoint. */
export class LoginLimiter {
  private attempts = new Map<string, { count: number; first: number }>();
  private max: number;
  private windowMs: number;

  constructor(max = 10, windowMs = 15 * 60 * 1000) {
    this.max = max;
    this.windowMs = windowMs;
  }

  blocked(key: string, now = Date.now()): boolean {
    const entry = this.attempts.get(key);
    if (!entry) return false;
    if (now - entry.first > this.windowMs) {
      this.attempts.delete(key);
      return false;
    }
    return entry.count >= this.max;
  }

  fail(key: string, now = Date.now()): void {
    const entry = this.attempts.get(key);
    if (!entry || now - entry.first > this.windowMs) {
      this.attempts.set(key, { count: 1, first: now });
    } else {
      entry.count++;
    }
  }

  reset(key: string): void {
    this.attempts.delete(key);
  }
}

export interface SessionRecord {
  id: string;
  created_at: number;
  last_seen: number;
  /** When the cookie was last (re)sent, to renew it once a day. */
  cookie_at: number;
  user_agent: string;
}

/** Where sessions are kept (the database). */
export interface SessionStore {
  insertSession(session: SessionRecord): void;
  getSession(id: string): SessionRecord | undefined;
  touchSession(id: string, fields: Partial<Pick<SessionRecord, 'last_seen' | 'cookie_at'>>): void;
  deleteSession(id: string): boolean;
  deleteSessionsExcept(id: string | null): number;
  listSessions(): SessionRecord[];
}

export type Verified = { kind: 'session'; session: SessionRecord } | { kind: 'legacy' };

/** Only write "last seen" this often, not on every request. */
const TOUCH_INTERVAL = 5 * 60 * 1000;
const DAY = 24 * 60 * 60 * 1000;

/**
 * Sessions recorded in the database, so each device shows in a list and can
 * be signed out on its own. The cookie is "s.<id>.<signature>"; the signature
 * includes the password, so changing it still signs out every device.
 */
export class Sessions {
  private secret: string;
  private passwordTag: string;
  private store: SessionStore;
  readonly legacy: LegacySessions;

  constructor(secret: string, password: string, store: SessionStore, epoch = 0) {
    this.secret = secret;
    this.passwordTag = sha256(`anotado:${password}`).toString('hex').slice(0, 16);
    this.store = store;
    this.legacy = new LegacySessions(secret, password, epoch);
  }

  private sign(id: string): string {
    return createHmac('sha256', this.secret).update(`s:${id}:${this.passwordTag}`).digest('base64url');
  }

  /** After a password change: every cookie signed before stops working. */
  setPassword(password: string) {
    this.passwordTag = sha256(`anotado:${password}`).toString('hex').slice(0, 16);
    this.legacy.setPassword(password);
    this.store.deleteSessionsExcept(null);
  }

  create(userAgent = '', now = Date.now()): string {
    const id = randomBytes(16).toString('base64url');
    this.store.insertSession({ id, created_at: now, last_seen: now, cookie_at: now, user_agent: userAgent.slice(0, 300) });
    return `s.${id}.${this.sign(id)}`;
  }

  /** Who the cookie belongs to, or null. Records the visit (at most every few minutes). */
  verify(token: string | undefined, now = Date.now()): Verified | null {
    if (!token) return null;
    if (!token.startsWith('s.')) return this.legacy.verify(token, now) ? { kind: 'legacy' } : null;
    const [, id, signature] = token.split('.');
    if (!id || !signature) return null;
    const expected = Buffer.from(this.sign(id));
    const actual = Buffer.from(signature);
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
    const session = this.store.getSession(id);
    if (!session) return null;
    if (now - session.last_seen > SESSION_MAX_AGE * 1000) {
      this.store.deleteSession(id);
      return null;
    }
    if (now - session.last_seen > TOUCH_INTERVAL) {
      this.store.touchSession(id, { last_seen: now });
      session.last_seen = now;
    }
    return { kind: 'session', session };
  }

  /** The cookie should be sent again: an old-style one to swap, or one not renewed for a day. */
  needsCookie(verified: Verified | null, now = Date.now()): boolean {
    if (!verified) return false;
    return verified.kind === 'legacy' || now - verified.session.cookie_at > DAY;
  }

  /** The cookie for an existing session, after renewing it. */
  renew(session: SessionRecord, now = Date.now()): string {
    this.store.touchSession(session.id, { cookie_at: now });
    return `s.${session.id}.${this.sign(session.id)}`;
  }

  revoke(id: string): boolean {
    return this.store.deleteSession(id);
  }

  /** Signs out every device but `keep` (and every old-style cookie). */
  revokeOthers(keep: string | null, epoch: number): number {
    this.legacy.setEpoch(epoch);
    return this.store.deleteSessionsExcept(keep);
  }

  list(now = Date.now()): SessionRecord[] {
    return this.store.listSessions().filter((s) => now - s.last_seen <= SESSION_MAX_AGE * 1000);
  }
}
