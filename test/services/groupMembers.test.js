const { test } = require('node:test');
const assert = require('node:assert/strict');
const { listGroupMembers } = require('../../src/services/groups');

const owner = { userId: 1, groupId: 5 };
const active = { ownerId: 1, status: 'active' };
function read(group, listMembers, input = owner) {
  return listGroupMembers({ groups: { inGroupTransaction(id, run) {
    assert.equal(id, 5);
    return run({ group, listMembers });
  } } }, input);
}

test('AC-3 AC-69 AC-71 organizer sees only existing entries, including duplicate names and safe fallbacks', async () => {
  const names = ['Alex', 'Alex', '  ', 'a@example.org', 'Name <a@example.org>'];
  const result = await read(active, () => names.map(displayName => ({ displayName, id: 8, email: 'private' })));
  assert.deepEqual(result.members, ['Alex', 'Alex', ...Array(3).fill('Unnamed member')].map(displayName => ({ displayName })));
  assert.deepEqual(await read(active, () => []), { members: [] });
  await assert.rejects(read(active, () => { throw Error('unavailable'); }), /unavailable/);
});

test('AC-3 AC-70 AC-73 non-organizer and unavailable targets never query member names', async () => {
  let queries = 0;
  const query = () => { queries++; return []; };
  await assert.rejects(read(active, query, { ...owner, userId: 2, isOwner: true }), { code: 'forbidden' });
  for (const group of [null, { ownerId: 2, status: 'closed' }]) {
    await assert.rejects(read(group, query), { code: 'not_found' });
  }
  for (const groupId of [0, -1, 1.5, '5', 2147483648]) {
    await assert.rejects(listGroupMembers({}, { ...owner, groupId }), { code: 'not_found' });
  }
  assert.equal(queries, 0);
});
