// Unit tests for joining a study group, with a fake groups store. No database.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { joinGroup, JoinError } = require('../../src/services/groups');

// A fake of groups.inGroupTransaction: hands the service the locked group and its members.
function fakeGroups({ group, members = [], addError } = {}) {
  const added = [];
  let opened = 0;
  return {
    added,
    get transactionsOpened() { return opened; },
    async inGroupTransaction(groupId, fn) {
      opened += 1;
      return fn({
        group: group && group.id === groupId ? group : null,
        isMember: async (userId) => members.includes(userId),
        countMembers: async () => members.length,
        addMember: async (userId) => {
          if (addError) throw addError;
          added.push(userId);
        },
      });
    },
  };
}

const active = (over = {}) => ({ id: 2, status: 'active', maxMembers: 4, ...over });

async function refusal(promise) {
  const err = await promise.then(() => assert.fail('expected a refusal'), (e) => e);
  assert.ok(err instanceof JoinError, `expected a JoinError, got ${err}`);
  return err;
}

test('AC-14 joining an active group with free places adds the student and returns one place less', async () => {
  const groups = fakeGroups({ group: active(), members: [2] });
  const result = await joinGroup({ groups }, { userId: 1, groupId: 2 });
  assert.deepEqual(result, { message: 'You joined this group', group: { id: 2, freePlaces: 2 } });
  assert.deepEqual(groups.added, [1]);
});

test('AC-14 taking the last place leaves zero free places', async () => {
  const groups = fakeGroups({ group: active({ maxMembers: 2 }), members: [2] });
  const result = await joinGroup({ groups }, { userId: 1, groupId: 2 });
  assert.equal(result.group.freePlaces, 0);
});

test('AC-14 a database error while adding is passed on, not reported as a refusal', async () => {
  const boom = new Error('connection lost');
  const groups = fakeGroups({ group: active(), addError: boom });
  await assert.rejects(joinGroup({ groups }, { userId: 1, groupId: 2 }), boom);
});

test('AC-15 AC-2 a full group is refused with "Group Full" and nobody is added', async () => {
  const groups = fakeGroups({ group: active({ maxMembers: 2 }), members: [1, 2] });
  const err = await refusal(joinGroup({ groups }, { userId: 3, groupId: 2 }));
  assert.equal(err.code, 'full');
  assert.equal(err.message, 'Group Full');
  assert.deepEqual(groups.added, []);
});

test('AC-15 AC-2 a group over its limit is refused as full', async () => {
  const groups = fakeGroups({ group: active({ maxMembers: 2 }), members: [1, 2, 4] });
  const err = await refusal(joinGroup({ groups }, { userId: 3, groupId: 2 }));
  assert.equal(err.code, 'full');
});

test('AC-16 AC-4 a member who joins again is refused with "You are already in this group" and nobody is added', async () => {
  const groups = fakeGroups({ group: active(), members: [1] });
  const err = await refusal(joinGroup({ groups }, { userId: 1, groupId: 2 }));
  assert.equal(err.code, 'already_member');
  assert.equal(err.message, 'You are already in this group');
  assert.deepEqual(groups.added, []);
});

test('AC-16 AC-4 a member of a full group is told they are already in it, not that it is full', async () => {
  const groups = fakeGroups({ group: active({ maxMembers: 2 }), members: [1, 2] });
  const err = await refusal(joinGroup({ groups }, { userId: 1, groupId: 2 }));
  assert.equal(err.code, 'already_member');
});

test('AC-16 AC-4 a duplicate-key error from the database is reported as already a member', async () => {
  const duplicate = Object.assign(new Error('duplicate key value'), { code: '23505' });
  const groups = fakeGroups({ group: active(), addError: duplicate });
  const err = await refusal(joinGroup({ groups }, { userId: 1, groupId: 2 }));
  assert.equal(err.code, 'already_member');
  assert.equal(err.message, 'You are already in this group');
});

test('AC-17 a closed group is refused with "Group not found"', async () => {
  const groups = fakeGroups({ group: active({ status: 'closed' }) });
  const err = await refusal(joinGroup({ groups }, { userId: 1, groupId: 2 }));
  assert.equal(err.code, 'not_found');
  assert.equal(err.message, 'Group not found');
  assert.deepEqual(groups.added, []);
});

test('AC-17 a group id that does not exist is refused with "Group not found"', async () => {
  const groups = fakeGroups({ group: active() });
  const err = await refusal(joinGroup({ groups }, { userId: 1, groupId: 999999 }));
  assert.equal(err.code, 'not_found');
  assert.deepEqual(groups.added, []);
});

test('AC-17 a group id that is not a positive whole number is refused without touching the store', async () => {
  for (const groupId of [Number.NaN, 0, -1, 1.5, '2', undefined, 2147483648]) {
    const groups = fakeGroups({ group: active() });
    const err = await refusal(joinGroup({ groups }, { userId: 1, groupId }));
    assert.equal(err.code, 'not_found', `groupId ${String(groupId)}`);
    assert.equal(groups.transactionsOpened, 0, `groupId ${String(groupId)}`);
  }
});
