const { test } = require('node:test');
const assert = require('node:assert/strict');
const { closeGroup } = require('../../src/services/groups');

test('AC-62 AC-63 AC-65 only the locked active organizer can close, errors propagate', async () => {
  const input = { groupId: 7, userId: 3 };
  const tx = { group: null, close: assert.fail };
  let locks = 0;
  const deps = { groups: { inGroupTransaction(id, work) {
    locks++;
    assert.equal(id, 7);
    return work(tx);
  } } };
  for (const groupId of [0, -1, 2147483648, '7', 1.1]) {
    await assert.rejects(closeGroup(deps, { ...input, groupId }), { code: 'not_found' });
  }
  assert.equal(locks, 0);
  await assert.rejects(closeGroup(deps, input), { code: 'not_found' });
  tx.group = { id: 7, status: 'closed', ownerId: 3 };
  await assert.rejects(closeGroup(deps, input), { code: 'not_found' });
  tx.group.status = 'active';
  await assert.rejects(closeGroup(deps, { ...input, userId: 4 }), { code: 'forbidden' });
  tx.close = async () => { throw Error('write failed'); };
  await assert.rejects(closeGroup(deps, input), /write failed/);
  tx.close = async () => ({ id: 7, status: 'closed' });
  assert.deepEqual(await closeGroup(deps, input), { message: 'Group closed', group: { id: 7, status: 'closed' } });
  assert.equal(locks, 5);
});
