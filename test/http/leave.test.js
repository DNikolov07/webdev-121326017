const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { freshTestDatabase } = require('../helpers/db');
const { startApp, cookieFrom } = require('../helpers/http');
const { SEED_PASSWORD } = require('../../scripts/seed');
const { createGroups } = require('../../src/data/groups');
const { createSessions } = require('../../src/data/sessions');
const { listUpcomingSessionsForUser } = require('../../src/services/sessions');
const { leaveGroup } = require('../../src/services/groups');

let pool, app, groups, duo, algorithms;
const ids = {}, cookies = {};

async function list(name) {
  const res = await app.request('/api/groups', { cookie: cookies[name] });
  assert.equal(res.status, 200);
  return res.json();
}

beforeEach(async () => {
  pool = await freshTestDatabase();
  app = await startApp(pool);
  groups = createGroups(pool);
  for (const name of ['ana', 'boris', 'carla']) {
    const res = await app.request('/api/login', {
      method: 'POST', body: { email: name + '@example.com', password: SEED_PASSWORD },
    });
    assert.equal(res.status, 200);
    cookies[name] = cookieFrom(res);
    ids[name] = (await res.json()).user.id;
  }
  const active = (await list('ana')).groups;
  duo = active.find(g => g.courseCode === 'MA102').id;
  algorithms = active.find(g => g.courseCode === 'CS201').id;
});

afterEach(async () => {
  await app.close();
  await pool.end();
});

const cancel = (name, id = duo, body) =>
  app.request('/api/groups/' + id + '/membership', { method: 'DELETE', cookie: cookies[name], body });
const join = name => app.request('/api/groups/' + duo + '/join', { method: 'POST', cookie: cookies[name] });

async function checkMembers(expected, id = duo) {
  await groups.inGroupTransaction(id, async tx => {
    assert.equal(await tx.countMembers(), expected.length);
    for (const [name, userId] of Object.entries(ids)) {
      assert.equal(await tx.isMember(userId), expected.includes(name), name);
    }
  });
}

async function refused(response, status, error) {
  assert.equal(response.status, status);
  assert.deepEqual(await response.json(), { error });
}

test('AC-7 a full group accepts another student immediately after membership cancellation', async () => {
  const free = async () => (await list('carla')).groups.find(g => g.id === duo).freePlaces;
  await checkMembers(['ana', 'boris']);
  assert.equal(await free(), 0);
  await refused(await join('carla'), 409, 'Group Full');
  await checkMembers(['ana', 'boris']);

  const left = await cancel('boris');
  assert.equal(left.status, 200);
  assert.deepEqual(await left.json(), { message: 'You left this group', group: { id: duo, freePlaces: 1 } });
  await checkMembers(['ana']);
  await checkMembers(['ana', 'boris'], algorithms);
  assert.equal(await free(), 1);

  const joined = await join('carla');
  assert.equal(joined.status, 201);
  assert.deepEqual(await joined.json(), { message: 'You joined this group', group: { id: duo, freePlaces: 0 } });
  assert.equal(await free(), 0);
  await refused(await join('boris'), 409, 'Group Full');
  await checkMembers(['ana', 'carla']);
  assert.deepEqual((await list('carla')).leaveableGroupIds, [duo]);
  assert.deepEqual((await list('boris')).leaveableGroupIds, [algorithms]);
});

test('AC-7 cancellation needs a signed-in user', async () => {
  await refused(await cancel(), 401, 'Please sign in first.');
  await checkMembers(['ana', 'boris']);
});

test('AC-7 an owner cannot leave their own group', async () => {
  await refused(await cancel('ana'), 403, 'Group owners cannot leave their group');
  await checkMembers(['ana', 'boris']);
});

test('AC-7 an outsider cannot cancel another membership', async () => {
  await refused(await cancel('carla', duo, { userId: ids.boris }), 409, 'You are not in this group');
  await checkMembers(['ana', 'boris']);
});

test('AC-7 only the session identity leaves and repeated cancellation returns conflict', async () => {
  assert.equal((await cancel('boris', duo, { userId: ids.ana })).status, 200);
  await refused(await cancel('boris'), 409, 'You are not in this group');
  await checkMembers(['ana']);
});

test('AC-7 closed, missing, malformed and out-of-range groups reject cancellation', async () => {
  // The fixture resets identities and inserts the closed group fourth. Verify it first.
  const closed = await groups.findById(4);
  assert.equal(closed.status, 'closed');
  for (const id of [closed.id, 999999, 'abc', '0x3', '1e1', 0, 2147483648]) {
    await refused(await cancel('boris', id), 404, 'Group not found');
  }
  await checkMembers(['boris'], closed.id);
  await checkMembers(['ana', 'boris']);
});

test('AC-7 concurrent cancellations release one seat and only one competing join wins it', async () => {
  const results = await Promise.all([cancel('boris'), cancel('boris')]);
  assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
  await checkMembers(['ana']);
  const joins = await Promise.all([join('boris'), join('carla')]);
  assert.deepEqual(joins.map(r => r.status).sort(), [201, 409]);
  await refused(joins.find(r => r.status === 409), 409, 'Group Full');
  await checkMembers(['ana', joins[0].status === 201 ? 'boris' : 'carla']);
});

test('AC-7 racing cancellation and join preserve capacity in either lock order', async () => {
  const [left, registration] = await Promise.all([cancel('boris'), join('carla')]);
  assert.equal(left.status, 200);
  if (registration.status === 409) {
    await refused(registration, 409, 'Group Full');
    await checkMembers(['ana']);
    assert.equal((await join('carla')).status, 201);
  } else {
    assert.equal(registration.status, 201);
  }
  await checkMembers(['ana', 'carla']);
});

test('AC-7 unexpected database failures return the generic 500 response', async (t) => {
  const connect = t.mock.method(pool, 'connect', async () => { throw new Error('test database unavailable'); });
  const response = await cancel('boris');
  connect.mock.restore();
  await refused(response, 500, 'Something went wrong on our side. Please try again.');
  await checkMembers(['ana', 'boris']);
});

test('AC-7 a failed recount rolls back the membership deletion', async () => {
  const failure = new Error('recount failed');
  const failingStore = {
    inGroupTransaction: (id, work) => groups.inGroupTransaction(id, tx => work({
      ...tx, async countMembers() {
        assert.equal(await tx.isMember(ids.boris), false);
        throw failure;
      },
    })),
  };
  await assert.rejects(leaveGroup({ groups: failingStore }, { groupId: duo, userId: ids.boris }), err => err === failure);
  await checkMembers(['ana', 'boris']);
});

test('AC-7 leaving removes sessions only from the departing member’s personal feed', async () => {
  const sessions = createSessions(pool);
  const feed = name => listUpcomingSessionsForUser({ sessions }, { userId: ids[name] });
  const upcoming = await feed('ana');
  assert.equal(upcoming.length, 2);
  assert.deepEqual(await feed('boris'), upcoming);
  assert.equal((await cancel('boris', algorithms)).status, 200);
  assert.deepEqual(await feed('boris'), []);
  assert.deepEqual(await feed('ana'), upcoming);
  const details = await app.request('/api/groups/' + algorithms, { cookie: cookies.boris });
  assert.equal(details.status, 200);
  assert.equal((await details.json()).sessions.length, 2);
});
