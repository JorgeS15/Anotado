import { expect, test, type Page } from '@playwright/test';
import { card, createTextNote, localNoteContents, login } from './helpers';

test.use({ serviceWorkers: 'block' });

async function serverNotes(page: Page) {
  return page.evaluate(async () => (await (await fetch('/api/notes')).json()).notes as
    { id: string; title: string; content: string }[]);
}

function barrier() {
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  return { wait, release };
}

test('clearing an existing note cannot permanently delete it', async ({ page }) => {
  await login(page);
  await createTextNote(page, 'Manter o histórico', 'Anterior');
  const note = card(page, 'Manter o histórico');
  const id = await note.getAttribute('data-note');
  await expect.poll(async () => (await serverNotes(page)).some(n => n.id === id)).toBe(true);
  await note.click();
  await page.fill('.editor .title', '');
  const saved = page.waitForResponse(r => r.url().endsWith('/notes/' + id) && r.request().method() === 'PUT');
  await page.fill('.editor .content', '');
  await page.keyboard.press('Escape');
  await saved;
  await page.reload();
  await expect(page.locator('[data-note="' + id + '"]')).toBeVisible();
  expect((await serverNotes(page)).find(n => n.id === id)?.content).toBe('');
});

test('a later edit survives a delayed earlier upload and restart', async ({ page }) => {
  await login(page);
  let offline = true;
  let first = '';
  const gate = barrier();
  await page.route('**/api/notes/*', async route => {
    if (route.request().method() !== 'PUT') return route.continue();
    if (offline) return route.abort();
    if (!first) {
      first = route.request().postDataJSON().title;
      await gate.wait;
    }
    await route.continue();
  });
  await createTextNote(page, 'Fila A', 'Inicial A');
  await createTextNote(page, 'Fila B', 'Inicial B');
  await expect(page.locator('.status small')).toHaveText('2');
  offline = false;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect.poll(() => first).not.toBe('');
  const second = first === 'Fila A' ? 'Fila B' : 'Fila A';
  await card(page, second).click();
  await page.fill('.editor .content', 'Edição durante envio');
  await page.keyboard.press('Escape');
  await expect.poll(() => localNoteContents(page)).toContain('Edição durante envio');
  gate.release();
  await expect.poll(async () => (await serverNotes(page)).find(n => n.title === second)?.content)
    .toBe('Edição durante envio');
  await page.reload();
  await expect(card(page, second)).toContainText('Edição durante envio');
});

test('a late list cannot remove a newer local write', async ({ page }) => {
  await login(page);
  const gate = barrier();
  const ready = barrier();
  const done = barrier();
  await page.route('**/api/notes', async route => {
    const response = await route.fetch();
    ready.release();
    await gate.wait;
    await route.fulfill({ response });
    done.release();
  }, { times: 1 });
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await ready.wait;
  await createTextNote(page, 'Durante leitura', 'Confirmada');
  await expect.poll(async () => (await serverNotes(page)).some(n => n.title === 'Durante leitura')).toBe(true);
  await expect(page.locator('.status small')).toHaveCount(0);
  gate.release();
  await done.wait;
  await page.waitForTimeout(300);
  await expect(card(page, 'Durante leitura')).toBeVisible();
  expect(await localNoteContents(page)).toContain('Confirmada');
});

test('failed logout stays locked across reloads until explicit login', async ({ page }) => {
  await login(page);
  await page.route('**/api/logout', route => route.fulfill({ status: 503 }));
  await page.click('.menu-btn');
  await page.getByText('Terminar sessão', { exact: true }).click();
  await expect(page.locator('#password')).toBeVisible();
  await page.reload();
  await expect(page.getByText(/Falta confirmar a saída/)).toBeVisible();
  await expect(page.locator('.card')).toHaveCount(0);
  await page.unroute('**/api/logout');
  await page.getByText('Tentar novamente').click();
  await expect(page.getByText(/Falta confirmar a saída/)).toHaveCount(0);
  await login(page);
});

test('a failed local read is not an empty notebook', async ({ page }) => {
  await page.addInitScript(() => {
    indexedDB.open = () => { throw new Error('test read failure'); };
  });
  await page.goto('/');
  await expect(page.getByRole('alert')).toContainText('ler as notas locais');
  await expect(page.locator('.fab-btn')).toHaveCount(0);
});

test('delayed settings reads cannot overwrite an offline colour rename', async ({ page }) => {
  await login(page);
  const gate = barrier();
  const ready = barrier();
  await page.route('**/api/settings', async route => {
    const response = await route.fetch();
    ready.release();
    await gate.wait;
    await route.fulfill({ response });
  }, { times: 1 });
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await ready.wait;
  await page.click('.menu-btn');
  await page.getByText('Nomes das cores', { exact: true }).click();
  await page.locator('.sheet input').first().fill('Revisão');
  const sent = page.waitForResponse(r => r.url().endsWith('/api/settings') && r.request().method() === 'PUT');
  await page.locator('.sheet button[type=submit]').click();
  gate.release();
  await sent;
  await page.reload();
  await expect(page.locator('.filters .dot').first()).toHaveAttribute('title', /Revisão/);
});

test('outbox write failure is visible and retry preserves the edit', async ({ page }) => {
  await login(page);
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'outbox') {
        IDBObjectStore.prototype.put = put;
        throw new DOMException('test', 'QuotaExceededError');
      }
      return put.apply(this, args);
    };
  });
  await createTextNote(page, 'Falha de armazenamento', 'Recuperar');
  await expect(page.getByRole('alert')).toContainText('Falha ao guardar');
  await page.getByRole('alert').getByRole('button').click();
  await expect.poll(async () => (await serverNotes(page)).some(n => n.title === 'Falha de armazenamento')).toBe(true);
  await expect(page.getByRole('alert')).toHaveCount(0);
});
