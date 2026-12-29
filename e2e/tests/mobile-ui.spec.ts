import { expect, test } from '@playwright/test';
import { card, createTextNote, login } from './helpers';

test('compact view, note scale and manual sync @mobile', async ({ page }) => {
  await login(page);
  const title = 'Vista ' + test.info().project.name;
  await createTextNote(page, title, 'Texto da nota');
  await page.getByTitle('Ver em lista').click();
  await page.getByTitle('Vista compacta').click();
  await page.click('.menu-btn');
  await page.getByRole('radio', { name: '130%' }).click();
  await page.keyboard.press('Escape');
  await page.click('.status');
  const response = page.waitForResponse(r => r.url().endsWith('/api/notes') && r.ok());
  await page.getByText('Sincronizar agora').click();
  await response;
  await expect(page.getByText('Sincronização concluída')).toBeVisible();
  await page.reload();
  await expect(card(page, title)).toHaveClass(/dense/);
  await expect(card(page, title).locator('h3')).toHaveCSS('font-size', '20.8px');
  await expect(page.locator('.top .fab-btn')).toBeVisible();
});

test('swiping archives or trashes with undo and ignores vertical movement @mobile', async ({ page }) => {
  await login(page);
  const title = 'Gestos ' + test.info().project.name;
  await createTextNote(page, title, 'Teste');
  const note = card(page, title);
  async function swipe(dx: number, dy = 0) {
    const start = { pointerId: 7, isPrimary: true, pointerType: 'touch', clientX: 120, clientY: 120 };
    await note.dispatchEvent('pointerdown', start);
    const end = { ...start, clientX: 120 + dx, clientY: 120 + dy };
    await note.dispatchEvent('pointermove', end);
    await note.dispatchEvent('pointerup', end);
  }
  await swipe(85, 140);
  await expect(note).toBeVisible();
  for (const [dx, message] of [[95, 'Nota arquivada'], [-95, 'Nota movida para o lixo']] as const) {
    await swipe(dx);
    await expect(note).toHaveCount(0);
    await expect(page.locator('.toast')).toContainText(message);
    await page.click('.toast button');
    await expect(note).toBeVisible();
  }
});

test('long text scrolls independently of the editor controls @mobile', async ({ page }) => {
  await login(page);
  await page.setViewportSize({ width: 360, height: 330 });
  await page.click('.fab-btn');
  await page.click('.fab >> text=Texto');
  await page.fill('.editor .content', 'Linha de texto\n'.repeat(90));
  const body = page.locator('.editor .body');
  await expect.poll(() => body.evaluate(el => el.scrollHeight - el.clientHeight)).toBeGreaterThan(800);
  await body.evaluate(el => el.scrollTop = el.scrollHeight);
  await expect(page.locator('.editor header')).toBeInViewport({ ratio: 1 });
  await expect(page.locator('.editor footer')).toBeInViewport({ ratio: 1 });
  await page.click('[aria-label="Voltar"]');
  await expect(page.locator('.editor')).toHaveCount(0);
});
