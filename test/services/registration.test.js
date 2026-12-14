const { test } = require('node:test');
const assert = require('node:assert/strict');
const valid = { displayName: '  Sam  ', email: ' A.B+X@Example.Org ', password: 'a'.repeat(15), passwordConfirmation: 'a'.repeat(15) };
const pair = password => ({ password, passwordConfirmation: password });

test('AC-77 AC-78 registration rejects invalid fields before hashing', async () => {
  const { register } = require('../../src/services/registration');
  for (const body of [null, 1, [], {}, { ...valid, id: 1 }, { ...valid, email: undefined, id: 1 }, { email:'', displayName:'', password:'', id:1 }])
    await assert.rejects(register(body, {}), { code: 'shape' });
  for (const [field, values] of Object.entries({
    displayName: [4, '', '  ', 'a'.repeat(81), 'A@B', 'a\n', '\u202eB', '\u200b', '\ud800'],
    email: [null, 'a', 'a@a', 'a..b@a.b', 'a@a-.b', 'a@-a.b', 'a@a..b', 'á@a.b', 'a@a.b\n',
      'a'.repeat(65)+'@a.b', 'a@'+'a'.repeat(64)+'.b', 'a@'+('a'.repeat(62)+'.').repeat(4)+'b'],
    password: [4, ' '.repeat(15), 'a'.repeat(14), 'a'.repeat(73), '😀'.repeat(18)+'x', valid.password+'\0', valid.password+'\r', valid.password+'\ud800'],
    passwordConfirmation: [false, 'wrong']
  })) for (const value of values)
    await assert.rejects(register({ ...valid, [field]: value }, {}), { field, code: 'invalid' });
});

test('AC-77 AC-78 AC-83 normalization, hash boundary and persistence failures', async () => {
  const { register } = require('../../src/services/registration');
  const user = { id: 1, displayName: 'Sam' };
  const users = { insertPasswordUser: async data => {
    assert.deepEqual(data, { displayName: 'Sam', email: 'a.b+x@example.org', passwordHash: 'digest' });
    return user;
  }};
  for (const password of [valid.password, '😀'.repeat(18), ' '+ 'a'.repeat(71)]) {
    const hash = async (raw, cost) => { assert.equal(raw, password); assert.equal(cost, 10); return 'digest'; };
    assert.deepEqual(await register({ ...valid, ...pair(password) }, { users, hash }), user);
  }
  const hash = async () => 'digest';
  for (const displayName of ['A', '😀'.repeat(80), '<b>']) {
    const email = 'a'.repeat(64)+'@'+('b'.repeat(63)+'.').repeat(2)+'c'.repeat(61);
    await register({ ...valid, displayName, email }, { hash, users: { insertPasswordUser: async () => user } });
  }
  const fail = async () => { throw Error('failed'); };
  await assert.rejects(register(valid, { users, hash: fail }), /failed/);
  await assert.rejects(register(valid, { hash, users: { insertPasswordUser: fail } }), /failed/);
  await assert.rejects(register(valid, { hash, users: { insertPasswordUser: async () => null } }), { code: 'duplicate' });
});
