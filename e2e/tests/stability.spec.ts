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
  // Let the initial read finish so the explicit sync below is not coalesced with it.
  const startup = page.waitForResponse(r => r.url().endsWith('/api/settings'));
  await login(page);
  await (await startup).finished();
  await page.waitForFunction(() => localStorage.getItem('anotado:settings') !== null);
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


test('undo cannot replace a newer remote text and refuses oversized conversions @mobile', async ({page}) => {
  await login(page);
  const title = 'Revisões ' + Date.now();
  await createTextNote(page, title, 'inicial');
  const note = card(page, title);
  const id = await note.getAttribute('data-note');
  await note.click();
  const body = page.locator('textarea.content');
  const saved = page.waitForResponse(r => r.url().endsWith('/notes/' + id) && r.request().method() === 'PUT');
  await body.fill('local');
  await saved;
  const undo = page.getByTitle('Desfazer', {exact:true});
  await expect(undo).toBeEnabled();
  const notes = (await (await page.request.get('/api/notes')).json()).notes;
  const local = notes.find((n: {id:string}) => n.id === id);
  const remote = { ...local, content: 'remoto', synced: local.updated_at, updated_at: local.updated_at + 1 };
  expect((await page.request.put('/api/notes/' + id, {data:remote, headers:{'X-Client-Id':'other'}})).ok()).toBe(true);
  await expect(body).toHaveValue('remoto');
  await expect(undo).toBeDisabled();
  await body.press('Control+z');
  await expect(body).toHaveValue('remoto');
  const text = 'x'.repeat(10001);
  await body.fill(text);
  await page.getByTitle('Mais opções', {exact:true}).click();
  await page.getByText('Converter em checklist').click();
  await expect(body).toHaveValue(text);
  await expect(page.getByText(/A lista excederia/)).toBeVisible();
});

test('a malformed pending settings cache never uploads empty defaults', async ({page}) => {
  await login(page);
  await page.evaluate(() => {
    localStorage.setItem('anotado:settings', '{');
    localStorage.setItem('anotado:settings-pending','1');
  });
  let writes = 0;
  page.on('request', r => { if (r.url().endsWith('/api/settings') && r.method() === 'PUT') writes++; });
  const result = page.waitForResponse(r => r.url().endsWith('/api/settings'));
  await page.reload();
  await result;
  await expect.poll(() => page.evaluate(() => localStorage.getItem('anotado:settings-pending'))).toBeNull();
  expect(writes).toBe(0);
});

test('the app can resume only the interrupted batch after preflighting all batches', async ({page}) => {
  test.setTimeout(90000);
  await login(page);
  const files = Array.from({length:4}, (_,i) => ({
    id: 'bulk' + i, updated_at: 1, details: { files: [{name:'a.txt',type:'text/plain',data:'YWFh'.repeat(1300000)}] },
  }));
  const events: string[] = [];
  let fail = true;
  await page.route('**/api/import**', async route => {
    const validate = route.request().url().endsWith('/validate');
    const notes = route.request().postDataJSON().notes;
    events.push((validate ? 'check' : 'send') + notes.length);
    if (!validate && notes.length === 1 && fail) {
      fail = false;
      await route.fulfill({ status:503, json:{error:'temporário'} });
    } else await route.fulfill({ json:{validated:notes.length, imported:notes.length} });
  });
  await page.locator('header input[type=file]').setInputFiles({
    name:'backup.json', mimeType:'application/json', buffer:Buffer.from(JSON.stringify({notes:files})),
  });
  await expect(page.locator('.update-bar').filter({ hasText: 'temporário' })).toBeVisible({timeout:30000});
  expect(events).toEqual(['check3','check1','send3','send1']);
  await page.getByText('Retomar',{exact:true}).click();
  await expect(page.getByText('4 de 4 notas importadas.',{exact:true})).toBeVisible({timeout:30000});
  expect(events).toEqual(['check3','check1','send3','send1','check1','send1']);
});
