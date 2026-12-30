<script lang="ts">
  import Organize from './Organize.svelte';
  import Attachments from './Attachments.svelte';
  import Preview from './Preview.svelte';
  import { findMatches, revealField } from '../lib/find';
  import { emptyDetails, paper } from '../lib/details';
  import { t, tn } from '../lib/i18n';
  import { onMount, tick } from 'svelte';
  import { fly } from 'svelte/transition';
  import { autogrow } from '../lib/autogrow';
  import { now } from '../lib/clock';
  import { store } from '../lib/store.svelte';
  import type { Color, Note, Template } from '../lib/types';
  import { LIMITS, formatCount } from '../lib/limits';
  import { download, fileName, printNote, toMarkdown } from '../lib/export';
  import { trapFocus } from '../lib/focus';
  import {
    findLinks,
    formatFull,
    hiddenDone,
    isEmpty,
    itemsToText,
    setHiddenDone,
    textToItems,
    uid,
  } from '../lib/util';
  import Checklist from './Checklist.svelte';
  import History from './History.svelte';
  import ColorPicker from './ColorPicker.svelte';
  import Icon from './Icon.svelte';
  import Popover from './Popover.svelte';
  import ReminderPicker from './ReminderPicker.svelte';

  let {
    id,
    draft,
    onclose,
    onopen,
    notify,
  }: {
    id: string;
    draft?: Note;
    onclose: () => void;
    /** Opens another note in place of this one. */
    onopen: (id: string) => void;
    notify: (message: string, undo?: () => void) => void;
  } = $props();

  // svelte-ignore state_referenced_locally
  let local = $state<Note | undefined>(draft);
  const note = $derived(store.notes[id] ?? local);
  const trashed = $derived(note?.deleted_at != null);
  const links = $derived(note?.type === 'text' ? findLinks(note.content) : []);
  const rejected = $derived(store.rejected[id] ?? '');
  // Show the size only when the note gets close to what the server accepts.
  const nearLimit = $derived(note?.type === 'text' && note.content.length > LIMITS.content * 0.9);

  let contentEl = $state<HTMLTextAreaElement>();
  let colorOpen = $state(false);
  let moreOpen = $state(false);
  let historyOpen = $state(false);
  // svelte-ignore state_referenced_locally
  let hideDone = $state(hiddenDone().has(id));
  let dialogEl = $state<HTMLElement>();
  const doneCount = $derived(note?.items.filter((i) => i.done).length ?? 0);

  // Keep Tab inside the note; Escape is handled by the app (it also updates the history).
  $effect(() => (dialogEl ? trapFocus(dialogEl) : undefined));

  onMount(async () => {
    if (!draft) return;
    await tick();
    if (draft.type === 'text') contentEl?.focus();
    else document.querySelector<HTMLTextAreaElement>(`[data-item="${draft.items[0]?.id}"]`)?.focus();
  });

  function changed() {
    if (!note) return;
    // Don't create anything on the server until the new note has content.
    if (!store.notes[id] && isEmpty(note)) return;
    store.put(note);
  }

  /** Cleans up the note when the editor closes. Called by the parent. */
  export function finish() {
    if (!note || trashed) return;
    // Never turn a text edit into a permanent deletion.
    if (isEmpty(note) && !store.notes[id]) return;
    const filled = note.items.filter((i) => i.text.trim());
    const cleaned = filled.length !== note.items.length;
    if (cleaned) note.items = filled;
    // A note created with content (e.g. shared from another app) is saved even if untouched.
    if (cleaned || !store.notes[id]) changed();
    store.persistNow();
  }

  function setColor(color: Color) {
    if (!note) return;
    note.color = color;
    if (note.details) note.details.tint = '';
    changed();
    colorOpen = false;
  }

  function togglePin() {
    if (!note) return;
    note.pinned = !note.pinned;
    changed();
  }

  function convert() {
    if (!note) return;
    const before = { type: note.type, content: note.content, items: $state.snapshot(note.items) };
    if (note.type === 'text') {
      const items = textToItems(note.content);
      if (items.length > LIMITS.items || items.some(item => item.text.length > LIMITS.itemText))
        return notify(t('A lista excederia 2000 itens ou 10 000 caracteres por item. O texto foi mantido.'));
      if (itemsToText(items) !== note.content && !confirm(t('Converter e remover linhas vazias e espaços nas margens?'))) return;
      note.items = items;
      note.content = '';
      note.type = 'checklist';
    } else {
      const content = itemsToText(note.items);
      if (content.length > LIMITS.content)
        return notify(t('O texto excederia 200 000 caracteres. A lista foi mantida.'));
      if (note.items.some(i => i.done || i.indent) && !confirm(t('Converter e perder os estados e a hierarquia da lista?'))) return;
      note.content = content;
      note.items = [];
      note.type = 'text';
    }
    preview = false;
    clearHistory();
    changed();
    const key = id;
    const revision = note.updated_at;
    notify(t('Nota convertida'), () => {
      const current = store.notes[key];
      if (current?.updated_at === revision) store.update(key, before);
      else notify(t('A nota mudou entretanto.'));
    });
  }

  function toggleArchive() {
    if (!note || isEmpty(note)) return;
    // Capture the id: props are gone once the editor is closed.
    const noteId = id;
    const archived = !note.archived;
    note.archived = archived;
    changed();
    onclose();
    notify(archived ? t('Nota arquivada') : t('Nota desarquivada'), () => store.update(noteId, { archived: !archived }));
  }

  function moveToTrash() {
    if (!note) return;
    if (isEmpty(note)) {
      onclose();
      return;
    }
    const noteId = id;
    note.deleted_at = now();
    changed();
    onclose();
    notify(t('Nota movida para o lixo'), () => store.update(noteId, { deleted_at: null }));
  }

  function restore() {
    if (!note) return;
    note.deleted_at = null;
    changed();
    onclose();
    notify(t('Nota restaurada'));
  }

  function deleteForever() {
    if (!confirm(t('Apagar esta nota para sempre?'))) return;
    const noteId = id;
    store.purge(noteId);
    onclose();
    notify(t('Nota apagada'));
  }

  function toggleHidden() {
    hideDone = !hideDone;
    setHiddenDone(id, hideDone);
  }

  function uncheckAll() {
    if (!note) return;
    const before = note.items.map((i) => i.done);
    for (const item of note.items) item.done = false;
    changed();
    const noteId = id;
    notify(t('Itens desmarcados'), () => {
      const n = store.notes[noteId];
      if (n) store.update(noteId, { items: n.items.map((item, i) => ({ ...item, done: before[i] ?? item.done })) });
    });
  }

  function removeDone() {
    if (!note) return;
    const before = $state.snapshot(note.items);
    note.items = note.items.filter((i) => !i.done);
    changed();
    const noteId = id;
    notify(tn(before.length - note.items.length, '{n} item apagado', '{n} itens apagados'), () => store.update(noteId, { items: before }));
  }

  function saveTemplate() {
    if (!note) return;
    const { templates } = store.settings;
    const name = prompt(t('Nome do modelo (aparece no botão +):'), note.title.trim() || t('Modelo'))?.trim().slice(0, 60);
    if (!name) return;
    const others = templates.filter((tpl) => tpl.name !== name);
    if (others.length >= 30) {
      notify(t('Já tens 30 modelos. Apaga algum no botão + → Gerir modelos.'));
      return;
    }
    const template: Template = {
      id: uid(),
      name,
      type: note.type,
      title: note.title,
      content: note.type === 'text' ? note.content : '',
      items: note.type === 'checklist' ? note.items.map((i) => i.text).filter((t) => t.trim()) : [],
      color: note.color,
    };
    store.saveSettings({ ...$state.snapshot(store.settings), templates: [...others, template] });
    notify(t('Modelo "{name}" guardado', { name }));
  }

  function exportMarkdown() {
    if (!note) return;
    download(fileName(note, 'md'), toMarkdown(note));
  }

  function print() {
    if (note) printNote($state.snapshot(note) as Note);
  }

  let organize = $state(false);
  let files = $state<Attachments>();
  let preview = $state(false);
  let searching = $state(false);
  let searchField = $state<HTMLInputElement>();
  let query = $state('');
  let index = $state(-1);
  const matches = $derived(note && searching ? findMatches(note, query) : []);

  async function search() {
    preview = false;
    searching = true;
    await tick();
    searchField?.focus();
  }

  async function jump(delta: number) {
    if (!matches.length) return;
    index = (index < 0 && delta < 0 ? matches.length - 1 : (index + delta + matches.length) % matches.length);
    const match = matches[index];
    await tick();
    const field = dialogEl?.querySelector<HTMLInputElement | HTMLTextAreaElement>(match.selector);
    if (field) revealField(field, match.start, match.end);
  }

  type Frame = { text: string; start: number; end: number };
  let undo = $state.raw<Frame[]>([]);
  let redo = $state.raw<Frame[]>([]);
  let lastEdit = 0;
  let expected: string | undefined;
  let selection: Frame | undefined;

  function clearHistory() {
    undo = [];
    redo = [];
    lastEdit = 0;
    expected = undefined;
    selection = undefined;
  }

  // Acknowledging our own edit only changes synced. A new text invalidates both stacks.
  $effect(() => {
    const current = note?.content;
    if (note?.type !== 'text' || current !== expected) clearHistory();
  });

  function frame(text: string): Frame {
    return { text, start: contentEl?.selectionStart ?? 0, end: contentEl?.selectionEnd ?? 0 };
  }

  function changeText(value: string, format = false) {
    if (!note || value === note.content) return;
    if (expected !== undefined && note.content !== expected) clearHistory();
    const time = Date.now();
    const previous = !format && selection?.text === note.content ? selection : frame(note.content);
    if (format || time - lastEdit > 600) undo = [...undo.slice(-29), previous];
    lastEdit = format ? 0 : time;
    redo = [];
    selection = undefined;
    expected = value;
    note.content = value;
    changed();
  }

  async function step(back: boolean) {
    const stack = back ? undo : redo;
    if (!note || !stack.length || note.content !== expected) return clearHistory();
    const next = stack[stack.length - 1];
    if (back) { undo = undo.slice(0,-1); redo = [...redo, frame(note.content)]; }
    else { redo = redo.slice(0,-1); undo = [...undo, frame(note.content)]; }
    lastEdit = 0;
    expected = next.text;
    note.content = next.text;
    changed();
    await tick();
    contentEl?.focus();
    contentEl?.setSelectionRange(next.start, next.end);
  }

  async function formatText(marker: string) {
    if (!note || !contentEl) return;
    const { selectionStart: start, selectionEnd: end, value } = contentEl;
    if (value.length + marker.length * 2 > LIMITS.content) return;
    const selection = value.slice(start,end);
    changeText(value.slice(0,start) + marker + selection + marker + value.slice(end), true);
    await tick();
    contentEl.focus();
    contentEl.setSelectionRange(start + marker.length, end + marker.length);
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.key === 'Escape' && searching && !organize) {
      e.preventDefault();
      e.stopPropagation();
      searching = false;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f' && !organize) {
      e.preventDefault();
      void search();
    }
    if ((e.ctrlKey || e.metaKey) && e.target === contentEl && !trashed && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      step(!e.shiftKey);
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p') {
      e.preventDefault();
      print();
    }
  }

  function asText(n: Note) {
    const body =
      n.type === 'checklist' ? n.items.map((i) => `${i.done ? '☑' : '☐'} ${i.text}`).join('\n') : n.content;
    return n.title ? `${n.title}\n\n${body}` : body;
  }

  async function share() {
    if (!note) return;
    const text = asText(note);
    if (navigator.share) {
      try {
        await navigator.share({ title: note.title || undefined, text });
        return;
      } catch (err) {
        if ((err as DOMException).name === 'AbortError') return;
      }
    }
    try {
      await navigator.clipboard.writeText(text);
      notify(t('Nota copiada para a área de transferência'));
    } catch {
      notify(t('Não foi possível partilhar a nota'));
    }
  }

  function duplicate() {
    if (!note || isEmpty(note)) return;
    const copy = $state.snapshot(note) as Note;
    const time = now();
    const dup: Note = {
      ...copy,
      id: uid(),
      items: copy.items.map((i) => ({ ...i, id: uid() })),
      pinned: false,
      reminder_at: null,
      created_at: time,
      updated_at: time,
      synced: undefined,
    };
    store.put(dup, false);
    onopen(dup.id);
    notify(t('Nota duplicada'));
  }

  function hostname(url: string) {
    try {
      return new URL(url).hostname.replace(/^www\./, '');
    } catch {
      return url;
    }
  }
