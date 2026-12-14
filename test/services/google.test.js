const { test } = require('node:test');
const assert = require('node:assert/strict');
const { identify, confirm } = require('../../src/services/google');

const claims = { sub: '123', email: 'A@example.org', email_verified: true };
const account = { id: 1, displayName: 'A', passwordHash: 'hash', googleSub: null };
const users = {
  bySubject: async () => null,
  candidates: async () => [account],
  bind: async () => account,
};

test('AC-34 Google subject wins even after email changes, first match needs confirmation', async () => {
  assert.deepEqual(await identify(claims, { bySubject: async () => account }), { user: account });
  const { pending } = await identify(claims, users);
  assert.deepEqual(pending, { id: 1, email: claims.email, sub: claims.sub });
  assert.equal(await confirm(pending, 'ok', users, async (p,h) => p === 'ok' && h === 'hash'), account);
});

test('AC-35 reject invalid claims, ambiguous, missing, rebound and stale accounts', async () => {
  for (const patch of [{ sub: null }, { sub: ' ' }, { email_verified: 'true' }, { email: null }, { email: 'bad' }]) {
    await assert.rejects(identify({ ...claims, ...patch }, users));
  }
  const { pending } = await identify(claims, users);
  for (const rows of [[], [account, account], [{ ...account, googleSub: 'other' }]]) {
    await assert.rejects(identify(claims, { ...users, candidates: async () => rows }));
  }
  for (const password of ['', null, 'wrong']) {
    await assert.rejects(confirm(pending, password, users, async () => false));
  }
  for (const patch of [{ candidates: async () => [] }, { bind: async () => null }]) {
    await assert.rejects(confirm(pending, 'ok', { ...users, ...patch }, async () => true));
  }
});
