import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accountPasswords, dispatch } from '../src/accounts.ts';

test('reject invalid server account configuration without exposing passwords', () => {
  for (const raw of ['[]', 'null', '{"admin":"password"}', '{"../../":"password"}', '{"ana":"abc"}']) {
    assert.throws(() => accountPasswords(raw));
  }
  const users = accountPasswords('{"ana":"long-enough"}');
  const route = (path: string) => dispatch('owner', users, new Request('https://example.test' + path));
  assert.equal(route('/api/notes')?.app, 'owner');
  assert.equal(route('/api/u/unknown/notes'), undefined);
  assert.equal(route('/api/u/ana/notes')?.app, 'long-enough');
  assert.equal(route('/api/u/ana/events?sync=2')?.request.url, 'https://example.test/api/events?sync=2');
});
