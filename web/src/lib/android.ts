import type { Note } from './types';

export const embedded = import.meta.env.MODE === 'embedded';

declare global {
  interface Window {
    AnotadoDevice?: { postMessage: (value: string) => void };
    anotadoPull?: (token: string) => void;
    anotadoSystemTheme?: (dark: boolean) => void;
    anotadoBack?: () => boolean;
    anotadoOpen?: (id: string) => void;
  }
}

export function device(value: string) {
  if (embedded) window.AnotadoDevice?.postMessage(value);
}

export function reminderAgenda(notes: Record<string, Note>) {
  return JSON.stringify(Object.values(notes)
    .filter((n) => n.deleted_at == null && n.reminder_at != null)
    .map((n) => ({ id: n.id, at: n.reminder_at, title: n.title.trim().slice(0, 100) })));
}
