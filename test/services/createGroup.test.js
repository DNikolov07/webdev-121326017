const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createGroup, CreateGroupError } = require('../../src/services/groups');

const valid = { name: '  Study  partners ', courseCode: ' cs201 ', maxMembers: 5 };

test('AC-43 AC-49 creation normalizes text and counts the organizer at both capacity boundaries', async () => {
  for (const maxMembers of [1, 100]) {
    const groups = { async insertWithOwner(input) {
      assert.deepEqual(input, { name: 'Study  partners', courseCode: 'CS201', maxMembers, ownerId: 7 });
      return { id: 8, ...input };
    } };
    const result = await createGroup({ groups }, 7, { ...valid, maxMembers });
    assert.deepEqual(result, { message: 'Study group created', group: {
      id: 8, name: 'Study  partners', courseCode: 'CS201', freePlaces: maxMembers - 1,
    } });
  }
});

test('AC-44 AC-45 invalid fields and supplied identity stop before persistence', async () => {
  const groups = { insertWithOwner: () => assert.fail('unexpected write') };
  const reject = (body, field) => assert.rejects(createGroup({ groups }, 7, body),
    err => err instanceof CreateGroupError && err.field === field);
  for (const body of [null, undefined, [], false, 'text', { ...valid, ownerId: 5 }]) await reject(body);
  for (const name of [undefined, 1, ' ', 'a'.repeat(121), 'a\nB', 'a\0b', 'a\u2028b', '\ud800']) {
    await reject({ ...valid, name }, 'name');
  }
  for (const courseCode of [null, ' ', '2CS', 'C S', 'CS!', 'A'.repeat(21), 'ß']) {
    await reject({ ...valid, courseCode }, 'courseCode');
  }
  for (const maxMembers of [undefined, false, null, '2', 0, -1, 1.5, 101, Infinity]) {
    await reject({ ...valid, maxMembers }, 'maxMembers');
  }
});

test('AC-44 AC-46 maximum text lengths reach storage and failures propagate', async () => {
  const failure = new Error('storage');
  const groups = { insertWithOwner() { throw failure; } };
  await assert.rejects(createGroup({ groups }, 7, {
    ...valid, name: 'A'.repeat(120), courseCode: 'B'.repeat(20),
  }), err => err === failure);
});
