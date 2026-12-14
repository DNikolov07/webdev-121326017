// Tests for the MCP tool my_upcoming_sessions, run in-process against the seeded test database.
// Boris is a member of "Algorithms exam prep" (owned by Ana) and "Databases weekly"; Ana is not in
// "Databases weekly"; Carla is in no group. The criteria are about rows, so the tests read sessions directly.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { freshTestDatabase } = require('../helpers/db');
const { startApp, cookieFrom } = require('../helpers/http');
const { SEED_PASSWORD, GROUPS, SESSIONS } = require('../../scripts/seed');
const { createToken } = require('../../scripts/create-token');
const { createGroups } = require('../../src/data/groups');
const { createTokens } = require('../../src/data/tokens');

let pool;
let app;
const tokens = {};

before(async () => {
  pool = await freshTestDatabase();
  app = await startApp(pool);
  for (const name of ['ana', 'boris', 'carla']) {
    tokens[name] = (await createToken(pool, `${name}@example.com`)).token;
  }
});

after(async () => {
  await app.close();
  await pool.end();
});

// The handler the MCP server runs, acting as the owner of `token`, with the data layer on the test database.
// Required here rather than at the top, so a missing module fails each test on its own.
function handlerFor(token) {
  const { createHandler } = require('../../mcp-server/tools');
  const { createSessions } = require('../../src/data/sessions');
  return createHandler({
    token,
    getDeps: () => ({ groups: createGroups(pool), tokens: createTokens(pool), sessions: createSessions(pool) }),
  });
}

let nextId = 1;
async function upcomingFor(token) {
  const id = nextId++;
  const reply = await handlerFor(token)({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'my_upcoming_sessions', arguments: {} } });
  assert.equal(reply.id, id);
  assert.equal(reply.error, undefined, `a tool result, not a protocol error: ${JSON.stringify(reply.error)}`);
  return reply.result;
}

const textOf = (result) => result.content.map((c) => c.text).join('\n');

async function idOf(name) {
  const { rows } = await pool.query('SELECT id FROM groups WHERE name = $1', [name]);
  assert.equal(rows.length, 1, `seeded group "${name}"`);
  return rows[0].id;
}

async function totalRows() {
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM sessions');
  return rows[0].n;
}

const algorithms = GROUPS.findIndex((g) => g.name === 'Algorithms exam prep');
const seededFuture = () => SESSIONS
  .filter((s) => s.group === algorithms && s.inDays > 0)
  .sort((a, b) => a.inDays - b.inDays);

test('AC-28 my_upcoming_sessions gives a member the upcoming sessions of their group with time and place, sorted by start time, and no past session', async () => {
  const expected = seededFuture();
  assert.ok(expected.length >= 2, 'the seed has two future sessions');
  assert.ok(SESSIONS.some((s) => s.group === algorithms && s.inDays < 0), 'the seed has a past session');

  const result = await upcomingFor(tokens.boris);
  assert.equal(result.isError, false);
  const { sessions } = result.structuredContent;
  assert.deepEqual(sessions.map((s) => s.title), expected.map((s) => s.title));
  assert.deepEqual(sessions.map((s) => s.place), expected.map((s) => s.place));

  const { rows } = await pool.query(
    'SELECT id, starts_at FROM sessions WHERE group_id = $1 AND starts_at > now() ORDER BY starts_at',
    [await idOf('Algorithms exam prep')],
  );
  assert.deepEqual(sessions.map((s) => s.id), rows.map((r) => r.id));
  assert.deepEqual(sessions.map((s) => Date.parse(s.startsAt)), rows.map((r) => r.starts_at.getTime()));

  const text = textOf(result);
  for (const s of sessions) {
    assert.equal(s.groupName, 'Algorithms exam prep');
    for (const part of [s.title, s.place, s.startsAt, s.groupName]) assert.ok(text.includes(part), `the text has "${part}"`);
  }
  const past = SESSIONS.find((s) => s.group === algorithms && s.inDays < 0);
  assert.ok(!text.includes(past.title), 'no past session');
});

