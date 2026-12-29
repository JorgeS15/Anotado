<script lang="ts">
  import Sheet from './Sheet.svelte';
  import { t } from '../lib/i18n';
  import { store } from '../lib/store.svelte';
  import type { Details } from '../lib/types';

  type Selection = Pick<Details, 'folder' | 'tags' | 'tint'>;
  let { initial, filtering = false, apply, close }: {
    initial: Selection; filtering?: boolean; apply: (result: Selection) => void; close: () => void;
  } = $props();

  // svelte-ignore state_referenced_locally
  let folder = $state(initial.folder);
  // svelte-ignore state_referenced_locally
  let tags = $state(initial.tags.join(', '));
  // svelte-ignore state_referenced_locally
  let tint = $state(initial.tint);
  const selected = $derived([...new Set(tags.split(',').map(s => s.trim()).filter(Boolean))]);
  const notes = $derived(Object.values(store.notes));
  const folders = $derived([...new Set(notes.map(n => n.details?.folder || '').filter(Boolean))].sort());
  const labels = $derived([...new Set(notes.flatMap(n => n.details?.tags ?? []))].sort());
  const valid = $derived(selected.length <= 20 && selected.every(s => s.length <= 40) && (!tint || /^#[0-9a-f]{6}$/i.test(tint)));
</script>

<Sheet title={t('Pastas e etiquetas')} onclose={close}>
  <form onsubmit={e => { e.preventDefault(); if (valid) apply({folder:folder.trim(), tags:selected, tint}); }}>
    <label>{t('Pasta')}<input bind:value={folder} maxlength="80" placeholder={filtering ? t('Todas') : t('Nome da pasta')} /></label>
    <div>
      {#each folders as name}
        <button type="button" aria-pressed={name === folder} onclick={() => folder = folder === name ? '' : name}>{name}</button>
      {/each}
    </div>
    <label>{t('Etiquetas')}<input bind:value={tags} placeholder={t('Separadas por vírgulas')} /></label>
    <div>
      {#each labels as tag}
        <button type="button" aria-pressed={selected.includes(tag)}
          onclick={() => tags = (selected.includes(tag) ? selected.filter(v => v !== tag) : [...selected,tag]).join(', ')}>#{tag}</button>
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
      <button type="button" onclick={() => { folder = tags = tint = ''; }}>{t('Limpar')}</button>
      <button class="primary" disabled={!valid}>{filtering ? t('Filtrar') : t('Guardar')}</button>
    </footer>
  </form>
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
