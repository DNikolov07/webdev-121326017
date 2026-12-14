// Tests for the MCP tools open_groups and join_group, run in-process against the seeded test database.
// Each test checks the memberships table directly, because the criteria are about rows, not just replies.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { freshTestDatabase } = require('../helpers/db');
const { startApp, cookieFrom } = require('../helpers/http');
const { SEED_PASSWORD } = require('../../scripts/seed');
const { createToken } = require('../../scripts/create-token');
const { createGroups } = require('../../src/data/groups');
const { createTokens } = require('../../src/data/tokens');

let pool;
let app;
const tokens = {};
const userIds = {};

before(async () => {
  pool = await freshTestDatabase();
  app = await startApp(pool);
  for (const name of ['ana', 'boris', 'carla']) {
    const { token, user } = await createToken(pool, `${name}@example.com`);
    tokens[name] = token;
    userIds[name] = user.id;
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
  return createHandler({ token, getDeps: () => ({ groups: createGroups(pool), tokens: createTokens(pool) }) });
}

let nextId = 1;
async function callTool(token, name, args) {
  const id = nextId++;
  const reply = await handlerFor(token)({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } });
  assert.equal(reply.id, id);
  assert.equal(reply.error, undefined, `a tool result, not a protocol error: ${JSON.stringify(reply.error)}`);
  return reply.result;
}

const textOf = (result) => result.content.map((c) => c.text).join('\n');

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

// What /api/groups shows a signed-in student, for one course.
async function apiGroupsFor(courseCode) {
  const login = await app.request('/api/login', { method: 'POST', body: { email: 'carla@example.com', password: SEED_PASSWORD } });
  assert.equal(login.status, 200);
  const res = await app.request('/api/groups', { cookie: cookieFrom(login) });
  assert.equal(res.status, 200);
  return (await res.json()).groups.filter((g) => g.courseCode === courseCode);
}

test('AC-19 open_groups with a course code returns the same active groups and free places as /api/groups for that course', async () => {
  const expected = await apiGroupsFor('CS201');
  assert.ok(expected.length > 0, 'the seed has an active CS201 group');

  const result = await callTool(tokens.carla, 'open_groups', { courseCode: 'CS201' });
  assert.equal(result.isError, false);
  assert.deepEqual(result.structuredContent, { groups: expected });
  const text = textOf(result);
  for (const g of expected) {
    assert.ok(text.includes(g.name), `the text names "${g.name}"`);
    assert.ok(text.includes(`${g.freePlaces} free place`), `the text gives the free places of "${g.name}"`);
  }
  assert.ok(!text.includes('Databases weekly'), 'no group of another course');
});

test('AC-19 open_groups never returns a closed group: a course with only a closed group gives an empty list', async () => {
  for (const courseCode of ['CS310', 'XX999']) {
    const result = await callTool(tokens.carla, 'open_groups', { courseCode });
    assert.equal(result.isError, false, courseCode);
    assert.deepEqual(result.structuredContent, { groups: [] }, courseCode);
    assert.equal(textOf(result), 'No study groups found for this course', courseCode);
  }
});

test('AC-19 open_groups without a course code is refused with a readable message', async () => {
  for (const args of [{}, { courseCode: '' }, { courseCode: '   ' }, { courseCode: 201 }]) {
    const result = await callTool(tokens.carla, 'open_groups', args);
    assert.equal(result.isError, true, JSON.stringify(args));
    assert.equal(textOf(result), 'courseCode is required', JSON.stringify(args));
  }
});

test('AC-20 join_group with a student\'s token for an active group with free places adds exactly one row and returns "You joined this group"', async () => {
  const id = await groupId('Databases weekly');
  const totalBefore = await totalRows();
  assert.equal(await rowsFor(id, userIds.carla), 0, 'Carla is not in the group yet');

  const result = await callTool(tokens.carla, 'join_group', { groupId: id });
  assert.equal(result.isError, false);
  assert.equal(textOf(result), 'You joined this group');

  assert.equal(await rowsFor(id, userIds.carla), 1, 'the row is for the token\'s owner');
  assert.equal(await totalRows(), totalBefore + 1, 'exactly one new row');
});

test('AC-21 join_group for a group the token\'s owner is already in returns "You are already in this group" and adds no row', async () => {
  const id = await groupId('Algorithms exam prep');
  assert.equal(await rowsFor(id, userIds.boris), 1, 'Boris is a seeded member');
  const totalBefore = await totalRows();

  const result = await callTool(tokens.boris, 'join_group', { groupId: id });
  assert.equal(result.isError, true);
  assert.equal(textOf(result), 'You are already in this group');

  assert.equal(await rowsFor(id, userIds.boris), 1);
  assert.equal(await totalRows(), totalBefore);
});

test('AC-21 join_group for a closed or missing group returns "Group not found" and adds no row', async () => {
  const closed = await groupId('Old networks group');
  const totalBefore = await totalRows();

  for (const id of [closed, 999999, 2147483648, 2.5, '2', 'abc', undefined]) {
    const result = await callTool(tokens.carla, 'join_group', { groupId: id });
    assert.equal(result.isError, true, `group ${id}`);
    assert.equal(textOf(result), 'Group not found', `group ${id}`);
  }

  assert.equal(await rowsFor(closed, userIds.carla), 0);
  assert.equal(await totalRows(), totalBefore);
});

test('AC-9 join_group for a full group returns the API\'s message "Group Full" and adds no row', async () => {
  const id = await groupId('Linear algebra duo');
  const totalBefore = await totalRows();

  const result = await callTool(tokens.carla, 'join_group', { groupId: id });
  assert.equal(result.isError, true);
  assert.equal(textOf(result), 'Group Full');

  assert.equal(await rowsFor(id, userIds.carla), 0);
  assert.equal(await totalRows(), totalBefore);
});

test('AC-22 join_group and open_groups without a valid token are refused and change nothing in memberships', async () => {
  const id = await groupId('Databases weekly');
  assert.equal(await rowsFor(id, userIds.ana), 0, 'Ana is not in the group yet');
  const totalBefore = await totalRows();

  for (const token of [undefined, '', 'not-a-real-token', `${tokens.ana}x`]) {
    const joined = await callTool(token, 'join_group', { groupId: id });
    assert.equal(joined.isError, true, `join_group, token ${JSON.stringify(token)}`);
    assert.equal(textOf(joined), 'A valid MCP_TOKEN is required');

    const listed = await callTool(token, 'open_groups', { courseCode: 'CS305' });
    assert.equal(listed.isError, true, `open_groups, token ${JSON.stringify(token)}`);
    assert.equal(textOf(listed), 'A valid MCP_TOKEN is required');
    assert.equal(listed.structuredContent, undefined, 'no groups are shown');
  }

  assert.equal(await rowsFor(id, userIds.ana), 0);
  assert.equal(await totalRows(), totalBefore);
});

test('AC-49 HTTP-created group matches open_groups before and after the last place is taken', async () => {
  const cookie = cookieFrom(await app.request('/api/login', { method: 'POST',
    body: { email: 'ana@example.com', password: SEED_PASSWORD } }));
  const html = await (await app.request('/groups', { cookie })).text();
  const token = html.match(/id="create-csrf" value="([^"]+)"/)[1];
  const courseCode = 'NEW42';
  const res = await fetch(app.base + '/api/groups', {
    method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': token },
    body: JSON.stringify({ name: 'New duo', courseCode, maxMembers: 2 }),
  });
  assert.equal(res.status, 201);
  const { group } = await res.json();
  for (const freePlaces of [1, 0]) {
    const expected = [{ ...group, freePlaces }];
    assert.deepEqual(await apiGroupsFor(courseCode), expected);
    const result = await callTool(tokens.carla, 'open_groups', { courseCode });
    assert.deepEqual(result.structuredContent, { groups: expected });
    if (freePlaces) {
      const joined = await callTool(tokens.boris, 'join_group', { groupId: group.id });
      assert.equal(joined.isError, false);
    }
  }
});

