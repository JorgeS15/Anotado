import { createHmac, randomBytes } from 'node:crypto';

/** Time-based one-time codes (RFC 6238), as authenticator apps show them: SHA-1, 30 s, 6 digits. */

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const STEP = 30;

export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(text: string): Buffer {
  const clean = text.replace(/[\s=]/g, '').toUpperCase();
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const index = ALPHABET.indexOf(ch);
    if (index === -1) throw new Error('invalid base32');
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function generateTotpSecret(): string {
  return base32Encode(randomBytes(20));
}

/** The code for a time step (HOTP, RFC 4226). */
export function codeAt(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const hmac = createHmac('sha1', base32Decode(secret)).update(counter).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary = hmac.readUInt32BE(offset) & 0x7fffffff;
  return String(binary % 1_000_000).padStart(6, '0');
}

export function stepAt(now: number): number {
  return Math.floor(now / 1000 / STEP);
}

/**
 * The time step a code matches (allowing one step of clock drift either way),
 * or null. Codes of `usedStep` or earlier are refused, so each works once.
 */
export function matchCode(secret: string, code: string, now: number, usedStep = -1): number | null {
  const clean = code.replace(/\s/g, '');
  if (!/^\d{6}$/.test(clean)) return null;
  const current = stepAt(now);
  for (const step of [current - 1, current, current + 1]) {
    if (step > usedStep && codeAt(secret, step) === clean) return step;
  }
  return null;
}

/** The link authenticator apps understand (and the QR code shows). */
export function otpauthUri(secret: string, label: string): string {
  const name = encodeURIComponent(`Anotado:${label}`);
  return `otpauth://totp/${name}?secret=${secret}&issuer=Anotado&algorithm=SHA1&digits=6&period=${STEP}`;
}
