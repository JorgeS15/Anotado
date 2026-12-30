import { highlight } from './highlight';
import type { Note } from './types';

export function findMatches(note: Note, query: string) {
  if (!query) return [];
  const fields = [{ selector: '.title', text: note.title }, ...(note.type === 'text'
    ? [{ selector: '.content', text: note.content }]
    : note.items.map(item => ({ selector: '[data-item="' + CSS.escape(item.id) + '"]', text: item.text })))];
  return fields.flatMap(({ selector, text }) => {
    let end = 0;
    return highlight(text, query).flatMap(segment => {
      const start = end;
      end += segment.text.length;
      return segment.match ? [{ selector, start, end }] : [];
    });
  });
}

export function revealField(field: HTMLInputElement | HTMLTextAreaElement, start: number, end: number) {
  field.focus({ preventScroll: true });
  field.setSelectionRange(start, end);
  const container = field.closest('.scroll');
  if (!container) return;
  let offset = 0;
  if (field instanceof HTMLTextAreaElement) {
    // Autogrown fields can span several screens. Mirror wrapping up to the match.
    const mirror = document.createElement('div');
    const style = getComputedStyle(field);
    Object.assign(mirror.style, {
      position:'fixed', visibility:'hidden', whiteSpace:'pre-wrap', overflowWrap:'break-word',
      width:style.width, font:style.font, lineHeight:style.lineHeight, padding:style.padding,
    });
    mirror.textContent = field.value.slice(0, start) + '|';
    document.body.appendChild(mirror);
    offset = mirror.offsetHeight;
    mirror.remove();
  }
  container.scrollTop += field.getBoundingClientRect().top + offset - container.getBoundingClientRect().top - container.clientHeight / 2;
}
