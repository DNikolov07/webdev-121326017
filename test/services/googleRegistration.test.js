const { test } = require('node:test');
const assert = require('node:assert/strict');
const { identify, confirm, createGoogleUser, registrationName } = require('../../src/services/google');
const { signIn, AuthError } = require('../../src/services/auth');

const claims = { sub: 'ABC', email: 'A@Example.org', email_verified: true };
const users = { bySubject: async () => null, candidates: async () => [] };

test('AC-89 AC-90 signup separates new identities from subjects and password linking', async () => {
  const signup = { sub: 'ABC', email: 'a@example.org' };
  assert.deepEqual(await identify(claims, users, 'register'), { signup });
  await assert.rejects(identify(claims, users));
  await assert.rejects(identify(claims, users, 'other'));
  for (const patch of [{ sub: 'a b' }, { sub: 'a'.repeat(256) }, { email:'a@b' }, {email_verified: false}])
    await assert.rejects(identify({ ...claims, ...patch }, users, 'register'));
  const user = { id: 2, displayName: 'Stored' };
  assert.deepEqual(await identify(claims, { bySubject: async () => user }, 'register'), { user });
  const pending = { id: 2, email: claims.email, sub: claims.sub };
  for (const passwordHash of [null, undefined, ' ', 'hash']) {
    const store = { ...users, candidates: async () => [{ id: 2, googleSub: null, passwordHash }] };
    if (passwordHash === 'hash') assert.deepEqual(await identify(claims, store, 'register'), { pending });
    else {
      await assert.rejects(identify(claims, store, 'register'), /Cannot link/);
      await assert.rejects(confirm(pending, 'ok', store, () => assert.fail()), /Cannot link/);
    }
  }
});

test('AC-91 AC-92 AC-98 name, identity projection and conflict', async () => {
  for (const displayName of [null, ' ', '@', 'a\n', 'x'.repeat(81), '\ud800'])
    assert.throws(() => registrationName(displayName), { field:'displayName' });
  assert.equal(registrationName(' S '), 'S');
  assert.equal(registrationName('😀'.repeat(80)), '😀'.repeat(80));
  const signup = { sub:'ABC', email:'a@example.org' };
  const expected = { id:1, displayName:'S' };
  const insertGoogleUser = async data => {
    assert.deepEqual(data, { ...signup, displayName:'S' });
    return expected;
  };
  assert.deepEqual(await createGoogleUser(signup, 'S', { insertGoogleUser }), expected);
  await assert.rejects(createGoogleUser(signup, 'S', { insertGoogleUser: async () => null }), { code:'duplicate' });
});

test('AC-93 null or missing password always rejects after one dummy comparison', async () => {
  for (const passwordHash of [null, undefined, '']) {
    let calls = 0;
    await assert.rejects(signIn({ email:claims.email, password:'anything' }, {
      users: { findByEmail:async () => ({ passwordHash }) },
      compare:async (_, hash) => { calls++; assert.match(hash, /^\$2b\$/); return true; },
    }), AuthError);
    assert.equal(calls, 1);
  }
});
