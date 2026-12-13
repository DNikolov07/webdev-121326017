// Unit tests for the sign-in rules, with a fake users store and a fake compare. No database, no bcrypt.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { signIn, AuthError, WRONG_CREDENTIALS } = require('../../src/services/auth');

const ANA = { id: 1, email: 'ana@example.com', displayName: 'Ana Petrova', passwordHash: 'HASH-right' };

function fakes() {
  const compared = [];
  return {
    compared,
    users: { findByEmail: async (email) => (email.toLowerCase() === ANA.email ? ANA : null) },
    compare: async (plain, hash) => { compared.push(hash); return `HASH-${plain}` === hash; },
  };
}

test('AC-13 a wrong password is refused with "Wrong e-mail or password"', async () => {
  const deps = fakes();
  await assert.rejects(
    signIn({ email: 'ana@example.com', password: 'wrong' }, deps),
    (err) => err instanceof AuthError && err.message === WRONG_CREDENTIALS && err.message === 'Wrong e-mail or password',
  );
});

test('AC-13 an unknown e-mail gets the same message, and a password is still compared', async () => {
  const deps = fakes();
  await assert.rejects(
    signIn({ email: 'nobody@example.com', password: 'right' }, deps),
    { name: 'AuthError', message: 'Wrong e-mail or password' },
  );
  assert.equal(deps.compared.length, 1, 'compare runs even for an unknown e-mail, so timing does not reveal accounts');
});

test('AC-13 a missing or non-text e-mail or password is refused with the same message', async () => {
  const deps = fakes();
  for (const input of [{}, { email: '', password: 'x' }, { email: '  ', password: 'x' }, { email: 'ana@example.com', password: '' }, { email: 42, password: 'x' }, { email: 'ana@example.com', password: ['right'] }]) {
    await assert.rejects(signIn(input, deps), { message: 'Wrong e-mail or password' });
  }
  assert.equal(deps.compared.length, 0);
});

test('the right password signs in and returns the user without the password hash', async () => {
  const user = await signIn({ email: '  Ana@Example.com ', password: 'right' }, fakes());
  assert.deepEqual(user, { id: 1, email: 'ana@example.com', displayName: 'Ana Petrova' });
});
