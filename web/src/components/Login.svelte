<script lang="ts">
  import { t } from '../lib/i18n';
  import { passkeysSupported } from '../lib/passkeys';
  import { store } from '../lib/store.svelte';

  import { account } from '../lib/account';
  let user = $state(account);
  let password = $state('');
  let code = $state('');
  let error = $state('');
  let busy = $state(false);

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    if (!password || busy || store.revoking) return;
    busy = true;
    error = (await store.login(password, store.codeRequired ? code : undefined, user || 'admin')) ?? '';
    busy = false;
    if (error && !store.codeRequired) password = '';
    if (error) code = '';
    if (store.codeRequired) requestAnimationFrame(() => document.getElementById('code')?.focus());
  }

  const canUsePasskey = passkeysSupported();

  async function passkey() {
    if (busy || store.revoking) return;
    busy = true;
    error = (await store.loginWithPasskey(user || 'admin')) ?? '';
    busy = false;
  }
</script>

<main>
  <form onsubmit={submit}>
    <img src="/favicon.svg" alt="" width="72" height="72" />
    <h1>Anotado</h1>
    {#if store.logoutPending}
      <p role="status">{t('Sessão encerrada neste dispositivo. Falta confirmar a saída no servidor.')}</p>
      <button type="button" disabled={store.revoking} onclick={() => store.revoke()}>{t('Tentar novamente')}</button>
    {/if}
    {#if store.multiUser}
      <input autocomplete="username" aria-label={t('Utilizador')} placeholder="admin" pattern={'[a-z][a-z0-9_\\-]{0,31}'} bind:value={user} disabled={busy} />
    {/if}
    <label class="sr-only" for="password">Password</label>
    <!-- svelte-ignore a11y_autofocus -->
    <input
      id="password"
      type="password"
      placeholder="Password"
      autocomplete="current-password"
      autofocus
      bind:value={password} />
    {#if store.codeRequired}
      <label class="sr-only" for="code">{t('Código da app autenticadora')}</label>
      <input
        id="code"
        inputmode="numeric"
        autocomplete="one-time-code"
        maxlength="6"
        placeholder={t('Código de 6 dígitos')}
        bind:value={code} />
    {/if}
    {#if error}<p class="error" role="alert">{error}</p>{/if}
    <button class="btn" type="submit" disabled={busy || store.revoking}>{busy ? t('A entrar…') : t('Entrar')}</button>
    {#if canUsePasskey && (store.passkeysAvailable || store.multiUser)}
      <button class="btn ghost passkey" type="button" disabled={busy || store.revoking} onclick={passkey}>{t('Entrar com passkey')}</button>
    {/if}
  </form>
</main>

<style>
  main {
    min-height: 100dvh;
    display: grid;
    place-items: center;
    padding: 16px;
  }

  form {
    width: min(340px, 100%);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 14px;
    padding: 32px 24px;
    background: var(--surface);
    border-radius: 20px;
    box-shadow: var(--shadow);
  }

  h1 {
    margin: 0 0 8px;
    font-size: 1.6rem;
  }

  input {
    width: 100%;
    padding: 12px 14px;
    border-radius: 12px;
    border: 1px solid var(--border);
    background: var(--bg);
    outline: none;
  }

  input:focus {
    border-color: var(--accent);
  }

  .btn {
    width: 100%;
    justify-content: center;
  }

  .error {
    margin: 0;
    color: var(--danger);
    font-size: 0.9rem;
  }
</style>
