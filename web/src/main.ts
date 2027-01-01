import { mount } from 'svelte';
import { registerSW } from 'virtual:pwa-register';
import App from './App.svelte';
import { listenForInstall, pwa } from './lib/pwa.svelte';
import './app.css';
import { reminderAgenda, device, embedded } from './lib/android';
import { store } from './lib/store.svelte';

if (import.meta.env.MODE !== 'embedded') {
  listenForInstall();

  const updateSW = registerSW({
    immediate: true,
    onNeedRefresh() {
      pwa.update = () => updateSW(true);
      pwa.needRefresh = true;
    },
    onRegisteredSW(_url, registration) {
      // Check for a new version every hour while the app stays open.
      if (registration) setInterval(() => registration.update().catch(() => {}), 60 * 60 * 1000);
    },
  });
}

const workerPage = embedded && location.pathname === '/android-sync';
if (embedded) {
  window.anotadoPull = async (token) => {
    const prefix = 'pull:' + token + ':';
    try {
      const status = await store.backgroundPull(workerPage);
      if (status === 'logout' || status === 'retry') device(prefix + status);
      else device(prefix + (status === 'ok' ? '' : status + ':') + reminderAgenda(store.notes, store.removedRemotely));
    } catch {
      device(prefix + 'retry');
    }
  };
}

// The worker synchronizes the local database without mounting the editor.
if (workerPage) device('ready');
else mount(App, { target: document.getElementById('app')! });
