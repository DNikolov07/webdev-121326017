// Unit tests for listing study groups, with a fake groups store. No database.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { listActiveGroups } = require('../../src/services/groups');

const fakeGroups = (rows) => ({ listActiveWithMemberCounts: async () => rows });

test('AC-11 each active group comes back with its name, course code and number of free places', async () => {
  const result = await listActiveGroups({ groups: fakeGroups([
    { id: 1, name: 'Algorithms exam prep', courseCode: 'CS201', maxMembers: 5, memberCount: 2 },
    { id: 3, name: 'Linear algebra duo', courseCode: 'MA102', maxMembers: 2, memberCount: 2 },
  ]) });
  assert.deepEqual(result, [
    { id: 1, name: 'Algorithms exam prep', courseCode: 'CS201', freePlaces: 3 },
    { id: 3, name: 'Linear algebra duo', courseCode: 'MA102', freePlaces: 0 },
  ]);
});

test('AC-11 free places are never negative, even for a group over its limit', async () => {
  const [group] = await listActiveGroups({ groups: fakeGroups([
    { id: 7, name: 'Shrunk group', courseCode: 'CS101', maxMembers: 2, memberCount: 3 },
  ]) });
  assert.equal(group.freePlaces, 0);
});

test('AC-11 no active groups gives an empty list', async () => {
  assert.deepEqual(await listActiveGroups({ groups: fakeGroups([]) }), []);
});
