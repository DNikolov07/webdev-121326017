const { test } = require('node:test');
const assert = require('node:assert/strict');
const { leaveGroup } = require('../../src/services/groups');

const active = { id: 2, ownerId: 1, status: 'active', maxMembers: 2 };
function store({ group = active, affected = 1, remaining = 1 } = {}) {
  const calls = [];
  return {
    calls,
    async inGroupTransaction(id, work) {
      calls.push(['lock', id]);
      return work({
        group,
        async removeMember(userId) {
          calls.push(['remove', userId]);
          return affected;
        },
        async countMembers() {
          calls.push(['count']);
          return remaining;
        },
      });
    },
  };
}

const leave = (groups, userId = 3, groupId = 2) => leaveGroup({ groups }, { groupId, userId });

test('AC-7 cancel only the caller and recount inside the group transaction', async () => {
  const groups = store();
  assert.deepEqual(await leave(groups), { message: 'You left this group', group: { id: 2, freePlaces: 1 } });
  assert.deepEqual(groups.calls, [['lock', 2], ['remove', 3], ['count']]);
});

test('AC-7 cancellation cannot make free places negative in a group still over capacity', async () => {
  assert.equal((await leave(store({ remaining: 3 }))).group.freePlaces, 0);
});

test('AC-7 invalid group numbers fail before opening a transaction', async () => {
  const groups = store();
  for (const id of [0, -1, 1.5, NaN, '2', 2147483648]) {
    await assert.rejects(leave(groups, 3, id), { message: 'Group not found' });
  }
  assert.deepEqual(groups.calls, []);
});

test('AC-7 missing and closed groups reject cancellation before any removal', async () => {
  for (const group of [null, { ...active, status: 'closed' }]) {
    const groups = store({ group });
    await assert.rejects(leave(groups, 1), { message: 'Group not found' });
    assert.deepEqual(groups.calls, [['lock', 2]]);
  }
});

test('AC-7 ownership blocks cancellation before membership removal', async () => {
  const groups = store();
  await assert.rejects(leave(groups, 1), { message: 'Group owners cannot leave their group' });
  assert.deepEqual(groups.calls, [['lock', 2]]);
});

test('AC-7 zero affected rows means no membership', async () => {
  await assert.rejects(leave(store({ affected: 0 })), { message: 'You are not in this group' });
});

test('AC-7 multiple affected rows abort the transaction as an unexpected error', async () => {
  await assert.rejects(leave(store({ affected: 2 })), err =>
    err instanceof Error && !['You are not in this group', 'Group not found', 'Group owners cannot leave their group'].includes(err.message));
});

test('AC-7 unexpected transaction errors propagate unchanged', async () => {
  const failure = new Error('transaction failed');
  await assert.rejects(leave({ async inGroupTransaction() { throw failure; } }), err => err === failure);
});
