import { expect, test, type Page } from '@playwright/test';
import { login, card } from './helpers';

async function cached(page: Page, name: string, key: string) {
  return page.evaluate(({name, key}) => new Promise<number>((resolve, reject) => {
    const open = indexedDB.open('anotado-' + name);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const read = open.result.transaction(name).objectStore(name).get(key);
      read.onsuccess = () => {
        open.result.close();
        resolve(name === 'files' ? Number(!!read.result) : read.result?.length ?? 0);
      };
      read.onerror = () => reject(read.error);
    };
  }), { name, key });
}

test('deleting the last shared attachment clears its local copy', async ({page}) => {
  await login(page);
  const prefix = 'shared' + Date.now();
  const data = Buffer.from(prefix);
  const {createHash} = await import('node:crypto');
  const hash = createHash('sha256').update(data).digest('hex');
  const details = { folder:'', tags:[], tint:'', files:[
    { name:'shared.txt', type:'text/plain', data:data.toString('base64') },
  ] };
  const ids = [prefix + 'a', prefix + 'b'];
  for (const id of ids) {
    const res = await page.request.put('/api/notes/' + id, {data:{
      id, title:id, content:'', updated_at:Date.now(), details,
    }});
    expect(res.ok()).toBe(true);
    await expect(card(page, id)).toBeVisible();
  }
  await expect.poll(() => cached(page, 'files', hash)).toBe(1);
  for (const id of ids) {
    const res = await page.request.put('/api/notes/' + id, {data:{
      id, title:id, content:'', updated_at:Date.now(), details, deleted_at:Date.now(),
    }});
    const { note } = await res.json();
    const removed = await page.request.delete('/api/notes/' + id, {
      headers: { 'X-Note-Revision': String(note.updated_at) },
    });
    expect(removed.ok()).toBe(true);
    await expect(card(page, id)).toHaveCount(0);
    await expect.poll(() => cached(page, 'files', hash)).toBe(id === ids[0] ? 1 : 0);
  }
});

test('reopening page one retains older history offline and honours server pruning', async ({page}) => {
  await login(page);
  const id = 'history' + Date.now();
  const note = {id, title:id, content:'now', updated_at:Date.now()};
  expect((await page.request.put('/api/notes/' + id, {data:note})).ok()).toBe(true);
  await card(page, id).click();
  let retained = Array.from({length:12}, (_, i) => 12 - i);
  await page.route('**/api/notes/' + id + '/versions*', route => {
    const before = Number(new URL(route.request().url()).searchParams.get('before') ?? 100);
    const ids = retained.filter(n => n < before);
    return route.fulfill({ json: { retained, more: ids.length > 10, versions: ids.slice(0,10).map(n =>
      ({id:n, note_id:id, saved_at:Date.now(), note:{...note, type:'text', content:String(n)}})) } });
  });
  async function history() {
    await page.click('header button[title="Mais opções"]');
    await page.locator('.panel .item', { hasText: 'Histórico' }).click();
    await expect(page.locator('.version')).toHaveCount(10);
  }
  await history();
  await page.getByText('Ver mais versões').click();
  await expect(page.locator('.version')).toHaveCount(12);
  await page.keyboard.press('Escape');
  await history();
  await expect.poll(() => cached(page, 'history', id)).toBe(12);
  await page.keyboard.press('Escape');
  retained = retained.slice(0, 11);
  await history();
  await expect.poll(() => cached(page, 'history', id)).toBe(11);
  await page.keyboard.press('Escape');
  await page.unrouteAll();
  await page.context().setOffline(true);
  await page.click('header button[title="Mais opções"]');
  await page.locator('.panel .item', { hasText: 'Histórico' }).click();
  await expect(page.locator('.version')).toHaveCount(11);
});
