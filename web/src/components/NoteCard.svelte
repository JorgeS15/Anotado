<script lang="ts">
  import { paper } from '../lib/details';
  import { t } from '../lib/i18n';
  import { highlight } from '../lib/highlight';
  import type { Note } from '../lib/types';
  import { formatReminder, formatShort, normalize } from '../lib/util';
  import Icon from './Icon.svelte';

  let {
    note,
    compact = false,
    dense = false,
    onswipe,
    query = '',
    selecting = false,
    selected = false,
    warning = '',
    reorderable = false,
    dragging = false,
    onopen,
    onselect,
    ondragstart,
    onmove,
  }: {
    note: Note;
    compact?: boolean;
    dense?: boolean;
    onswipe?: (right: boolean) => void;
    query?: string;
    selecting?: boolean;
    selected?: boolean;
    warning?: string;
    /** Manual order: show a handle to drag the card, and move it with Alt + arrows. */
    reorderable?: boolean;
    dragging?: boolean;
    onopen: () => void;
    onselect: () => void;
    ondragstart?: (e: PointerEvent) => void;
    onmove?: (by: -1 | 1) => void;
  } = $props();

  const maxItems = $derived(dense ? 1 : compact ? 3 : 8);
  const q = $derived(normalize(query.trim()));
  const ordered = $derived.by(() => {
    const items = [...note.items.filter((i) => !i.done), ...note.items.filter((i) => i.done)];
    // When searching, show the matching items first.
    return q ? [...items.filter((i) => normalize(i.text).includes(q)), ...items.filter((i) => !normalize(i.text).includes(q))] : items;
  });
  const shown = $derived(ordered.slice(0, maxItems));
  const doneCount = $derived(note.items.filter((i) => i.done).length);

  /** If the match is far into a long text, start the preview just before it. */
  const preview = $derived.by(() => {
    const at = q ? normalize(note.content).indexOf(q) : -1;
    if (at < 160) return note.content;
    const start = note.content.lastIndexOf('\n', at - 40) + 1 || Math.max(0, at - 40);
    return '…' + note.content.slice(start);
  });

  // Long press (touch or mouse) and right click start selection.
  let pressTimer: ReturnType<typeof setTimeout> | undefined;
  let longPressed = false;
  let startX = 0;
  let startY = 0;

  let pointer: number | null = null;
  let offset = $state(0);
  let ignoreClick = false;
  const threshold = 72;

  function onpointerdown(e: PointerEvent) {
    if (!e.isPrimary || e.button !== 0) return cancelPress();
    ignoreClick = false;
    pointer = onswipe && e.pointerType === 'touch' ? e.pointerId : null;
    longPressed = false;
    startX = e.clientX;
    startY = e.clientY;
    clearTimeout(pressTimer);
    pressTimer = setTimeout(() => {
      longPressed = true;
      navigator.vibrate?.(15);
      onselect();
    }, 500);
  }

  function onpointermove(e: PointerEvent) {
    const dx = e.clientX - startX;
    const dy = Math.abs(e.clientY - startY);
    if (Math.abs(dx) < 9 && dy < 9 && !offset) return;
    clearTimeout(pressTimer);
    if (longPressed || pointer !== e.pointerId) return;
    if (dy > 12 && dy * 1.6 > Math.abs(dx)) return cancelPress();
    ignoreClick = true;
    offset = dx;
  }

  function release(e: PointerEvent) {
    const dx = e.clientX - startX;
    if (pointer === e.pointerId && offset * dx > 0 && Math.abs(dx) >= threshold &&
        Math.abs(dx) > 1.6 * Math.abs(e.clientY - startY) && !longPressed) {
      onswipe?.(dx > 0);
    }
    cancelPress();
  }

  function cancelPress() {
    pointer = null;
    offset = 0;
    clearTimeout(pressTimer);
  }

  function onclick(e: MouseEvent) {
    if (ignoreClick && e.detail) return;
    if (longPressed) {
      longPressed = false;
      return;
    }
    if (selecting || e.ctrlKey || e.metaKey) onselect();
    else onopen();
  }

  function onkeydown(e: KeyboardEvent) {
    if (!reorderable || !e.altKey) return;
    const by = e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : 0;
    if (!by) return;
    e.preventDefault();
    onmove?.(by);
  }

  function oncontextmenu(e: MouseEvent) {
    e.preventDefault();
    clearTimeout(pressTimer);
    if (!longPressed) onselect();
    longPressed = true;
  }
