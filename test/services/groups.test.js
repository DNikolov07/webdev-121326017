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

const threeCourses = () => fakeGroups([
  { id: 1, name: 'Algorithms exam prep', courseCode: 'CS201', maxMembers: 5, memberCount: 2 },
  { id: 2, name: 'Databases weekly', courseCode: 'CS305', maxMembers: 4, memberCount: 1 },
  { id: 5, name: 'Algorithms evening', courseCode: 'CS201', maxMembers: 3, memberCount: 3 },
]);

test('AC-6 punctuation and unknown codes match no course', async () => {
  for (const courseCode of ['???', 'XX999']) {
    assert.deepEqual(await listActiveGroups({ groups: threeCourses() }, { courseCode }), []);
  }
});

test('AC-6 explicit blank and repeated filters never select groups, even with a blank stored code', async () => {
  const groups = fakeGroups([{ id: 1, courseCode: ' ', name: 'Blank', maxMembers: 2, memberCount: 0 }]);
  for (const courseCode of ['', '  ', ['CS201', 'CS201']]) {
    assert.deepEqual(await listActiveGroups({ groups }, { courseCode }), []);
  }
});

test('AC-7 viewer eligibility excludes owners and outsiders without exposing membership fields on groups', async () => {
  const { listGroupsForViewer } = require('../../src/services/groups');
  const rows = [1, 2, 3, 4].map(id => ({
    id, name: String(id), courseCode: id === 4 ? 'CS305' : 'CS201',
    ownerId: id === 2 ? 7 : 9, isMember: id !== 3, maxMembers: 3, memberCount: 2,
  }));
  const groups = fakeGroups(rows);
  const filter = { courseCode: 'cs201' };
  const expected = await listActiveGroups({ groups }, filter);
  assert.deepEqual(Object.keys(expected[0]).sort(), ['courseCode', 'freePlaces', 'id', 'name']);
  assert.deepEqual(await listGroupsForViewer({ groups }, { ...filter, userId: 7 }),
    { groups: expected, leaveableGroupIds: [1] });
});


test('AC-19 a course code keeps only the active groups of that course, with their free places', async () => {
  const result = await listActiveGroups({ groups: threeCourses() }, { courseCode: 'CS201' });
  assert.deepEqual(result, [
    { id: 1, name: 'Algorithms exam prep', courseCode: 'CS201', freePlaces: 3 },
    { id: 5, name: 'Algorithms evening', courseCode: 'CS201', freePlaces: 0 },
  ]);
});

test('AC-19 the course code is matched without regard to case or surrounding spaces', async () => {
  const result = await listActiveGroups({ groups: threeCourses() }, { courseCode: ' cs201 ' });
  assert.deepEqual(result.map((g) => g.id), [1, 5]);
});

test('AC-19 a course with no active groups gives an empty list, and no course code keeps every course', async () => {
  assert.deepEqual(await listActiveGroups({ groups: threeCourses() }, { courseCode: 'XX999' }), []);
  assert.deepEqual((await listActiveGroups({ groups: threeCourses() }, {})).map((g) => g.id), [1, 2, 5]);
});
