import { test, expect, type Page } from '@playwright/test';
import { resolve } from 'node:path';
import { login, card, localNoteContents, createTextNote } from './helpers';

test.use({ serviceWorkers: 'block' });

function gate() {
  let release!: () => void;
  const wait = new Promise<void>(r => { release = r; });
  return { release, wait };
}

function journal(page: Page) {
  return page.evaluate(() => new Promise<{
    note: { content: string; reminder_at?: number }; alternative?: { reminder_at?: number };
  }[]>((ok, fail) => {
    const db = indexedDB.open('anotado-outbox');
    db.onsuccess = () => {
      const read = db.result.transaction('outbox').objectStore('outbox').getAll();
      read.onsuccess = () => { db.result.close(); ok(read.result); };
      read.onerror = () => fail(read.error);
    };
  }));
}

test('an edit queued before the creation reply survives a competing write', async ({page}) => {
  await page.route('**/api/events**', () => {});
  await login(page);
  const title = 'creation-' + Date.now();
  const gate1 = gate();
  let requests = 0;
  let initial!: { id: string; updated_at: number };
  await page.route('**/api/notes/*', async route => {
    const res = await route.fetch();
    if (++requests === 1) {
      initial = (await res.json()).note;
      await gate1.wait;
    }
    await route.fulfill({ response: res });
  });
  await createTextNote(page, title, 'initial');
  await expect.poll(() => initial?.id).toBeTruthy();
  await card(page, title).click();
  await page.fill('.editor .content', 'local unsent');
  await page.keyboard.press('Escape');
  await expect.poll(() => localNoteContents(page)).toContain('local unsent');
  const remote = await page.request.put('/api/notes/' + initial.id, {
    data: { ...initial, content: 'remote', synced: initial.updated_at, updated_at: Date.now() },
    headers: { 'X-Client-Id': 'second' },
  });
  expect(remote.ok()).toBe(true);
  gate1.release();
  await expect.poll(() => requests).toBe(2);
  await expect.poll(() => journal(page)).toEqual([]);
  const { notes } = await (await page.request.get('/api/notes')).json();
  expect(notes.filter((n: {title: string}) => n.title.startsWith(title))
    .map((n: {content: string}) => n.content).sort()).toEqual(['local unsent', 'remote']);
});

test('a late read cannot clear the pending settings of another tab', async ({page, context}) => {
  await login(page);
  const second = await context.newPage();
  await second.goto('/');
  const key = 'anotado:settings';
  for (const tab of [page, second]) await tab.waitForFunction(k => !!localStorage.getItem(k), key);
  await second.route('**/api/settings', route => route.abort());
  const ready = gate(), release = gate();
  await page.route('**/api/settings', async route => {
    const response = await route.fetch();
    ready.release();
    await release.wait;
    await route.fulfill({ response });
  });
  await page.click('button.status');
  await page.getByText('Sincronizar agora', { exact: true }).click();
  await ready.wait;
  await second.click('.menu-btn');
  await second.getByText('Nomes das cores', { exact: true }).click();
  await second.locator('.sheet input').first().fill('only in B');
  await second.locator('.sheet button[type=submit]').click();
  const value = () => page.evaluate(k => JSON.parse(localStorage.getItem(k)!), key);
  await expect.poll(async () => (await value()).pending).toBe(true);
  const before = await value();
  expect(before.color_names.yellow).toBe('only in B');
  await second.close();
  release.release();
  await expect(page.getByText('Sincronização concluída')).toBeVisible();
  expect(await value()).toEqual(before);
});

test('an unrelated third tab cannot discard a pending reminder choice', async ({page, context}) => {
  await login(page);
  const id = 'three-' + Date.now();
  await page.request.put('/api/notes/' + id, {data: { id, title: id, content: 'base', updated_at: Date.now() }});
  await expect(card(page, id)).toBeVisible();
  const b = await context.newPage(), c = await context.newPage();
  for (const t of [b, c]) await t.goto('/');
  for (const t of [page, b, c]) await card(t, id).click();
  await context.route('**/api/notes/*', route => route.abort());
  await context.setOffline(true);
  for (const [tab, title] of [[page, 'Amanhã às 9:00'], [b, 'Daqui a 1 hora']] as const) {
    await tab.locator('.editor [title="Lembrete"]').click();
    await tab.getByText(title, {exact: true}).click();
    await tab.keyboard.press('Escape');
    await expect.poll(async () => {
      const [entry] = await journal(tab);
      return tab === page ? entry?.note.reminder_at : entry?.alternative?.reminder_at;
    }).toBeTruthy();
  }
  const [before] = await journal(c);
  await c.fill('.editor .content', 'from C');
  await c.keyboard.press('Escape');
  await expect.poll(async () => (await journal(c))[0].note.content).toBe('from C');
  const [after] = await journal(c);
  expect(after.alternative).toEqual(before.alternative);
  expect(after.note.reminder_at).toBe(before.note.reminder_at);
  await c.click('button.status');
  await c.getByText('Usar os valores do outro separador').click();
  await expect.poll(async () => (await journal(c))[0].note.reminder_at).toBe(before.alternative?.reminder_at);
  expect((await journal(c))[0].note.content).toBe('from C');
});

