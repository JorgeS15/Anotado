<script lang="ts">
  import Sheet from './Sheet.svelte';
  import { store } from '../lib/store.svelte';
  import { t } from '../lib/i18n';
  import { formatFull } from '../lib/util';

  let { onclose }: { onclose: () => void } = $props();
  let attempted = $state(false);
</script>

<Sheet title={t('Sincronização')} {onclose}>
  <div aria-live="polite">
    <strong>{store.refreshing ? t('A sincronizar…') : !store.online ? t('Sem ligação')
      : store.pending ? t('Alterações pendentes') : t('Ligado ao servidor')}</strong>
    <p>{t('Última atualização das notas')} · {store.lastRefresh ? formatFull(store.lastRefresh) : '—'}</p>
    <p>{t('Alterações pendentes')} · {store.pending}</p>
    {#if store.storageError}
      <p class="error">{t('Falha ao guardar no dispositivo. Mantém a app aberta e liberta espaço.')}</p>
    {/if}
    {#if store.settingsDirty || store.settingsError}
      <p>{t('Definições por sincronizar')}</p>
    {/if}
    {#each Object.entries(store.rejected) as [id, reason] (id)}
      <p class="error">{store.notes[id]?.title || t('nota')} — {reason}</p>
    {/each}
    {#if !store.online}
      <p>{t('As alterações ficam neste dispositivo até a ligação voltar.')}</p>
    {:else if attempted && !store.settingsDirty && !store.settingsError && !store.storageError && !store.pending && !store.refreshing}
      <p>{t('Sincronização concluída')}</p>
    {/if}
  </div>
  <button class="btn" disabled={store.refreshing} onclick={async () => {
    await store.refreshNow();
    attempted = true;
  }}>{store.refreshing ? t('A sincronizar…') : t('Sincronizar agora')}</button>
</Sheet>

<style>
  p { color: var(--text-2); overflow-wrap: anywhere; }
  .error { color: var(--danger); }
  button { width: 100%; min-height: 48px; }
</style>
