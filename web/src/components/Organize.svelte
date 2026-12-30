<script lang="ts">
  import Sheet from './Sheet.svelte';
  import { t } from '../lib/i18n';
  import { store } from '../lib/store.svelte';
  import type { Details } from '../lib/types';

  type Selection = Pick<Details, 'folder' | 'tags' | 'tint'>;
  let { initial, filtering = false, unfiled = false, apply, close }: {
    initial: Selection; filtering?: boolean; unfiled?: boolean; apply: (result: Selection, empty?: boolean) => void; close: () => void;
  } = $props();

  // svelte-ignore state_referenced_locally
  let folder = $state(initial.folder);
  // svelte-ignore state_referenced_locally
  let tags = $state(initial.tags.join(', '));
  // svelte-ignore state_referenced_locally
  let tint = $state(initial.tint);
  // svelte-ignore state_referenced_locally
  let empty = $state(unfiled);
  let rename = $state<{name:string; tag:boolean}>();
  let replacement = $state('');
  function saveName() {
    if (!rename || !replacement.trim()) return;
    const { name, tag } = rename;
    const value = replacement.trim();
    const replace = (list: string[]) => [...new Set(list.map(s => s === name ? value : s))];
    for (const note of notes) {
      const details = note.details;
      if (!details || !(tag ? details.tags.includes(name) : details.folder === name)) continue;
      if (tag) details.tags = replace(details.tags);
      else details.folder = value;
      store.put(note);
    }
    store.persistNow();
    if (tag) tags = replace(selected).join(', ');
    else if (folder === name) folder = value;
    rename = undefined;
  }
  const selected = $derived([...new Set(tags.split(',').map(s => s.trim()).filter(Boolean))]);
  const notes = $derived(Object.values(store.notes));
  const folders = $derived([...new Set(notes.map(n => n.details?.folder || '').filter(Boolean))].sort());
  const labels = $derived([...new Set(notes.flatMap(n => n.details?.tags ?? []))].sort());
  const valid = $derived(selected.length <= 20 && selected.every(s => s.length <= 40) && (!tint || /^#[0-9a-f]{6}$/i.test(tint)));
</script>

<Sheet title={t('Pastas e etiquetas')} onclose={close}>
  {#if rename}
    <form onsubmit={e => { e.preventDefault(); saveName(); }}>
      <label>{t('Mudar o nome em todas as notas')} · {rename.name}
        <input bind:value={replacement} required maxlength={rename.tag ? 40 : 80} pattern={rename.tag ? '[^,]+' : undefined} />
      </label>
      <footer>
        <button type="button" onclick={() => rename = undefined}>{t('Cancelar')}</button>
        <button class="primary" disabled={!replacement.trim()}>{t('Guardar')}</button>
      </footer>
    </form>
  {:else}
  <form onsubmit={e => { e.preventDefault(); if (valid) apply({folder:folder.trim(), tags:selected, tint}, empty); }}>
    <label>{t('Pasta')}<input bind:value={folder} oninput={() => empty = false} maxlength="80" placeholder={filtering ? t('Todas') : t('Nome da pasta')} /></label>
    <div>
      {#if filtering}
        <button type="button" aria-pressed={empty} onclick={() => { empty = !empty; folder = ''; }}>
          {t('Sem pasta')} · {notes.filter(n => !n.details?.folder).length}
        </button>
      {/if}
      {#each folders as name}
        <button type="button" aria-pressed={name === folder} onclick={() => { empty = false; folder = folder === name ? '' : name; }}><span>{name}</span> · {notes.filter(n => n.details?.folder === name).length}</button>
        {#if filtering}<button type="button" aria-label={t('Mudar o nome') + ' ' + name} onclick={() => { rename = {name, tag:false}; replacement = name; }}>✎</button>{/if}
      {/each}
    </div>
    <label>{t('Etiquetas')}<input bind:value={tags} placeholder={t('Separadas por vírgulas')} /></label>
    <div>
      {#each labels as tag}
        <button type="button" aria-pressed={selected.includes(tag)}
          onclick={() => tags = (selected.includes(tag) ? selected.filter(v => v !== tag) : [...selected,tag]).join(', ')}><span>#{tag}</span> · {notes.filter(n => n.details?.tags.includes(tag)).length}</button>
        {#if filtering}<button type="button" aria-label={t('Mudar o nome') + ' #' + tag} onclick={() => { rename = {name:tag, tag:true}; replacement = tag; }}>✎</button>{/if}
      {/each}
    </div>
    {#if !filtering}
      <label>{t('Cor personalizada')}<input bind:value={tint} placeholder="#80c7ab" maxlength="7" /></label>
      <div>
        {#each ['#80c7ab','#6c93ef','#ae75df','#ee7697','#ff9035','#ffc746'] as color}
          <button type="button" aria-label={color} style:background={color} aria-pressed={color === tint}
            onclick={() => tint = color === tint ? '' : color}></button>
        {/each}
      </div>
    {/if}
    {#if !valid}<small role="alert">{t('Usa até 20 etiquetas de 40 caracteres e uma cor no formato #RRGGBB.')}</small>{/if}
    <footer>
      <button type="button" onclick={() => { empty = false; folder = tags = tint = ''; }}>{t('Limpar')}</button>
      <button class="primary" disabled={!valid}>{filtering ? t('Filtrar') : t('Guardar')}</button>
    </footer>
  </form>
  {/if}
</Sheet>

<style>
  label { display:grid; gap:6px; font-weight:600 }
  input { font-weight:400; min-width:0; border:1px solid var(--border); border-radius:10px; padding:11px; background:var(--bg) }
  div,footer { display:flex; flex-wrap:wrap; gap:8px; margin:10px 0 20px }
  footer { justify-content:flex-end; margin-bottom:0 }
  button { min-width:38px; min-height:38px; padding:6px 12px; border-radius:20px; overflow-wrap:anywhere; background:var(--bg) }
  button[aria-pressed=true] { outline:2px solid currentColor }
  .primary { background:var(--accent); color:var(--accent-text) }
</style>
