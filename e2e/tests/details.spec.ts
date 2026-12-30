import { test, expect } from '@playwright/test';
import { login, card, createTextNote, newDevice } from './helpers';

test('organize, format, search and sync an attachment @mobile', async ({page, browser}) => {
  await login(page);
  const title = 'Projeto ' + Date.now();
  await createTextNote(page, title, 'texto texto');
  await card(page, title).click();
  const editor = page.locator('.editor');
  const body = editor.locator('textarea.content');
  await body.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(0,5));
  await editor.getByTitle('Negrito').click();
  await expect(body).toHaveValue('**texto** texto');
  await editor.getByTitle('Desfazer').click();
  await expect(body).toHaveValue('texto texto');
  await editor.getByTitle('Refazer').click();
  await editor.getByText('Pré-visualizar', {exact:true}).click();
  await expect(editor.locator('.preview strong')).toHaveText('texto');
  await editor.getByTitle('Pesquisar na nota').click();
  await editor.getByPlaceholder('Pesquisar na nota').fill('texto');
  await editor.getByTitle('Seguinte').click();
  await expect(editor.locator('.tools small')).toHaveText('1/2');
  await editor.getByTitle('Fechar pesquisa').click();
  await editor.getByTitle('Pastas e etiquetas').click();
  await page.getByPlaceholder('Nome da pasta').fill(title);
  await page.getByPlaceholder('Separadas por vírgulas').fill('azul, teste');
  await page.getByPlaceholder('#80c7ab').fill('#abcc12');
  await page.locator('.sheet .primary').click();
  await editor.locator('input[type=file]').setInputFiles({
    name:'memo.txt', mimeType:'text/plain', buffer:Buffer.from('abc'),
  });
  await expect(editor.locator('.file')).toContainText('memo.txt');
  await editor.getByRole('button', {name:'Voltar',exact:true}).click();
  await expect(card(page,title)).toContainText('#azul');
  await page.locator('.toolbar').getByTitle('Pastas e etiquetas').click();
  await page.locator('.sheet').getByText(title,{exact:true}).click();
  await page.locator('.sheet .primary').click();
  await expect(page.locator('.card')).toHaveCount(1);
  const other = await newDevice(browser);
  try {
    await expect(card(other.page,title)).toContainText('#teste');
    await other.context.setOffline(true);
    await card(other.page,title).click();
    await expect(other.page.locator('.file')).toContainText('memo.txt');
    const download = other.page.waitForEvent('download');
    await other.page.locator('.file button').first().click();
    expect((await download).suggestedFilename()).toBe('memo.txt');
  } finally { await other.context.close(); }
});

test('a server without note details cannot discard pending attachments', async ({page}) => {
  let writes = 0;
  await page.route('**/api/notes', async route => {
    const response = await route.fetch();
    const { notes, now } = await response.json();
    await route.fulfill({ json: { notes, now } });
  });
  await page.route('**/api/notes/*', async route => {
    if (route.request().method() === 'PUT') writes++;
    await route.continue();
  });
  await login(page);
  await page.click('.fab-btn');
  await page.click('.fab >> text=Texto');
  const editor = page.locator('.editor');
  await editor.locator('input[type=file]').setInputFiles({
    name:'pending.txt', mimeType:'text/plain', buffer:Buffer.from('abc'),
  });
  await expect(editor.getByText(/Atualiza o servidor/)).toBeVisible();
  expect(writes).toBe(0);
  await page.unroute('**/api/notes');
  await page.reload();
  await expect.poll(() => writes).toBeGreaterThan(0);
  await page.locator('.search input').fill('pending.txt');
  await expect(page.locator('.card')).toHaveCount(1);
});

test('reopen and restore a cached attachment offline after removing it', async ({page}) => {
  await login(page);
  const title = 'Recuperar ' + Date.now();
  await createTextNote(page, title, 'única');
  await card(page, title).click();
  const editor = page.locator('.editor');
  const saved = () => page.waitForResponse(r => r.url().includes('/api/notes/') && r.request().method() === 'PUT');
  const attached = saved();
  await editor.getByTitle('Pesquisar na nota').click();
  await editor.getByPlaceholder('Pesquisar na nota').fill('unica');
  await expect(editor.locator('.tools small')).toContainText('/1');
  await editor.getByTitle('Fechar pesquisa').click();
  await editor.locator('input[type=file]').setInputFiles({
    name: 'original.txt', mimeType: 'text/plain', buffer: Buffer.from('original'),
  });
  await attached;
  page.once('dialog', d => d.accept());
  const removed = saved();
  await editor.getByTitle('Remover anexo').click();
  await removed;
  const history = async () => {
    await page.click('header button[title="Mais opções"]');
    await page.locator('.panel .item', { hasText: 'Histórico' }).click();
    await page.locator('.version .row').first().click();
    await expect(page.locator('.version .detail')).toContainText('original.txt');
  };
  await history();
  await page.context().setOffline(true);
  await page.reload();
  await card(page, title).click();
  await history();
  await page.click('text=Restaurar esta versão');
  await expect(editor.locator('.file')).toContainText('original.txt');
});
