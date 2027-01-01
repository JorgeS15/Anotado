import { expect, test, type Page } from '@playwright/test';
import { login, card, createTextNote } from './helpers';

async function sync(page: Page) {
  await page.click('button.status');
  const response = page.waitForResponse(r => r.url().endsWith('/api/notes'));
  await page.getByText('Sincronizar agora', { exact: true }).click();
  await response;
}

test('two offline tabs preserve both branches across a restart', async ({page, context}) => {
  await login(page);
  const title = 'tabs-' + Date.now();
  const saved = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes('/api/notes/'));
  await createTextNote(page, title, 'base');
  await saved;
  const second = await context.newPage();
  await second.goto('/');
  for (const tab of [page, second]) await card(tab, title).click();
  await context.setOffline(true);
  for (const [tab, text] of [[page, 'draft-A'], [second, 'draft-B'], [page, 'branch-A'], [second, 'branch-B']] as const) {
    if (text.startsWith('branch')) await card(tab, title).filter({ hasNotText: '(conflito)' }).click();
    await tab.fill('.editor .content', text);
    await tab.keyboard.press('Escape');
    await expect.poll(() => tab.evaluate(() => new Promise<string[]>(resolve => {
      const open = indexedDB.open('anotado-outbox');
      open.onsuccess = () => {
        const req = open.result.transaction('outbox').objectStore('outbox').getAll();
        req.onsuccess = () => resolve(req.result.map(e => e.note.content));
      };
    }))).toContain(text);
  }
  await page.reload();
  await expect(card(page, title)).toHaveCount(2);
  await context.setOffline(false);
  await expect.poll(async () => {
    const { notes } = await (await page.request.get('/api/notes')).json();
    return notes.filter((n: {title: string}) => n.title.startsWith(title))
      .map((n: {content: string}) => n.content).sort();
  }).toEqual(['branch-A', 'branch-B']);
  for (const tab of [page, second]) {
    await sync(tab);
    await expect(tab.getByText('Alterações pendentes · 0')).toBeVisible();
    await expect(card(tab, title)).toHaveCount(2);
  }
});

test('restore of a plain offline version explicitly clears attachments', async ({page, context}) => {
  await login(page);
  const title = 'plain-' + Date.now();
  const put = () => page.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes('/api/notes/'));
  const created = put();
  await createTextNote(page, title, 'base');
  await created;
  await card(page, title).click();
  const attached = put();
  await page.locator('.editor input[type=file]').setInputFiles({
    name: 'new.txt', mimeType: 'text/plain', buffer: Buffer.from('new'),
  });
  await attached;
  await page.click('header button[title="Mais opções"]');
  await page.locator('.panel .item', {hasText: 'Histórico'}).click();
  await page.locator('.version .row').first().click();
  await context.setOffline(true);
  await page.click('text=Restaurar esta versão');
  await expect(page.locator('.editor .file')).toHaveCount(0);
  const restored = put();
  await context.setOffline(false);
  const { note } = await (await restored).json();
  expect(note.details?.files ?? []).toEqual([]);
  const { notes } = await (await page.request.get('/api/notes')).json();
  expect(notes.find((n: { title: string }) => n.title === title).details?.files ?? []).toEqual([]);
});

test('a late attachment cannot refill the cache after logout', async ({page}) => {
  await login(page);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let started!: () => void;
  const pending = new Promise<void>(resolve => { started = resolve; });
  await page.route('**/api/attachments/*', async route => {
    const response = await route.fetch();
    started();
    await gate;
    await route.fulfill({ response }).catch(() => {});
  });
  const id = 'late-' + Date.now();
  await page.request.put('/api/notes/' + id, {data: {
    id, title: id, content: '', updated_at: Date.now(),
    details: { folder: '', tags: [], tint: '', files: [
      { name: 'late.txt', type: 'text/plain', data: Buffer.from(id).toString('base64') },
    ] },
  }});
  await pending;
  await page.click('.menu-btn');
  await page.getByText('Terminar sessão', { exact: true }).click();
  await expect(page.locator('#password')).toBeVisible();
  release();
  await page.unrouteAll({ behavior: 'wait' });
  await page.waitForTimeout(300);
  const counts = await page.evaluate(() => Promise.all(['notes', 'outbox', 'files', 'history'].map(name =>
    new Promise<number>(resolve => {
      const open = indexedDB.open('anotado-' + name);
      open.onsuccess = () => {
        const req = open.result.transaction(name).objectStore(name).count();
        req.onsuccess = () => resolve(req.result);
      };
    }))));
  expect(counts).toEqual([0, 0, 0, 0]);
});

test('manual sync removes an extra note after another tab advanced the cursor', async ({page, context}) => {
  await page.route('**/api/events**', () => {});
  await login(page);
  const id = 'missed-' + Date.now();
  const data = { id, title: id, content: '', updated_at: Date.now() };
  await page.request.put('/api/notes/' + id, {data});
  await page.reload();
  await expect(card(page, id)).toBeVisible();
  const second = await context.newPage();
  await second.goto('/');
  await expect(card(second, id)).toBeVisible();
  const {note} = await (await page.request.put('/api/notes/' + id, {data: {
    ...data, updated_at: Date.now(), deleted_at: Date.now(),
  }})).json();
  expect((await page.request.delete('/api/notes/' + id, {
    headers: { 'X-Note-Revision': String(note.updated_at) },
  })).ok()).toBe(true);
  await sync(second);
  await expect.poll(() => page.evaluate(() => localStorage.getItem('anotado:generation'))).not.toContain(id);
  await expect(card(page, id)).toBeVisible();
  await sync(page);
  await expect(card(page, id)).toHaveCount(0);
});
