import type { Note } from './types';

export const embedded = import.meta.env.MODE === 'embedded';

declare global {
  interface Window {
    AnotadoDevice?: { postMessage: (value: string) => void };
    anotadoAlarm?: (result: string) => void;
    anotadoPull?: (token: string) => void;
    anotadoSystemTheme?: (dark: boolean) => void;
    anotadoBack?: () => boolean;
    anotadoOpen?: (id: string) => void;
  }
}

export function device(value: string) {
  if (embedded) window.AnotadoDevice?.postMessage(value);
}

export function reminderAgenda(notes: Record<string, Note>, removed: Record<string, boolean>) {
  return JSON.stringify(Object.values(notes)
    .filter((n) => !removed[n.id] && n.deleted_at == null && n.reminder_at != null)
    .map((n) => ({ id: n.id, at: n.reminder_at, title: n.title.trim().slice(0, 100) })));
}

export function alarmStatus(id: string, at: number): Promise<string> {
  return new Promise((resolve) => {
    const finish = (result: string) => {
      clearTimeout(timer);
      if (window.anotadoAlarm === finish) delete window.anotadoAlarm;
      resolve(result);
    };
    const timer = setTimeout(() => finish('failed'), 8000);
    window.anotadoAlarm = finish;
    device('alarm:' + JSON.stringify({ id, at }));
  });
}