test('AC-28 my_upcoming_sessions leaves out the sessions of a group the token\'s owner is not in', async () => {
  const databases = await idOf('Databases weekly');
  const startsAt = new Date(Date.now() + 2 * 86400000);
  const { rows } = await pool.query(
    "INSERT INTO sessions (group_id, title, place, starts_at) VALUES ($1, 'Indexes and plans', 'Lab 3', $2) RETURNING id",
    [databases, startsAt],
  );
  const added = rows[0].id;

  const ana = await upcomingFor(tokens.ana);
  assert.equal(ana.isError, false);
  assert.ok(!ana.structuredContent.sessions.some((s) => s.id === added), 'Ana is not in Databases weekly');
  assert.ok(!textOf(ana).includes('Indexes and plans'));

  const boris = await upcomingFor(tokens.boris);
  const ids = boris.structuredContent.sessions.map((s) => s.id);
  assert.ok(ids.includes(added), 'Boris is in Databases weekly');
  const times = boris.structuredContent.sessions.map((s) => Date.parse(s.startsAt));
  assert.deepEqual(times, [...times].sort((a, b) => a - b), 'sorted by start time across groups');

  const carla = await upcomingFor(tokens.carla);
  assert.equal(carla.isError, false);
  assert.deepEqual(carla.structuredContent, { sessions: [] });
  assert.equal(textOf(carla), 'You have no upcoming study sessions');
});

test('AC-28 AC-8 a session the owner removes disappears from the member\'s my_upcoming_sessions and leaves no row', async () => {
  const login = await app.request('/api/login', { method: 'POST', body: { email: 'ana@example.com', password: SEED_PASSWORD } });
  assert.equal(login.status, 200);

  const beforeList = (await upcomingFor(tokens.boris)).structuredContent.sessions;
  const victim = beforeList.find((s) => s.groupName === 'Algorithms exam prep');
  assert.ok(victim, 'Boris sees a session of Ana\'s group');

  const res = await app.request(`/api/sessions/${victim.id}`, { method: 'DELETE', cookie: cookieFrom(login) });
  assert.equal(res.status, 204);

  const afterList = (await upcomingFor(tokens.boris)).structuredContent.sessions;
  assert.ok(!afterList.some((s) => s.id === victim.id), 'gone from my_upcoming_sessions');
  assert.equal(afterList.length, beforeList.length - 1);
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM sessions WHERE id = $1', [victim.id]);
  assert.equal(rows[0].n, 0, 'no row for it remains');
});

test('AC-28 my_upcoming_sessions without a valid token is refused and changes nothing in sessions', async () => {
  const totalBefore = await totalRows();
  for (const token of [undefined, '', '   ', 'not-a-real-token']) {
    const result = await upcomingFor(token);
    assert.equal(result.isError, true, JSON.stringify(token));
    assert.equal(textOf(result), 'A valid MCP_TOKEN is required', JSON.stringify(token));
    assert.equal(result.structuredContent, undefined);
  }
  assert.equal(await totalRows(), totalBefore);
});

test('AC-67 closure updates sessions without changing its contract', async () => {
  const cookie = cookieFrom(await app.request('/api/login', { method: 'POST',
    body: { email: 'ana@example.com', password: SEED_PASSWORD } }));
  const html = await (await app.request('/groups', { cookie })).text();
  const token = html.match(/id="close-csrf" value="([^"]+)"/)[1];
  const id = await idOf('Algorithms exam prep');
  await pool.query("INSERT INTO sessions(group_id,title,place,starts_at) VALUES ($1,'Hidden','Hall','2097-01-01')", [id]);
  const before = (await upcomingFor(tokens.boris)).structuredContent.sessions;
  assert.ok(before.some(s => s.groupId === id) && before.some(s => s.groupId !== id));
  const res = await fetch(app.base + '/api/groups/' + id + '/close', {
    method: 'POST', headers: { Cookie: cookie, 'X-CSRF-Token': token },
  });
  assert.equal(res.status, 200);
  const result = await upcomingFor(tokens.boris);
  assert.deepEqual(result.structuredContent.sessions, before.filter(s => s.groupId !== id));
  assert.doesNotMatch(textOf(result), /Algorithms exam prep/);
});
