const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');
const { freshTestDatabase } = require('../helpers/db');
const { startApp, cookieFrom } = require('../helpers/http');
const { SEED_PASSWORD } = require('../../scripts/seed');
const { createGroups } = require('../../src/data/groups');

let pool, app, ana, boris, carla;
const input = { name: '  <New> & revised ', courseCode: ' rev1 ', maxMembers: 2 };
async function login(server, name) {
  const login = await server.request('/api/login', { method: 'POST',
    body: { email: name + '@example.com', password: SEED_PASSWORD } });
  const cookie = cookieFrom(login);
  const html = await (await server.request('/groups', { cookie })).text();
  const token = html.match(/id="edit-csrf" value="([^"]+)"/)?.[1];
  return { cookie, token, html, server };
}
before(async () => {
  pool = await freshTestDatabase();
  app = await startApp(pool);
  ana = await login(app, 'ana');
  boris = await login(app, 'boris');
  carla = await login(app, 'carla');
});
after(async () => { await app.close(); await pool.end(); });

function put(user, id, body = input, type = 'application/json') {
  const headers = { 'Content-Type': type, Cookie: user.cookie };
  if (user.token) headers['X-CSRF-Token'] = user.token;
  return fetch(user.server.base + '/api/groups/' + id, { method: 'PUT', headers,
    body: typeof body === 'string' ? body : JSON.stringify(body), signal: AbortSignal.timeout(12000) });
}

async function snapshot(id) {
  const { rows } = await pool.query(`
    SELECT g.*, (SELECT json_agg(m ORDER BY user_id) FROM memberships m WHERE group_id=g.id) AS members,
      (SELECT json_agg(s ORDER BY id) FROM sessions s WHERE group_id=g.id) AS sessions
    FROM groups g WHERE g.id=$1`, [id]);
  return rows[0];
}

test('AC-50 AC-58 header opts in without changing default list, other users or filters', async () => {
  for (const [user, expected] of [[ana, [{ id: 1, maxMembers: 5 }]], [boris, []], [carla, []]]) {
    const path = '/api/groups?courseCode=cs201';
    const base = await (await app.request(path, user)).json();
    assert.deepEqual(Object.keys(base).sort(), ['groups', 'leaveableGroupIds']);
    const res = await fetch(app.base + path, { headers: { Cookie: user.cookie, 'X-Include-Editable-Groups': '1' } });
    assert.match(res.headers.get('vary'), /X-Include-Editable-Groups/i);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await res.json(), { ...base, editableGroups: expected });
  }
});

test('AC-53 edit tokens are separate, stable across tabs and rejected after logout', async () => {
  assert.match(ana.token, /^[\w-]{43}$/);
  const again = await (await app.request('/groups', ana)).text();
  assert.ok(again.includes(ana.token));
  const create = ana.html.match(/id="create-csrf" value="([^"]+)"/)[1];
  const logout = ana.html.match(/name="csrf" value="([^"]+)"/)[1];
  const before = await snapshot(1);
  for (const token of [null, 'bad', create, logout, boris.token]) {
    assert.equal((await put({ ...ana, token }, 1)).status, 403);
  }
  const temp = await login(app, 'ana');
  const csrf = temp.html.match(/name="csrf" value="([^"]+)"/)[1];
  const out = await fetch(app.base + '/logout', { method: 'POST', redirect: 'manual',
    headers: { Cookie: temp.cookie }, body: new URLSearchParams({ csrf }) });
  assert.equal(out.status, 303);
  assert.equal((await put(temp, 1)).status, 401);
  assert.deepEqual(await snapshot(1), before);
});

test('AC-53 AC-54 members, outsiders, closed groups and invalid inputs cannot change stored data', async () => {
  const before = await snapshot(1);
  assert.equal((await put({ ...ana, cookie: '' }, 1, '{')).status, 401);
  for (const user of [boris, carla]) {
    const res = await put(user, 1, { ...input, ownerId: 1 });
    assert.equal(res.status, 403);
    assert.equal((await res.json()).error, 'Only the organizer can edit this group.');
  }
  for (const id of [0, '0x1', 2147483648, 99999, 4]) assert.equal((await put(ana, id)).status, 404);
  for (const change of [{ ownerId: 2 }, { status: 'closed' }, { members: [] }, { id: 2 }, { name: ' ' },
    { courseCode: '22' }, { maxMembers: 0 }, { maxMembers: 101 }, { maxMembers: 1.5 }, { maxMembers: '5' }]) {
    assert.equal((await put(ana, 1, { ...input, ...change })).status, 400);
  }
  assert.equal((await put(ana, 1, {})).status, 400);
  assert.equal((await put(ana, 1, '{')).status, 400);
  assert.equal((await put(ana, 1, input, 'text/plain')).status, 415);
  assert.equal((await put(ana, 1, 'x'.repeat(9000))).status, 413);
  assert.deepEqual(await snapshot(1), before);
});

