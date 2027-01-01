import type { Store } from './db.ts';
import type { Note } from './notes.ts';
import { sendPush, type VapidKeys } from './webpush.ts';
import { createLogger } from './log.ts';

const log = createLogger();

export interface PushConfig {
  keys: VapidKeys;
  /** Contact for push services (mailto: or https:), required by VAPID. */
  subject: string;
  fetcher?: typeof fetch;
}

/** What the service worker shows. */
export interface ReminderPayload {
  title: string;
  body: string;
  /** The note to open when the notification is tapped. */
  id: string;
}

export function reminderPayload(note: Note): ReminderPayload {
  const items = note.items.filter((i) => !i.done).map((i) => `☐ ${i.text}`);
  const body = (note.type === 'checklist' ? items.join('\n') : note.content).trim().slice(0, 300);
  const title = note.title.trim() || body.split('\n')[0]?.slice(0, 60) || 'Lembrete';
  return { title, body: note.title.trim() ? body : body.split('\n').slice(1).join('\n'), id: note.id };
}

/** Sends a notification to every subscribed device. Forgets subscriptions the push service says are gone. */
export async function notifyAll(store: Store, push: PushConfig, payload: unknown): Promise<number> {
  let sent = 0;
  for (const sub of store.subscriptions()) {
    const result = await sendPush(sub, payload, push.keys, push.subject, push.fetcher);
    if (result === 'gone') store.removeSubscription(sub.endpoint);
    if (result === 'sent') sent++;
  }
  return sent;
}

/**
 * Sends the reminders that are due. Each reminder is sent once; changing its
 * time makes it due again. `onsent` lets the app tell open devices too.
 */
export async function sendDueReminders(
  store: Store,
  push: PushConfig | undefined,
  onsent: (note: Note) => void,
  now = Date.now(),
): Promise<number> {
  const due = store.dueReminders(now);
  for (const note of due) {
    store.queueReminder(note.id, note.reminder_at!, now, !!push);
    onsent(note);
  }
  if (push) for (const { id, at, endpoint, attempt, p256dh, auth } of store.duePush(now)) {
    if (!store.claimPush(id, at, endpoint, attempt, now)) continue;
    const note = store.get(id, false);
    if (!note || note.deleted_at != null || note.reminder_at !== at) {
      store.finishPush(id, at, endpoint);
      continue;
    }
    const result = await sendPush({ endpoint, keys: { p256dh, auth } }, reminderPayload(note),
      push.keys, push.subject, push.fetcher);
    if (result === 'gone') store.removeSubscription(endpoint);
    if (result !== 'retry') store.finishPush(id, at, endpoint);
    log.info('reminder delivery', { note: id.slice(0, 8), attempt, result });
  }
  return due.length;
}
