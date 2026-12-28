import { test } from 'node:test';
import assert from 'node:assert/strict';
import { base32Decode, base32Encode, codeAt, matchCode, otpauthUri, stepAt } from '../src/totp.ts';

// RFC 6238, appendix B: the SHA-1 secret "12345678901234567890".
const RFC_SECRET = base32Encode(Buffer.from('12345678901234567890'));

test('codes match the RFC 6238 examples', () => {
  const cases: [number, string][] = [
    [59, '94287082'],
    [1111111109, '07081804'],
    [1111111111, '14050471'],
    [1234567890, '89005924'],
    [2000000000, '69279037'],
  ];
  // The RFC lists 8 digits; authenticator apps show the last 6.
  for (const [seconds, expected] of cases) assert.equal(codeAt(RFC_SECRET, Math.floor(seconds / 30)), expected.slice(2));
});

test('base32 round trips', () => {
  const buf = Buffer.from([0, 1, 2, 250, 251, 252, 253, 254, 255]);
  assert.deepEqual(base32Decode(base32Encode(buf)), buf);
});

test('accepts one step of drift and each code only once', () => {
  const now = 1_700_000_000_000;
  const step = stepAt(now);
  assert.equal(matchCode(RFC_SECRET, codeAt(RFC_SECRET, step), now), step);
  assert.equal(matchCode(RFC_SECRET, codeAt(RFC_SECRET, step - 1), now), step - 1);
  assert.equal(matchCode(RFC_SECRET, codeAt(RFC_SECRET, step - 2), now), null);
  assert.equal(matchCode(RFC_SECRET, codeAt(RFC_SECRET, step), now, step), null);
  assert.equal(matchCode(RFC_SECRET, '12 34', now), null);
  assert.match(otpauthUri(RFC_SECRET, 'notas.exemplo.pt'), /^otpauth:\/\/totp\/Anotado%3Anotas\.exemplo\.pt\?secret=/);
});
