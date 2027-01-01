import { resolve } from 'node:path';
import { test, expect, type Page } from '@playwright/test';
import { login, card, localNoteContents } from './helpers';

test.use({ serviceWorkers: 'block' });

for (const mode of ['reminder', 'text']) test('a delayed pin response preserves remote ' + mode, async ({ page }) => {
  await page.route('**/api/events**', () => {});
  await login(page);
  const title = 'race-' + mode + Date.now();
  const base = { id: title, title, content: 'base', updated_at: Date.now() - 20000 };
  const url = '/api/notes/' + title;
  const put = (data: object) => page.request.put(url, { data, headers: { 'X-Client-Id': 'other' } });
  await put(base);
  await page.reload();
  await card(page, title).click();
  const at = Date.now() + 600000;
  await put({ ...base, updated_at: Date.now() - 10000,
    ...(mode === 'text' ? { content: 'remote' } : { reminder_at: at }) });
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  let replies = 0;
  await page.route('**' + url, async route => {
    const response = await route.fetch();
    if (++replies === 1) await wait;
    await route.fulfill({ response });
  });
  await page.locator('.editor [title="Fixar"]').click();
  await expect.poll(() => replies).toBe(1);
  const text = 'local-' + title;
  await page.fill('.editor .content', text);
  await page.keyboard.press('Escape');
  await expect.poll(() => localNoteContents(page)).toContain(text);
  release();
  await expect.poll(() => replies).toBe(2);
  const all = (await (await page.request.get('/api/notes')).json()).notes;
  const notes = all.filter((n: { title: string }) => n.title.startsWith(title));
  if (mode === 'reminder') expect(notes[0]).toMatchObject({ reminder_at: at, pinned: true, content: text });
  else expect(notes.map((n: { content: string }) => n.content).sort()).toEqual([text, 'remote']);
});

function pending(page: Page) {
  return page.evaluate(() => new Promise(resolve => {
    const db = indexedDB.open('anotado-outbox');
    db.onsuccess = () => {
      const q = db.result.transaction('outbox').objectStore('outbox').getAll();
      q.onsuccess = () => {
        db.result.close();
        resolve(q.result.map(x => [x.note.content, x.note.reminder_at]));
      };
    };
  }));
}

for (const mode of ['logout', 'reminder', 'reverse']) test('two offline tabs ' + mode, async ({ page, context }) => {
  await login(page);
  const id = 'tabs-' + mode + Date.now();
  await page.request.put('/api/notes/' + id, { data: { id, title: id, content: 'base', updated_at: Date.now() } });
  await expect(card(page, id)).toBeVisible();
  const other = await context.newPage();
  await other.goto('/');
  await expect(card(other, id)).toBeVisible();
  await card(page, id).click();
  if (mode !== 'logout') await card(other, id).click();
  await context.route('**/api/notes/*', route => route.request().method() === 'PUT' ? route.abort() : route.continue());
  await context.setOffline(true);
  async function remind(tab: Page) {
    await tab.locator('.editor [title="Lembrete"]').click();
    await tab.getByText('Amanhã às 9:00', { exact: true }).click();
  }
  if (mode === 'reminder') await remind(page);
  else await page.fill('.editor .content', id);
  await page.keyboard.press('Escape');
  await expect.poll(() => pending(page)).toHaveLength(1);
  if (mode === 'logout') {
    const before = await pending(page);
    let prompts = 0;
    other.on('dialog', async d => { prompts++; await d.dismiss(); });
    await other.click('.menu-btn');
    await other.getByText('Terminar sessão', { exact: true }).click();
    await expect.poll(() => prompts).toBe(1);
    await expect(other.locator('.search input')).toBeVisible();
    expect(await pending(other)).toEqual(before);
  } else {
    if (mode === 'reverse') await remind(other);
    else await other.fill('.editor .content', id);
    await other.keyboard.press('Escape');
    await expect.poll(() => pending(other)).toEqual([[id, expect.any(Number)]]);
  }
});

test('a fresh attachment upload does not download the same bytes via SSE or acknowledgement', async ({page}) => {
  await login(page);
  const id = 'upload-' + Date.now();
  const url = '/api/notes/' + id;
  await page.request.put(url, { data: { id, title: id, content: 'base', updated_at: Date.now() } });
  await card(page, id).click();
  const buffer = Buffer.alloc(98304, 65);
  const { createHash } = await import('node:crypto');
  const hash = createHash('sha256').update(buffer).digest('hex');
  let reads = 0;
  await page.route('**/api/attachments/' + hash, route => { reads++; return route.continue(); });
  const ack = page.waitForResponse(r => r.url().endsWith(url) && r.request().method() === 'PUT');
  await page.locator('.editor input[type=file]').setInputFiles({ name: 'one.txt', mimeType: 'text/plain', buffer });
  expect((await ack).ok()).toBe(true);
  await expect.poll(() => pending(page)).toEqual([]);
  await page.reload();
  await card(page, id).click();
  await expect(page.locator('.editor .file')).toContainText('one.txt');
  expect(reads).toBe(0);
});

