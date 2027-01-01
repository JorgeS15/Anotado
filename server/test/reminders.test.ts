import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createECDH } from 'node:crypto';
import { createApp } from '../src/app.ts';
import { Sessions, SESSION_MAX_AGE } from '../src/auth.ts';
import { Store } from '../src/db.ts';
import { reminderPayload, sendDueReminders } from '../src/reminders.ts';
import { generateVapidKeys } from '../src/webpush.ts';
import { makeNote } from './helpers.ts';

function subscription(endpoint: string) {
  const ua = createECDH('prime256v1');
  ua.generateKeys();
  return { endpoint, keys: { p256dh: ua.getPublicKey().toString('base64url'), auth: Buffer.alloc(16, 1).toString('base64url') } };
}

test('due reminders are sent once to every device, and expired subscriptions are forgotten', async () => {
  const store = new Store(':memory:');
  store.upsert(makeNote({ id: 'due', title: 'Ligar ao médico', reminder_at: 5000 }));
  store.upsert(makeNote({ id: 'later', reminder_at: 50_000 }));
  store.upsert(makeNote({ id: 'trash', reminder_at: 1000, deleted_at: 2000 }));
  store.addSubscription(subscription('https://push.example/ok'));
  store.addSubscription(subscription('https://push.example/gone'));

  const calls: string[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    calls.push(url);
    assert.match(new Headers(init.headers).get('authorization')!, /^vapid t=.+, k=.+$/);
    return new Response(null, { status: url.endsWith('gone') ? 410 : 201 });
  }) as unknown as typeof fetch;
  const push = { keys: generateVapidKeys(), subject: 'mailto:a@b.c', fetcher };
  const shown: string[] = [];

  assert.equal(await sendDueReminders(store, push, (n) => shown.push(n.id), 10_000), 1);
  assert.deepEqual(shown, ['due']);
  assert.deepEqual(calls.sort(), ['https://push.example/gone', 'https://push.example/ok']);
  assert.deepEqual(
    store.subscriptions().map((s) => s.endpoint),
    ['https://push.example/ok'],
  );

  // Not sent again, until the reminder gets a new time.
  assert.equal(await sendDueReminders(store, push, () => {}, 20_000), 0);
  store.upsert(makeNote({ id: 'due', title: 'Ligar ao médico', reminder_at: 15_000, updated_at: 3000 }));
  assert.equal(await sendDueReminders(store, push, () => {}, 20_000), 1);
});

test('the reminder text shows the title and the open items', () => {
  const payload = reminderPayload(
    makeNote({
      title: 'Compras',
      type: 'checklist',
      content: '',
      items: [
        { id: 'a', text: 'Leite', done: false },
        { id: 'b', text: 'Pão', done: true },
      ],
    }),
  );
  assert.deepEqual(payload, { title: 'Compras', body: '☐ Leite', id: 'n1' });
  assert.deepEqual(reminderPayload(makeNote({ title: '', content: 'Primeira linha\nresto' })), {
    title: 'Primeira linha',
    body: 'resto',
    id: 'n1',
  });
});

test('reminders survive edits from devices that do not know about them', async () => {
  const store = new Store(':memory:');
  const { app } = createApp({ store, password: 'pw', secret: 's' });
  const login = await app.request('/api/login', {
    method: 'POST',
    body: JSON.stringify({ password: 'pw' }),
    headers: { 'content-type': 'application/json' },
  });
  const cookie = login.headers.get('set-cookie')!.split(';')[0];
  const put = (body: object) =>
    app.request('/api/notes/n1', { method: 'PUT', body: JSON.stringify(body), headers: { cookie, 'content-type': 'application/json' } });

  await put(makeNote({ reminder_at: 9000 }));
  const { reminder_at: _, ...old } = makeNote({ content: 'editada noutro', updated_at: 2000 });
  await put(old);
  assert.equal(store.get('n1')?.content, 'editada noutro');
  assert.equal(store.get('n1')?.reminder_at, 9000);
  await put(makeNote({ reminder_at: null, updated_at: 3000 }));
  assert.equal(store.get('n1')?.reminder_at, null);

  const subscribe = (body: object) =>
    app.request('/api/push/subscribe', { method: 'POST', body: JSON.stringify(body), headers: { cookie, 'content-type': 'application/json' } });
  assert.equal((await subscribe(subscription('https://push.example/1'))).status, 200);
  assert.equal((await subscribe(subscription('http://169.254.169.254/'))).status, 400);
  assert.equal(store.subscriptions().length, 1);
});

