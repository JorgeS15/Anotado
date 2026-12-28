import { expect, test } from '@playwright/test';
import { API_TOKEN } from '../playwright.config';
import { PASSWORD, card, login, newDevice, totpCode } from './helpers';

async function createChecklist(page: import('@playwright/test').Page, title: string, items: string[]) {
  await page.click('.fab-btn');
  await page.click('.fab >> text=Checklist');
  await page.fill('.editor .title', title);
  await page.locator('.editor [data-item]').first().fill(items[0]);
  for (const text of items.slice(1)) {
    await page.keyboard.press('Enter');
    await page.keyboard.type(text);
  }
}

const itemTexts = (page: import('@playwright/test').Page) =>
  page.locator('.editor [data-item]').evaluateAll((els) => els.map((el) => (el as HTMLTextAreaElement).value));

test('checklist: uncheck all, delete done and hide done items', async ({ page }) => {
  await login(page);
  await createChecklist(page, 'Compras da semana', ['Leite', 'Pão', 'Ovos']);
  const boxes = page.locator('.editor [role=checkbox]');
  await boxes.nth(0).click();
  await boxes.nth(0).click();
  await expect(page.locator('.editor .done-label')).toContainText('2 itens concluídos');

  // Collapse and expand the done items.
  await page.click('.editor .done-label');
  await expect(page.locator('.editor [data-item]')).toHaveCount(1);
  await page.click('.editor .done-label');
  await expect(page.locator('.editor [data-item]')).toHaveCount(3);

  await page.click('header button[title="Mais opções"]');
  await page.locator('.panel .item', { hasText: 'Desmarcar tudo' }).click();
  await expect(page.locator('.editor .done-label')).toHaveCount(0);
  await page.click('.toast button');
  await expect(page.locator('.editor .done-label')).toContainText('2 itens concluídos');

  await page.click('header button[title="Mais opções"]');
  await page.locator('.panel .item', { hasText: 'Apagar concluídos' }).click();
  await expect(page.locator('.toast')).toContainText('2 itens apagados');
  expect(await itemTexts(page)).toEqual(['Ovos']);
});

test('checklist items move with Alt+arrows', async ({ page }) => {
  await login(page);
  await createChecklist(page, 'Ordem', ['Um', 'Dois', 'Três']);
  await page.locator('.editor [data-item]').nth(2).focus();
  await page.keyboard.press('Alt+ArrowUp');
  await page.keyboard.press('Alt+ArrowUp');
  expect(await itemTexts(page)).toEqual(['Três', 'Um', 'Dois']);
  await page.keyboard.press('Control+Space');
  await expect(page.locator('.editor .done-label')).toContainText('1 item concluído');
});

test('colour names are shared with other devices and shown in the filter', async ({ page, browser }) => {
  await login(page);
  const pc = await newDevice(browser);
  await page.click('[aria-label="Menu"]');
  await page.click('text=Nomes das cores');
  await page.getByLabel('Nome para Verde').fill('Compras');
  await page.click('.sheet >> text=Guardar');
  await expect(page.locator('[aria-label="Filtrar: Compras"]')).toBeVisible();
  await expect(pc.page.locator('[aria-label="Filtrar: Compras"]')).toBeVisible();
  await pc.page.click('[aria-label="Filtrar: Compras"]');
  await expect(pc.page.locator('.filter-name')).toHaveText('Compras');
  await pc.context.close();

  await page.click('[aria-label="Menu"]');
  await page.click('text=Nomes das cores');
  await page.getByLabel('Nome para Verde').fill('');
  await page.click('.sheet >> text=Guardar');
  await expect(page.locator('[aria-label="Filtrar: Verde"]')).toBeVisible();
});

