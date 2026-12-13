// HTTP tests for the list of active study groups, against the seeded test database.
// The tests run in order: AC-12 deletes a row, so it comes after AC-11.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { freshTestDatabase } = require('../helpers/db');
const { startApp, cookieFrom } = require('../helpers/http');
const { SEED_PASSWORD, GROUPS } = require('../../scripts/seed');

let pool;
let app;
let cookie;

before(async () => {
  pool = await freshTestDatabase();
  app = await startApp(pool);
  const res = await app.request('/api/login', { method: 'POST', body: { email: 'boris@example.com', password: SEED_PASSWORD } });
  assert.equal(res.status, 200);
  cookie = cookieFrom(res);
});

after(async () => {
  await app.close();
  await pool.end();
});

async function listGroups() {
  const res = await app.request('/api/groups', { cookie });
  assert.equal(res.status, 200);
  return (await res.json()).groups;
}

test('AC-10 the list API refuses a visitor who is not signed in with a 401', async () => {
  const res = await app.request('/api/groups');
  assert.equal(res.status, 401);
  assert.deepEqual(await res.json(), { error: 'Please sign in first.' });
});

test('AC-11 after signing in with a seeded account, /groups shows the seeded active groups with name, course code and free places, and no closed group', async () => {
  const page = await app.request('/groups', { cookie });
  assert.equal(page.status, 200);
  assert.match(await page.text(), /<script src="\/groups.js">/);

  const groups = await listGroups();
  const expected = GROUPS
    .filter((g) => g.status === 'active')
    .map((g) => ({ name: g.name, courseCode: g.course, freePlaces: g.max - g.members.length }))
    .sort((a, b) => a.courseCode.localeCompare(b.courseCode) || a.name.localeCompare(b.name));

  assert.deepEqual(groups.map(({ name, courseCode, freePlaces }) => ({ name, courseCode, freePlaces })), expected);
  assert.ok(expected.some((g) => g.freePlaces === 0), 'the seed includes a full group');

  const closed = GROUPS.filter((g) => g.status === 'closed').map((g) => g.name);
  assert.ok(closed.length > 0, 'the seed includes a closed group');
  for (const name of closed) assert.ok(!groups.some((g) => g.name === name), `closed group "${name}" is not listed`);
});

test('AC-12 deleting one group row in the database and reloading removes that group from the list', async () => {
  const before = await listGroups();
  const victim = before[0];

  // The criterion is about a row deleted directly in the database, outside the app.
  const { rowCount } = await pool.query('DELETE FROM groups WHERE id = $1', [victim.id]);
  assert.equal(rowCount, 1);

  const afterDelete = await listGroups();
  assert.equal(afterDelete.length, before.length - 1);
  assert.ok(!afterDelete.some((g) => g.id === victim.id), `"${victim.name}" is gone after reload`);
});
