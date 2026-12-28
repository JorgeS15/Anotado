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
  let customPassword = $state(false);
  let changing = $state(false);
  let current = $state('');
  let next = $state('');
  let repeat = $state('');
  let passwordError = $state('');

  async function changePassword(e: SubmitEvent) {
    e.preventDefault();
    passwordError = '';
    if (next !== repeat) {
      passwordError = t('As duas passwords novas não são iguais.');
      return;
    }
    busy = true;
    const error = await store.changePassword(current, next);
    busy = false;
    if (error) {
      passwordError = error;
      return;
    }
    current = next = repeat = '';
    changing = false;
    notify(t('Password mudada. Os outros dispositivos têm de entrar outra vez.'));
    await load();
  }

  onMount(load);

  async function load() {
    try {
      let info: { custom: boolean };
      [sessions, passkeys, info] = await Promise.all([store.sessions(), store.passkeys(), store.passwordInfo()]);
      customPassword = info.custom;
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

    <h3>{t('Password')}</h3>
    <p class="info">
      {customPassword
        ? t('Mudada na app. Se a esqueceres, muda ANOTADO_PASSWORD no servidor para voltar a entrar.')
        : t('É a definida em ANOTADO_PASSWORD no servidor.')}
    </p>
    {#if changing}
      <form class="password" onsubmit={changePassword}>
        <input type="password" autocomplete="current-password" placeholder={t('Password atual')} bind:value={current} required />
        <input type="password" autocomplete="new-password" placeholder={t('Password nova (8 ou mais caracteres)')} minlength="8" bind:value={next} required />
        <input type="password" autocomplete="new-password" placeholder={t('Repete a password nova')} minlength="8" bind:value={repeat} required />
        {#if passwordError}<p class="error" role="alert">{passwordError}</p>{/if}
        <div class="actions">
          <button class="btn ghost" type="button" onclick={() => ((changing = false), (passwordError = ''))}>{t('Cancelar')}</button>
          <button class="btn" type="submit" disabled={busy}>{t('Mudar a password')}</button>
        </div>
      </form>
    {:else}
      <button class="btn ghost" onclick={() => (changing = true)}><Icon name="key" size={18} /> {t('Mudar a password')}</button>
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

  .password {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .password input {
    padding: 9px 12px;
    border-radius: 10px;
    border: 1px solid var(--border);
    background: var(--bg);
  }

  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }

  .btn.small {
    padding: 6px 12px;
  }
</style>
