import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';

/**
 * Encryption of backups that leave the server (WebDAV copies).
 * Format: "ANOTADO1" | salt (16) | IV (12) | ciphertext | GCM tag (16).
 * The key comes from the passphrase with scrypt, so only it can open them.
 */

const MAGIC = Buffer.from('ANOTADO1');
export const MIN_BACKUP_KEY = 16;

function key(passphrase: string, salt: Buffer): Buffer {
  return scryptSync(passphrase, salt, 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
}

export const ENCRYPTED_OVERHEAD = MAGIC.length + 16 + 12 + 16;

export async function* encryptBackup(plain: AsyncIterable<Uint8Array>, passphrase: string) {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(passphrase, salt), iv);
  cipher.setAAD(MAGIC);
  yield Buffer.concat([MAGIC, salt, iv]);
  for await (const chunk of plain) yield cipher.update(chunk);
  const tail = cipher.final();
  if (tail.length) yield tail;
  yield cipher.getAuthTag();
}

export function isEncryptedBackup(data: Buffer): boolean {
  return data.subarray(0, MAGIC.length).equals(MAGIC);
}

export function decryptBackup(data: Buffer, passphrase: string): Buffer {
  if (!isEncryptedBackup(data) || data.length < MAGIC.length + 16 + 12 + 16) {
    throw new Error('This is not an encrypted Anotado backup.');
  }
  const salt = data.subarray(8, 24);
  const iv = data.subarray(24, 36);
  const tag = data.subarray(data.length - 16);
  const body = data.subarray(36, data.length - 16);
  const decipher = createDecipheriv('aes-256-gcm', key(passphrase, salt), iv);
  decipher.setAAD(MAGIC);
  decipher.setAuthTag(tag);
  try {
    return Buffer.concat([decipher.update(body), decipher.final()]);
  } catch {
    throw new Error('Wrong key, or the file is damaged.');
  }
}