test('an automation adds items to a list with the API token', async ({ page, request }) => {
  await login(page);
  const res = await request.post('/api/lists/items', {
    headers: { Authorization: `Bearer ${API_TOKEN}` },
    data: { list: 'Lista da API', items: ['Café', 'Açúcar'] },
  });
  expect(res.ok()).toBeTruthy();
  // Shown live, without reloading.
  await expect(card(page, 'Lista da API')).toContainText('Café');
  await expect(card(page, 'Lista da API')).toContainText('Açúcar');

  const denied = await request.post('/api/lists/items', {
    headers: { Authorization: 'Bearer errado' },
    data: { list: 'Lista da API', items: ['x'] },
  });
  expect(denied.status()).toBe(401);
});

test('server status lists backups and the shortcuts help opens with ?', async ({ page }) => {
  await login(page);
  await page.click('[aria-label="Menu"]');
  await page.click('text=Servidor e backups');
  await expect(page.locator('.sheet .stats')).toContainText('Notas');
  await expect(page.locator('.sheet .backups li')).toHaveCount(1);
  await expect(page.locator('.sheet')).toContainText('Token de API (automações): ativo');
  await page.keyboard.press('Escape');
  await expect(page.locator('.sheet')).toHaveCount(0);

  await page.keyboard.press('?');
  await expect(page.locator('.sheet')).toContainText('Atalhos de teclado');
  await page.keyboard.press('Escape');
  await expect(page.locator('.sheet')).toHaveCount(0);
});

test('restores the notes of a daily backup', async ({ page }) => {
  await login(page);
  const status = await (await page.request.get('/api/status')).json();
  const name = status.backups[0].name;
  // Notes are not in the backup written when the server started, so restoring keeps them.
  await page.click('[aria-label="Menu"]');
  await page.click('text=Servidor e backups');
  page.once('dialog', (d) => d.accept());
  await page.locator('.sheet .backups li').first().locator('text=Restaurar').click();
  await expect(page.locator('.toast')).toContainText(/backup/);
  expect(name).toMatch(/^anotado-\d{4}-\d{2}-\d{2}\.json$/);
});

test('Ctrl+Enter closes a note and the status bar takes its colour @mobile', async ({ page }) => {
  await login(page);
  const themeColor = () => page.locator('meta[name="theme-color"]').getAttribute('content');
  const appColor = await themeColor();
  await page.click('.fab-btn');
  await page.click('.fab >> text=Texto');
  await page.fill('.editor .title', `Azul ${test.info().project.name}`);
  await page.click('.editor button[title="Cor"]');
  await page.click('.editor [aria-label="Azul"]');
  if (test.info().project.name === 'mobile') await expect.poll(themeColor).toBe('#cfe4ff');
  await page.locator('.editor .title').press('Control+Enter');
  await expect(page.locator('.editor')).toHaveCount(0);
  await expect.poll(themeColor).toBe(appColor);
});

