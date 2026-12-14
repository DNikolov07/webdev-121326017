const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { freshTestDatabase } = require('../helpers/db');
const { startApp, cookieFrom } = require('../helpers/http');
const { createApp } = require('../../src/app');
const { SEED_PASSWORD } = require('../../scripts/seed');
const { createGroups, isBlockedBy } = require('../../src/data/groups');
const { listGroupMembers, joinGroup, leaveGroup, closeGroup } = require('../../src/services/groups');

let pool, app, ana, boris, carla;
async function login(name) {
  const res = await app.request('/api/login', { method: 'POST',
    body: { email: name + '@example.com', password: SEED_PASSWORD } });
  assert.equal(res.status, 200);
  return { cookie: cookieFrom(res) };
}
before(async () => {
  pool = await freshTestDatabase();
  app = await startApp(pool);
  [ana, boris, carla] = await Promise.all(['ana', 'boris', 'carla'].map(login));
});
after(async () => { await app?.close(); await pool?.end(); });

const roster = (...names) => ({ members: names.map(displayName => ({ displayName })) });
async function check(user, id, status, expected, suffix = '') {
  const res = await app.request('/api/groups/' + id + '/members' + suffix, user);
  assert.equal(res.status, status);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await res.json(), expected);
}

test('AC-3 AC-69 AC-71 organizer receives only ordered display names for this group', async () => {
  await check(ana, 1, 200, roster('Ana Petrova', 'Boris Ivanov'));
  await check(boris, 2, 200, roster('Boris Ivanov'));
  const groups = createGroups(pool);
  const { id } = await groups.insertWithOwner({ name: 'Sorted', courseCode: 'CS1', maxMembers: 3, ownerId: 3 });
  await joinGroup({ groups }, { groupId: id, userId: 1 });
  await check(carla, id, 200, roster('Ana Petrova', 'Carla Dimitrova'));
});

test('AC-3 AC-70 AC-73 non-organizer cannot request names directly or supply an identity', async () => {
  await check(undefined, 1, 401, { error: 'Please sign in first.' });
  for (const user of [boris, carla]) {
    await check(user, 1, 403, { error: 'Only the organizer can view members.' }, '?userId=1&isOwner=true&ownerId=1');
  }
  for (const id of ['1e0', '0x1', 0, 2147483648, 99999, 4]) {
    await check(boris, id, 404, { error: 'Group not found' });
  }
});

test('AC-70 pending Google linking is anonymous', async t => {
  const origin = 'http://localhost:3000';
  const google = { origin, start: async a => origin + '/fake?state=' + a.state,
    exchange: async () => ({ sub: '123', email: 'ana@example.com', email_verified: true }) };
  const server = createApp({ pool, google, sessionSecret: 'test only' }).listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  await once(server, 'listening');
  const get = (path, cookie = '') => fetch('http://127.0.0.1:' + server.address().port + path,
    { redirect: 'manual', headers: { cookie, origin } });
  const start = await get('/auth/google');
  const state = new URL(start.headers.get('location')).searchParams.get('state');
  const cookie = cookieFrom(start);
  const callback = await get('/auth/google/callback?state=' + state + '&code=good', cookie);
  assert.equal(callback.headers.get('location'), '/auth/google/link');
  assert.equal((await get('/api/groups/1/members', cookie)).status, 401);
});

test('AC-75 summaries and details keep their original projections', async () => {
  for (const user of [ana, boris]) {
    const details = await (await app.request('/api/groups/1', user)).json();
    const summary = await (await app.request('/api/groups', user)).json();
    assert.deepEqual(Object.keys(details).sort(), ['group', 'isOwner', 'sessions']);
    assert.deepEqual(Object.keys(summary).sort(), ['groups', 'leaveableGroupIds']);
    for (const group of [details.group, ...summary.groups]) {
      assert.deepEqual(Object.keys(group).sort(), ['courseCode', 'freePlaces', 'id', 'name']);
    }
  }
});

async function until(check) {
  const end = Date.now() + 3000;
  while (Date.now() < end) {
    if (await check()) return;
    await delay(10);
  }
  assert.fail('Timed out waiting for transaction or blocking PID');
}

// Hold the first real transaction just before commit. Both services use their normal adapter.
for (const [action, write] of Object.entries({ join: joinGroup, leave: leaveGroup, close: closeGroup })) {
  for (const order of ['read first', 'write first', 'write rollback']) {
    test('AC-72 AC-73 roster versus ' + action + ', ' + order, { timeout: 15000 }, async () => {
      const groups = createGroups(pool);
      const { id: groupId } = await groups.insertWithOwner({ name: 'Lock', courseCode: 'CS1', maxMembers: 3, ownerId: 1 });
      const owner = { groupId, userId: 1 };
      const student = { groupId, userId: 2 };
      if (action === 'leave') await joinGroup({ groups }, student);
      const initial = action === 'leave' ? roster('Ana Petrova', 'Boris Ivanov') : roster('Ana Petrova');
      const changed = action === 'join' ? roster('Ana Petrova', 'Boris Ivanov') : roster('Ana Petrova');
      const firstRead = order === 'read first';
      const rollback = order === 'write rollback';
      const gate = Promise.withResolvers();
      const pids = [];
      let held = false;
      const tasks = [];
      function start(read) {
        const adapter = createGroups({ async connect() {
          const client = await pool.connect();
          const index = pids.push(client.processID);
          return {
            async query(sql, params) {
              if (index === 1 && sql === 'COMMIT') {
                held = true;
                await gate.promise;
                if (rollback) throw Error('forced rollback');
              }
              return client.query(sql, params);
            },
            release: () => client.release(),
          };
        } });
        const task = read ? listGroupMembers({ groups: adapter }, owner)
          : write({ groups: adapter }, action === 'close' ? owner : student);
        tasks.push(task);
        task.catch(() => {}); // observed below after synchronization
      }
      try {
        start(firstRead);
        await until(() => held);
        start(!firstRead);
        await until(() => pids.length === 2 && isBlockedBy(pool, pids[1], pids[0]));
        assert.notEqual(pids[0], pids[1]);
        gate.resolve();
        const read = tasks[firstRead ? 0 : 1];
        const writer = tasks[firstRead ? 1 : 0];
        if (rollback) await assert.rejects(writer, /forced rollback/);
        else await writer;
        if (firstRead || rollback) assert.deepEqual(await read, initial);
        else if (action === 'close') await assert.rejects(read, { code: 'not_found' });
        else assert.deepEqual(await read, changed);
        if (!rollback && action === 'close') await check(ana, groupId, 404, { error: 'Group not found' });
        else await check(ana, groupId, 200, rollback ? initial : changed);
      } finally {
        gate.resolve();
        await Promise.allSettled(tasks);
      }
    });
  }
}
