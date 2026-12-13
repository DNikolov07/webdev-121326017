// HTTP tests for joining a study group, against the seeded test database.
// Each test checks the memberships table directly, because the criteria are about rows, not just responses.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { freshTestDatabase } = require('../helpers/db');
const { startApp, cookieFrom } = require('../helpers/http');
const { SEED_PASSWORD } = require('../../scripts/seed');

let pool;
let app;
const cookies = {};
const userIds = {};

async function signIn(name) {
  const res = await app.request('/api/login', { method: 'POST', body: { email: `${name}@example.com`, password: SEED_PASSWORD } });
  assert.equal(res.status, 200);
  userIds[name] = (await res.json()).user.id;
  cookies[name] = cookieFrom(res);
}

before(async () => {
  pool = await freshTestDatabase();
  app = await startApp(pool);
  for (const name of ['ana', 'boris', 'carla']) await signIn(name);
});

after(async () => {
  await app.close();
  await pool.end();
});

async function groupId(name) {
  const { rows } = await pool.query('SELECT id FROM groups WHERE name = $1', [name]);
  assert.equal(rows.length, 1, `seeded group "${name}"`);
  return rows[0].id;
}

async function rowsFor(groupIdValue, userId) {
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM memberships WHERE group_id = $1 AND user_id = $2', [groupIdValue, userId]);
  return rows[0].n;
}

async function totalRows() {
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM memberships');
  return rows[0].n;
}

const join = (id, cookie) => app.request(`/api/groups/${id}/join`, { method: 'POST', cookie });

async function freePlacesOf(id) {
  const res = await app.request('/api/groups', { cookie: cookies.ana });
  assert.equal(res.status, 200);
  return (await res.json()).groups.find((g) => g.id === id).freePlaces;
}

test('AC-14 a student who joins an active group with free places gets 201 "You joined this group", one free place less, and one new row', async () => {
  const id = await groupId('Databases weekly');
  const freeBefore = await freePlacesOf(id);
  const totalBefore = await totalRows();
  assert.equal(await rowsFor(id, userIds.ana), 0, 'Ana is not in the group yet');

  const res = await join(id, cookies.ana);
  assert.equal(res.status, 201);
  assert.deepEqual(await res.json(), { message: 'You joined this group', group: { id, freePlaces: freeBefore - 1 } });

  assert.equal(await freePlacesOf(id), freeBefore - 1, 'the list shows one free place less');
  assert.equal(await rowsFor(id, userIds.ana), 1);
  assert.equal(await totalRows(), totalBefore + 1, 'exactly one new row');
});

test('AC-15 AC-2 a student who joins a group with no free places gets 409 "Group Full" and no new row', async () => {
  const id = await groupId('Linear algebra duo');
  const totalBefore = await totalRows();

  const res = await join(id, cookies.carla);
  assert.equal(res.status, 409);
  assert.deepEqual(await res.json(), { error: 'Group Full' });

  assert.equal(await rowsFor(id, userIds.carla), 0);
  assert.equal(await totalRows(), totalBefore);
});

test('AC-15 AC-2 two students who join at the same time for the last free place: one gets in, the other gets 409 "Group Full"', async () => {
  // Its own group, set up here, so the test does not depend on the seed: limit 2, one member, one free place.
  const { rows } = await pool.query(
    "INSERT INTO groups (name, course_code, max_members, status, owner_id) VALUES ('Race test group', 'TST100', 2, 'active', $1) RETURNING id",
    [userIds.ana],
  );
  const id = rows[0].id;
  await pool.query('INSERT INTO memberships (group_id, user_id) VALUES ($1, $2)', [id, userIds.ana]);

  const [a, b] = await Promise.all([join(id, cookies.boris), join(id, cookies.carla)]);
  const statuses = [a.status, b.status].sort();
  assert.deepEqual(statuses, [201, 409]);
  const loser = a.status === 409 ? a : b;
  assert.deepEqual(await loser.json(), { error: 'Group Full' });

  const { rows: count } = await pool.query('SELECT count(*)::int AS n FROM memberships WHERE group_id = $1', [id]);
  assert.equal(count[0].n, 2, 'the group is exactly full, not over its limit');
});

test('AC-16 AC-4 a member who joins the same group again gets 409 "You are already in this group" and still exactly one row', async () => {
  const id = await groupId('Algorithms exam prep');
  assert.equal(await rowsFor(id, userIds.boris), 1, 'Boris is a seeded member');
  const totalBefore = await totalRows();

  const res = await join(id, cookies.boris);
  assert.equal(res.status, 409);
  assert.deepEqual(await res.json(), { error: 'You are already in this group' });

  assert.equal(await rowsFor(id, userIds.boris), 1);
  assert.equal(await totalRows(), totalBefore);
});

test('AC-17 joining a closed group, a group id that does not exist, a malformed id or one too large for the database gets 404 "Group not found" and no row', async () => {
  const closed = await groupId('Old networks group');
  const totalBefore = await totalRows();

  // 0x2 and 1e1 are numbers to Number() (2 and 10), but not group ids: 0x2 would otherwise join "Databases weekly".
  for (const id of [closed, 999999, 'abc', 99999999999, '0x2', '1e1']) {
    const res = await join(id, cookies.carla);
    assert.equal(res.status, 404, `group ${id}`);
    assert.deepEqual(await res.json(), { error: 'Group not found' }, `group ${id}`);
  }

  assert.equal(await rowsFor(closed, userIds.carla), 0);
  assert.equal(await totalRows(), totalBefore);
});

test('AC-18 a visitor who is not signed in and sends a join request gets 401 and no row', async () => {
  const id = await groupId('Databases weekly');
  const totalBefore = await totalRows();

  const res = await join(id);
  assert.equal(res.status, 401);
  assert.deepEqual(await res.json(), { error: 'Please sign in first.' });

  assert.equal(await totalRows(), totalBefore);
});