</script>

{#snippet marked(text: string)}{#each highlight(text, query) as seg, i (i)}{#if seg.match}<mark>{seg.text}</mark>{:else}{seg.text}{/if}{/each}{/snippet}

<button
  class="card"
  class:compact
  class:dense
  class:swipeable={!!onswipe}
  class:selected
  class:dragging
  class:reorderable={reorderable && !selecting}
  data-note={note.id}
  style:--note={paper(note.color, note.details?.tint)}
  aria-pressed={selecting ? selected : undefined}
  {onclick}
  {onpointerdown}
  {onpointermove}
  onpointerup={release}
  onpointercancel={cancelPress}
  onpointerleave={cancelPress}
  {onkeydown}
  {oncontextmenu}>
  {#if offset}
    <span class="hint" class:left={offset < 0} style:opacity={Math.min(1, Math.abs(offset) / threshold)}>
      <Icon name={offset > 0 ? 'archive' : 'trash'} />
      {offset > 0 ? t('Arquivar') : t('Mover para o lixo')}
    </span>
  {/if}
  {#if reorderable && !selecting}
    <span
      class="grip"
      title={t('Arrastar para mudar a ordem')}
      aria-hidden="true"
      onpointerdown={(e) => {
        e.stopPropagation();
        ondragstart?.(e);
      }}
      onclick={(e) => e.stopPropagation()}>
      <Icon name="grip" size={16} />
    </span>
  {/if}
  {#if selecting}
    <span class="tick" aria-hidden="true"><Icon name={selected ? 'boxChecked' : 'box'} size={20} /></span>
  {/if}
  {#if note.title || note.pinned}
    <div class="head">
      {#if note.title}<h3>{@render marked(note.title)}</h3>{/if}
      {#if note.pinned && !selecting}<span class="pin" title={t('Fixada')}><Icon name="pin" size={16} /></span>{/if}
    </div>
  {/if}

  {#if note.type === 'checklist'}
    <ul>
      {#each shown as item (item.id)}
        <li class:done={item.done} class:sub={item.indent === 1}>
          <Icon name={item.done ? 'boxChecked' : 'box'} size={16} />
          <span>{@render marked(item.text)}</span>
        </li>
      {/each}
    </ul>
    {#if note.items.length > shown.length || doneCount}
      <p class="meta">
        {#if note.items.length > shown.length}{t('+{n} itens', { n: note.items.length - shown.length })} · {/if}{doneCount}/{note.items.length}
      </p>
    {/if}
  {:else if note.content}
    <p class="text">{@render marked(preview)}</p>
  {/if}

  {#if note.details && (note.details.folder || note.details.tags.length || note.details.files.length)}
    <small class="metadata">
      {#if note.details.folder}<Icon name="folder" size={15} /> {note.details.folder}{/if}
      {#each note.details.tags as tag}<span>#{tag}</span>{/each}
      {#if note.details.files.length}<Icon name="clip" size={15} /> {note.details.files.length}{/if}
    </small>
  {/if}
  {#if !note.title && !note.content && !note.items.length && !note.details?.files.length}
    <p class="text empty">{t('Nota vazia')}</p>
  {/if}

  <span class="date">
    {#if note.reminder_at != null && note.deleted_at == null}
      <span class="reminder" class:past={note.reminder_at < Date.now()} title={t('Lembrete')}>
        <Icon name="bell" size={14} />
        {formatReminder(note.reminder_at)}
      </span>
    {/if}
    {#if warning}<span class="warn" title={warning}><Icon name="warning" size={14} /> {t('Não sincronizada')}</span>{/if}
    {formatShort(note.updated_at)}
  </span>
</button>

<style>
  .metadata { display:flex; align-items:center; gap:5px; flex-wrap:wrap; opacity:.8; overflow-wrap:anywhere; margin-top:6px }
  .metadata span { max-width:100% }
  .card {
    position: relative;
    -webkit-touch-callout: none;
    user-select: none;
    display: flex;
    flex-direction: column;
    gap: 6px;
    width: 100%;
    min-height: 92px;
    padding: 12px 14px 10px;
    text-align: left;
    background: var(--note);
    border-radius: var(--radius);
    box-shadow: var(--shadow);
    border: 1px solid var(--border);
    overflow: hidden;
    transition: transform 0.12s ease;
  }

  .swipeable { touch-action: pan-y pinch-zoom; }
  .hint {
    position: absolute;
    inset: 0;
    z-index: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    background: var(--surface);
    font-weight: 600;
    pointer-events: none;
  }
  .hint.left { color: var(--danger); }
  .card.dense { min-height: 54px; gap: 2px; padding-block: 6px; }
  .card.dense .text, .card.dense h3 { -webkit-line-clamp: 1; line-clamp: 1; }

  .reminder {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    margin-right: 6px;
    padding: 1px 7px 1px 5px;
    border-radius: 999px;
    background: color-mix(in srgb, currentColor 10%, transparent);
    font-weight: 600;
  }

  .reminder.past {
    opacity: 0.6;
    text-decoration: line-through;
  }

  .card.reorderable {
    padding-left: 20px;
  }

  .card.dragging {
    opacity: 0.6;
    transform: scale(0.97);
  }

  .grip {
    position: absolute;
    left: 0;
    top: 50%;
    transform: translateY(-50%);
    width: 18px;
    height: 44px;
    display: grid;
    place-items: center;
    opacity: 0.35;
    cursor: grab;
    touch-action: none;
  }

  .grip:hover {
    opacity: 0.8;
  }

  .card.selected {
    outline: 3px solid var(--text);
    outline-offset: 1px;
  }

  .tick {
    position: absolute;
    top: 8px;
    right: 8px;
    opacity: 0.8;
  }

  .selected .tick {
    opacity: 1;
  }

  mark {
    background: color-mix(in srgb, var(--accent) 45%, transparent);
    color: inherit;
    border-radius: 3px;
    padding: 0 1px;
  }

  .card:active {
    transform: scale(0.98);
  }

  .head {
    display: flex;
    gap: 6px;
    align-items: flex-start;
  }

  h3 {
    flex: 1;
    margin: 0;
    font-size: calc(1rem * var(--note-scale, 1));
    font-weight: 650;
    overflow-wrap: anywhere;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }

  .pin {
    margin-left: auto;
    opacity: 0.6;
  }

  .text {
    margin: 0;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    font-size: calc(0.92rem * var(--note-scale, 1));
    display: -webkit-box;
    -webkit-line-clamp: 8;
    line-clamp: 8;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }

  .compact .text {
    -webkit-line-clamp: 3;
    line-clamp: 3;
  }

  .empty {
    opacity: 0.5;
    font-style: italic;
  }

  ul {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 3px;
    font-size: calc(0.92rem * var(--note-scale, 1));
  }

  li {
    display: flex;
    gap: 6px;
    align-items: flex-start;
  }

  li.sub {
    padding-left: 18px;
  }

  li :global(svg) {
    margin-top: 2px;
    opacity: 0.7;
  }

  li span {
    overflow-wrap: anywhere;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }

  li.done span {
    text-decoration: line-through;
    opacity: 0.55;
  }

  .meta,
  .date {
    margin: 0;
    font-size: 0.75rem;
    opacity: 0.6;
  }

  .warn {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    margin-right: 6px;
    color: var(--danger);
    font-weight: 600;
  }

  .date {
    margin-top: auto;
    padding-top: 2px;
  }

  .date:has(.warn) {
    opacity: 1;
  }
</style>
