import { expect, test } from '@playwright/test';
import { createTextNote, card, PASSWORD } from './helpers';

test('private accounts isolate cookies, routes and the offline cache', async ({ page }) => {
  await page.goto('/');
  await page.locator('[autocomplete=username]').fill('ana');
  await page.fill('#password', 'outra-conta-e2e');
  await page.click('button[type=submit]');
  await expect(page.locator('.search input')).toBeVisible();
  const saved = page.waitForResponse(r => r.url().includes('/api/u/ana/notes/') && r.request().method() === 'PUT');
  await createTextNote(page, 'Conta privada', 'Apenas para Ana');
  expect((await saved).ok()).toBe(true);
  for (const path of ['/api/notes', '/api/export', '/api/u/unknown/notes']) {
    expect((await page.request.get(path)).status()).toBe(401);
  }
  await page.reload();
  await expect(card(page, 'Conta privada')).toBeVisible();
  await page.context().setOffline(true);
  await page.reload();
  await expect(card(page, 'Conta privada')).toBeVisible();
  await page.context().setOffline(false);
  await page.click('.menu-btn');
  await page.getByText('Terminar sessão', { exact: true }).click();
  await page.locator('[autocomplete=username]').fill('admin');
  await page.fill('#password', PASSWORD);
  await page.click('button[type=submit]');
  await expect(page.locator('.search input')).toBeVisible();
  await expect(card(page, 'Conta privada')).toHaveCount(0);
  expect((await page.request.get('/api/u/ana/notes')).status()).toBe(401);
});
