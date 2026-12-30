<script lang="ts">
  import { onDestroy } from 'svelte';
  import { device, embedded } from '../lib/android';
  import { emptyDetails, fileTypes } from '../lib/details';
  import { store } from '../lib/store.svelte';
  import { t } from '../lib/i18n';
  import type { Attachment, Note } from '../lib/types';
  import Icon from './Icon.svelte';

  let { note, changed, notify }: { note: Note; changed: () => void; notify: (message: string, undo?: () => void) => void } = $props();
  import Sheet from './Sheet.svelte';
  let preview = $state<Attachment>();
  let progress = $state<number>();
  let picker: HTMLInputElement;
  let reader: FileReader | undefined;
  const bytes = $derived((note.details?.files ?? []).reduce((total, f) =>
    total + Math.floor(f.data.length * 3 / 4) - (f.data.endsWith('==') ? 2 : f.data.endsWith('=') ? 1 : 0), 0));
  onDestroy(() => {
    if (reader?.readyState === FileReader.LOADING) reader.abort();
  });
  let choosing = $state(false);
  export function choose() { choosing = true; }

  function add(file?: File) {
    if (!file || reader?.readyState === FileReader.LOADING) return;
    const type = file.type || (file.name.endsWith('.txt') ? 'text/plain' : '');
    if (!fileTypes.includes(type) || !file.size || file.name.length > 180 || !file.name.trim() || /[\\/\x00-\x1f]/.test(file.name))
      return notify(t('Ficheiro vazio, nome inválido ou formato não suportado.'));
    const files = note.details?.files ?? [];
    if (files.length >= 10 || bytes + file.size > 4 * 1024 * 1024)
      return notify(t('Limite por nota de 10 anexos e 4 MiB no total.'));
    const target = note;
    reader = new FileReader();
    progress = 0;
    reader.onprogress = e => progress = Math.round(e.loaded / file.size * 100);
    reader.onloadend = () => progress = undefined;
    reader.onabort = () => notify(t('Leitura interrompida. Volta a anexar o ficheiro.'));
    reader.onerror = () => notify(t('Não foi possível ler o ficheiro.'));
    reader.onload = () => {
      if (target !== note || note.deleted_at != null) return notify(t('Leitura interrompida. Volta a anexar o ficheiro.'));
      const data = String(reader?.result).split(',')[1];
      note.details ??= emptyDetails();
      note.details.files.push({ name:file.name.trim(), type, data });
      changed();
    };
    reader.readAsDataURL(file);
  }

  function remove(index: number) {
    if (!note.details || !confirm(t('Remover este anexo?'))) return;
    const [file] = note.details.files.splice(index, 1);
    changed();
    const key = note.id;
    const revision = note.updated_at;
    notify(t('Anexo removido'), () => {
      const current = store.notes[key];
      if (!current?.details || current.updated_at !== revision) return notify(t('A nota mudou entretanto.'));
      current.details.files.splice(index, 0, file);
      store.put(current);
    });
  }

  function save(file: Attachment) {
    const type = 'application/octet-stream';
    if (embedded) return device('export:' + JSON.stringify({name:file.name, type, base64:file.data}));
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([Uint8Array.from(atob(file.data), c => c.charCodeAt(0))], {type}));
    link.download = file.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  }
</script>

{#if choosing}
  <Sheet title={t('Anexar ficheiro')} onclose={() => choosing = false}>
    <p>{4096 - Math.ceil(bytes / 1024)} KiB {t('disponíveis')} · {note.details?.files.length ?? 0}/10</p>
    <p>PNG, JPEG, GIF, WebP, PDF, TXT, CSV, DOCX, XLSX, PPTX, ODT, ODS</p>
    <button class="btn" disabled={bytes >= 4194304 || note.details?.files.length === 10}
      onclick={() => { choosing = false; picker.click(); }}>{t('Escolher ficheiro')}</button>
  </Sheet>
{/if}
{#if preview}
  <Sheet fullscreen title={preview.name} onclose={() => preview = undefined}>
    <img class="preview" alt={preview.name} src={'data:' + preview.type + ';base64,' + preview.data} />
    <button class="btn" onclick={() => preview && save(preview)}>{t('Descarregar')}</button>
  </Sheet>
{/if}
{#if progress !== undefined}
  <progress max="100" value={progress}></progress> {progress}%
{/if}
{#if bytes || progress !== undefined}
  <small>{t('Anexos')} · {4096 - Math.ceil(bytes / 1024)} KiB {t('disponíveis')}</small>
{/if}
<input hidden type="file"  accept={fileTypes.join(',')} bind:this={picker}
  onchange={e => { add(e.currentTarget.files?.[0]); e.currentTarget.value = ''; }} />
{#each note.details?.files ?? [] as file, index}
  <div class="file">
    <button onclick={() => file.type.startsWith('image/') && fileTypes.includes(file.type) ? preview = file : save(file)}>
      {#if file.type.startsWith('image/') && fileTypes.includes(file.type)}
        <img alt="" src={'data:' + file.type + ';base64,' + file.data} />
      {:else}
        <Icon name="download" />
      {/if}
      <span>{file.name} · {Math.ceil(file.data.length * .75 / 1024)} KiB
        {#if store.rejected[note.id]} · {t('Não sincronizada')}
        {:else if note.synced !== note.updated_at} · {t('Alterações pendentes')}{/if}
      </span>
    </button>
    {#if note.deleted_at == null}
      <button class="icon-btn" title={t('Remover anexo')} onclick={() => remove(index)}><Icon name="close" size={18}/></button>
    {/if}
  </div>
{/each}

<style>
  .file,button { display:flex; align-items:center; gap:10px }
  .file { flex:none; margin-bottom:6px; background:var(--border); padding:3px 8px; border-radius:12px }
  button:first-child { flex:1; min-width:0; text-align:left; font-size:.86em; min-height:44px }
  span { overflow-wrap:anywhere; min-width:0 }
  img.preview { flex:1; min-height:0; width:100%; object-fit:contain }
  img { width:68px; height:56px; object-fit:cover; border-radius:8px }
</style>
