import type { Details } from './types';

export const fileTypes = 'image/png image/jpeg image/webp image/gif application/pdf text/plain text/csv application/vnd.openxmlformats-officedocument.wordprocessingml.document application/vnd.openxmlformats-officedocument.spreadsheetml.sheet application/vnd.openxmlformats-officedocument.presentationml.presentation application/vnd.oasis.opendocument.text application/vnd.oasis.opendocument.spreadsheet'.split(' ');
export function emptyDetails(): Details {
  return { folder: '', tags: [], tint: '', files: [] };
}

export function paper(color: string, tint?: string) {
  return tint && /^#[0-9a-f]{6}$/i.test(tint)
    ? 'color-mix(in srgb, ' + tint + ' 38%, var(--bg))'
    : 'var(--note-' + color + ')';
}
