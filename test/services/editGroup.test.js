const { test } = require('node:test');
const assert = require('node:assert/strict');
const { editGroup, listGroupsForViewer } = require('../../src/services/groups');

const fields = { name: ' Maths ', courseCode: ' ma102 ', maxMembers: 2 };
const group = { id: 3, ownerId: 7, status: 'active', maxMembers: 5 };
function edit(tx, input = fields, groupId = 3) {
  const groups = { inGroupTransaction: (id, fn) => {
    assert.equal(id, 3);
    return fn(tx);
  } };
  return editGroup({ groups }, { groupId, userId: 7 }, input);
}

test('AC-50 editable capacities only include matching owned groups on request', async () => {
  const groups = { listActiveWithMemberCounts: async () => [
    { ...group, courseCode: 'MA102', memberCount: 5 },
    { ...group, id: 4, courseCode: 'MA102', ownerId: 8, memberCount: 1 },
    { ...group, id: 5, courseCode: 'CS201', memberCount: 1 },
  ] };
  const filter = { courseCode: 'ma102', userId: 7 };
  const basic = await listGroupsForViewer({ groups }, filter);
  const extended = await listGroupsForViewer({ groups }, { ...filter, includeEditable: true });
  assert.deepEqual(extended, { ...basic, editableGroups: [{ id: 3, maxMembers: 5 }] });
  assert.deepEqual(await listGroupsForViewer({ groups }, { ...filter, includeEditable: true, courseCode: '' }),
    { groups: [], leaveableGroupIds: [], editableGroups: [] });
});

test('AC-53 edit checks target and locked owner before validation or counting', async () => {
  for (const id of [0, 2147483648, NaN]) await assert.rejects(edit({}, fields, id), { code: 'not_found' });
  for (const row of [null, { ...group, status: 'closed' }]) {
    await assert.rejects(edit({ group: row }), { code: 'not_found' });
  }
  await assert.rejects(edit({ group: { ...group, ownerId: 8 } }, {}), { code: 'forbidden' });
});

test('AC-54 AC-55 invalid updates and insufficient capacity never write', async () => {
  for (const change of [{ name: '' }, { courseCode: '?' }, { maxMembers: 101 }, { ownerId: 7 }]) {
    await assert.rejects(edit({ group }, { ...fields, ...change }), { name: 'CreateGroupError' });
  }
  await assert.rejects(edit({ group, countMembers: async () => 3 }),
    { code: 'capacity', minimum: 3, field: 'maxMembers' });
});

test('AC-52 AC-55 AC-56 edits normalize values, allow equality and propagate write errors', async () => {
  const tx = { group, countMembers: async () => 2, update: async values => {
    assert.deepEqual(values, { name: 'Maths', courseCode: 'MA102', maxMembers: 2 });
    return { id: 3, ...values };
  } };
  assert.deepEqual(await edit(tx), { message: 'Study group updated',
    group: { id: 3, name: 'Maths', courseCode: 'MA102', maxMembers: 2, freePlaces: 0 } });
  const failure = new Error('update');
  await assert.rejects(edit({ ...tx, update: () => { throw failure; } }), error => error === failure);
});
