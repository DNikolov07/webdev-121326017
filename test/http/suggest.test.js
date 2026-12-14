// HTTP tests for the suggested session plan, against the seeded test database.
// The app is built without a model client, as with no GEMINI_API_KEY: these tests never call the model,
// even when .env holds a key, because only src/server.js makes a client.
// Ana owns "Algorithms exam prep", Boris is a member of it. Each test counts rows in sessions directly.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { freshTestDatabase } = require('../helpers/db');
const { startApp, cookieFrom } = require('../helpers/http');
const { SEED_PASSWORD } = require('../../scripts/seed');

const UNAVAILABLE = 'Suggestion unavailable, write the plan yourself';

let pool;
let app;
const cookies = {};
let groupId; // Algorithms exam prep
let closedId; // Old networks group

async function signIn(name) {
  const res = await app.request('/api/login', { method: 'POST', body: { email: `${name}@example.com`, password: SEED_PASSWORD } });
  assert.equal(res.status, 200);
  cookies[name] = cookieFrom(res);
}

async function idOf(name) {
  const { rows } = await pool.query('SELECT id FROM groups WHERE name = $1', [name]);
  assert.equal(rows.length, 1, `seeded group "${name}"`);
  return rows[0].id;
}

before(async () => {
  pool = await freshTestDatabase();
  app = await startApp(pool);
  for (const name of ['ana', 'boris']) await signIn(name);
  groupId = await idOf('Algorithms exam prep');
  closedId = await idOf('Old networks group');
});

after(async () => {
  await app.close();
  await pool.end();
});

async function totalRows() {
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM sessions');
  return rows[0].n;
}

// The plan column of the group's session at that start time, or undefined when there is no such row.
async function planAt(id, startsAt) {
  const { rows } = await pool.query('SELECT plan FROM sessions WHERE group_id = $1 AND starts_at = $2', [id, startsAt]);
  return rows.length === 1 ? rows[0].plan : undefined;
}

// A whole minute some days from now, clear of the seeded sessions and of each other test's.
const daysFromNow = (days) => new Date(Math.floor((Date.now() + days * 86400000) / 60000) * 60000);

const suggest = (id, body, cookie) => app.request(`/api/groups/${id}/sessions/suggest`, { method: 'POST', body, cookie });
const schedule = (id, body, cookie) => app.request(`/api/groups/${id}/sessions`, { method: 'POST', body, cookie });

const askBody = { title: 'Graphs', notes: 'Shortest paths, we struggle with Dijkstra' };

test('AC-30 AC-5 with no Gemini key the owner who asks for a plan gets 200, an empty plan and the note, and can still schedule the session', async () => {
  const res = await suggest(groupId, askBody, cookies.ana);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await res.json(), { plan: '', note: UNAVAILABLE });

  const startsAt = daysFromNow(31);
  const totalBefore = await totalRows();
  const saved = await schedule(groupId, { title: 'Graphs', place: 'Library room 2', startsAt: startsAt.toISOString(), plan: '' }, cookies.ana);
  assert.equal(saved.status, 201);
  assert.equal(await totalRows(), totalBefore + 1);
  assert.equal(await planAt(groupId, startsAt), null, 'an empty plan is saved as NULL');
});

test('AC-32 a member who is not the owner and asks for a plan gets 403 "Only the group owner can do this", and sessions is unchanged', async () => {
  const totalBefore = await totalRows();
  for (const body of [askBody, { title: '', notes: '' }]) {
    const res = await suggest(groupId, body, cookies.boris);
    assert.equal(res.status, 403);
    assert.deepEqual(await res.json(), { error: 'Only the group owner can do this' });
  }
  assert.equal(await totalRows(), totalBefore);
});

test('AC-32 a visitor who is not signed in gets 401 and sessions is unchanged', async () => {
  const totalBefore = await totalRows();
  const res = await suggest(groupId, askBody);
  assert.equal(res.status, 401);
  assert.equal(await totalRows(), totalBefore);
});

test('AC-32 a closed or missing group, a malformed id or one too large for the database gets 404 "Group not found"', async () => {
  const totalBefore = await totalRows();
  for (const id of [closedId, 999999, 'abc', '1e1', '2147483648']) {
    const res = await suggest(id, askBody, cookies.ana);
    assert.equal(res.status, 404, String(id));
    assert.deepEqual(await res.json(), { error: 'Group not found' }, String(id));
  }
  assert.equal(await totalRows(), totalBefore);
});

test('AC-29 an empty title gets 400 "Title is required", and a body that is not valid JSON gets 400', async () => {
  const empty = await suggest(groupId, { title: '  ', notes: 'x' }, cookies.ana);
  assert.equal(empty.status, 400);
  assert.deepEqual(await empty.json(), { error: 'Title is required' });

  const res = await fetch(`${app.base}/api/groups/${groupId}/sessions/suggest`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookies.ana }, body: '{"title": ',
  });
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { error: 'That request could not be read.' });
});

test('AC-33 a suggestion saves nothing: sessions is unchanged after several suggestions', async () => {
  const totalBefore = await totalRows();
  for (let i = 0; i < 3; i += 1) {
    assert.equal((await suggest(groupId, askBody, cookies.ana)).status, 200);
  }
  assert.equal(await totalRows(), totalBefore);
});

test('AC-33 the owner who schedules with a plan gets 201 and the row holds the plan as edited, trimmed', async () => {
  const startsAt = daysFromNow(32);
  const edited = '- Review BFS\n- Practise Dijkstra on the board\n- Quiz each other';
  const res = await schedule(groupId, {
    title: 'Graphs', place: 'Library room 2', startsAt: startsAt.toISOString(), plan: `  ${edited}  `,
  }, cookies.ana);
  assert.equal(res.status, 201);
  assert.equal(await planAt(groupId, startsAt), edited);
});

test('AC-33 a plan over 1000 characters, or one that is not text, gets 400 with a readable message and no row', async () => {
  const totalBefore = await totalRows();
  const cases = [['p'.repeat(1001), 'Plan must be at most 1000 characters'], [42, 'Plan must be text']];
  for (const [plan, message] of cases) {
    const res = await schedule(groupId, { title: 'Graphs', place: 'Room 1', startsAt: daysFromNow(33).toISOString(), plan }, cookies.ana);
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), { error: message });
  }
  assert.equal(await totalRows(), totalBefore);
});

test('AC-66 closed groups refuse suggestions before generating a plan', async () => {
  const { suggestPlan } = require('../../src/services/suggest');
  const { createGroups } = require('../../src/data/groups');
  let calls = 0;
  const client = { async generate() { calls++; } };
  await assert.rejects(suggestPlan({ groups: createGroups(pool), client },
    { userId: 1, groupId: closedId, title: 'Review' }), { code: 'group_not_found' });
  assert.equal(calls, 0);
});