</script>

{#if note}
  <div class="backdrop" in:fly|global={{ y: 10, duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 155 }} role="presentation" onclick={(e) => e.target === e.currentTarget && onclose()}>
    <div
      class="editor"
      style:--note={paper(note.color, note.details?.tint)}
      role="dialog"
      aria-modal="true"
      aria-label={t('Editar nota')}
      tabindex="-1"
      bind:this={dialogEl}
      {onkeydown}>
      <header>
        <button class="icon-btn" onclick={onclose} aria-label={t('Voltar')}><Icon name="back" /></button>
        <span class="spacer"></span>
        {#if trashed}
          <button class="icon-btn" onclick={restore} title={t('Restaurar')}><Icon name="restore" /></button>
          <button class="icon-btn" onclick={deleteForever} title={t('Apagar para sempre')}><Icon name="trash" /></button>
        {:else}
          <button class="icon-btn" class:active={note.pinned} onclick={togglePin} title={note.pinned ? t('Desafixar') : t('Fixar')}>
            <Icon name="pin" />
          </button>
          <ReminderPicker
            {id}
            value={note.reminder_at}
            onchange={(at) => {
              note.reminder_at = at;
              changed();
            }}
            {notify} />
          <Popover bind:open={colorOpen}>
            {#snippet trigger(toggle)}
              <button class="icon-btn" onclick={toggle} title={t('Cor')}><Icon name="palette" /></button>
            {/snippet}
            {#snippet children()}
              <div class="picker"><ColorPicker value={note.color} onpick={setColor} /></div>
            {/snippet}
          </Popover>
          <Popover bind:open={moreOpen}>
            {#snippet trigger(toggle)}
              <button class="icon-btn" onclick={toggle} title={t('Mais opções')}><Icon name="more" /></button>
            {/snippet}
            {#snippet children(close)}
              <button class="item" onclick={() => (close(), convert())}>
                <Icon name={note.type === 'text' ? 'checklist' : 'text'} />
                {note.type === 'text' ? t('Converter em checklist') : t('Converter em texto')}
              </button>
              {#if note.type === 'checklist' && doneCount}
                <button class="item" onclick={() => (close(), uncheckAll())}><Icon name="uncheck" /> {t('Desmarcar tudo')}</button>
                <button class="item" onclick={() => (close(), removeDone())}>
                  <Icon name="broom" /> {t('Apagar concluídos')}
                </button>
                <hr />
              {/if}
              <button class="item" onclick={() => (close(), share())}><Icon name="share" /> {t('Partilhar')}</button>
              <button class="item" onclick={() => (close(), exportMarkdown())}>
                <Icon name="download" /> {t('Descarregar (.md)')}
              </button>
              <button class="item" onclick={() => (close(), print())}><Icon name="print" /> {t('Imprimir')}</button>
              <button class="item" onclick={() => (close(), duplicate())}><Icon name="copy" /> {t('Duplicar')}</button>
              <button class="item" onclick={() => (close(), saveTemplate())}>
                <Icon name="template" /> {t('Guardar como modelo')}
              </button>
              <button class="item" onclick={() => (close(), (historyOpen = true))}>
                <Icon name="history" /> {t('Histórico')}
              </button>
              <button class="item" onclick={() => (close(), toggleArchive())}>
                <Icon name={note.archived ? 'unarchive' : 'archive'} />
                {note.archived ? t('Desarquivar') : t('Arquivar')}
              </button>
              <button class="item danger" onclick={() => (close(), moveToTrash())}>
                <Icon name="trash" /> {t('Mover para o lixo')}
              </button>
            {/snippet}
          </Popover>
        {/if}
      </header>

      {#if searching}
        <div class="tools">
          <input type="search" bind:this={searchField} placeholder={t('Pesquisar na nota')} bind:value={query}
            oninput={() => index = -1} onkeydown={e => { if (e.key === 'Enter') { e.preventDefault(); jump(e.shiftKey ? -1 : 1); } }} />
          <small>{index < 0 || !matches.length ? 0 : index + 1}/{matches.length}</small>
          <button title={t('Anterior')} disabled={!matches.length} onclick={() => jump(-1)}>↑</button>
          <button title={t('Seguinte')} disabled={!matches.length} onclick={() => jump(1)}>↓</button>
          <button title={t('Fechar pesquisa')} onclick={() => searching = false}><Icon name="close" size={18}/></button>
        </div>
      {:else}
        <div class="tools wrap">
          <button title={t('Pesquisar na nota')} onclick={search}><Icon name="search" size={19}/></button>
          {#if !trashed}
            <button title={t('Pastas e etiquetas')} onclick={() => organize = true}><Icon name="folder" size={19}/></button>
            <button title={t('Anexar ficheiro')} onclick={() => files?.choose()}><Icon name="clip" size={19}/></button>
          {/if}
          {#if note.type === 'text'}
            <button aria-pressed={preview} onclick={() => preview = !preview}>{preview ? t('Editar') : t('Pré-visualizar')}</button>
            {#if !trashed && !preview}
              <button title={t('Negrito')} onclick={() => formatText('**')}><strong>B</strong></button>
              <button title={t('Itálico')} onclick={() => formatText('_')}><em>I</em></button>
              <button title={t('Rasurado')} onclick={() => formatText('~~')}><s>S</s></button>
              <button title={t('Desfazer')} disabled={!undo.length} onclick={() => step(true)}>↶</button>
              <button title={t('Refazer')} disabled={!redo.length} onclick={() => step(false)}>↷</button>
            {/if}
          {/if}
        </div>
      {/if}
      {#if organize}
        <Organize initial={note.details ?? emptyDetails()} close={() => organize = false}
          apply={value => {
            if (note) { note.details = { ...value, files: note.details?.files ?? [] }; changed(); }
            organize = false;
          }} />
      {/if}

      {#if store.storageError}
        <p class="banner warning" role="alert">{t('Falha ao guardar no dispositivo. Mantém a app aberta e liberta espaço.')}</p>
      {/if}
      <div class="body scroll">
        {#if trashed}
          <p class="banner">{t('Esta nota está no lixo. Restaura-a para a editar.')}</p>
        {/if}
        {#if rejected}
          <p class="banner warning" role="alert"><Icon name="warning" size={18} /> {rejected}</p>
        {/if}
        <input
          class="title"
          placeholder={t('Título')}
          maxlength={LIMITS.title}
          value={note.title}
          oninput={(e) => { note.title = e.currentTarget.value; changed(); }}
          readonly={trashed}
          onkeydown={(e) => {
            if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
              e.preventDefault();
              if (note.type === 'text') contentEl?.focus();
            }
          }} />

        {#if note.details?.folder || note.details?.tags.length}
          <small class="meta">{note.details.folder} {note.details.tags.map(v => '#' + v).join(' ')}</small>
        {/if}
        <Attachments bind:this={files} {note} {changed} {notify} />
        {#if note.type === 'text'}
          {#if preview}
            <Preview text={note.content} />
          {:else}
          <textarea
            class="content"
            placeholder={t('Escreve aqui…')}
            maxlength={LIMITS.content}
            bind:this={contentEl}
            value={note.content}
            use:autogrow={note.content}
            onbeforeinput={e => selection = frame(e.currentTarget.value)}
            oninput={(e) => { changeText(e.currentTarget.value); }}
            readonly={trashed}></textarea>
          {/if}
          {#if links.length}
            <div class="links">
              {#each links as url (url)}
                <a href={url} target="_blank" rel="noopener noreferrer"><Icon name="link" size={16} />{hostname(url)}</a>
              {/each}
            </div>
          {/if}
        {:else}
          <Checklist
            items={note.items}
            readonly={trashed}
            hideDone={hideDone && !searching}
            onchange={changed}
            ontogglehidden={toggleHidden} />
        {/if}
      </div>

      <footer>
        {#if nearLimit}
          <span class="limit" class:full={note.content.length >= LIMITS.content}>
            {t('{count} / {max} caracteres', { count: formatCount(note.content.length), max: formatCount(LIMITS.content) })}{note.content.length >=
            LIMITS.content
              ? t(' — limite atingido')
              : ''}
          </span><br />
        {/if}
        {t('Editada {updated} · Criada {created}', { updated: formatFull(note.updated_at), created: formatFull(note.created_at) })}
      </footer>
    </div>
  </div>
  {#if historyOpen}
    <History
      {id}
      onclose={() => (historyOpen = false)}
      onrestored={() => {
        historyOpen = false;
        clearHistory();
        notify(t('Versão restaurada'));
      }} />
  {/if}
{/if}

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 30;
    background: rgba(0, 0, 0, 0.35);
    display: flex;
    justify-content: center;
    align-items: center;

  }

  .editor {
    position: relative;
    display: flex;
    flex-direction: column;
    width: min(760px, 100%);
    height: min(86dvh, 100%);
    background: var(--note);
    border-radius: 18px;
    box-shadow: var(--shadow-lg);
    overflow: hidden;
    overscroll-behavior: contain;
  }

  @media (max-width: 720px) {
    .backdrop {
      background: var(--bg);
    }

    .editor {
      height: 100dvh;
      border-radius: 0;
      box-shadow: none;
    }
  }

  header {
    position: relative;
    flex: none;
    z-index: 2;
    display: flex;
    align-items: center;
    gap: 2px;
    padding: max(8px, env(safe-area-inset-top)) 8px 4px;
    background: var(--note);
  }

  .spacer {
    flex: 1;
  }

  .picker {
    padding: 8px;
  }

  .tools { display:flex; flex:none; align-items:center; padding:0 6px; gap:2px; overflow-x:auto; border-block:1px solid var(--border); scrollbar-width:thin }
  .tools.wrap { flex-wrap:wrap; max-height:30dvh; overflow-y:auto }
  .tools button { flex:none; min-width:40px; min-height:42px; display:grid; place-items:center; padding:0 7px; border-radius:10px }
  .tools button:hover,.tools button[aria-pressed=true] { background:var(--border) }
  .tools button:disabled { opacity:.35 }
  .tools input { flex:1; min-width:65px; padding:6px; background:transparent; border:none }
  .meta { overflow-wrap:anywhere; margin-bottom:10px }
  .body {
    font-family:var(--reading-font, var(--font));
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    scroll-padding-block: 18px;
    font-size: calc(1rem * var(--note-scale, 1));
    display: flex;
    flex-direction: column;
    padding: 0 20px 16px;
  }

  .banner {
    margin: 0 0 12px;
    padding: 10px 12px;
    border-radius: 10px;
    background: color-mix(in srgb, currentColor 8%, transparent);
    font-size: 0.9rem;
  }

  .banner.warning {
    display: flex;
    gap: 8px;
    align-items: flex-start;
    background: color-mix(in srgb, var(--danger) 15%, transparent);
  }

  .limit {
    font-weight: 600;
  }

  footer:has(.limit) {
    opacity: 0.85;
  }

  .limit.full {
    color: var(--danger);
  }

  .title {
    border: none;
    background: transparent;
    outline: none;
    font-size: 1.35em;
    font-weight: 650;
    padding: 4px 0 10px;
  }

  .content {
    flex: 1 0 auto;
    min-height: 5em;
    border: none;
    background: transparent;
    outline: none;
    resize: none;
    overflow: hidden;
    line-height: var(--spacing, 1.55);
    padding: 0;
  }

  .links {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    padding-top: 12px;
  }

  .links a {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 6px 12px;
    border-radius: 999px;
    background: color-mix(in srgb, currentColor 8%, transparent);
    color: inherit;
    font-size: 0.88rem;
    text-decoration: none;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  footer {
    padding: 10px 20px max(14px, env(safe-area-inset-bottom));
    font-size: 0.78rem;
    opacity: 0.55;
  }

  @media (max-height: 430px) {
    footer { padding-block: 3px; }
    header { padding-block: 0; }
  }
</style>