test('AC-58 editing moves public MCP listings and preserves the capacity rule', async () => {
  const cookie = cookieFrom(await app.request('/api/login', { method: 'POST',
    body: { email: 'ana@example.com', password: SEED_PASSWORD } }));
  const html = await (await app.request('/groups', { cookie })).text();
  const token = html.match(/id="edit-csrf" value="([^"]+)"/)[1];
  const id = await groupId('Linear algebra duo');
  const res = await fetch(app.base + '/api/groups/' + id, {
    method: 'PUT', headers: { Cookie: cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': token },
    body: JSON.stringify({ name: 'Algebra trio', courseCode: 'MA103', maxMembers: 3 }),
  });
  assert.equal(res.status, 200);
  for (const courseCode of ['MA102', 'MA103']) {
    const expected = courseCode === 'MA102' ? [] : [{ id, name: 'Algebra trio', courseCode, freePlaces: 1 }];
    assert.deepEqual(await apiGroupsFor(courseCode), expected);
    const listed = await callTool(tokens.carla, 'open_groups', { courseCode });
    assert.deepEqual(listed.structuredContent, { groups: expected });
  }
  assert.equal((await callTool(tokens.carla, 'join_group', { groupId: id })).isError, false);
  assert.equal((await apiGroupsFor('MA103'))[0].freePlaces, 0);
});

test('AC-67 closure updates tools without changing its contract', async () => {
  const cookie = cookieFrom(await app.request('/api/login', { method: 'POST',
    body: { email: 'ana@example.com', password: SEED_PASSWORD } }));
  const html = await (await app.request('/groups', { cookie })).text();
  const token = html.match(/id="close-csrf" value="([^"]+)"/)[1];
  const id = await groupId('Algorithms exam prep');
  const res = await fetch(app.base + '/api/groups/' + id + '/close', {
    method: 'POST', headers: { Cookie: cookie, 'X-CSRF-Token': token },
  });
  assert.equal(res.status, 200);
  const listed = await callTool(tokens.carla, 'open_groups', { courseCode: 'CS201' });
  assert.deepEqual(listed.structuredContent, { groups: [] });
  assert.equal(textOf(listed), 'No study groups found for this course');
  const joined = await callTool(tokens.carla, 'join_group', { groupId: id });
  assert.equal(joined.isError, true);
  assert.equal(textOf(joined), 'Group not found');
});