test('AC-52 AC-55 insufficient capacity rejects every field, equality preserves all members and sessions', async () => {
  const before = await snapshot(1);
  assert.equal(before.members.length, 2);
  assert.ok(before.sessions.length > 0);
  const refusal = await put(ana, 1, { ...input, maxMembers: 1 });
  assert.equal(refusal.status, 409);
  assert.deepEqual(await refusal.json(), {
    error: 'This group has 2 members. Set maximum participants to at least 2.', field: 'maxMembers', minimum: 2,
  });
  assert.deepEqual(await snapshot(1), before);
  for (const maxMembers of [2, 2, 100]) {
    const res = await put(ana, 1, { ...input, maxMembers });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { message: 'Study group updated', group: {
      id: 1, name: '<New> & revised', courseCode: 'REV1', maxMembers, freePlaces: maxMembers - 2,
    } });
    assert.deepEqual(await snapshot(1), { ...before, name: '<New> & revised', course_code: 'REV1', max_members: maxMembers });
  }
  assert.equal((await put(boris, 2, { ...input, maxMembers: 1 })).status, 200);
});

// Observe real client calls without adding test hooks to production transactions.
async function instrument(t, intercept, released = () => {}) {
  const server = await startApp({
    query: pool.query.bind(pool),
    async connect() {
      const client = await pool.connect();
      return {
        query: (sql, params) => intercept(client, sql, params),
        release() { client.release(); released(); },
      };
    },
  });
  t.after(() => server.close());
  return server;
}

test('AC-56 failure after a real update rolls back and releases the client', async t => {
  const before = await snapshot(3);
  let updated, rolledBack, released;
  const server = await instrument(t, async (client, sql, params) => {
    const result = await client.query(sql, params);
    if (/UPDATE groups/i.test(sql)) {
      updated = result.rowCount;
      throw new Error('injected after update');
    }
    if (sql === 'ROLLBACK') rolledBack = true;
    return result;
  }, () => { released = true; });
  const res = await put(await login(server, 'ana'), 3);
  assert.equal(res.status, 500);
  assert.deepEqual(await res.json(), { error: 'Something went wrong on our side. Please try again.' });
  assert.equal(updated, 1);
  assert.ok(rolledBack && released);
  assert.deepEqual(await snapshot(3), before);
});

async function until(check) {
  const end = Date.now() + 3000;
  while (Date.now() < end) {
    if (await check()) return;
    await delay(10);
  }
  assert.fail('Timed out waiting for the PostgreSQL lock condition');
}

for (const first of ['join', 'edit']) {
  test('AC-56 ' + first + ' locks first, competing request waits and capacity remains valid', { timeout: 18000 }, async t => {
    const { id } = await createGroups(pool).insertWithOwner({
      ownerId: 1, name: 'Race', courseCode: 'TEST', maxMembers: 2,
    });
    let holder, waiter;
    const gate = Promise.withResolvers();
    const server = await instrument(t, async (client, sql, params) => {
      if (!/FOR UPDATE/i.test(sql)) return client.query(sql, params);
      await client.query("SET LOCAL lock_timeout = '9s'");
      if (holder) {
        waiter = client.processID;
        return client.query(sql, params);
      }
      const result = await client.query(sql, params);
      holder = client.processID;
      await gate.promise;
      return result;
    });
    const owner = await login(server, 'ana');
    const student = await login(server, 'boris');
    assert.ok(owner.token);
    const join = () => server.request('/api/groups/' + id + '/join', { method: 'POST', cookie: student.cookie });
    const edit = () => put(owner, id, { ...input, maxMembers: 1 });
    const operations = first === 'join' ? [join, edit] : [edit, join];
    const requests = [operations[0]()];
    try {
      await until(() => holder);
      requests.push(operations[1]());
      await until(async () => waiter && (await pool.query(
        'SELECT $1::int = ANY(pg_blocking_pids($2::int)) AS waiting', [holder, waiter],
      )).rows[0].waiting);
    } finally {
      gate.resolve();
      await Promise.allSettled(requests);
    }
    const [winner, loser] = await Promise.all(requests);
    assert.equal(winner.status, first === 'join' ? 201 : 200);
    assert.equal(loser.status, 409);
    assert.equal((await loser.json()).error, first === 'join'
      ? 'This group has 2 members. Set maximum participants to at least 2.' : 'Group Full');
    const row = await snapshot(id);
    assert.equal(row.members.length, first === 'join' ? 2 : 1);
    assert.equal(row.max_members, row.members.length);
    assert.equal(row.name, first === 'join' ? 'Race' : '<New> & revised');
    assert.equal(row.course_code, first === 'join' ? 'TEST' : 'REV1');
  });
}