test('a blocked history restore offers a copy without overwriting the unsent note', async ({page}) => {
  await login(page);
  const id = 'restore-' + Date.now(), url = '/api/notes/' + id;
  for (const content of ['original version', 'second']) {
    await page.request.put(url, { data: { id, title: id, content, updated_at: Date.now() } });
  }
  await expect(card(page, id)).toContainText('second');
  await card(page, id).click();
  await page.route('**' + url, route => route.fulfill({ status: 503 }));
  await page.fill('.editor .content', 'awaiting upload');
  await expect.poll(() => localNoteContents(page)).toContain('awaiting upload');
  await page.click('header button[title="Mais opções"]');
  await page.locator('.panel .item', { hasText: 'Histórico' }).click();
  await page.locator('.version .row').first().click();
  await page.click('text=Restaurar esta versão');
  await expect(page.getByText(/Sincroniza as alterações desta nota/)).toBeVisible();
  await expect(page.locator('.editor .content')).toHaveValue('awaiting upload');
  await page.getByText('Guardar esta versão como nova nota').click();
  await expect(page.getByText('Versão guardada como nova nota.')).toBeVisible();
  await page.reload();
  await expect(card(page, id)).toHaveCount(2);
  await expect(page.locator('[data-note="' + id + '"]')).toContainText('awaiting upload');
  expect(await localNoteContents(page)).toContain('original version');
});

test('the Android agenda stays empty after a 410, an edit and offline restart', async ({page}) => {
  await login(page);
  const id = 'old-alarm-' + Date.now(), url = '/api/notes/' + id;
  const data = { id, title: id, content: 'base', updated_at: Date.now(), reminder_at: Date.now() + 3600000 };
  await page.request.put(url, { data });
  await expect(card(page, id)).toBeVisible();
  await page.route('**/api/events**', () => {});
  const folder = resolve('../web/dist-android');
  await page.route(new URL('/', page.url()).href, route => route.fulfill({ path: folder + '/index.html' }));
  await page.route('**/assets/*', route => route.fulfill({ path: folder + new URL(route.request().url()).pathname }));
  await page.addInitScript(() => {
    const messages: string[] = [];
    Object.assign(window, { messages, AnotadoDevice: { postMessage: (s: string) => messages.push(s) } });
  });
  const agenda = () => page.evaluate(() =>
    (window as unknown as {messages: string[]}).messages.filter(m => m.startsWith('[')).at(-1));
  await page.goto('/');
  await card(page, id).click();
  await expect.poll(agenda).toContain(id);
  const { note } = await (await page.request.put(url, { data: {
    ...data, updated_at: Date.now(), deleted_at: Date.now(),
  } })).json();
  expect((await page.request.delete(url, { headers: { 'X-Note-Revision': String(note.updated_at) } })).ok()).toBe(true);
  const ack = page.waitForResponse(r => r.url().endsWith(url) && r.request().method() === 'PUT');
  await page.fill('.editor .content', 'edit before rejection');
  expect((await ack).status()).toBe(410);
  await expect.poll(agenda).not.toContain(id);
  await page.route('**/api/**', route => route.abort());
  await page.fill('.editor .content', 'further offline edit');
  await page.keyboard.press('Escape');
  await expect.poll(() => localNoteContents(page)).toContain('further offline edit');
  await page.reload();
  await expect(card(page, id)).toBeVisible();
  await expect.poll(agenda).toBeTruthy();
  expect(await agenda()).not.toContain(id);
});

test('overdue reminders remain visible after the delivery window', async ({page}) => {
  await login(page);
  const id = 'week-old-' + Date.now();
  await page.request.put('/api/notes/' + id, { data: {
    id, title: id, content: 'old', updated_at: Date.now(), reminder_at: Date.now() - 7 * 86400000,
  } });
  await expect(card(page, id)).toBeVisible();
  await page.click('.menu-btn');
  await page.locator('.panel .item', { hasText: 'Lembretes' }).click();
  await expect(page.locator('main h2', { hasText: 'Em atraso' })).toBeVisible();
  await expect(card(page, id)).toBeVisible();
});
