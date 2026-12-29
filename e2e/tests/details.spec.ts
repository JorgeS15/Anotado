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
