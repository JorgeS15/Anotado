export function accountPasswords(raw = '{}') {
  let users: unknown;
  try { users = JSON.parse(raw); } catch { throw new Error('Invalid ANOTADO_USERS JSON'); }
  if (!users || typeof users !== 'object' || Array.isArray(users)) throw new Error('Expected ANOTADO_USERS object');
  const accounts = new Map<string, string>();
  for (const [name, password] of Object.entries(users)) {
    if (!/^[a-z][a-z0-9_-]{0,31}$/.test(name) || name === 'admin' ||
        typeof password !== 'string' || password.length < 8 || password === 'muda-esta-password')
      throw new Error('Invalid account name or password in ANOTADO_USERS');
    accounts.set(name, password);
  }
  return accounts;
}

// Select the database before authentication. Unknown accounts never fall back to admin.
export function dispatch<T>(owner: T, users: Map<string, T>, request: Request) {
  const url = new URL(request.url);
  if (!url.pathname.startsWith('/api/u/')) return { app: owner, request };
  const match = /^\/api\/u\/([a-z][a-z0-9_-]{0,31})(\/.*)$/.exec(url.pathname);
  const app = match && users.get(match[1]);
  if (!app) return;
  url.pathname = '/api' + match[2];
  return { app, request: new Request(url, request) };
}
