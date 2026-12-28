import { expect, type Browser, type Page } from '@playwright/test';
import { createCipheriv, createHash, createHmac } from 'node:crypto';

export const PASSWORD = 'segredo-e2e';

export async function login(page: Page, path = '/') {
  await page.goto(path);
  await page.fill('#password', PASSWORD);
  await page.click('button[type=submit]');
  await expect(page.locator('.search input')).toBeVisible();
}

/** A second, independent device (own storage and client id). */
export async function newDevice(browser: Browser) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await login(page);
  return { context, page };
}

export async function createTextNote(page: Page, title: string, content: string) {
  await page.click('.fab-btn');
  await page.click('.fab >> text=Texto');
  await page.fill('.editor .title', title);
  await page.fill('.editor .content', content);
  await page.keyboard.press('Escape');
  await expect(page.locator('.editor')).toHaveCount(0);
}

/** Contents of the notes stored on the device (IndexedDB), as the app reads them on start. */
export function localNoteContents(page: Page): Promise<string[]> {
  return page.evaluate(
    () =>
      new Promise<string[]>((resolve, reject) => {
        const open = indexedDB.open('anotado-notes');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const req = open.result.transaction('notes').objectStore('notes').getAll();
          req.onsuccess = () => resolve(req.result.map((n: { content: string }) => n.content));
          req.onerror = () => reject(req.error);
        };
      }),
  );
}

export function card(page: Page, title: string) {
  return page.locator('.card', { has: page.locator('h3', { hasText: title }) });
}

/** Builds a ColorNote-style encrypted backup (V2 layout). */
export function colorNoteBackup(records: object[], password = '0000'): Buffer {
  const salt = Buffer.from('ColorNote Fixed Salt');
  const pass = Buffer.from(password);
  const key = createHash('md5').update(pass).update(salt).digest();
  const iv = createHash('md5').update(key).update(pass).update(salt).digest();
  const parts = [Buffer.alloc(16, 7)];
  for (const r of records) {
    const json = Buffer.from(JSON.stringify(r));
    const len = Buffer.alloc(4);
    len.writeUInt32BE(json.length);
    parts.push(len, json);
  }
  const cipher = createCipheriv('aes-128-cbc', key, iv);
  return Buffer.concat([Buffer.alloc(28), cipher.update(Buffer.concat(parts)), cipher.final()]);
}

/** The current code of an authenticator app for a base32 secret (RFC 6238, 30 s, 6 digits). */
export function totpCode(secret: string, offsetSteps = 0): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of secret.replace(/\s/g, '').toUpperCase()) {
    value = (value << 5) | alphabet.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000) + offsetSteps));
  const hmac = createHmac('sha1', Buffer.from(bytes)).update(counter).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  return String((hmac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}