test('the Android worker excludes rejected deletions from the native agenda', async ({page}) => {
  await login(page);
  const id = 'deleted-reminder-' + Date.now();
  const url = '/api/notes/' + id;
  const data = { id, title: id, content: 'base', updated_at: Date.now(), reminder_at: Date.now() + 3600000 };
  await page.request.put(url, { data });
  await card(page, id).click();
  await page.route('**' + url, route => route.abort());
  await page.fill('.editor .content', 'new unsent');
  await page.keyboard.press('Escape');
  await expect.poll(() => localNoteContents(page)).toContain('new unsent');
  const { note } = await (await page.request.put(url, { data: {
    ...data, updated_at: Date.now(), deleted_at: Date.now(),
  } })).json();
  expect((await page.request.delete(url, { headers: { 'X-Note-Revision': String(note.updated_at) } })).ok()).toBe(true);
  await page.unrouteAll();
  const folder = resolve('../web/dist-android');
  await page.route('**/android-sync', route => route.fulfill({ path: folder + '/index.html' }));
  await page.route('**/assets/*', route => route.fulfill({ path: folder + new URL(route.request().url()).pathname }));
  await page.addInitScript(() => {
    const messages: string[] = [];
    Object.assign(window, { messages, AnotadoDevice: { postMessage: (s: string) => messages.push(s) } });
  });
  await page.goto('/android-sync');
  const ack = page.waitForResponse(r => r.url().endsWith(url) && r.request().method() === 'PUT');
  const result = await page.evaluate(async () => {
    const bridge = window as unknown as { anotadoPull: (s: string) => Promise<void>; messages: string[] };
    await bridge.anotadoPull('test');
    return bridge.messages;
  });
  expect((await ack).status()).toBe(410);
  expect(result.at(-1)).toMatch(/^pull:test:blocked:/);
  expect(result.at(-1)).not.toContain(id);
  expect(await pending(page)).toContainEqual(['new unsent', data.reminder_at]);
});

test.describe('offline restart', () => {
  test.use({ serviceWorkers: 'allow' });

  test('incompatible reminders survive offline restart until an explicit choice', async ({page, context}) => {
    await login(page);
    const id = 'choice-' + Date.now();
    await page.request.put('/api/notes/' + id, { data: { id, title: id, content: 'base', updated_at: Date.now() } });
    await expect(card(page, id)).toBeVisible();
    const second = await context.newPage();
    await second.goto('/');
    for (const tab of [page, second]) await card(tab, id).click();
    await context.setOffline(true);
    let original: unknown;
    for (const [tab, title] of [[page, 'Amanhã às 9:00'], [second, 'Daqui a 1 hora']] as const) {
      await tab.locator('.editor [title="Lembrete"]').click();
      await tab.getByText(title, { exact: true }).click();
      await tab.keyboard.press('Escape');
      if (tab === page) {
        await expect.poll(() => pending(page)).toHaveLength(1);
        original = await pending(page);
      }
    }
    await second.click('button.status');
    await expect(second.getByText('Usar os valores do outro separador')).toBeVisible();
    await second.reload();
    await second.click('button.status');
    await second.getByText('Usar os valores do outro separador').click();
    await expect.poll(() => pending(second)).toEqual(original);
  });
});

test('an acknowledgement midway through dragging keeps the live checklist order', async ({page}) => {
  await login(page);
  const id = 'drag-' + Date.now();
  const url = '/api/notes/' + id;
  const items = ['First', 'Middle', 'Last'].map(text => ({ id: text, text, done: false }));
  await page.request.put(url, { data: { id, title: id, type: 'checklist', content: '', items, updated_at: Date.now() } });
  await card(page, id).click();
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let ready = false;
  await page.route('**' + url, async route => {
    const response = await route.fetch();
    ready = true;
    await gate;
    await route.fulfill({ response });
  });
  await page.locator('.editor [title="Fixar"]').click();
  await expect.poll(() => ready).toBe(true);
  const rows = page.locator('.editor li');
  const from = (await rows.nth(2).locator('.grip').boundingBox())!;
  const to = (await rows.first().boundingBox())!;
  const x = from.x + from.width / 2;
  await page.mouse.move(x, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, to.y + to.height / 2, { steps: 8 });
  await expect(rows.first().locator('textarea')).toHaveValue('Last');
  release();
  await expect.poll(() => pending(page)).toEqual([]);
  await page.mouse.up();
  await expect(rows.first().locator('textarea')).toHaveValue('Last');
  await page.keyboard.press('Escape');
  await expect.poll(async () => {
    const { notes } = await (await page.request.get('/api/notes')).json();
    return notes.find((n: { id: string }) => n.id === id).items[0].text;
  }).toBe('Last');
});
