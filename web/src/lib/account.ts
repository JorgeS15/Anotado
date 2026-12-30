const key = 'anotado:account';
export const account = (() => {
  try { return window.localStorage.getItem(key) || 'admin'; } catch { return 'admin'; }
})();
export const suffix = account === 'admin' ? '' : ':' + account;
export function apiUrl(path: string, user = account) {
  if (!/^[a-z][a-z0-9_-]{0,31}$/.test(user)) throw new Error('Invalid username');
  return user === 'admin' ? path : '/api/u/' + user + path.slice(4);
}

export const scoped = {
  getItem: (k: string) => window.localStorage.getItem(k + suffix),
  setItem: (k: string, v: string) => window.localStorage.setItem(k + suffix, v),
  removeItem: (k: string) => window.localStorage.removeItem(k + suffix),
};

export function switchAccount(user: string) {
  if (account === user) return false;
  window.localStorage.removeItem('anotado:signed-out' + (user === 'admin' ? '' : ':' + user));
  window.localStorage.setItem(key, user);
  location.reload();
  return true;
}

if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('storage', e => {
  if (e.key === key || (e.key === 'anotado:signed-out' + suffix && e.newValue === 'pending')) location.reload();
});