test('a checklist saved as a template creates new lists with the items unticked', async ({ page }) => {
  await login(page);
  await createChecklist(page, 'Mala de viagem', ['Escova', 'Carregador']);
  await page.locator('.editor [role=checkbox]').first().click();
  await page.click('header button[title="Mais opções"]');
  page.once('dialog', (d) => d.accept('Mala'));
  await page.locator('.panel .item', { hasText: 'Guardar como modelo' }).click();
  await expect(page.locator('.toast')).toContainText('Modelo "Mala" guardado');
  await page.keyboard.press('Escape');

  await page.click('.fab-btn');
  await page.locator('.fab .item', { hasText: 'Mala' }).click();
  await expect(page.locator('.editor .title')).toHaveValue('Mala de viagem');
  expect(await itemTexts(page)).toEqual(['Escova', 'Carregador']);
  await expect(page.locator('.editor .done-label')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(card(page, 'Mala de viagem')).toHaveCount(2);

  await page.click('.fab-btn');
  await page.click('.fab >> text=Gerir modelos');
  await page.click('[aria-label="Apagar modelo Mala"]');
  await expect(page.locator('.sheet')).toContainText('Ainda não tens modelos');
});

test('manual order: drag a note or move it with Alt+arrows, on every device', async ({ page, browser }) => {
  await login(page);
  const names = ['Ordem A', 'Ordem B', 'Ordem C'];
  for (const name of names) {
    await page.click('.fab-btn');
    await page.click('.fab >> text=Texto');
    await page.fill('.editor .title', name);
    await page.fill('.editor .content', 'x');
    await page.keyboard.press('Escape');
  }
  await page.fill('.search input', '');
  await page.click('button[title="Ordenar"]');
  await page.click('.panel >> text=Manual');
  const order = async (p = page) =>
    (await p.locator('.card h3').allTextContents()).filter((t) => t.startsWith('Ordem '));
  // New notes come first, newest first.
  expect(await order()).toEqual(['Ordem C', 'Ordem B', 'Ordem A']);

  // Drag C onto B: it goes after B.
  const grip = card(page, 'Ordem C').locator('.grip');
  const from = (await grip.boundingBox())!;
  const to = (await card(page, 'Ordem B').boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect.poll(order).toEqual(['Ordem B', 'Ordem C', 'Ordem A']);

  await card(page, 'Ordem A').focus();
  await page.keyboard.press('Alt+ArrowLeft');
  await page.keyboard.press('Alt+ArrowLeft');
  await expect.poll(order).toEqual(['Ordem A', 'Ordem B', 'Ordem C']);

  // The order is shared; the other device sorts by hand too once it picks "Manual".
  const pc = await newDevice(browser);
  await pc.page.click('button[title="Ordenar"]');
  await pc.page.click('.panel >> text=Manual');
  await expect.poll(() => order(pc.page)).toEqual(['Ordem A', 'Ordem B', 'Ordem C']);
  await pc.context.close();
});

test('dragging a checklist item saves the new order', async ({ page, browser }) => {
  await login(page);
  await createChecklist(page, 'Arrastar itens', ['Primeiro', 'Segundo', 'Terceiro']);
  const grip = page.locator('.editor li', { hasText: '' }).nth(2).locator('.grip');
  const from = (await grip.boundingBox())!;
  const to = (await page.locator('.editor li').first().boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2, to.y + to.height / 2, { steps: 8 });
  await page.mouse.up();
  expect(await itemTexts(page)).toEqual(['Terceiro', 'Primeiro', 'Segundo']);
  await page.keyboard.press('Escape');
  const pc = await newDevice(browser);
  await card(pc.page, 'Arrastar itens').click();
  expect(await itemTexts(pc.page)).toEqual(['Terceiro', 'Primeiro', 'Segundo']);
  await pc.context.close();
});

test('checklist sub-items with Tab, kept on other devices and in the Markdown export', async ({ page, browser }) => {
  await login(page);
  await createChecklist(page, 'Talho e peixaria', ['Talho', 'Frango']);
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Carne picada');
  await expect(page.locator('.editor li.sub')).toHaveCount(2);
  await page.keyboard.press('Shift+Tab');
  await expect(page.locator('.editor li.sub')).toHaveCount(1);
  await page.keyboard.press('Tab');

  await page.click('header button[title="Mais opções"]');
  const download = page.waitForEvent('download');
  await page.locator('.panel .item', { hasText: 'Descarregar (.md)' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('talho-e-peixaria.md');
  const text = await (await file.createReadStream()).toArray();
  expect(Buffer.concat(text).toString()).toBe('# Talho e peixaria\n\n- [ ] Talho\n  - [ ] Frango\n  - [ ] Carne picada\n');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');

  const pc = await newDevice(browser);
  await expect(card(pc.page, 'Talho e peixaria').locator('li.sub')).toHaveCount(2);
  await pc.context.close();
});

test('signing out the other devices sends them to the login screen', async ({ page, browser }) => {
  await login(page);
  const phone = await newDevice(browser);
  page.once('dialog', (d) => d.accept());
  await page.click('[aria-label="Menu"]');
  await page.click('text=Segurança e sessões');
  await expect(page.locator('.sheet li', { hasText: 'Este dispositivo' })).toHaveCount(1);
  await page.click('.sheet >> text=Terminar todas as outras');
  await expect(page.locator('.toast')).toContainText('outros dispositivos');
  await expect(phone.page.locator('#password')).toBeVisible({ timeout: 20_000 });
  // This device keeps working.
  await page.reload();
  await expect(page.locator('.search input')).toBeVisible();
  await phone.context.close();
});

test('a due reminder shows in the open app and opens its note', async ({ page }) => {
  test.setTimeout(60_000);
  await login(page);
  await page.click('.fab-btn');
  await page.click('.fab >> text=Texto');
  await page.fill('.editor .title', 'Ligar à avó');
  await page.fill('.editor .content', 'Domingo');
  await page.click('.editor button[title="Lembrete"]');
  // A time a little in the past is due at once.
  const past = new Date(Date.now() - 60_000);
  const local = new Date(past.getTime() - past.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  await page.fill('.editor input[type=datetime-local]', local);
  await page.click('.editor >> text=Definir');
  await expect(page.locator('.toast')).toContainText('Lembrete para');
  await page.keyboard.press('Escape');
  await expect(card(page, 'Ligar à avó').locator('.reminder')).toBeVisible();

  // The server checks every 20 seconds.
  await expect(page.locator('.toast')).toContainText('Lembrete: Ligar à avó', { timeout: 30_000 });
  await page.locator('.toast button', { hasText: 'Abrir' }).click();
  await expect(page.locator('.editor .title')).toHaveValue('Ligar à avó');

  await page.click('.editor button[title="Lembrete"]');
  await page.click('.editor >> text=Remover lembrete');
  await page.keyboard.press('Escape');
  await expect(card(page, 'Ligar à avó').locator('.reminder')).toHaveCount(0);
});

test('the reminders view lists notes by the day of their reminder', async ({ page }) => {
  await login(page);
  await page.click('.fab-btn');
  await page.click('.fab >> text=Texto');
  await page.fill('.editor .title', 'Dentista');
  await page.fill('.editor .content', 'Levar o cartão');
  await page.click('.editor button[title="Lembrete"]');
  await page.click('.editor >> text=Amanhã às 9:00');
  await page.keyboard.press('Escape');
  await page.click('[aria-label="Menu"]');
  await page.locator('.panel .item', { hasText: 'Lembretes' }).click();
  await expect(page.locator('.top h1')).toHaveText('Lembretes');
  await expect(page.locator('main h2', { hasText: 'Amanhã' })).toBeVisible();
  await expect(card(page, 'Dentista')).toContainText('amanhã, 09:00');
});

test.describe('in English', () => {
  test.use({ locale: 'en-GB' });

  test('the interface follows the browser language and can be switched in the menu', async ({ page }) => {
    await page.goto('/');
    await page.fill('#password', 'errada');
    await page.click('button[type=submit]');
    await expect(page.locator('.error')).toHaveText('Wrong password.');
    await login(page);
    await expect(page.locator('.search input')).toHaveAttribute('placeholder', 'Search');
    await page.click('[aria-label="New note"]');
    await expect(page.locator('.fab .item').first()).toHaveText('Text');
    await page.keyboard.press('Escape');

    await page.click('[aria-label="Menu"]');
    await expect(page.locator('.panel')).toContainText('Server and backups');
    await page.locator('.panel [role=radio]', { hasText: 'Português' }).click();
    await expect(page.locator('.search input')).toHaveAttribute('placeholder', 'Pesquisar');
    await expect(page.locator('html')).toHaveAttribute('lang', 'pt-PT');
  });
});

test('the security sheet lists the devices and signs out one of them', async ({ page, browser }) => {
  await login(page);
  const phone = await newDevice(browser);
  await page.click('[aria-label="Menu"]');
  await page.click('text=Segurança e sessões');
  const others = page.locator('.sheet li', { has: page.locator('text=Último acesso') });
  await expect(page.locator('.sheet li', { hasText: 'Este dispositivo' })).toHaveCount(1);
  const count = await others.count();
  expect(count).toBeGreaterThan(0);
  await others.first().locator('text=Terminar').click();
  await expect(page.locator('.toast')).toContainText('Sessão terminada');
  await expect(others).toHaveCount(count - 1);
  await phone.context.close();
});

test('creates a passkey and signs in with it', async ({ page, context, browserName }) => {
  test.skip(browserName !== 'chromium', 'uses a virtual authenticator from the Chrome DevTools Protocol');
  const cdp = await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });

  await login(page);
  await page.click('[aria-label="Menu"]');
  await page.click('text=Segurança e sessões');
  await page.click('.sheet >> text=Criar passkey neste dispositivo');
  await expect(page.locator('.toast')).toContainText('Passkey criada');
  await expect(page.locator('.sheet li', { hasText: 'Criada' })).toHaveCount(1);
  await page.keyboard.press('Escape');

  // Sign out and back in with the passkey, without the password.
  await page.click('[aria-label="Menu"]');
  await page.click('.panel >> text=Terminar sessão');
  await expect(page.locator('#password')).toBeVisible();
  await page.reload();
  await page.click('text=Entrar com passkey');
  await expect(page.locator('.search input')).toBeVisible();

  // Remove it again, so other tests' login screens are unchanged.
  await page.click('[aria-label="Menu"]');
  await page.click('text=Segurança e sessões');
  page.once('dialog', (d) => d.accept());
  await page.click('.sheet [aria-label="Apagar passkey"]');
  await expect(page.locator('.sheet li', { hasText: 'Criada' })).toHaveCount(0);
});

test('changes the password in the app and back', async ({ page, browser }) => {
  await login(page);
  const phone = await newDevice(browser);
  const change = async (current: string, next: string) => {
    await page.click('[aria-label="Menu"]');
    await page.click('text=Segurança e sessões');
    await page.click('.sheet >> text=Mudar a password');
    await page.fill('.sheet input[placeholder="Password atual"]', current);
    await page.fill('.sheet input[placeholder^="Password nova"]', next);
    await page.fill('.sheet input[placeholder="Repete a password nova"]', next);
    await page.click('.sheet button[type=submit]');
    await expect(page.locator('.toast')).toContainText('Password mudada');
    await page.keyboard.press('Escape');
  };
  await change(PASSWORD, 'password-temporaria');
  // Other devices are signed out; this one keeps working.
  await expect(phone.page.locator('#password')).toBeVisible({ timeout: 20_000 });
  await page.reload();
  await expect(page.locator('.search input')).toBeVisible();
  await phone.page.fill('#password', PASSWORD);
  await phone.page.click('button[type=submit]');
  await expect(phone.page.locator('.error')).toBeVisible();
  // Put it back for the other tests.
  await change('password-temporaria', PASSWORD);
  await phone.context.close();
});

test('two-step verification asks for the authenticator code at sign in', async ({ page, browser }) => {
  await login(page);
  await page.click('[aria-label="Menu"]');
  await page.click('text=Segurança e sessões');
  await page.click('.sheet >> text=Ativar verificação em dois passos');
  await expect(page.locator('.sheet .qr svg')).toBeVisible();
  const secret = (await page.locator('.sheet .key').textContent())!;
  await page.fill('.sheet input[placeholder="Código de 6 dígitos"]', totpCode(secret));
  await page.click('.sheet button[type=submit]');
  await expect(page.locator('.toast')).toContainText('dois passos ativada');

  // Another device: the password alone is not enough.
  const context = await browser.newContext();
  const phone = await context.newPage();
  await phone.goto('/');
  await phone.fill('#password', PASSWORD);
  await phone.click('button[type=submit]');
  await expect(phone.locator('#code')).toBeVisible();
  await phone.fill('#code', '000000');
  await phone.click('button[type=submit]');
  await expect(phone.locator('.error')).toContainText('código está errado');
  // The code used to turn it on was spent; take the next one.
  await phone.fill('#code', totpCode(secret, 1));
  await phone.click('button[type=submit]');
  await expect(phone.locator('.search input')).toBeVisible();
  await context.close();

  // Turn it off again for the other tests.
  await page.click('.sheet >> text=Desativar');
  await page.fill('.sheet input[placeholder="Password"]', PASSWORD);
  await page.click('.sheet button[type=submit]');
  await expect(page.locator('.toast')).toContainText('dois passos desativada');
});
