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
  const token = html.match(/id="close-csrf" value="([^"]+)"/)?.[1];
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

async function snapshot(id) {
  const { rows } = await pool.query(`
    SELECT g.*, (SELECT json_agg(m ORDER BY user_id) FROM memberships m WHERE group_id=g.id) AS members,
      (SELECT json_agg(s ORDER BY id) FROM sessions s WHERE group_id=g.id) AS sessions
    FROM groups g WHERE g.id=$1`, [id]);
  return rows[0];
}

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

async function until(check) {
  const end = Date.now() + 3000;
  while (Date.now() < end) {
    if (await check()) return;
    await delay(10);
  }
  assert.fail('Timed out waiting for the PostgreSQL lock condition');
}

function close(user, id, token = user.token, body) {
  return fetch(user.server.base + '/api/groups/' + id + '/close', {
    method: 'POST', headers: { Cookie: user.cookie, 'Content-Type': 'application/json',
      ...(token ? { 'X-CSRF-Token': token } : {}) },
    body: JSON.stringify(body), signal: AbortSignal.timeout(12000),
  });
}

function edit(user, id) {
  return fetch(user.server.base + '/api/groups/' + id, {
    method: 'PUT', headers: { Cookie: user.cookie, 'Content-Type': 'application/json',
      'X-CSRF-Token': user.html.match(/id="edit-csrf" value="([^"]+)"/)[1] },
    body: JSON.stringify(input), signal: AbortSignal.timeout(12000),
  });
}

test('AC-61 AC-62 session-bound close authorization rejects wrong tokens, identities and targets', async () => {
  const before = await snapshot(1);
  assert.equal((await app.request('/api/groups/1/close', { method: 'POST' })).status, 401);
  assert.match(ana.token, /^[\w-]{43}$/);
  for (const token of [null, boris.token, (await login(app, 'ana')).token,
    ...Array.from(ana.html.matchAll(/(?:id="(?:create|edit)-csrf"|name="csrf") value="([^"]+)"/g), m => m[1])]) {
    assert.equal((await close(ana, 1, token)).status, 403);
  }
  for (const other of [boris, carla]) {
    const res = await close(other, 1, other.token, { userId: 1, ownerId: 1 });
    assert.equal(res.status, 403);
    assert.deepEqual(await res.json(), { error: 'Only the organizer can close this group.' });
  }
  for (const id of ['1e0', '0x1', 0, 999999, 2147483648]) {
    const res = await close(ana, id);
    assert.equal(res.status, 404);
    assert.deepEqual(await res.json(), { error: 'Group not found' });
  }
  assert.deepEqual(await snapshot(1), before);
});

test('AC-63 AC-64 status alone changes and all active views and membership actions exclude the group', async () => {
  const before = await snapshot(1);
  assert.ok(before.sessions.length && before.members.length === 2);
  const res = await close(ana, 1, ana.token, { groupId: 2, status: 'active', userId: 2 });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await res.json(), { message: 'Group closed', group: { id: 1, status: 'closed' } });
  for (const suffix of ['', '?courseCode=CS201']) {
    const list = await (await app.request('/api/groups' + suffix, ana)).json();
    assert.ok(!list.groups.some(g => g.id === 1));
  }
  assert.equal((await app.request('/groups/1', ana)).status, 200);
  for (const response of [await close(ana, 1), await edit(ana, 1), await app.request('/api/groups/1', ana),
    await app.request('/api/groups/1/join', { cookie: carla.cookie, method: 'POST' }),
    await app.request('/api/groups/1/membership', { cookie: boris.cookie, method: 'DELETE' })]) {
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error: 'Group not found' });
  }
  assert.deepEqual(await snapshot(1), { ...before, status: 'closed' });
});

test('AC-65 failed status write rolls back all records', async t => {
  let written = false, rollback = false, released = false;
  const server = await instrument(t, async (client, sql, params) => {
    const result = await client.query(sql, params);
    if (/UPDATE groups/i.test(sql)) {
      written = result.rowCount === 1;
      throw Error('injected');
    }
    if (sql === 'ROLLBACK') rollback = true;
    return result;
  }, () => { released = true; });
  const before = await snapshot(3);
  assert.equal((await close(await login(server, 'ana'), 3)).status, 500);
  assert.ok(written && rollback && released);
  assert.deepEqual(await snapshot(3), before);
});

const ok = { join: 201, edit: 200, leave: 200, close: 200, schedule: 201, remove: 204 };
for (const kind of Object.keys(ok)) {
  for (const closeFirst of [true, false]) {
    test('AC-65 AC-66 close ' + (closeFirst ? 'before ' : 'after ') + kind, { timeout: 18000 }, async t => {
      const { id } = await createGroups(pool).insertWithOwner({
        ownerId: 1, name: 'Race', courseCode: 'TEST', maxMembers: 4,
      });
      const path = '/api/groups/' + id;
      if (kind === 'leave') assert.equal((await app.request(path + '/join', { method: 'POST', cookie: boris.cookie })).status, 201);
      const { rows } = await pool.query(
        "INSERT INTO sessions(group_id,title,place,starts_at,plan) VALUES ($1,'Past','Hall','2000-01-01','Keep'),($1,'Future','Hall','2098-01-01','Plan') RETURNING id", [id]);
      const before = await snapshot(id);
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
      const actions = {
        join: () => server.request(path + '/join', { cookie: student.cookie, method: 'POST' }),
        leave: () => server.request(path + '/membership', { cookie: student.cookie, method: 'DELETE' }),
        edit: () => edit(owner, id),
        close: () => close(owner, id),
        schedule: () => server.request(path + '/sessions', { cookie: owner.cookie, method: 'POST',
          body: { title: 'Added', place: 'Hall', startsAt: '2099-01-01T10:00:00Z' } }),
        remove: () => server.request('/api/sessions/' + rows[1].id, { cookie: owner.cookie, method: 'DELETE' }),
      };
      const order = closeFirst ? ['close', kind] : [kind, 'close'];
      const requests = [actions[order[0]]()];
      try {
        await until(() => holder);
        requests.push(actions[order[1]]());
        await until(async () => waiter && (await pool.query(
          'SELECT $1::int = ANY(pg_blocking_pids($2::int)) AS waiting', [holder, waiter],
        )).rows[0].waiting);
        assert.notEqual(holder, waiter);
      } finally {
        gate.resolve();
        await Promise.allSettled(requests);
      }
      const [first, second] = await Promise.all(requests);
      assert.equal(first.status, ok[order[0]]);
      assert.equal(second.status, closeFirst || kind === 'close' ? 404 : 200);
      const after = await snapshot(id);
      const changed = closeFirst ? null : kind;
      assert.equal(after.status, 'closed');
      assert.equal(after.name, changed === 'edit' ? input.name.trim() : before.name);
      if (changed === 'join') {
        assert.deepEqual(after.members.map(m => m.user_id), [1, 2]);
        assert.deepEqual(after.members[0], before.members[0]);
      } else if (changed === 'leave') {
        assert.deepEqual(after.members, before.members.filter(m => m.user_id !== 2));
      } else {
        assert.deepEqual(after.members, before.members);
      }
      if (changed === 'schedule') assert.equal(after.sessions.pop().title, 'Added');
      if (changed === 'remove') before.sessions.pop();
      assert.deepEqual(after.sessions, before.sessions);
    });
  }
}