test('retry only transient deliveries and cancel retries on edit or expiry', async () => {
  for (const action of ['retry', 'edit', 'expire']) {
    const store = new Store(':memory:');
    store.upsert(makeNote({ reminder_at: 5000 }));
    for (const name of ['ok', 'busy', 'invalid']) store.addSubscription(subscription('https://push.example/' + name));
    const calls: string[] = [];
    const fetcher = (async (url: string) => {
      calls.push(url);
      const status = url.endsWith('invalid') ? 400 : url.endsWith('busy') && calls.length <= 3 ? 503 : 201;
      return new Response(null, { status });
    }) as unknown as typeof fetch;
    let shown = 0;
    const push = { keys: generateVapidKeys(), subject: 'mailto:a@b.c', fetcher };
    const tick = (now: number) => sendDueReminders(store, push, () => shown++, now);
    await tick(5000);
    await tick(64000);
    assert.equal(calls.length, 3);
    if (action === 'edit') store.upsert(makeNote({ title: 'changed', reminder_at: 5000, updated_at: 4000 }));
    await tick(action === 'expire' ? 90000000 : 65000);
    await tick(500000);
    assert.deepEqual(calls.slice(3), action === 'retry' ? ['https://push.example/busy'] : []);
    assert.equal(shown, 1);
    store.close();
  }
});

test('logout removes only the revoked session’s push endpoint and retry jobs', async () => {
  const store = new Store(':memory:');
  const { app } = createApp({ store, password: 'pw', secret: 's' });
  async function device(name: string) {
    const login = await app.request('/api/login', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'pw' }),
    });
    const cookie = login.headers.get('set-cookie')!.split(';')[0];
    const sub = await app.request('/api/push/subscribe', {
      method: 'POST', headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify(subscription('https://push.example/' + name)),
    });
    assert.equal(sub.status, 200);
    return cookie;
  }
  const cookie = await device('first');
  await device('second');
  store.upsert(makeNote({ reminder_at: 1000 }));
  store.queueReminder('n1', 1000, 2000, true);
  assert.equal(store.duePush(2000).length, 2);
  await app.request('/api/logout', { method: 'POST', headers: { cookie } });
  assert.deepEqual(store.subscriptions().map(s => s.endpoint), ['https://push.example/second']);
  assert.deepEqual(store.duePush(2000).map(s => s.endpoint), ['https://push.example/second']);
  store.deleteSessionsExcept(null);
  assert.equal(store.duePush(2000).length, 0);
  assert.equal(store.subscriptions().length, 0);
  store.close();
});

test('inactive sessions expire without a cookie check, including outstanding retries', async () => {
  const store = new Store(':memory:');
  const now = Date.now();
  const sessions = new Sessions('secret', 'pw', store);
  const start = now - SESSION_MAX_AGE * 1000;
  for (const [name, time] of [['expired', start - 1], ['edge', start], ['active', now]] as const) {
    sessions.create(name, time);
    const id = store.listSessions().find(s => s.user_agent === name)!.id;
    store.addSubscription(subscription('https://push.example/' + name), id, time);
  }
  const calls: string[] = [];
  const fetcher = (async (url: string) => {
    calls.push(url);
    return new Response(null, { status: 503 });
  }) as unknown as typeof fetch;
  const push = { keys: generateVapidKeys(), subject: 'mailto:a@b.c', fetcher };
  store.upsert(makeNote({ reminder_at: now }));
  await sendDueReminders(store, push, () => {}, now);
  assert.deepEqual(calls.sort(), ['https://push.example/active', 'https://push.example/edge']);
  calls.length = 0;
  await sendDueReminders(store, push, () => {}, now + 60000);
  assert.deepEqual(calls, ['https://push.example/active']);
  assert.equal(store.subscriptions(now + 60000).length, 1);
  assert.equal(store.subscriptions(now + SESSION_MAX_AGE * 1000 + 1).length, 0);
  store.close();
});

test('the first alert and retries share the Android 24-hour window', async () => {
  const store = new Store(':memory:');
  const now = 86400000 * 10;
  store.addSubscription(subscription('https://push.example/device'));
  store.upsert(makeNote({ id: 'old', reminder_at: now - 86400001 }));
  store.upsert(makeNote({ id: 'edge', reminder_at: now - 86400000 }));
  const shown: string[] = [];
  let calls = 0;
  const fetcher = (async () => {
    calls++;
    return new Response(null, { status: 503 });
  }) as unknown as typeof fetch;
  const push = { keys: generateVapidKeys(), subject: 'mailto:a@b.c', fetcher };
  for (const t of [now, now + 60000]) await sendDueReminders(store, push, n => shown.push(n.id), t);
  assert.deepEqual(shown, ['edge']);
  assert.equal(calls, 1);
  assert.equal(store.get('old')?.reminder_at, now - 86400001);
  store.close();
});
