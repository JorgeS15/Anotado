<script lang="ts">
  import { onMount } from 'svelte';
  import { t } from '../lib/i18n';
  import { PasskeyCancelled, describeDevice, deviceName, passkeysSupported, registerPasskey } from '../lib/passkeys';
  import { store } from '../lib/store.svelte';
  import type { PasskeyInfo, SessionInfo } from '../lib/types';
  import { formatFull } from '../lib/util';
  import Icon from './Icon.svelte';
  import Sheet from './Sheet.svelte';

  let {
    onclose,
    notify,
    onlogoutothers,
  }: { onclose: () => void; notify: (message: string) => void; onlogoutothers: () => Promise<void> } = $props();

  let sessions = $state<SessionInfo[] | null>(null);
  let passkeys = $state<PasskeyInfo[] | null>(null);
  let error = $state('');
  let busy = $state(false);
  const supported = passkeysSupported();

  onMount(load);

  async function load() {
    try {
      [sessions, passkeys] = await Promise.all([store.sessions(), store.passkeys()]);
      store.passkeysAvailable = passkeys.length > 0;
      error = '';
    } catch {
      error = t('A segurança precisa de ligação ao servidor.');
    }
  }

  async function addPasskey() {
    busy = true;
    try {
      await registerPasskey(deviceName());
      notify(t('Passkey criada. Já podes entrar com ela.'));
      await load();
    } catch (err) {
      if (!(err instanceof PasskeyCancelled)) notify(err instanceof Error ? err.message : t('Não foi possível criar a passkey.'));
    }
    busy = false;
  }

  async function removePasskey(passkey: PasskeyInfo) {
    if (!confirm(t('Apagar a passkey "{name}"? Deixas de poder entrar com ela.', { name: passkey.name }))) return;
    await store.removePasskey(passkey.id).catch(() => notify(t('Não foi possível (sem ligação ao servidor?).')));
    await load();
  }

  async function endSession(session: SessionInfo) {
    await store.endSession(session.id).catch(() => notify(t('Não foi possível (sem ligação ao servidor?).')));
    notify(t('Sessão terminada.'));
    await load();
  }

  async function endOthers() {
    await onlogoutothers();
    await load();
  }
</script>

<Sheet title={t('Segurança')} {onclose}>
  {#if error}
    <p class="error" role="alert">{error}</p>
  {:else if !sessions || !passkeys}
    <p class="info">{t('A carregar…')}</p>
  {:else}
    <h3>{t('Passkeys')}</h3>
    <p class="info">
      {t('Entra com a impressão digital, o rosto ou o PIN do dispositivo, sem escrever a password. A password continua a funcionar.')}
    </p>
    {#if passkeys.length}
      <ul>
        {#each passkeys as passkey (passkey.id)}
          <li>
            <Icon name="key" size={20} />
            <div class="name">
              <strong>{passkey.name}</strong>
              <small>
                {t('Criada {at}', { at: formatFull(passkey.created_at) })}{#if passkey.last_used}
                  · {t('usada {at}', { at: formatFull(passkey.last_used) })}{/if}
              </small>
            </div>
            <button class="icon-btn" title={t('Apagar passkey')} aria-label={t('Apagar passkey')} onclick={() => removePasskey(passkey)}>
              <Icon name="trash" size={20} />
            </button>
          </li>
        {/each}
      </ul>
    {/if}
    {#if supported}
      <button class="btn ghost" disabled={busy} onclick={addPasskey}>
        <Icon name="plus" size={18} />
        {t('Criar passkey neste dispositivo')}
      </button>
    {:else}
      <p class="info">{t('Este browser não suporta passkeys.')}</p>
    {/if}

    <h3>{t('Sessões abertas')}</h3>
    <ul>
      {#each sessions as session (session.id)}
        <li>
          <Icon name={/Android|iPhone|iPad|Mobile/.test(session.user_agent) ? 'phone' : 'monitor'} size={20} />
          <div class="name">
            <strong>{describeDevice(session.user_agent)}</strong>
            <small>
              {#if session.current}{t('Este dispositivo')}{:else}{t('Último acesso {at}', { at: formatFull(session.last_seen) })}{/if}
            </small>
          </div>
          {#if !session.current}
            <button class="btn ghost small" onclick={() => endSession(session)}>{t('Terminar')}</button>
          {/if}
        </li>
      {/each}
    </ul>
    {#if sessions.some((s) => !s.current)}
      <button class="btn ghost" onclick={endOthers}><Icon name="logout" size={18} /> {t('Terminar todas as outras')}</button>
    {/if}
    <p class="info">
      {t('As sessões abertas antes da versão 1.3 só aparecem aqui depois de esse dispositivo abrir a app.')}
    </p>
  {/if}
</Sheet>

<style>
  h3 {
    margin: 18px 0 4px;
    font-size: 1rem;
  }

  h3:first-child {
    margin-top: 0;
  }

  .info {
    color: var(--text-2);
    font-size: 0.9rem;
    margin: 4px 0 10px;
  }

  .error {
    color: var(--danger);
  }

  ul {
    list-style: none;
    margin: 0 0 10px;
    padding: 0;
  }

  li {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 8px 0;
    border-top: 1px solid var(--border);
  }

  .name {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }

  .name strong {
    font-weight: 600;
  }

  .name small {
    color: var(--text-2);
  }

  .btn.small {
    padding: 6px 12px;
  }
</style>
