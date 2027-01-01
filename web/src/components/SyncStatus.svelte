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
    <p>{t('Último envio')} · {store.lastUpload ? formatFull(store.lastUpload) : '—'}</p>
    <p>{t('Última falha')} · {store.lastFailure ? formatFull(store.lastFailure) : '—'}</p>
    <p>{t('Alterações pendentes')} · {store.pending}</p>
    {#if store.storageError}
      <p class="error">{t('Falha ao guardar no dispositivo. Mantém a app aberta e liberta espaço.')}</p>
    {/if}
    {#if store.settingsConflict}
      <p class="error">{t('As definições mudaram noutro dispositivo. Escolhe qual versão completa manter.')}</p>
      <button class="btn" onclick={() => store.resolveSettings(false)}>{t('Usar as do servidor')}</button>
      <button class="btn" onclick={() => store.resolveSettings(true)}>{t('Usar as deste dispositivo')}</button>
    {:else if store.invalidSettings}
      <p class="error">{t('Definições locais ilegíveis. Volta a sincronizar para recuperar as do servidor.')}</p>
    {:else if store.settingsDirty || store.settingsError}
      <p>{t('Definições por sincronizar')}</p>
    {/if}
    {#each Object.entries(store.rejected) as [id, reason] (id)}
      <p class="error">{store.notes[id]?.title || t('nota')} — {reason}</p>
      {#if store.tabConflicts[id]}
        <button class="btn" onclick={() => store.resolveTab(id, true)}>{t('Usar os valores do outro separador')}</button>
        <button class="btn" onclick={() => store.resolveTab(id, false)}>{t('Usar os valores deste separador')}</button>
      {:else if store.metadataConflicts[id] != null}
        <button class="btn" onclick={() => store.resolveMetadata(id, false)}>{t('Usar os valores do servidor')}</button>
        <button class="btn" onclick={() => store.resolveMetadata(id, true)}>{t('Usar os valores deste dispositivo')}</button>
      {:else if store.removedRemotely[id]}
        <button class="btn" onclick={() => store.recoverCopy(id)}>{t('Guardar uma cópia')}</button>
      {/if}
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
